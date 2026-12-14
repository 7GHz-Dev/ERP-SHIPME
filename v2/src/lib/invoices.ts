import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { invoices, settlements, transportJobs } from '@/db/schema';
import {
  ACCOUNT_ROLES, INVOICE_DEPOSIT_LABEL,
  INVOICE_COMPANY, INVOICE_CUSTOMER, INVOICE_NO_VAT_ITEMS, INVOICE_VAT_ITEMS,
  INVOICE_VAT_EXEMPT_LABELS, INVOICE_DIVISOR, VAT_RATE
} from './constants';
import { kolaBlKey, kolaSpecialStates } from './kola-specials';
import { whtByInvoice } from './invoice-wht';
import { LABEL_XRAY, applyTableCosts, invoicesToTransport, xraySpecial } from './invoice-transport';
import { blKey, invoiceOccurrences, jobKey, reusedBls } from './bl-occurrence';
import { id, nowIso, validYmd, ymd } from './utils';
import type { ApiBody, ApiResult } from './types';

/**
 * ใบแจ้งหนี้ที่ฝ่ายบัญชีออกจากใบปิดบัญชีของพนักงานชิปปิ้ง
 *
 * มี 2 แบบตามชีตต้นฉบับ ซึ่งต่างกันที่ "ที่มาของยอด" ไม่ใช่แค่คิด VAT หรือไม่:
 *   V  (มี VAT)    — หัวข้อ VAT จาก **ใบปิดบัญชี**
 *   NV (ไม่มี VAT) — ค่าแลก DO / ORDER FORM จากใบปิดบัญชี (DO ใช้งานขนส่งเป็นข้อมูลสำรอง)
 *
 * ยอดฝั่ง V หาร 1.04 เพื่อถอดค่าบริการ 4% ที่ใบปิดบัญชีบวกมาแล้ว ก่อนคิด VAT 7%
 * ส่วน NV เป็นเงินที่ออกแทนลูกค้าตรง ๆ จึงไม่ถอดอะไรและไม่มี VAT
 */

export type InvoiceItem = {
  no: number;
  label: string;
  qty: number;
  unitPrice: number;
  amount: number;
  note: string;
};

const money = (value: unknown) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  // ปัดเป็นสตางค์ตั้งแต่ต้นทาง ไม่งั้นเศษทศนิยมลอยจะไปโผล่ตอนรวมยอดแล้วต่างจากใบจริงหลักสตางค์
  return Math.round(n * 100) / 100;
};

const text = (value: unknown, max = 300) => String(value ?? '').trim().slice(0, max);

/** หัวข้อนี้อยู่ในใบ VAT แต่ไม่ต้องคิด VAT (เทียบชื่อแบบตัดช่องว่างซ้ำ) */
export function isVatExempt(label: unknown) {
  const value = String(label ?? '').replace(/\s+/g, ' ').trim();
  return INVOICE_VAT_EXEMPT_LABELS.some((exempt) => exempt === value);
}

/** เลขรันสูงสุดต่อเดือน — เดือนหนึ่งออกเกิน 99 ชุดแล้ว (ก.ย. 2026 ถึง 140) จึงรับถึง 3 หลัก */
export const MAX_INVOICE_SEQ = 999;

/**
 * V20260901 — kind + yyyymm + เลขรัน (เติม 0 ให้ครบ 2 หลัก, 100 ขึ้นไปเป็น 3 หลัก: V202609108)
 * ค่ามัดจำตู้ใช้เลข NV ต่อท้าย -D (NV20260901-D)
 */
export function invoiceNumber(kind: string, period: string, seq: number) {
  const run = String(seq).padStart(2, '0');
  return kind === 'D' ? `NV${period}${run}-D` : `${kind}${period}${run}`;
}

/**
 * เลขที่พิมพ์เอง → รูปแบบมาตรฐานของระบบ: 0 นำหน้าเกิน (V202610005) = V20261005 • ไม่ตรงชนิด/เดือน = คืนค่าเดิม
 * (ให้พิมพ์เลขรัน 3 หลักแบบมี 0 นำหน้าได้ โดยไม่เกิดเลขสองแบบของลำดับเดียวกัน)
 */
export function canonicalInvoiceNumber(kind: string, period: string, raw: string) {
  const value = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
  const pattern = kind === 'D' ? `^NV${period}([0-9]{1,6})-D$` : `^${kind}${period}([0-9]{1,6})$`;
  const match = value.match(new RegExp(pattern));
  const seq = match ? Number(match[1]) : 0;
  return seq ? invoiceNumber(kind, period, seq) : value;
}

/** อ่านเลขรันกลับจากเลขที่ใบ — ไม่ตรงรูปแบบของชนิดนั้น = 0 */
export function invoiceSeqOf(kind: string, period: string, number: string) {
  const pattern = kind === 'D' ? `^NV${period}([0-9]{2,6})-D$` : `^${kind}${period}([0-9]{2,6})$`;
  const match = String(number).match(new RegExp(pattern));
  const seq = match ? Number(match[1]) : 0;
  // 0 นำหน้าเกิน (V2026090005) ไม่นับ ต้องเป็นรูปแบบเดียวกับที่ระบบออกเอง
  return seq && invoiceNumber(kind, period, seq) === number ? seq : 0;
}

