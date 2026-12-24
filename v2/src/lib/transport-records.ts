import { and, asc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { invoices, jobPlanItems, overtimeRequests, portAssignments, settlements, transportRecords, users } from '@/db/schema';
import { INVOICE_DIVISOR } from './constants';
import { portKey } from './options';
import type { ApiBody, ApiResult } from './types';
import { id, nowIso, round2, safeJson } from './utils';
import { blKeyOf, cleanImport, cleanOtherCosts, otherCostsTotal, realDate, text, type OtherCostGroup } from './transport-clean';
import { fetchKolaDoPay, type DoPay, type DoPayCol } from './kola-do-pay';

export { blKeyOf };

/**
 * ตารางขนส่งของระบบ (transport_records) — ดูคำอธิบาย 5 ส่วนใน schema.ts
 *
 * ส่วน 1 ตอนนี้ Import จากไฟล์ Transport Request (วาง Copy/Paste หรืออัปไฟล์) ที่เมนูแพลนงาน
 *   คอลัมน์ ETA → วันที่ตรวจปล่อย (TRANSPORT) · SHIPPER → ชิปเปอร์ · CON → จำนวนตู้ · BILL OF LADING → BL
 *   CONTAINER NO. (คั่นด้วย , ) → เลขตู้ · SHIPLINE → VESSEL (ช่องเดิมของชีต) · VESSEL → ชื่อเรือ · PORT → ท่า
 *   ชิปปิ้ง = ชิปปิ้งประจำท่าของเดือนนั้น (ตั้งค่าระบบ → ชิปปิ้งประจำท่า)
 *   BL + วันที่เดิม นำเข้าซ้ำ = อัปเดตเฉพาะข้อมูลส่วน 1 (ยอดส่วน 2/3 ไม่หาย)
 * ส่วน 4 / 5 อ่านสดตอนแสดงตาราง ไม่เก็บซ้ำ
 */
export const SOURCES = ['MAESOT FREEZONE', 'TRANSIT'];
const addDays = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
/** ชิปปิ้งประจำท่าของแต่ละเดือนที่ต้องใช้ → Map(period|portKey → username) */
async function portOwners(periods: string[]) {
  const map = new Map<string, string>();
  if (!periods.length) return map;
  const rows = await db.select({ period: portAssignments.period, portKey: portAssignments.portKey, username: portAssignments.username })
    .from(portAssignments).where(inArray(portAssignments.period, periods));
  for (const r of rows) map.set(`${r.period}|${r.portKey}`, String(r.username));
  return map;
}

async function shipperLabels() {
  const rows = await db.select({ username: users.username, name: users.name, code: users.shippingCode }).from(users);
  return new Map(rows.map((u) => [String(u.username).toLowerCase(), { name: u.name, code: u.code || '' }]));
}

/**
 * Import Transport Request — commit = false: ตรวจ/ดูตัวอย่าง · commit = true: บันทึก
 * แถวที่มีข้อผิดพลาดไม่บันทึก (แถวอื่นบันทึกได้)
 */
export async function importTransportRequest(body: ApiBody, actor: { username: string }): Promise<ApiResult> {
  return runTransportImport(body.rows, {
    source: text(body.source), commit: body.commit === true, actor: actor.username, importedFrom: 'import'
  });
}

/** ตรรกะนำเข้ากลาง — ปุ่มนำเข้าในแพลนงาน (importedFrom = import) และ ERP-KOLA (importedFrom = kola) */
export async function runTransportImport(input: unknown, opts: {
  source: string; commit: boolean; actor: string; importedFrom: 'import' | 'kola';
}): Promise<ApiResult> {
  const source = SOURCES.includes(opts.source) ? opts.source : SOURCES[0];
  const rows = cleanImport(input);
  if (!rows.length) return { ok: false, error: 'no_rows' };

  // BL ซ้ำในไฟล์เดียวกัน (วันเดียวกัน) — ใช้แถวแรก
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.error) continue;
    const k = `${r.blKey}|${r.transportDate}`;
    if (seen.has(k)) r.error = 'BL ซ้ำในไฟล์ (วันเดียวกัน)';
    seen.add(k);
  }
  const good = rows.filter((r) => !r.error);
  const periods = [...new Set(good.map((r) => r.transportDate.slice(0, 7).replace('-', '')))];
  const [owners, labels] = await Promise.all([portOwners(periods), shipperLabels()]);
  const existing = good.length ? await db.select({ id: transportRecords.id, blKey: transportRecords.blKey, transportDate: transportRecords.transportDate })
    .from(transportRecords).where(inArray(transportRecords.blKey, [...new Set(good.map((r) => r.blKey))])) : [];
  const existKey = new Map(existing.map((e) => [`${e.blKey}|${e.transportDate}`, e.id]));

  const preview = rows.map((r) => {
    const username = owners.get(`${r.transportDate.slice(0, 7).replace('-', '')}|${portKey(r.port)}`) || '';
    const who = labels.get(username.toLowerCase());
    return {
      line: r.line, transportDate: r.transportDate, eta: r.eta, customer: r.customer, bl: r.bl, containers: r.containers,
      quantity: r.quantity, vessel: r.vessel, vesselName: r.vesselName, port: r.port,
      username, shipping: who ? (who.code || who.name) : '',
      status: r.error ? 'error' : (existKey.has(`${r.blKey}|${r.transportDate}`) ? 'update' : 'new'), error: r.error || '', warning: r.warning || ''
    };
  });
  const summary = {
    total: rows.length, new: preview.filter((p) => p.status === 'new').length,
    update: preview.filter((p) => p.status === 'update').length, error: preview.filter((p) => p.status === 'error').length,
    noShipping: preview.filter((p) => p.status !== 'error' && !p.username).length
  };
  if (!opts.commit) return { ok: true, source, preview, summary, committed: false };

  const at = nowIso();
  await db.transaction(async (tx) => {
    for (const r of good) {
      const p = preview.find((x) => x.line === r.line)!;
      const part1 = {
        eta: r.eta,
        source, customer: r.customer, vessel: r.vessel, vesselName: r.vesselName, bl: r.bl,
        containersJson: JSON.stringify(r.containers), quantity: r.quantity, port: r.port, username: p.username,
        importedFrom: opts.importedFrom, updatedBy: opts.actor, updatedAt: at
      };
      await tx.insert(transportRecords).values({
        id: id('TR'), transportDate: r.transportDate, blKey: r.blKey, ...part1, createdBy: opts.actor, createdAt: at
      }).onConflictDoUpdate({ target: [transportRecords.blKey, transportRecords.transportDate], set: part1 });
    }
  });
  return { ok: true, source, preview, summary, committed: true };
}

