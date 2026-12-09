import { and, inArray, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { invoices, settlements } from '@/db/schema';
import { INVOICE_CUSTOMER, INVOICE_DEPOSIT_LABEL } from './constants';
import { blKey, invoiceOccurrences, jobKey, reusedBls } from './bl-occurrence';
import { MAX_INVOICE_SEQ, canonicalInvoiceNumber, invoiceSeqOf, invoiceTotals, type InvoiceItem } from './invoices';
import { cleanWhtCerts, insertWhtCerts, type WhtCert } from './invoice-wht';
import { invoicesToTransport } from './invoice-transport';
import { nowIso, validYmd } from './utils';
import type { ApiBody, ApiResult } from './types';

/** Save both kinds atomically using the exact numbers reviewed on screen. */
export async function saveInvoicePairs(body: ApiBody, actor: { username: string; name: string }): Promise<ApiResult> {
  if (!validYmd(body.issueDate)) return { ok: false, error: 'bad_date' };
  const issueDate = String(body.issueDate);
  const period = issueDate.slice(0, 7).replace('-', '');
  if (!Array.isArray(body.targets) || !body.targets.length || body.targets.length > 50) {
    return { ok: false, error: 'bad_targets' };
  }
  const clean = (value: unknown, limit: number) => String(value ?? '').trim().slice(0, limit);
  const prepared: { kind: string; number: string; seq: number; settlementId: string; bl: string; items: InvoiceItem[] }[] = [];
  const seen = new Set<string>();
  // ใบหัก ณ ที่จ่ายกระทำการแทนของแต่ละ BL — บันทึกพร้อมใบแจ้งหนี้ในธุรกรรมเดียวกัน
  const whtTargets: { settlementId: string; bl: string; certs: WhtCert[] }[] = [];
  const prbService = new Map<string, number>();   // "BL|settlementId" → ค่าบริการ พรบ. ที่กรอกในหน้าออกใบ
  for (const target of body.targets) {
    const settlementId = clean(target.settlementId, 60), bl = clean(target.bl, 120);
    const wht = cleanWhtCerts(target.wht);
    if (!wht.ok) return { ok: false, error: wht.error, bl };
    if (wht.certs.length) whtTargets.push({ settlementId, bl, certs: wht.certs });
    // ใบคู่ต้องใช้เลขรันเดียวกัน — V20260905 คู่กับ NV20260905 เท่านั้น
    // เก็บ seq ของ V ไว้แล้วบังคับให้ NV ตรงกัน ไม่งั้นคู่ที่ออกพร้อมกันจะได้คนละเลข
    let pairSeq = 0;
    let issuedForTarget = 0;
    // ค่าบริการ พรบ. — กรอกที่หน้าออกใบเมื่อติ๊ก ADV ค่าพรบ. ลงตารางขนส่งอย่างเดียว ไม่อยู่ในใบ / ไม่ถูกคิดยอด (ผู้ใช้กำหนด 9 ธ.ค. 69)
    const prbSvc = Number(target?.prbService);
    if (target?.prbService != null && target.prbService !== '' && Number.isFinite(prbSvc) && prbSvc >= 0 && prbSvc <= 1e9) {
      prbService.set(`${bl.toUpperCase()}|${settlementId}`, prbSvc);
    }
    // D = ใบค่ามัดจำตู้ ใช้เลขรันเดียวกับ V/NV ของ BL นี้ (NV20261005-D)
    for (const kind of ['V', 'NV', 'D']) {
      const input = target.items?.[kind];
      // BL ที่ไม่มีค่าใช้จ่ายฝั่งนี้ (เจอบ่อยกับ NON VAT ที่ยังไม่มีค่าแลก DO)
      // ให้ข้ามใบนั้นไป ออกเฉพาะฝั่งที่มียอดจริง — เลข NV ที่ข้ามจะหายไปตามกฎเดิม
      if (input == null || (Array.isArray(input) && !input.length)) continue;
      if (!Array.isArray(input) || input.length > 100) {
        return { ok: false, error: 'no_items', bl, kind };
      }
      const number = canonicalInvoiceNumber(kind, period, clean(target.numbers?.[kind], 40));
      const seq = invoiceSeqOf(kind, period, number);
      if (!seq || seq > MAX_INVOICE_SEQ || seen.has(number)) {
        return { ok: false, error: 'bad_invoice_number', number };
      }
      // เลขคู่ต้องตรงกันเมื่อออกทั้งสองฝั่ง (V เป็นตัวตั้ง ถ้าออกเฉพาะ NV ก็ใช้เลขตัวเองได้)
      if (!pairSeq) pairSeq = seq;
      else if (seq !== pairSeq) return { ok: false, error: 'pair_seq_mismatch', number };
      seen.add(number);
      issuedForTarget++;
      const items: InvoiceItem[] = [];
      for (const item of input) {
        const amount = Number(item.amount), label = clean(item.label, 200);
        if (!label || !Number.isFinite(amount) || amount < 0 || amount > 1e9) {
          return { ok: false, error: 'bad_item', bl, kind };
        }
        items.push({ no: items.length + 1, label, amount: Math.round(amount * 100) / 100,
          qty: 0, unitPrice: 0, note: clean(item.note, 200) });
      }
      // ใบมัดจำตู้มีรายการเดียว ชื่อตายตัว ยอดต้องมากกว่า 0 — ไม่เชื่อชื่อที่หน้าเว็บส่งมา
      if (kind === 'D') {
        if (items.length !== 1 || !(items[0].amount > 0)) return { ok: false, error: 'bad_deposit', bl };
        items[0].label = INVOICE_DEPOSIT_LABEL;
      }
      prepared.push({ kind, number, seq, settlementId, bl, items });
    }
    if (!issuedForTarget) return { ok: false, error: 'no_items', bl };
  }
  const seqOwner = new Map<number, string>();
  for (const entry of prepared) {
    const owner = seqOwner.get(entry.seq);
    if (owner && owner !== entry.bl.toUpperCase()) return { ok: false, error: 'seq_used_by_other_bl', number: entry.number };
    seqOwner.set(entry.seq, entry.bl.toUpperCase());
  }
  const sourceIds = [...new Set(prepared.map(entry => entry.settlementId))];
  const sources = await db.select({ id: settlements.id, rowsJson: settlements.rowsJson, inspectDate: settlements.inspectDate })
    .from(settlements).where(inArray(settlements.id, sourceIds));
  const sourceDate = new Map(sources.map((row) => [row.id, row.inspectDate]));
  for (const entry of prepared) {
    const source = sources.find(row => row.id === entry.settlementId);
    let rows: any[] = [];
    try { rows = JSON.parse(source?.rowsJson || '[]'); } catch { /* invalid source */ }
    if (!Array.isArray(rows) || !rows.some(row => String(row.bl || '').toUpperCase() === entry.bl.toUpperCase())) {
      return { ok: false, error: 'bl_not_found', bl: entry.bl };
    }
  }
  let result: ApiResult;
  try {
    result = await db.transaction(async tx => {
      // Serialize pair creation; the primary key also guards concurrent legacy writers.
      await tx.execute(sql`select pg_advisory_xact_lock(71942026)`);
      const conflicts = await tx.select({ number: invoices.number }).from(invoices)
        .where(inArray(invoices.number, [...seen]));
      if (conflicts.length) return { ok: false, error: 'invoice_number_used', numbers: conflicts.map(row => row.number) };

      // BL ที่เคยออกใบชนิดเดียวกันไปแล้ว — กันออกซ้ำโดยไม่ตั้งใจ
      // ใบที่ถูกยกเลิกไม่นับ เพราะตั้งใจออกใหม่แทนใบเดิม
      const blList = [...new Set(prepared.map(entry => entry.bl.toUpperCase()))];
      const already = await tx.select({
        bl: invoices.bl, kind: invoices.kind, number: invoices.number,
        settlementId: invoices.settlementId, issueDate: invoices.issueDate
      }).from(invoices)
        .where(and(inArray(sql`upper(${invoices.bl})`, blList), ne(invoices.status, 'cancelled')));
      // BL ที่สายเรือใช้ซ้ำ (SEALS) ชนกันเฉพาะงานวันเดียวกัน — คนละวันคือคนละงาน ออกใบได้
      const reused = await reusedBls(blList, tx);
      const occ = await invoiceOccurrences(already.filter(row => reused.has(blKey(row.bl))), tx);
      const keyOfExisting = (row: typeof already[number]) => jobKey(row.bl, occ.get(row.number)?.date || '', reused);
      const keyOfEntry = (entry: typeof prepared[number]) => jobKey(entry.bl, sourceDate.get(entry.settlementId) || '', reused);
      const clash = prepared
        .filter(entry => already.some(row => keyOfExisting(row) === keyOfEntry(entry) && row.kind === entry.kind))
        .map(entry => {
          const hit = already.find(row => keyOfExisting(row) === keyOfEntry(entry) && row.kind === entry.kind)!;
          return { bl: entry.bl, kind: entry.kind, number: hit.number };
        });
      // ห้ามออกใบซ้ำ BL + ชนิดเดิมเสมอ ไม่มีทางลัดจากฝั่งหน้าเว็บ
      // ถ้าต้องออกใหม่หรือใช้เลขเดิม ผู้ดูแลต้องยกเลิกใบเดิมก่อน (ยกเลิก = ลบ คืนเลขให้ว่าง)
      if (clash.length) {
        return { ok: false, error: 'bl_already_invoiced', duplicates: clash };
      }
      // เลขรันหนึ่งเป็นของ BL เดียว — V/NV/D ของเลขเดียวกันต้องเป็น BL เดียวกัน
      // (เลขที่ใบต่างกันจึงไม่ชน primary key แต่จะทำให้ชุด V/NV/D ปนกันข้าม BL)
      const seqList = [...new Set(prepared.map(entry => entry.seq))];
      const sameSeq = await tx.select({ bl: invoices.bl, seq: invoices.seq, number: invoices.number }).from(invoices)
        .where(and(sql`${invoices.period} = ${period}`, inArray(invoices.seq, seqList), ne(invoices.status, 'cancelled')));
      for (const entry of prepared) {
        const other = sameSeq.find(row => Number(row.seq) === entry.seq && row.bl.toUpperCase() !== entry.bl.toUpperCase());
        if (other) return { ok: false, error: 'seq_used_by_other_bl', number: entry.number, other: other.number, otherBl: other.bl };
      }
      // ใบมัดจำตู้ที่ออกทีหลัง ต้องใช้เลขรันเดียวกับ V/NV ที่ BL นี้ออกไปแล้ว
      const seqRows = already.length ? await tx.select({ bl: invoices.bl, kind: invoices.kind, seq: invoices.seq })
        .from(invoices).where(and(inArray(sql`upper(${invoices.bl})`, blList), ne(invoices.status, 'cancelled'))) : [];
      for (const entry of prepared.filter(item => item.kind === 'D')) {
        const pair = seqRows.find(row => row.bl.toUpperCase() === entry.bl.toUpperCase() && row.kind !== 'D');
        if (pair && Number(pair.seq) !== entry.seq) {
          return { ok: false, error: 'deposit_seq_mismatch', bl: entry.bl, number: entry.number, expected: Number(pair.seq) };
        }
      }
      const created = [];
      for (const entry of prepared) {
        const totals = invoiceTotals(entry.items, entry.kind);
        const record = { ...entry, issueDate, period, ...totals,
          customerName: INVOICE_CUSTOMER.name, customerAddress: INVOICE_CUSTOMER.address,
          customerTaxId: INVOICE_CUSTOMER.taxId, preparedBy: actor.name };
        const { items, ...columns } = record;
        await tx.insert(invoices).values({ ...columns, itemsJson: JSON.stringify(items),
          createdBy: actor.username, createdAt: nowIso(), updatedAt: nowIso() });
        created.push(record);
      }
      // ใบหักผูกกับใบ V ของ BL (ไม่มี V ใช้ NV) — ยกเลิกใบแจ้งหนี้ ใบหักหายตาม
      let whtCount = 0;
      for (const target of whtTargets) {
        const mine = created.filter((doc) => doc.settlementId === target.settlementId && doc.bl === target.bl);
        const owner = mine.find((doc) => doc.kind === 'V') || mine.find((doc) => doc.kind === 'NV') || mine[0];
        if (!owner) continue;
        await insertWhtCerts(tx, target.certs, {
          invoiceNumber: owner.number, bl: target.bl, settlementId: target.settlementId,
          inspectDate: sourceDate.get(target.settlementId) || '', username: actor.username
        });
        whtCount += target.certs.length;
      }
      return { ok: true, created, count: created.length, whtCount } as ApiResult;
    });
  } catch (error: any) {
    if (error?.code === '23505' || error?.cause?.code === '23505') return { ok: false, error: 'invoice_number_used' };
    throw error;
  }
  if (!result.ok) return result;
  // งานตั้งแต่ ธ.ค. 69: เขียนยอดในใบลงตารางขนส่ง (ยกเว้น DO/DEM/Detention/ค่าซ่อมตู้) — ดู invoice-transport.ts
  const transportTable = await invoicesToTransport(prepared.filter((e) => e.kind !== 'D')
    .map((e) => ({ bl: e.bl, settlementId: e.settlementId, prbService: prbService.get(`${e.bl.toUpperCase()}|${e.settlementId}`) })), actor.username);
  return { ...result, transportTable };
}