/**
 * เลขรันถัดไปของเดือนนั้น — **นับรวมกันทั้ง V และ NV ไม่ได้แยกกัน**
 *
 * V เป็นตัวเดินเลข ส่วน NV ยืมเลขชุดเดียวกับ V ที่ออกคู่กัน:
 *   V20260905 + NV20260905   (ชุดนี้มีทั้งสองแบบ)
 *   V20260906                (ชุดนี้ไม่มี Non VAT → ข้าม NV20260906 ไปเลย)
 *   V20260907 + NV20260907
 * เลข NV จึงมีเว้นช่วงได้ แต่เลข V ต้องเรียงต่อกันเสมอ
 *
 * ถ้านับแยกกันแบบเดิม NV จะไหลไปคนละจังหวะกับ V แล้วใบคู่กันจะได้คนละเลข
 * (ของจริงเคยเป็นแบบนั้น: NV20260901 คู่กับ BL คนละใบกับ V20260901)
 *
 * รีเซ็ตเป็น 01 เมื่อขึ้นเดือนใหม่ — period เปลี่ยนจึงไม่เจอแถวเดิม max เป็น null แล้วเริ่ม 1
 */
export async function nextSeq(_kind: string, period: string) {
  // เอาเลขที่ว่างต่ำสุดมาใช้ ไม่ใช่ max+1
  // ใบที่ยกเลิกถูกลบทิ้ง เลขนั้นจึงว่างและต้องหยิบกลับมาใช้ได้ ถ้าใช้ max+1
  // เลขที่ว่างอยู่ตรงกลาง (เช่นยกเลิก 05 ทั้งที่ออกถึง 10 แล้ว) จะไม่มีวันถูกใช้อีก
  const rows = await db.select({ seq: invoices.seq })
    .from(invoices).where(eq(invoices.period, period));
  const used = new Set(rows.map((row) => Number(row.seq)));
  let seq = 1;
  while (used.has(seq)) seq += 1;
  return seq;
}

/** ยอดรวมของใบ — คิดที่เดียวทั้งตอน preview และตอนบันทึก จะได้ไม่มีทางเพี้ยนกัน */
export function invoiceTotals(items: InvoiceItem[], kind: string) {
  const subtotal = money(items.reduce((sum, item) => sum + Number(item.amount || 0), 0));
  // บางหัวข้อในใบ VAT ไม่เข้าฐานภาษี (ค่าแลก DO ที่ออกแทนลูกค้า)
  // จึงคิด VAT จากเฉพาะยอดที่เหลือ ไม่ใช่ subtotal ทั้งก้อน
  const vatBase = money(items.reduce((sum, item) =>
    sum + (isVatExempt(item.label) ? 0 : Number(item.amount || 0)), 0));
  const vat = kind === 'V' ? money(vatBase * VAT_RATE) : 0;
  const total = money(subtotal + vat);
  // หัก ณ ที่จ่ายในใบตัวอย่างเป็น "-" (ไม่หัก) ให้ตั้งเป็น 0 ไว้ก่อน แก้ได้ตอนกรอก
  return { subtotal, vatBase, vat, total, withholding: 0, netTotal: total };
}

/**
 * ทำรายการใบแจ้งหนี้จากใบปิดบัญชี 1 ใบ เลือกเฉพาะ BL ที่ต้องการ
 * รวม costs ตามหัวข้อของประเภทใบ และใช้ค่าแลก DO จากงานขนส่งเป็นข้อมูลสำรอง
 */
type BuildResult =
  | { ok: false; error: ApiResult }
  | { ok: true; items: InvoiceItem[]; settlement: typeof settlements.$inferSelect; bl: string; customer: string };

export async function buildItems(kind: string, settlementId: string, bl: string): Promise<BuildResult> {
  const [settlement] = await db.select().from(settlements).where(eq(settlements.id, settlementId)).limit(1);
  if (!settlement) return { ok: false, error: { ok: false, error: 'settlement_not_found' } };

  let rows: any[] = [];
  try { rows = JSON.parse(settlement.rowsJson || '[]'); } catch { rows = []; }
  const wanted = text(bl).toUpperCase();
  const picked = wanted ? rows.filter((row) => String(row?.bl || '').toUpperCase() === wanted) : rows;
  if (!picked.length) return { ok: false, error: { ok: false, error: 'bl_not_found' } };

  const items: InvoiceItem[] = [];

  const catalog = kind === 'V' ? INVOICE_VAT_ITEMS : INVOICE_NO_VAT_ITEMS;
  for (const item of catalog) {
    let raw = picked.reduce((sum, row) => sum + (Number(row?.costs?.[item.key]) || 0), 0);
    // Prefer settlement amounts; retain transport DO fallback for older settlements.
    if (kind === 'NV' && item.key === 'do_fee' && raw <= 0) {
      const jobs = await db.select({ doFee: transportJobs.doFee, transportDate: transportJobs.transportDate }).from(transportJobs)
        .where(eq(sql`upper(${transportJobs.bl})`, wanted));
      // BL ที่สายเรือใช้ซ้ำ (SEALS) — เอาเฉพาะแถวของวันที่ตรวจปล่อยนี้ ไม่งั้นได้ค่า DO ของสองงานบวกกัน
      const reused = (await reusedBls([wanted])).has(wanted);
      raw = jobs.filter((job) => !reused || job.transportDate === settlement.inspectDate)
        .reduce((sum, job) => sum + (Number(job.doFee) || 0), 0);
    }
    if (raw <= 0) continue;
    const amount = money(kind === 'V' ? raw / INVOICE_DIVISOR : raw);
    items.push({ no: items.length + 1, label: item.label, qty: 0, unitPrice: 0, amount, note: '' });
  }
  const xray = kind === 'V' ? xraySpecial(picked) : 0;
  if (xray > 0) items.push({ no: items.length + 1, label: LABEL_XRAY, qty: 0, unitPrice: 0, amount: money(xray / INVOICE_DIVISOR), note: '' });

  const first = picked[0] || {};
  return {
    ok: true,
    items,
    settlement,
    bl: wanted || String(first.bl || ''),
    customer: String(first.customer || '')
  };
}