/** งานที่นำเข้าแล้วของวันหนึ่ง (หน้า Import) — ไว้ตรวจและลบแถวที่นำเข้าผิด */
export async function transportRecordsDay(body: ApiBody): Promise<ApiResult> {
  const date = text(body.date, 10);
  if (!realDate(date)) return { ok: false, error: 'bad_date' };
  const rows = await db.select().from(transportRecords).where(eq(transportRecords.transportDate, date))
    .orderBy(asc(transportRecords.createdAt), asc(transportRecords.bl));
  const labels = await shipperLabels();
  return {
    ok: true, date,
    rows: rows.map((r) => {
      const who = labels.get(String(r.username).toLowerCase());
      return { id: r.id, source: r.source, transportDate: r.transportDate, customer: r.customer, vessel: r.vessel,
        vesselName: r.vesselName, bl: r.bl, containers: safeJson<string[]>(r.containersJson, []), quantity: r.quantity,
        port: r.port, shipping: who ? (who.code || who.name) : '', updatedAt: r.updatedAt };
    })
  };
}

export async function deleteTransportRecord(body: ApiBody): Promise<ApiResult> {
  const ids = (Array.isArray(body.ids) ? body.ids : [body.id]).map((v: unknown) => text(v, 60)).filter(Boolean).slice(0, 500);
  if (!ids.length) return { ok: false, error: 'bad_request' };
  const removed = await db.delete(transportRecords).where(inArray(transportRecords.id, ids)).returning({ id: transportRecords.id });
  return { ok: true, count: removed.length };
}

