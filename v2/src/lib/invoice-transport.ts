import { and, eq, gte, inArray, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { invoices, settlements, transportRecords } from '@/db/schema';
import { INVOICE_DIVISOR, INVOICE_NO_VAT_ITEMS, INVOICE_VAT_ITEMS, VAT_RATE } from './constants';
import { fetchKolaDoPay, type DoPay } from './kola-do-pay';
import { blKeyOf } from './transport-clean';
import { SYSTEM_FROM } from './transport-table';
import { nowIso, round2, safeJson } from './utils';

/**
 * ใบแจ้งหนี้ ADV ↔ ตารางขนส่งของระบบ (งานตั้งแต่ ธ.ค. 69 = SYSTEM_FROM) — ผู้ใช้กำหนด 2 ธ.ค. 69
 *
 * 1) ยอดตั้งต้นในหน้าออกใบ (invoiceSources) ดึงจากตารางขนส่ง · ช่องที่ตารางยังว่าง ใช้ใบปิดบัญชีชิปปิ้งแบบเดิม
 *      V : LIFT ON / EXTRA MOVEMENT / STORAGE / RELOCATION / LIFT OFF = ยอดในตาราง ÷ 1.04 · พรบ. = ยอดในตาราง ÷ 1.07
 *      NV: ค่าแลก DO / ค่าแลก DO ล่าช้า / DEM / DETENTION / ค่าอื่นๆ = ยอดที่ตั้งเบิกแล้วใน ERP KOLA (เหมือนคอลัมน์ในตาราง)
 *          ค่าซ่อมตู้ / ORDER FORM = ยอดในตาราง
 *    ฐานยอดในตาราง = ฐานเดียวกับชีตงานขนส่งเดิม: LIFT ON 1,040 → ใบ V 1,000 · ค่าพรบ 401.25 → ใบ V 375
 * 1.1) ช่อง "ค่าบริการ พรบ." ในหน้าออกใบ (ขึ้นเมื่อติ๊ก ADV - ค่าพรบ.) — ลงคอลัมน์ ค่าบริการ พรบ. ของตารางอย่างเดียว ไม่อยู่ในใบแจ้งหนี้
 * 2) บันทึก/แก้ใบแล้ว → เขียนยอดในใบ (V + NV ของงานนั้นรวมกัน) กลับลงตาราง (คูณกลับเป็นฐานของตาราง)
 *    ยกเว้น DO / DEM / Detention / ค่าซ่อมตู้ — มาจาก ERP KOLA ไม่เขียนทับ
 *    หัวข้อที่ไม่มีคอลัมน์ในตาราง (X-RAY …) ไม่เขียน · RELOCATION เขียนเมื่อมีในใบ (ไม่มีในใบ = ไม่แตะ ยอดที่ ADMIN กรอกไว้ไม่หาย)
 */

type Rec = typeof transportRecords.$inferSelect;
export type SourceItem = { label: string; code: string; selected: boolean; amount: number; src?: 'table' | 'kola' | 'settlement' };
type WriteCol = 'liftOn' | 'liftOff' | 'extraMovement' | 'storage' | 'relocation' | 'orderForm' | 'prb' | 'prbService' | 'overtime' | 'sealFee';

export const LABEL_LIFT_OFF = 'ADV - ค่า LIFT OFF';
export const LABEL_DO_LATE = 'ADV - ค่าแลก DO ล่าช้า';
export const LABEL_DEM = 'ADV - ค่า DEM';
export const LABEL_DETENTION = 'ADV - ค่า DETENTION';
export const LABEL_REPAIR = 'ADV - ค่าซ่อมตู้';
export const LABEL_XRAY = 'ADV - ค่า X-Ray';
export const LABEL_RELOCATION = 'ADV - ค่า RELOCATION';

/**
 * ค่า X-Ray จากค่าพิเศษในใบปิดบัญชี (เช่น "ค่า X-Ray ตู้" 1,560 — งาน TRANSIT เข้าท่า KERRY) → ใบ ADV (V) ÷ 1.04 = 1,500
 * เดิมฝ่ายบัญชีพิมพ์บรรทัดนี้เอง (ผู้ใช้สั่งให้ใส่ให้เอง 14 ธ.ค. 69)
 */
export function xraySpecial(rows: any[]) {
  let sum = 0;
  for (const row of rows) {
    for (const sp of Array.isArray(row?.specials) ? row.specials : []) {
      if (/X\s*-?\s*RAY/i.test(String(sp?.label || ''))) sum += Math.max(0, Number(sp?.amount) || 0);
    }
  }
  return money(sum);
}

const PRB_FACTOR = 1 + VAT_RATE;
const money = (n: unknown) => round2(Number(n) || 0);
const kolaKey = (bl: unknown) => String(bl ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const dayDiff = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 864e5;

/** แถวตารางขนส่งของงาน: วันเดียวกับวันตรวจปล่อยของใบปิดบัญชีก่อน ไม่มีใช้แถวที่ใกล้ที่สุดภายใน 30 วัน */
export function pickRecord(recs: Rec[], blKey: string, date: string): Rec | null {
  const mine = recs.filter((r) => r.blKey === blKey);
  const same = mine.find((r) => r.transportDate === date);
  if (same) return same;
  const near = mine.filter((r) => dayDiff(r.transportDate, date) <= 30)
    .sort((a, b) => dayDiff(a.transportDate, date) - dayDiff(b.transportDate, date));
  return near[0] || null;
}

async function recordsFor(keys: string[]) {
  return keys.length ? db.select().from(transportRecords)
    .where(and(inArray(transportRecords.blKey, keys), gte(transportRecords.transportDate, SYSTEM_FROM))) : [];
}

/** หัวข้อในใบ → คอลัมน์ในตาราง · null = ไม่เขียน (DO/DEM/Detention/ซ่อมตู้ มาจาก KOLA · หัวข้อที่ไม่มีคอลัมน์) */
export function writeColumn(label: string): WriteCol | null {
  const t = String(label || '').toUpperCase();
  if (/\bDO\b|\bDEM|DETENTION|ซ่อม|REPAIR|มัดจำ/.test(t)) return null;
  if (/LIFT\s*ON/.test(t)) return 'liftOn';
  if (/LIFT\s*OFF/.test(t)) return 'liftOff';
  if (/EXTRA\s*MOVE/.test(t)) return 'extraMovement';
  if (/STORAGE/.test(t)) return 'storage';
  if (/RE\s*-?\s*LOCAT/.test(t)) return 'relocation';
  if (/ORDER\s*FORM/.test(t)) return 'orderForm';
  if (/ค่าบริการ\s*พ\.?\s*ร\.?\s*บ/.test(t)) return 'prbService';
  if (/พ\.?\s*ร\.?\s*บ/.test(t)) return 'prb';
  if (/ล่วงเวลา|OVERTIME/.test(t)) return 'overtime';
  if (/ตะกั่ว|\bSEAL\b/.test(t)) return 'sealFee';
  return null;
}
/** คอลัมน์ที่ใบ ADV มีช่องให้เสมอ — ไม่มีในใบ = 0 (ตารางตรงกับใบ) · ที่เหลือเขียนเฉพาะเมื่อมีในใบ */
const ALWAYS: WriteCol[] = ['liftOn', 'liftOff', 'extraMovement', 'storage', 'orderForm', 'prb'];

/** ยอดในใบ → ฐานของตาราง: V คูณ 1.04 (พรบ. คูณ 1.07) · NV ใช้ตามใบ */
export function tableAmount(kind: string, col: WriteCol, amount: number) {
  if (kind !== 'V') return money(amount);
  return money(amount * (col === 'prb' || col === 'prbService' ? PRB_FACTOR : INVOICE_DIVISOR));
}

/** รวมยอดของใบทั้งหมดของงาน → ค่าที่จะเขียนลงตาราง */
export function invoiceTableValues(docs: { kind: string; items: { label?: string; amount?: number }[] }[]) {
  const out: Partial<Record<WriteCol, number>> = {};
  for (const c of ALWAYS) out[c] = 0;
  for (const doc of docs) {
    for (const item of doc.items || []) {
      const col = writeColumn(String(item?.label || ''));
      const amount = Number(item?.amount) || 0;
      if (!col || !(amount > 0)) continue;
      out[col] = money((out[col] || 0) + tableAmount(doc.kind, col, amount));
    }
  }
  return out;
}

/**
 * รายการตั้งต้นของใบ V / NV ของงานหนึ่ง จากตารางขนส่ง (+ ใบปิดบัญชีเมื่อตารางว่าง)
 *   settle = ยอดรวมตามคีย์ costs ของใบปิดบัญชี (รวม 4% แล้ว)
 */
export function tableInvoiceItems(rec: Rec | null, kola: DoPay | null, settle: Record<string, number>) {
  const fromTable = (tableVal: number, factor: number, settleKey: string): { amount: number; src: SourceItem['src'] } => {
    if (tableVal > 0) return { amount: money(tableVal / factor), src: 'table' };
    const s = Number(settle[settleKey]) || 0;
    return { amount: s > 0 ? money(s / INVOICE_DIVISOR) : 0, src: s > 0 ? 'settlement' : undefined };
  };
  const item = (label: string, code: string, v: { amount: number; src: SourceItem['src'] }): SourceItem =>
    ({ label, code, selected: v.amount > 0, amount: v.amount, ...(v.src ? { src: v.src } : {}) });

  const V: SourceItem[] = INVOICE_VAT_ITEMS.map((c) => {
    if (c.key === 'lift_on') return item(c.label, c.code, fromTable(rec?.liftOn || 0, INVOICE_DIVISOR, 'lift_on'));
    if (c.key === 'extra_movement') return item(c.label, c.code, fromTable(rec?.extraMovement || 0, INVOICE_DIVISOR, 'extra_movement'));
    if (c.key === 'storage') return item(c.label, c.code, fromTable(rec?.storage || 0, INVOICE_DIVISOR, 'storage'));
    if (c.key === 'insurance') return item(c.label, c.code, fromTable(rec?.prb || 0, PRB_FACTOR, 'insurance'));
    const s = Number(settle[c.key]) || 0;   // ค่าแลก DO (VAT/NON VAT) ในใบ V — ตามเดิม
    return item(c.label, c.code, { amount: money(s / INVOICE_DIVISOR), src: s > 0 ? 'settlement' : undefined });
  });
  const relocation = money(rec?.relocation);   // ใบปิดบัญชีไม่มีช่องนี้ — ใช้ยอดในตารางอย่างเดียว
  if (relocation > 0) V.push(item(LABEL_RELOCATION, 'Rl', { amount: money(relocation / INVOICE_DIVISOR), src: 'table' }));
  const liftOff = fromTable(rec?.liftOff || 0, INVOICE_DIVISOR, 'lift_off');
  if (liftOff.amount > 0) V.push(item(LABEL_LIFT_OFF, 'Lf', liftOff));
  const xray = Number(settle.xray) || 0;   // ไม่มีคอลัมน์ในตาราง — ใช้ค่าพิเศษในใบปิดบัญชี
  if (xray > 0) V.push(item(LABEL_XRAY, 'Xr', { amount: money(xray / INVOICE_DIVISOR), src: 'settlement' }));

  // ---- NV ----
  const lines = kola?.lines || [];
  const sum = (pred: (l: DoPay['lines'][number]) => boolean) => money(lines.filter(pred).reduce((a, l) => a + l.amount, 0));
  const kolaDo = sum((l) => l.col === 'doFee' && l.label === 'ค่า DO');
  const kolaLate = sum((l) => l.col === 'doFee' && l.label !== 'ค่า DO');
  const kt = kola?.totals || {};
  let doFee: { amount: number; src: SourceItem['src'] };
  if (kolaDo > 0) doFee = { amount: kolaDo, src: 'kola' };
  else if ((rec?.doFee || 0) > 0 && !(kt.doFee! > 0)) doFee = { amount: money(rec!.doFee), src: 'table' };
  else doFee = { amount: money(settle.do_fee), src: Number(settle.do_fee) > 0 ? 'settlement' : undefined };

  const NV: SourceItem[] = INVOICE_NO_VAT_ITEMS.map((c) => {
    if (c.key === 'do_fee') return item(c.label, c.code, doFee);
    if (c.key === 'order_form') {
      const t = rec?.orderForm || 0;
      if (t > 0) return item(c.label, c.code, { amount: money(t), src: 'table' });
      const s = Number(settle.order_form) || 0;
      return item(c.label, c.code, { amount: money(s), src: s > 0 ? 'settlement' : undefined });
    }
    return item((c as { label: string }).label, (c as { code: string }).code, { amount: 0, src: undefined });
  });
  const extra = (label: string, code: string, kolaVal: number | undefined, tableVal: number) => {
    const amount = money(kolaVal ?? tableVal);
    if (amount > 0) NV.push(item(label, code, { amount, src: kolaVal != null ? 'kola' : 'table' }));
  };
  if (kolaLate > 0) NV.push(item(LABEL_DO_LATE, 'Dl', { amount: kolaLate, src: 'kola' }));
  extra(LABEL_DEM, 'Dm', kt.dem, rec?.dem || 0);
  extra(LABEL_DETENTION, 'Dt', kt.detention, rec?.detention || 0);
  if ((rec?.repairFee || 0) > 0) NV.push(item(LABEL_REPAIR, 'Rp', { amount: money(rec!.repairFee), src: 'table' }));
  for (const l of lines.filter((x) => x.col === 'otherFee')) {
    NV.push(item(`ADV - ${l.label}`.slice(0, 200), 'Ot', { amount: money(l.amount), src: 'kola' }));
  }
  return { V, NV };
}

/**
 * หน้าออกใบ: แทนรายการตั้งต้นของแถวที่ตรวจปล่อยตั้งแต่ ธ.ค. 69 ด้วยยอดจากตารางขนส่ง
 * rows = แถวของ invoiceSources (มี bl, inspectDate, costs = ยอดใบปิดบัญชีรวมตามคีย์)
 */
export async function applyTableCosts(rows: { bl: string; inspectDate: string; costs: Record<string, number>; [k: string]: any }[]) {
  const mine = rows.filter((r) => r.inspectDate >= SYSTEM_FROM);
  if (!mine.length) return;
  const keys = [...new Set(mine.map((r) => blKeyOf(r.bl)))];
  const [recs, kola] = await Promise.all([recordsFor(keys), fetchKolaDoPay(mine.map((r) => r.bl))]);
  for (const row of mine) {
    const rec = pickRecord(recs, blKeyOf(row.bl), row.inspectDate);
    const kp = kola ? kola.get(kolaKey(row.bl)) || null : null;
    row.invoiceItems = tableInvoiceItems(rec, kp, row.costs || {});
    row.prbService = money(rec?.prbService);   // ช่อง "ค่าบริการ พรบ." ในหน้าออกใบ — ค่าที่อยู่ในตารางตอนนี้
    row.costSource = { table: true, record: rec ? rec.transportDate : '', kola: kola ? 'ok' : 'unknown' };
  }
}

/**
 * บันทึก/แก้ใบ ADV แล้ว → เขียนยอดลงตารางขนส่ง (งานที่ตรวจปล่อยตั้งแต่ ธ.ค. 69 เท่านั้น)
 * คิดจากใบ V + NV ทั้งหมดที่ยังไม่ยกเลิกของงานนั้น (BL + ใบปิดบัญชีเดียวกัน) — แก้ใบเดียวก็คิดใหม่ทั้งงาน
 * ไม่ทำให้การบันทึกใบล้ม: ผิดพลาด = คืน error ไว้แจ้งเตือน
 */
export async function invoicesToTransport(refs: { bl: string; settlementId: string; prbService?: number }[], actor: string) {
  try {
    const uniq = [...new Map(refs.filter((r) => r.settlementId && blKeyOf(r.bl))
      .map((r) => [`${blKeyOf(r.bl)}|${r.settlementId}`, r] as const)).values()];
    if (!uniq.length) return { updated: 0, missing: [] as string[] };
    const ids = [...new Set(uniq.map((r) => r.settlementId))];
    const srcs = await db.select({ id: settlements.id, inspectDate: settlements.inspectDate }).from(settlements)
      .where(inArray(settlements.id, ids));
    const dateOf = new Map(srcs.map((s) => [s.id, s.inspectDate]));
    const jobs = uniq.filter((r) => (dateOf.get(r.settlementId) || '') >= SYSTEM_FROM);
    if (!jobs.length) return { updated: 0, missing: [] as string[] };
    const keys = [...new Set(jobs.map((r) => blKeyOf(r.bl)))];
    const [recs, docs] = await Promise.all([
      recordsFor(keys),
      db.select({ kind: invoices.kind, bl: invoices.bl, settlementId: invoices.settlementId, itemsJson: invoices.itemsJson })
        .from(invoices).where(and(ne(invoices.status, 'cancelled'), inArray(invoices.kind, ['V', 'NV']),
          inArray(sql`upper(regexp_replace(${invoices.bl}, '\\s+', '', 'g'))`, keys)))
    ]);
    let updated = 0;
    const missing: string[] = [];
    const at = nowIso();
    for (const job of jobs) {
      const key = blKeyOf(job.bl);
      const rec = pickRecord(recs, key, dateOf.get(job.settlementId)!);
      if (!rec) { missing.push(job.bl); continue; }
      const mine = docs.filter((d) => blKeyOf(d.bl) === key && d.settlementId === job.settlementId)
        .map((d) => ({ kind: d.kind, items: safeJson<any[]>(d.itemsJson, []) }));
      if (!mine.length) continue;
      const values = invoiceTableValues(mine);
      // ค่าบริการ พรบ. ที่กรอกในหน้าออกใบ (ไม่อยู่ในใบ) — ยอดตามที่กรอก ไม่คูณ VAT · ไม่ได้ส่งมา = ไม่แตะคอลัมน์นี้
      if (job.prbService != null) values.prbService = money(job.prbService);
      await db.update(transportRecords).set({ ...values, updatedBy: actor, updatedAt: at })
        .where(eq(transportRecords.id, rec.id));
      updated++;
    }
    return { updated, missing };
  } catch (error) {
    console.error('invoicesToTransport', error);
    return { updated: 0, missing: [] as string[], error: 'transport_write_failed' };
  }
}