/**
 * ประเภทงานของ BL แบบย่อที่พิมพ์ใต้ B/L — MAESOT FREEZONE → MSFZ, TRANSIT → TRNS
 * แถวในใบปิดบัญชีจำ source ไว้ตอนดึงจากงานขนส่ง ใบปิดบัญชีเก่าที่ไม่มี source ให้ไปหาในงานขนส่งแทน
 */
export function jobTypeCode(source: unknown) {
  const value = String(source ?? '').toUpperCase();
  if (value.includes('MAESOT FREEZONE')) return 'MSFZ';
  if (value.includes('TRANSIT')) return 'TRNS';
  return '';
}

/**
 * ประเภทงาน + วันที่ตรวจปล่อย (Transport) ของ BL ในใบแจ้งหนี้
 * ใบที่ไม่ผูกใบปิดบัญชี (ออกเอง) เดิมหยิบแถวแรกของ BL ในชีต — BL ที่สายเรือใช้ซ้ำ (SEALS) จึงได้วันที่ของงานเก่า
 * ตอนนี้ดูเลขที่ใบในชีตก่อน แล้วค่อยใช้แถวล่าสุดที่ไม่เกินวันออกใบ (ดู invoiceOccurrences)
 */
export async function invoiceJobInfo(settlementId: string, bl: string, number = '', issueDate = '') {
  const ref = number || '(preview)';
  const occ = (await invoiceOccurrences([{ number: ref, bl: text(bl), settlementId, issueDate }])).get(ref);
  return { jobType: jobTypeCode(occ?.source), transportDate: occ?.date || '' };
}

/** หน้าออกใบแจ้งหนี้เปิดมา — ส่งค่าตั้งต้นทั้งหมดที่ฟอร์มต้องใช้ */
export async function invoiceConfig(): Promise<ApiResult> {
  const period = ymd().slice(0, 7).replace('-', '');
  // เลขเดียวกันทั้งคู่ — NV ใช้เลขชุดเดียวกับ V ที่ออกพร้อมกัน
  const seq = await nextSeq('V', period);
  return {
    ok: true,
    company: INVOICE_COMPANY,
    customer: INVOICE_CUSTOMER,
    vatRate: VAT_RATE,
    divisor: INVOICE_DIVISOR,
    vatItems: INVOICE_VAT_ITEMS,
    noVatItems: INVOICE_NO_VAT_ITEMS,
    period,
    depositLabel: INVOICE_DEPOSIT_LABEL,
    next: {
      V: invoiceNumber('V', period, seq),
      NV: invoiceNumber('NV', period, seq),
      D: invoiceNumber('D', period, seq)
    }
  };
}

/**
 * รายการ BL ที่ยังไม่ได้ออกใบแจ้งหนี้ — ฝ่ายบัญชีเลือกจากตรงนี้
 * ดึงจากใบปิดบัญชีที่ปิดแล้ว แล้วตัด BL ที่เคยออกใบไปแล้วออก (กันออกซ้ำ)
 */