// ---------------- แสดงในตารางขนส่ง ----------------

const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
/** "2026-12" → "ธันวาคม69" (ชื่อเดียวกับแท็บในชีต) */
export const monthTabName = (month: string) => THAI_MONTHS[Number(month.slice(5, 7)) - 1] + String(Number(month.slice(0, 4)) + 543).slice(2);

/** แท็บรายเดือนของตารางระบบ */
/**
 * ตารางขนส่งแสดงเฉพาะ BL ที่อยู่ในแพลนงานของวันนั้นที่ Confirm แล้ว (ผู้ใช้กำหนด 1 ธ.ค. 69)
 * งานจากสคริปต์แจ้งลากตู้/ERP-KOLA รออยู่ที่แพลนงานก่อน · BL ที่ลบออกจากแพลนไม่ขึ้น · ยกเลิก Confirm = หายจากตาราง
 * แถวที่ MAY ส่งจาก ERP-KOLA (source = KOLA) นับเป็นส่งแล้วโดยไม่ต้อง Confirm (เหมือนหน้างานปล่อย)
 */
export const inConfirmedPlan = sql`exists (
  select 1 from job_plan_items i join job_plans p on p.inspect_date = i.inspect_date
  where i.inspect_date = ${transportRecords.transportDate}
    and upper(regexp_replace(i.bl, '\\s+', '', 'g')) = ${transportRecords.blKey}
    and (p.status = 'confirmed' or i.source = 'KOLA'))`;

/**
 * ตารางขนส่งแสดงเฉพาะแถวที่กด "📋 บันทึกตารางขนส่ง" ที่แพลนงานแล้ว (ผู้ใช้กำหนด 3 ธ.ค. 69 — plan-to-transport.ts)
 * แสดงตามที่บันทึกครั้งล่าสุด: แพลนเปลี่ยนแต่ยังไม่กดบันทึก ตารางยังเป็นแบบเดิม
 * (inConfirmedPlan ยังใช้กับงานของชิปปิ้ง เช่น ดึง BL ตอนปิดบัญชี — ชิปปิ้งเห็นงานเมื่อแพลน Confirm)
 */
export const inTransportTable = sql`${transportRecords.tableSavedAt} <> ''`;

export async function systemTabs() {
  return db.select({
    source: transportRecords.source,
    month: sql<string>`substr(${transportRecords.transportDate}, 1, 7)`,
    rows: sql<number>`count(*)::int`,
    from: sql<string>`min(${transportRecords.transportDate})`,
    to: sql<string>`max(${transportRecords.transportDate})`,
    syncedAt: sql<string>`max(${transportRecords.updatedAt})`
  }).from(transportRecords).where(inTransportTable)
    .groupBy(transportRecords.source, sql`substr(${transportRecords.transportDate}, 1, 7)`);
}

const SPECIAL_COLUMNS: [RegExp, string][] = [
  [/(^|[^A-Z])E\s*R($|[^A-Z])/i, 'er'], [/น[็๊]?อค/, 'knock'], [/ยางเกิน/, 'tire'], [/สำแดงเท็จ/, 'falseDecl']
];

/**
 * ส่วน 4 — ค่านายตรวจ (ค่าบริการเพิ่มเติม ฟรีโซน + ผ่านแดน) และค่าพิเศษจากใบปิดบัญชีชิปปิ้ง
 * จับคู่ด้วย BL: ใบปิดบัญชีวันเดียวกับวันที่ตรวจปล่อยก่อน ไม่มีก็ใช้ใบที่อยู่ในช่วง −7 ถึง +60 วัน
 */
async function settlementParts(recs: { blKey: string; transportDate: string }[]) {
  const out = new Map<string, Record<string, number>>();
  if (!recs.length) return out;
  const dates = recs.map((r) => r.transportDate).sort();
  const rows = await db.select({ inspectDate: settlements.inspectDate, rowsJson: settlements.rowsJson }).from(settlements)
    .where(and(gte(settlements.inspectDate, addDays(dates[0], -7)), lte(settlements.inspectDate, addDays(dates[dates.length - 1], 60))));
  const byBl = new Map<string, { date: string; row: any }[]>();
  const wanted = new Set(recs.map((r) => r.blKey));
  for (const s of rows) {
    for (const row of safeJson<any[]>(s.rowsJson, [])) {
      const key = blKeyOf(row?.bl);
      if (!wanted.has(key)) continue;
      const list = byBl.get(key) || [];
      list.push({ date: s.inspectDate, row });
      byBl.set(key, list);
    }
  }
  for (const r of recs) {
    const all = byBl.get(r.blKey) || [];
    const same = all.filter((x) => x.date === r.transportDate);
    const pick = same.length ? same : all.filter((x) => x.date >= addDays(r.transportDate, -7) && x.date <= addDays(r.transportDate, 60));
    // transit = ช่องค่าบริการเพิ่มเติม "ผ่านแดน" ของใบปิดบัญชี — มียอด = งาน TRANSIT (ใบแจ้งหนี้ค่าบริการใช้แยกไฟล์)
    const v: Record<string, number> = { inspectorFee: 0, er: 0, knock: 0, tire: 0, falseDecl: 0, transit: 0 };
    for (const { row } of pick) {
      v.inspectorFee += (Number(row?.costs?.extra_service) || 0) + (Number(row?.costs?.extra_service_transit) || 0);
      v.transit += Number(row?.costs?.extra_service_transit) || 0;
      for (const sp of Array.isArray(row?.specials) ? row.specials : []) {
        const hit = SPECIAL_COLUMNS.find(([re]) => re.test(String(sp?.label || '')));
        if (hit) v[hit[1]] += Number(sp?.amount) || 0;
      }
    }
    for (const k of Object.keys(v)) v[k] = round2(v[k]);
    out.set(`${r.blKey}|${r.transportDate}`, v);
  }
  return out;
}

/** ส่วน 5 — เลขที่ใบแจ้งหนี้ (ใบ V ก่อน ไม่มีใช้ NV) ของ BL */
/** เลขที่ใบแจ้งหนี้ทุกใบที่ผูกกับ BL (ไม่นับใบที่ยกเลิก) — บรรทัดละใบ เรียง V → NV → อื่น ๆ แล้วตามเลข (ผู้ใช้กำหนด 9 ธ.ค. 69) */
async function invoiceNumbers(keys: string[]) {
  const out = new Map<string, string>();
  if (!keys.length) return out;
  const rows = await db.select({ number: invoices.number, kind: invoices.kind, bl: invoices.bl }).from(invoices)
    .where(and(inArray(sql`upper(regexp_replace(${invoices.bl}, '\\s+', '', 'g'))`, keys), ne(invoices.status, 'cancelled')));
  const rank = (k: string) => (k === 'V' ? 0 : k === 'NV' ? 1 : 2);
  rows.sort((a, b) => rank(a.kind) - rank(b.kind) || a.number.localeCompare(b.number));
  const lists = new Map<string, string[]>();
  for (const r of rows) {
    const key = blKeyOf(r.bl), list = lists.get(key) || [];
    if (!list.includes(r.number)) list.push(r.number);
    lists.set(key, list);
  }
  for (const [key, list] of lists) out.set(key, list.join('\n'));
  return out;
}

/**
 * RELOCATION จากใบแจ้งหนี้ ADV (ผู้ใช้กำหนด 14 ธ.ค. 69 — เช่น V20261263 ของ KG1042026-75147-1(AMP0571960))
 * อ่านสดเหมือนเลขที่ใบแจ้งหนี้: ใบที่ยังไม่ยกเลิกที่มีหัวข้อ RELOCATION (พิมพ์ได้หลายแบบ เช่น "ค่า - RELOCATION" / "ค่าRELOCATION")
 * ยอดในใบ → ฐานของตาราง: ใบ V × 1.04 (510 → 530.40) · ใบ NV ตามใบ
 * จับคู่แถวด้วย BL + วันตรวจปล่อยของใบปิดบัญชีที่ใบอ้างอิง (ไม่มีใช้วันที่ออกใบ): วันเดียวกันก่อน ไม่มีใช้แถวที่ใกล้ที่สุดภายใน 30 วัน
 * → Map(id ของแถว → ยอด) · แถวที่ไม่มีใบ = ใช้ยอดที่บันทึกในตาราง
 */