export async function invoiceSources(body: ApiBody): Promise<ApiResult> {
  const from = validYmd(body.from) ? String(body.from) : '';
  const to = validYmd(body.to) ? String(body.to) : '';

  let query = db.select({
    id: settlements.id, username: settlements.username, name: settlements.name,
    inspectDate: settlements.inspectDate, rowsJson: settlements.rowsJson
  }).from(settlements).$dynamic();

  const clauses = [];
  if (from) clauses.push(sql`${settlements.inspectDate} >= ${from}`);
  if (to) clauses.push(sql`${settlements.inspectDate} <= ${to}`);
  if (clauses.length) query = query.where(and(...clauses));

  const rows = await query.orderBy(asc(settlements.inspectDate), asc(settlements.id)).limit(300);

  const issued = await db.select({
    bl: invoices.bl, kind: invoices.kind, number: invoices.number,
    settlementId: invoices.settlementId, issueDate: invoices.issueDate
  }).from(invoices).where(sql`${invoices.status} <> 'cancelled'`);

  // BL ที่สายเรือใช้เลขซ้ำ (SEALS) — "ออกใบแล้ว" ต้องดูเป็นรายงาน (BL + วันที่ตรวจปล่อย)
  // เดิมดูแค่ BL: ออกใบให้ KBLC-015 วันที่ 30/09 แล้ว KBLC-015 วันที่ 06/10 ก็หายจากหน้านี้ไปด้วย
  const sourceBls: string[] = [];
  for (const settlement of rows) {
    try { for (const r of JSON.parse(settlement.rowsJson || '[]')) if (r?.bl) sourceBls.push(String(r.bl)); } catch { /* ข้าม */ }
  }
  const reused = await reusedBls([...sourceBls, ...issued.map((row) => row.bl)]);
  const occurrences = await invoiceOccurrences(issued.filter((row) => reused.has(blKey(row.bl))));

  const issuedMap = new Map<string, { V?: string; NV?: string; D?: string }>();
  for (const row of issued) {
    const key = jobKey(row.bl, occurrences.get(row.number)?.date || '', reused);
    const entry = issuedMap.get(key) || {};
    entry[row.kind as 'V' | 'NV' | 'D'] = row.number;
    issuedMap.set(key, entry);
  }
  // งานของ BL ใช้ซ้ำที่ออกใบไปแล้วตั้งแต่สมัยออกในชีต (คอลัมน์เลขที่ใบแจ้งหนี้ในชีตงานขนส่ง)
  // เช่น YHLC-015 วันที่ 31/08 = V202608136 ไม่มีในระบบ แต่ห้ามโผล่เป็นงานที่ต้องออกใบใหม่
  if (reused.size) {
    const sheetIssued = await db.select({ bl: transportJobs.bl, transportDate: transportJobs.transportDate, invoiceNo: transportJobs.invoiceNo })
      .from(transportJobs)
      .where(and(inArray(sql`upper(${transportJobs.bl})`, [...reused]), sql`trim(${transportJobs.invoiceNo}) <> ''`));
    for (const row of sheetIssued) {
      const key = jobKey(row.bl, row.transportDate, reused);
      if (!issuedMap.has(key)) issuedMap.set(key, { V: row.invoiceNo.trim() });
    }
  }

  const out: any[] = [];
  for (const settlement of rows) {
    let parsed: any[] = [];
    try { parsed = JSON.parse(settlement.rowsJson || '[]'); } catch { parsed = []; }
    // 1 BL อาจกระจายหลายแถว (หลายตู้) — ยุบให้เหลือรายการเดียวต่อ BL
    const byBl = new Map<string, any>();
    for (const row of parsed) {
      const key = String(row?.bl || '').toUpperCase();
      if (!key) continue;
      const group = byBl.get(key) || {
        bl: String(row.bl), customer: String(row.customer || ''), port: String(row.port || ''),
        containers: 0, vatBase: 0, costs: {}, jobType: ''
      };
      group.containers += Number(row?.containers) || 0;
      // lift_off ไม่อยู่ในรายการตั้งต้นของใบ — ใช้เป็นยอดสำรองของงานตั้งแต่ ธ.ค. 69 (applyTableCosts)
      for (const item of [...INVOICE_VAT_ITEMS, ...INVOICE_NO_VAT_ITEMS, { key: 'lift_off' }]) {
        group.costs[item.key] = (group.costs[item.key] || 0) + (Number(row?.costs?.[item.key]) || 0);
      }
      for (const item of INVOICE_VAT_ITEMS) group.vatBase += Number(row?.costs?.[item.key]) || 0;
      // ค่า X-Ray (ค่าพิเศษในใบปิดบัญชี) → บรรทัด ADV - ค่า X-Ray ในใบ V
      const xray = xraySpecial([row]);
      group.costs.xray = (group.costs.xray || 0) + xray;
      group.vatBase += xray;
      if (!group.customer && row?.customer) group.customer = String(row.customer);
      if (!group.jobType) group.jobType = jobTypeCode(row?.source);
      byBl.set(key, group);
    }
    for (const group of byBl.values()) {
      // ออกใบไปแล้วไม่ต้องโชว์ในหน้าออกใบใหม่อีก
      // ยกเลิกใบ = ลบแถวทิ้ง (ดู decideInvoice) BL นั้นจึงกลับมาโผล่เองอัตโนมัติ
      const key = jobKey(group.bl, settlement.inspectDate, reused);
      if (issuedMap.has(key)) continue;
      out.push({
        settlementId: settlement.id,
        username: settlement.username,
        name: settlement.name,
        inspectDate: settlement.inspectDate,
        bl: group.bl,
        customer: group.customer,
        port: group.port,
        jobType: group.jobType,
        containers: group.containers,
        costs: group.costs,
        vatBase: money(group.vatBase),
        vatAmount: money(group.vatBase / INVOICE_DIVISOR),
        issued: issuedMap.get(key) || {}
      });
    }
  }

  const bls = [...new Set(out.map(row => String(row.bl).toUpperCase()))];
  const jobs = bls.length ? await db.select({
    bl: transportJobs.bl, doFee: transportJobs.doFee, sourceName: transportJobs.sourceName, transportDate: transportJobs.transportDate
  }).from(transportJobs).where(inArray(sql`upper(${transportJobs.bl})`, bls)) : [];
  const doFees = new Map<string, number>();
  const jobTypes = new Map<string, string>();
  for (const job of jobs) {
    const key = String(job.bl).toUpperCase();
    if (!jobTypes.get(key)) jobTypes.set(key, jobTypeCode(job.sourceName));
    // ค่า DO สำรองจากชีต — BL ที่ใช้ซ้ำนับเฉพาะแถวของวันที่ตรวจปล่อยนั้น
    const feeKey = jobKey(job.bl, job.transportDate, reused);
    doFees.set(feeKey, (doFees.get(feeKey) || 0) + (Number(job.doFee) || 0));
  }
  for (const row of out) {
    if (!row.jobType) row.jobType = jobTypes.get(String(row.bl).toUpperCase()) || '';
    row.invoiceItems = {};
    for (const kind of ['V', 'NV']) {
      const catalog = kind === 'V' ? INVOICE_VAT_ITEMS : INVOICE_NO_VAT_ITEMS;
      row.invoiceItems[kind] = catalog.map(item => {
        let raw = row.costs[item.key] || 0;
        if (kind === 'NV' && item.key === 'do_fee' && raw <= 0) raw = doFees.get(jobKey(row.bl, row.inspectDate, reused)) || 0;
        return { label: item.label, code: item.code, selected: raw > 0,
          amount: money(kind === 'V' ? raw / INVOICE_DIVISOR : raw) };
      });
      if (kind === 'V' && row.costs.xray > 0) {
        row.invoiceItems.V.push({ label: LABEL_XRAY, code: 'Xr', selected: true, amount: money(row.costs.xray / INVOICE_DIVISOR) });
      }
    }
  }
  // งานที่ตรวจปล่อยตั้งแต่ ธ.ค. 69: ยอดตั้งต้นจากตารางขนส่ง (ว่าง = ใบปิดบัญชี) — ดู invoice-transport.ts
  await applyTableCosts(out);
  for (const row of out) delete row.costs;
  return { ok: true, rows: out };
}