export const RELOCATION_LABEL = /RE\s*-?\s*LOCAT/i;
export async function invoiceRelocation(recs: { id: string; blKey: string; transportDate: string }[]) {
  const out = new Map<string, number>();
  const keys = [...new Set(recs.map((r) => r.blKey))];
  if (!keys.length) return out;
  const rows = await db.select({ kind: invoices.kind, bl: invoices.bl, itemsJson: invoices.itemsJson, issueDate: invoices.issueDate,
    inspectDate: settlements.inspectDate })
    .from(invoices).leftJoin(settlements, eq(settlements.id, invoices.settlementId))
    .where(and(inArray(sql`upper(regexp_replace(${invoices.bl}, '\\s+', '', 'g'))`, keys), ne(invoices.status, 'cancelled'),
      sql`${invoices.itemsJson} ilike '%locat%'`));
  const DAY = 864e5, t = (d: string) => Date.parse(`${d}T00:00:00Z`);
  for (const inv of rows) {
    const amount = safeJson<{ label?: unknown; amount?: unknown }[]>(inv.itemsJson, [])
      .filter((i) => RELOCATION_LABEL.test(String(i?.label ?? ''))).reduce((sum, i) => sum + (Number(i?.amount) || 0), 0);
    if (!(amount > 0)) continue;
    const day = inv.inspectDate || inv.issueDate, key = blKeyOf(inv.bl);
    const mine = recs.filter((r) => r.blKey === key);
    const rec = mine.find((r) => r.transportDate === day)
      || mine.filter((r) => Math.abs(t(r.transportDate) - t(day)) <= 30 * DAY)
        .sort((a, b) => Math.abs(t(a.transportDate) - t(day)) - Math.abs(t(b.transportDate) - t(day)))[0];
    if (rec) out.set(rec.id, round2((out.get(rec.id) || 0) + (inv.kind === 'V' ? amount * INVOICE_DIVISOR : amount)));
  }
  return out;
}

/** แถวของตารางระบบในรูปแบบเดียวกับตารางขนส่ง (transport-table.ts groupByBl) */
/**
 * ยอดเวรขอล่วงเวลา (ไม่รวมปิดบัญชี — overtime-requests.ts) ต่อแถวตาราง → หน้าตารางทำพื้นแดงที่ช่องค่าล่วงเวลา (ผู้ใช้กำหนด 9 ธ.ค. 69)
 * จับคู่แถวแบบเดียวกับ pickRecord (วันเดียวกันก่อน ไม่มีใช้แถวที่ใกล้ที่สุดภายใน 30 วัน) — ยอดในคอลัมน์ overtime รวมส่วนนี้ไว้แล้ว
 */
async function overtimeDuty(recs: (typeof transportRecords.$inferSelect)[]) {
  const out = new Map<string, number>();
  if (!recs.length) return out;
  const DAY = 864e5, t = (d: string) => Date.parse(`${d}T00:00:00Z`);
  const shift = (d: string, n: number) => new Date(t(d) + n * DAY).toISOString().slice(0, 10);
  const dates = recs.map((r) => r.transportDate).sort();
  // วันที่ขอมาก่อนวันตรวจปล่อย (ดูย้อนเพิ่ม 14 วัน) · แต่ละรายการจับคู่ด้วยวันตรวจปล่อยของตัวเอง (items[].date — รายการเก่า = วันที่ของรายการ)
  const lists = await db.select({ date: overtimeRequests.requestDate, itemsJson: overtimeRequests.itemsJson }).from(overtimeRequests)
    .where(and(gte(overtimeRequests.requestDate, shift(dates[0], -44)), lte(overtimeRequests.requestDate, shift(dates[dates.length - 1], 30))));
  for (const list of lists) {
    for (const item of safeJson<{ bl?: unknown; amount?: unknown; date?: unknown }[]>(list.itemsJson, [])) {
      const key = blKeyOf(item?.bl), amount = Number(item?.amount) || 0;
      if (!key || amount <= 0) continue;
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(item?.date ?? '')) ? String(item.date) : list.date;
      const mine = recs.filter((r) => r.blKey === key);
      const rec = mine.find((r) => r.transportDate === day)
        || mine.filter((r) => Math.abs(t(r.transportDate) - t(day)) <= 30 * DAY)
          .sort((a, b) => Math.abs(t(a.transportDate) - t(day)) - Math.abs(t(b.transportDate) - t(day)))[0];
      if (rec) out.set(rec.id, round2((out.get(rec.id) || 0) + amount));
    }
  }
  return out;
}