/** ดูรายการที่จะขึ้นใบก่อนบันทึกจริง — ให้ฝ่ายบัญชีตรวจยอดก่อนกินเลขรัน */
export async function invoicePreview(body: ApiBody): Promise<ApiResult> {
  const kind = text(body.kind) === 'NV' ? 'NV' : 'V';
  const built = await buildItems(kind, text(body.settlementId, 60), text(body.bl, 120));
  if (!built.ok) return built.error;
  const totals = invoiceTotals(built.items, kind);
  return { ok: true, kind, bl: built.bl, customer: built.customer, items: built.items, catalog: kind === 'V' ? INVOICE_VAT_ITEMS : INVOICE_NO_VAT_ITEMS, ...totals };
}

/**
 * เลขใบแจ้งหนี้ที่ฝ่ายบัญชีกรอกเอง (ใบที่สร้างเอง) — ต้องเป็นรูปแบบของระบบ ไม่ซ้ำ และเลขรันไม่ชนกับ BL อื่น
 * รูปแบบ: V/NV + yyyymm ของวันที่ออกใบ + เลขรัน 2 หลักขึ้นไป (V20261015 / NV20261015)
 * V กับ NV ใช้เลขรันชุดเดียวกัน (คู่ของ BL เดียวกัน) — เลขรันที่ BL อื่นใช้ไปแล้วจึงใช้ไม่ได้
 */
type Db = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];
async function checkManualNumber(q: Db, rawNumber: unknown, kind: string, issueDate: string, bl: string):
  Promise<{ error: ApiResult } | { number: string; period: string; seq: number }> {
  const period = issueDate.slice(0, 7).replace('-', '');
  const number = canonicalInvoiceNumber(kind, period, text(rawNumber, 40));
  const seq = invoiceSeqOf(kind, period, number);
  if (!seq) {
    return { error: { ok: false, error: 'invoice_number_format', detail: `ต้องเป็น ${kind}${period} + เลขรัน 2–3 หลัก ตามเดือนของวันที่ออกใบ (เช่น ${invoiceNumber(kind, period, 15)} หรือ ${invoiceNumber(kind, period, 115)})` } };
  }
  if (seq > MAX_INVOICE_SEQ) return { error: { ok: false, error: 'invoice_number_format', detail: `เลขรันต้องไม่เกิน ${MAX_INVOICE_SEQ}` } };
  const [same] = await q.select({ number: invoices.number }).from(invoices).where(eq(invoices.number, number)).limit(1);
  if (same) return { error: { ok: false, error: 'invoice_number_exists', detail: `เลข ${number} มีอยู่แล้ว` } };
  const owners = await q.select({ number: invoices.number, bl: invoices.bl }).from(invoices)
    .where(and(eq(invoices.period, period), eq(invoices.seq, seq), sql`${invoices.status} <> 'cancelled'`));
  const wanted = bl.toUpperCase();
  const other = owners.find((row) => !wanted || row.bl.toUpperCase() !== wanted);
  if (other) {
    return { error: { ok: false, error: 'seq_used_by_other_bl', detail: `เลขรัน ${String(seq).padStart(2, '0')} ใช้กับ ${other.number}${other.bl ? ` (B/L ${other.bl})` : ''} แล้ว` } };
  }
  return { number, period, seq };
}

/** ตรวจเลขที่กรอกเองก่อนบันทึก (หน้าเว็บเรียกตอนพิมพ์) */
export async function checkInvoiceNumber(body: ApiBody): Promise<ApiResult> {
  const kind = text(body.kind) === 'NV' ? 'NV' : 'V';
  const issueDate = validYmd(body.issueDate) ? String(body.issueDate) : ymd();
  const r = await checkManualNumber(db, body.number, kind, issueDate, text(body.bl, 120));
  return 'error' in r ? r.error : { ok: true, number: r.number };
}

/**
 * บันทึกใบแจ้งหนี้ — เลขรันถูกจองในทรานแซกชันเดียวกับการ insert
 * ถ้าแยกกันแล้วมีคนกดพร้อมกัน 2 คน จะได้เลขเดียวกันทั้งคู่ (primary key จะกันไว้อีกชั้น)
 */