export async function systemRows(where: any) {
  const recs = await db.select().from(transportRecords).where(and(where, inTransportTable))
    .orderBy(asc(transportRecords.transportDate), asc(transportRecords.createdAt), asc(transportRecords.bl)).limit(5000);
  const [parts, invs, labels, kolaPay, duty, reloc] = await Promise.all([
    settlementParts(recs), invoiceNumbers([...new Set(recs.map((r) => r.blKey))]), shipperLabels(),
    // ส่วน 2 — ยอดชำระค่าแลก DO ที่ตั้งเบิกแล้วใน ERP KOLA (kola-do-pay.ts) · ถามไม่ได้ = null ใช้ยอดในระบบ
    recs.length ? fetchKolaDoPay(recs.map((r) => r.bl)) : Promise.resolve(new Map<string, DoPay | null>()),
    overtimeDuty(recs), invoiceRelocation(recs)
  ]);
  return recs.map((r) => {
    const p = parts.get(`${r.blKey}|${r.transportDate}`) || {};
    const who = labels.get(String(r.username).toLowerCase());
    const containers = safeJson<string[]>(r.containersJson, []);
    const kp = kolaPay ? kolaPay.get(String(r.bl).toUpperCase().replace(/[^A-Z0-9]/g, '')) || null : null;
    // คอลัมน์ที่ KOLA มียอด ใช้ยอดของ KOLA (แก้ในตารางไม่ได้) · คอลัมน์อื่นใช้ยอดที่บันทึกในระบบ
    const k: Partial<Record<DoPayCol, number>> = kp?.totals || {};
    const otherCosts = safeJson<OtherCostGroup[]>(r.otherCostsJson, []);
    return {
      id: r.id, eta: r.eta, transportDate: r.transportDate, customer: r.customer, vessel: r.vessel, bl: r.bl,
      containerNo: containers.join('\n'), quantity: r.quantity || containers.length,
      doFee: k.doFee ?? r.doFee, dem: k.dem ?? r.dem, extraMovement: r.extraMovement, storage: r.storage, relocation: reloc.get(r.id) ?? r.relocation, liftOn: r.liftOn, liftOff: r.liftOff,
      orderForm: r.orderForm, overtime: r.overtime, otDuty: duty.get(r.id) || 0, sealFee: r.sealFee, prb: r.prb, prbService: r.prbService,
      inspectorFee: p.inspectorFee || 0, er: p.er || 0, knock: p.knock || 0, tire: p.tire || 0, falseDecl: p.falseDecl || 0,
      detention: k.detention ?? r.detention, repairFee: r.repairFee,
      // คชจ. อื่นๆ = ของ ERP KOLA + ค่าใช้จ่ายอื่น ๆ ที่ ADMIN เพิ่มเอง (otherCosts — แสดงเป็นหัวข้อ/รายการในช่อง)
      otherFee: round2((k.otherFee ?? 0) + otherCostsTotal(otherCosts)), otherKola: k.otherFee ?? 0, otherCosts, note: r.note, port: '', importPort: r.port, docSentDate: r.docSentDate,
      shipping: who ? (who.code || who.name) : '', username: String(r.username || ''), invoiceNo: invs.get(r.blKey) || '', driver: '', settled: false,
      source: r.source, sheet: monthTabName(r.transportDate.slice(0, 7)), system: true,
      kola: kp ? { jobNo: kp.jobNo, claimedAt: kp.claimedAt, lines: kp.lines, cols: Object.keys(kp.totals) } : null,
      kolaDo: kolaPay ? 'ok' : 'unknown'
    };
  });
}

/**
 * แถวตารางขนส่งของระบบสำหรับใบแจ้งหนี้ค่าบริการตรวจปล่อย (service-invoices.ts) — BL ละแถว
 * เฉพาะแถวที่อยู่ในตารางขนส่งแล้ว · ไม่ถามยอด DO จาก ERP KOLA (ไม่ใช้ในใบค่าบริการ)
 */
export async function serviceRecords(from: string, to: string) {
  const recs = await db.select().from(transportRecords)
    .where(and(gte(transportRecords.transportDate, from), lte(transportRecords.transportDate, to), inTransportTable))
    .orderBy(asc(transportRecords.transportDate), asc(transportRecords.createdAt), asc(transportRecords.bl)).limit(5000);
  const parts = await settlementParts(recs);
  return recs.map((r) => {
    const p = parts.get(`${r.blKey}|${r.transportDate}`) || {};
    return {
      transportDate: r.transportDate, bl: r.bl, vessel: r.vessel, source: r.source, note: r.note, username: String(r.username || ''),
      containers: safeJson<string[]>(r.containersJson, []), quantity: Number(r.quantity) || 0, prbService: Number(r.prbService) || 0,
      inspectorFee: p.inspectorFee || 0, transit: p.transit || 0,
      er: p.er || 0, knock: p.knock || 0, tire: p.tire || 0, falseDecl: p.falseDecl || 0
    };
  });
}

// ---------------- ADMIN แก้ตารางขนส่ง (ตั้งแต่ ธ.ค. 69 = ตารางของระบบ) ----------------

/** ช่องที่ ADMIN แก้ได้ (คอลัมน์ที่เก็บใน transport_records) — คอลัมน์ที่ดึงจากใบปิดบัญชี/ใบแจ้งหนี้แก้ไม่ได้ */
const EDIT_MONEY = ['doFee', 'dem', 'extraMovement', 'storage', 'relocation', 'liftOn', 'liftOff', 'orderForm', 'overtime', 'sealFee', 'prb',
  'prbService', 'detention', 'repairFee'] as const;
const EDIT_TEXT: Record<string, { col: 'customer' | 'vessel' | 'note' | 'port'; max: number }> = {
  customer: { col: 'customer', max: 200 }, vessel: { col: 'vessel', max: 80 }, note: { col: 'note', max: 500 },
  importPort: { col: 'port', max: 60 }
};
const cntNo = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * แก้ 1 ช่องของแถวในตารางขนส่งของระบบ: { id, field, value } — field = key ของคอลัมน์ในหน้าตาราง
 *   เลข BL : เปลี่ยนเลข BL ในแพลนงานของวันนั้นตามด้วย (ไม่งั้นแถวหลุดจากตาราง — ตารางแสดงเฉพาะ BL ในแพลนที่ Confirm)
 *   วันที่ TRANSPORT : ย้ายวัน — แสดงในตารางเมื่อ BL อยู่ในแพลนที่ Confirm ของวันใหม่ (คืน hidden = true ถ้ายังไม่อยู่)
 *   CONTAINER NO. : เลขตู้คั่นด้วยขึ้นบรรทัด/จุลภาค/ช่องว่าง → จำนวนตู้ = จำนวนเลขตู้
 *   ชิปปิ้ง : username ของชิปปิ้งที่ยังทำงานอยู่ หรือว่าง
 */