export async function saveInvoice(body: ApiBody, actor: { username: string; name: string }): Promise<ApiResult> {
  const kind = text(body.kind) === 'NV' ? 'NV' : 'V';
  const issueDate = validYmd(body.issueDate) ? String(body.issueDate) : ymd();
  const period = issueDate.slice(0, 7).replace('-', '');

  let items: InvoiceItem[] = Array.isArray(body.items) ? body.items.map((item: any, index: number) => ({
    no: index + 1,
    label: text(item?.label, 200),
    qty: Number(item?.qty) || 0,
    unitPrice: money(item?.unitPrice),
    amount: money(item?.amount),
    note: text(item?.note, 200)
  })).filter((item: InvoiceItem) => item.label || item.amount) : [];

  // ไม่ได้ส่งรายการมา = ให้ระบบสร้างจากใบปิดบัญชีให้ (ทางลัดของหน้าเว็บ)
  if (!Array.isArray(body.items)) {
    const built = await buildItems(kind, text(body.settlementId, 60), text(body.bl, 120));
    if (!built.ok) return built.error;
    items = built.items;
  }
  if (!items.length) return { ok: false, error: 'no_items' };
  // ใบที่ฝ่ายบัญชีสร้างเอง (ไม่อิงใบปิดบัญชี) พิมพ์รายการเองทั้งหมด — ตรวจให้ครบก่อนกินเลขรัน
  if (items.length > 100) return { ok: false, error: 'too_many_items' };
  const badItem = items.find((item) => !item.label || item.amount < 0 || item.amount > 1e9 || item.qty < 0);
  if (badItem) return { ok: false, error: 'bad_item', label: badItem.label };

  const totals = invoiceTotals(items, kind);
  const now = nowIso();

  const manual = text(body.number, 40);
  const saved = await db.transaction(async (tx) => {
    let seq: number, number: string;
    if (manual) {
      // เลขที่กรอกเอง — ตรวจซ้ำอีกรอบในทรานแซกชันเดียวกับ insert (กันสองคนกดพร้อมกัน)
      const checked = await checkManualNumber(tx, manual, kind, issueDate, text(body.bl, 120));
      if ('error' in checked) return checked.error;
      seq = checked.seq; number = checked.number;
    } else {
      // นับรวมทั้ง V และ NV และหยิบเลขว่างต่ำสุด — ดู nextSeq ว่าทำไม
      const taken = await tx.select({ seq: invoices.seq })
        .from(invoices).where(eq(invoices.period, period));
      const usedSeq = new Set(taken.map((r) => Number(r.seq)));
      seq = 1;
      while (usedSeq.has(seq)) seq += 1;
      if (seq > MAX_INVOICE_SEQ) throw new Error('seq_overflow');
      number = invoiceNumber(kind, period, seq);
    }

    await tx.insert(invoices).values({
      number, kind, period, seq, issueDate,
      customerName: text(body.customerName, 300) || INVOICE_CUSTOMER.name,
      customerAddress: text(body.customerAddress, 500) || INVOICE_CUSTOMER.address,
      customerTaxId: text(body.customerTaxId, 40) || INVOICE_CUSTOMER.taxId,
      bl: text(body.bl, 120),
      itemsJson: JSON.stringify(items),
      subtotal: totals.subtotal, vat: totals.vat, total: totals.total,
      withholding: totals.withholding, netTotal: totals.netTotal,
      note: text(body.note, 500),
      preparedBy: text(body.preparedBy, 120) || actor.name,
      settlementId: text(body.settlementId, 60),
      createdBy: actor.username, createdAt: now, updatedAt: now
    });
    return number;
  }).catch((error) => {
    // ชนกันจริง ๆ ตอน insert (primary key) = มีคนออกเลขนี้ไปก่อนเสี้ยววินาที
    if (String(error).includes('invoices_pkey')) return { ok: false, error: 'invoice_number_exists', detail: 'เลขนี้เพิ่งถูกใช้ไป' } as ApiResult;
    throw error;
  });
  if (typeof saved !== 'string') return saved;

  const transportTable = await invoicesToTransport([{ bl: text(body.bl, 120), settlementId: text(body.settlementId, 60) }], actor.username);
  return { ok: true, number: saved, ...totals, transportTable };
}

/** รายการใบแจ้งหนี้ — employee-account เห็นเฉพาะของตัวเอง, manager-account เห็นทั้งหมด */
export async function listInvoices(body: ApiBody, actor: { username: string; role: string }): Promise<ApiResult> {
  /**
   * ทุกคนในฝ่ายบัญชีเห็นใบครบทุกใบ ไม่ใช่เฉพาะที่ตัวเองออก
   * เดิมกรองด้วย createdBy ทำให้ employee-account เห็นไม่ครบ เช่น sai เห็น 30 ใบ
   * ขณะที่ admin เห็น 43 ใบ ทั้งที่ควรเห็นชุดเดียวกัน เพราะทำงานกับเอกสารชุดเดียวกัน
   *
   * ยกเลิกใบได้ทุกคนในฝ่ายบัญชี รวม employee-account — ทีมเดียวกันแก้งานกันเองได้
   * (ยังมีด่านฝั่งเซิร์ฟเวอร์: decideInvoice ห้ามยกเลิกใบที่รับชำระแล้ว)
   */
  const canApprove = ACCOUNT_ROLES.includes(actor.role);
  const clauses = [];
  if (validYmd(body.from)) clauses.push(sql`${invoices.issueDate} >= ${String(body.from)}`);
  if (validYmd(body.to)) clauses.push(sql`${invoices.issueDate} <= ${String(body.to)}`);

  const rows = await db.select().from(invoices)
    .where(clauses.length ? and(...clauses) : undefined)
    // เลขรันเรียงแบบตัวเลข (เรียงเป็นข้อความ V202610100 จะไปอยู่ก่อน V20261099) — V ก่อน NV ของเลขเดียวกัน
    .orderBy(desc(invoices.issueDate), desc(invoices.seq), desc(invoices.number))
    .limit(500);

  // สถานะส่งค่าพิเศษให้ฝ่ายขาย KOLA ของแต่ละ BL (ดู kola-specials.ts)
  const kola = await kolaSpecialStates(rows.map((row) => row.bl));
  // ใบหัก ณ ที่จ่ายกระทำการแทนที่กรอกตอนออกใบ
  const wht = await whtByInvoice(rows.map((row) => row.number));
  return {
    ok: true,
    canApprove,
    rows: rows.map((row) => ({
      ...row,
      kolaSpc: kola.get(kolaBlKey(row.bl)) || null,
      wht: wht.get(row.number) || [],
      items: (() => { try { return JSON.parse(row.itemsJson); } catch { return []; } })()
    }))
  };
}