export async function updateTransportRecord(body: ApiBody, actor: { username: string }): Promise<ApiResult> {
  const recId = text(body.id, 60), field = text(body.field, 40);
  const [rec] = recId ? await db.select().from(transportRecords).where(eq(transportRecords.id, recId)).limit(1) : [];
  if (!rec) return { ok: false, error: 'not_found' };
  const raw = body.value;
  const set: Partial<typeof transportRecords.$inferInsert> = {};
  let newBl = '';

  if ((EDIT_MONEY as readonly string[]).includes(field)) {
    const s = String(raw ?? '').replace(/,/g, '').trim();
    const n = s === '' ? 0 : Number(s);
    if (!Number.isFinite(n) || Math.abs(n) > 1e9) return { ok: false, error: 'bad_number' };
    (set as any)[field] = round2(n);
  } else if (EDIT_TEXT[field]) {
    set[EDIT_TEXT[field].col] = text(raw, EDIT_TEXT[field].max);
  } else if (field === 'eta') {
    const v = text(raw, 10);
    if (v && !realDate(v)) return { ok: false, error: 'bad_date' };
    set.eta = v;
  } else if (field === 'transportDate') {
    const v = text(raw, 10);
    if (!realDate(v)) return { ok: false, error: 'bad_date' };
    set.transportDate = v;
  } else if (field === 'bl') {
    newBl = text(raw, 120);
    if (!blKeyOf(newBl)) return { ok: false, error: 'bl_required' };
    set.bl = newBl; set.blKey = blKeyOf(newBl);
  } else if (field === 'containerNo') {
    const list = [...new Set(String(raw ?? '').split(/[\s,;]+/).map(cntNo).filter(Boolean))].slice(0, 200);
    set.containersJson = JSON.stringify(list); set.quantity = list.length;
  } else if (field === 'quantity') {
    const n = Number(String(raw ?? '').trim() || 0);
    if (!Number.isInteger(n) || n < 0 || n > 999) return { ok: false, error: 'bad_number' };
    set.quantity = n;
  } else if (field === 'otherCosts') {
    const groups = cleanOtherCosts(raw);
    if (!groups) return { ok: false, error: 'bad_number' };
    set.otherCostsJson = JSON.stringify(groups);
  } else if (field === 'shipping') {
    const u = text(raw, 60);
    if (u) {
      const [sh] = await db.select({ username: users.username }).from(users)
        .where(and(eq(users.username, u), eq(users.role, 'employee-shipping'), eq(users.active, true))).limit(1);
      if (!sh) return { ok: false, error: 'unknown_shipper' };
      set.username = String(sh.username);
    } else set.username = '';
  } else {
    return { ok: false, error: 'field_not_editable' };
  }

  const key = set.blKey ?? rec.blKey, date = set.transportDate ?? rec.transportDate;
  if (key !== rec.blKey || date !== rec.transportDate) {
    const [dup] = await db.select({ id: transportRecords.id }).from(transportRecords)
      .where(and(eq(transportRecords.blKey, key), eq(transportRecords.transportDate, date), ne(transportRecords.id, rec.id))).limit(1);
    if (dup) return { ok: false, error: 'duplicate_bl' };
  }
  const at = nowIso();
  await db.transaction(async (tx) => {
    await tx.update(transportRecords).set({ ...set, updatedBy: actor.username, updatedAt: at }).where(eq(transportRecords.id, rec.id));
    if (newBl && key !== rec.blKey) {
      await tx.update(jobPlanItems).set({ bl: newBl, updatedAt: at }).where(and(
        eq(jobPlanItems.inspectDate, rec.transportDate),
        sql`upper(regexp_replace(${jobPlanItems.bl}, '\\s+', '', 'g')) = ${rec.blKey}`
      ));
    }
  });
  const [row] = await systemRows(eq(transportRecords.id, rec.id));
  return { ok: true, row: row || null, hidden: !row };
}

/** ชิปปิ้งที่เลือกได้ในช่องชิปปิ้ง (ADMIN แก้ตาราง) */
export async function editableShippers() {
  const rows = await db.select({ username: users.username, name: users.name, code: users.shippingCode }).from(users)
    .where(and(eq(users.role, 'employee-shipping'), eq(users.active, true))).orderBy(asc(users.username));
  return rows.map((u) => ({ username: String(u.username), label: u.code || u.name || String(u.username) }));
}