/** อนุมัติ/ยกเลิกใบ — เฉพาะ manager-account (employee-account ออกใบได้แต่อนุมัติเองไม่ได้) */
export async function decideInvoice(body: ApiBody, actor: { username: string }): Promise<ApiResult> {
  const number = text(body.number, 40);
  const decision = text(body.decision, 20);
  if (!number) return { ok: false, error: 'bad_request' };
  if (decision !== 'approved' && decision !== 'cancelled' && decision !== 'draft') {
    return { ok: false, error: 'bad_decision' };
  }

  const [existing] = await db.select().from(invoices).where(eq(invoices.number, number)).limit(1);
  if (!existing) return { ok: false, error: 'invoice_not_found' };

  /**
   * ยกเลิก = ลบทิ้งจริง เพื่อคืนเลขให้ใช้ซ้ำได้
   *
   * ถ้าเก็บแถวไว้แล้วติดสถานะ cancelled เลขนั้นจะถูกจองตลอดไป เพราะ nextSeq
   * หยิบเลขว่างต่ำสุดของเดือน ลบทิ้งแล้วเลขนั้นจึงว่างและถูกหยิบกลับมาใช้ได้
   * ไม่ว่าจะเป็นเลขล่าสุดหรือเลขที่อยู่ตรงกลาง
   *
   * ใบที่ส่ง KOLA หรือรับชำระไปแล้วห้ามลบ เพราะเป็นเอกสารที่ออกไปข้างนอกแล้ว
   * และมียอดผูกอยู่ในลูกหนี้ ต้องออกใบลดหนี้แทน ไม่ใช่ลบให้หายไปเฉย ๆ
   */
  if (decision === 'cancelled') {
    if (existing.sentToKola) return { ok: false, error: 'already_sent_to_kola', number };
    if (Number(existing.paidAmount) > 0) return { ok: false, error: 'already_paid', number };
    await db.delete(invoices).where(eq(invoices.number, number));
    return { ok: true, number, status: 'cancelled', deleted: true };
  }

  const now = nowIso();
  await db.update(invoices).set({
    status: decision,
    approvedBy: decision === 'draft' ? '' : actor.username,
    approvedAt: decision === 'draft' ? '' : now,
    updatedAt: now
  }).where(eq(invoices.number, number));

  return { ok: true, number, status: decision };
}

/**
 * ออกใบแจ้งหนี้หลายใบรวดเดียว — 1 BL ที่เลือก = 1 ใบ
 *
 * จองเลขรันทั้งชุดในทรานแซกชันเดียว ไม่ใช่วนเรียก saveInvoice ทีละใบ
 * เพราะถ้าแยกกันแล้วล้มกลางทาง จะได้ใบครึ่ง ๆ กลาง ๆ และเลขรันขาดช่วง
 * ตรวจครบทุกใบก่อน ถ้ามีใบไหนสร้างรายการไม่ได้จะไม่บันทึกอะไรเลย
 */
export async function saveInvoiceBatch(body: ApiBody, actor: { username: string; name: string }): Promise<ApiResult> {
  const kind = text(body.kind) === 'NV' ? 'NV' : 'V';
  const issueDate = validYmd(body.issueDate) ? String(body.issueDate) : ymd();
  const period = issueDate.slice(0, 7).replace('-', '');

  const targets = Array.isArray(body.targets) ? body.targets.slice(0, 50) : [];
  if (!targets.length) return { ok: false, error: 'no_targets' };

  // เตรียมรายการของทุกใบก่อน — ใบไหนไม่มีรายการให้ข้าม แล้วรายงานกลับไปว่าข้ามเพราะอะไร
  const prepared: { bl: string; customer: string; settlementId: string; items: InvoiceItem[] }[] = [];
  const skipped: { bl: string; reason: string }[] = [];

  for (const target of targets) {
    const settlementId = text(target?.settlementId, 60);
    const bl = text(target?.bl, 120);
    const built = await buildItems(kind, settlementId, bl);
    if (!built.ok) {
      skipped.push({ bl, reason: String(built.error.error || 'error') });
      continue;
    }
    if (Array.isArray(target?.items)) {
      built.items = target.items.map((item: any, index: number) => ({
        no: index + 1, label: text(item?.label, 200), qty: Number(item?.qty) || 0,
        unitPrice: money(item?.unitPrice), amount: money(item?.amount), note: text(item?.note, 200)
      })).filter((item: InvoiceItem) => item.label || item.amount);
    }
    if (!built.items.length) {
      // ฝั่ง NV เจอบ่อย เพราะ BL นั้นยังไม่มีค่าแลก DO ในชีตงานขนส่ง
      skipped.push({ bl, reason: 'no_items' });
      continue;
    }
    prepared.push({ bl: built.bl, customer: built.customer, settlementId, items: built.items });
  }

  if (!prepared.length) return { ok: false, error: 'no_items', skipped };

  const now = nowIso();
  const created = await db.transaction(async (tx) => {
    const taken = await tx.select({ seq: invoices.seq })
      .from(invoices).where(eq(invoices.period, period));
    const usedSeq = new Set(taken.map((r) => Number(r.seq)));
    let seq = 0;
    const out: ApiResult[] = [];

    for (const entry of prepared) {
      // ข้ามเลขที่ยังมีใบอยู่ หยิบเฉพาะช่องว่าง
      do { seq += 1; } while (usedSeq.has(seq));
      usedSeq.add(seq);
      if (seq > MAX_INVOICE_SEQ) throw new Error('seq_overflow');
      const number = invoiceNumber(kind, period, seq);
      const totals = invoiceTotals(entry.items, kind);
      await tx.insert(invoices).values({
        number, kind, period, seq, issueDate,
        customerName: INVOICE_CUSTOMER.name,
        customerAddress: INVOICE_CUSTOMER.address,
        customerTaxId: INVOICE_CUSTOMER.taxId,
        bl: entry.bl,
        itemsJson: JSON.stringify(entry.items),
        subtotal: totals.subtotal, vat: totals.vat, total: totals.total,
        withholding: totals.withholding, netTotal: totals.netTotal,
        note: '', preparedBy: actor.name,
        settlementId: entry.settlementId,
        createdBy: actor.username, createdAt: now, updatedAt: now
      });
      out.push({ number, bl: entry.bl, customer: entry.customer, ...totals });
    }
    return out;
  });

  const transportTable = await invoicesToTransport(prepared, actor.username);
  return { ok: true, created, skipped, count: created.length, transportTable };
}

/**
 * แก้ใบแจ้งหนี้ที่ออกไปแล้ว — เลขที่/ชนิด/เดือน เปลี่ยนไม่ได้ แก้ได้แต่เนื้อใบ
 * เลขใบเป็น primary key และผูกกับลำดับที่ออกไปแล้ว ถ้าให้แก้จะเกิดเลขซ้ำหรือเลขขาดช่วง
 * ใบที่ยกเลิกแล้วต้องกดคืนเป็นร่างก่อน (decideInvoice → draft)
 */
export async function updateInvoice(body: ApiBody, actor: { username: string; name: string }): Promise<ApiResult> {
  const number = text(body.number, 40);
  if (!number) return { ok: false, error: 'bad_request' };

  const [existing] = await db.select().from(invoices).where(eq(invoices.number, number)).limit(1);
  if (!existing) return { ok: false, error: 'invoice_not_found' };
  if (existing.status === 'cancelled') return { ok: false, error: 'invoice_cancelled' };

  const items: InvoiceItem[] = [];
  const input = Array.isArray(body.items) ? body.items : [];
  if (!input.length || input.length > 100) return { ok: false, error: 'no_items' };
  for (const row of input) {
    const label = text(row?.label, 200);
    const amount = Number(row?.amount);
    if (!label || !Number.isFinite(amount) || amount < 0 || amount > 1e9) {
      return { ok: false, error: 'bad_item', label };
    }
    // จำนวน/ราคาต่อหน่วยเดิมเก็บไว้ (ใบที่สร้างเองมีกรอกไว้) — ไม่ส่งมา = 0 เหมือนเดิม
    items.push({
      no: items.length + 1, label, qty: Math.max(0, Number(row?.qty) || 0), unitPrice: Math.max(0, money(row?.unitPrice)),
      amount: money(amount), note: text(row?.note, 200)
    });
  }

  const totals = invoiceTotals(items, existing.kind);
  const now = nowIso();
  await db.update(invoices).set({
    issueDate: validYmd(body.issueDate) ? String(body.issueDate) : existing.issueDate,
    itemsJson: JSON.stringify(items),
    subtotal: totals.subtotal, vat: totals.vat, total: totals.total,
    withholding: totals.withholding, netTotal: totals.netTotal,
    note: text(body.note, 500) || existing.note,
    preparedBy: actor.name,
    updatedAt: now
  }).where(eq(invoices.number, number));

  const transportTable = existing.kind === 'D' ? null
    : await invoicesToTransport([{ bl: existing.bl, settlementId: existing.settlementId }], actor.username);
  return { ok: true, number, kind: existing.kind, items, ...totals, transportTable };
}

/** ดึงใบเดิมมาเปิดแก้ */
export async function getInvoice(body: ApiBody): Promise<ApiResult> {
  const number = text(body.number, 40);
  if (!number) return { ok: false, error: 'bad_request' };
  const [row] = await db.select().from(invoices).where(eq(invoices.number, number)).limit(1);
  if (!row) return { ok: false, error: 'invoice_not_found' };
  let items: InvoiceItem[] = [];
  try { items = JSON.parse(row.itemsJson || '[]'); } catch { items = []; }
  const job = await invoiceJobInfo(row.settlementId, row.bl, row.number, row.issueDate);
  return { ok: true, invoice: { ...row, items, ...job } };
}
