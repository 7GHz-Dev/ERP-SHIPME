import { asc, desc, gte } from 'drizzle-orm';
import { db } from '@/db';
import { transportRecords } from '@/db/schema';
import { checkRecord, indexSheet, sheetRows, type Diff, type SheetRow } from './sheet-check-rules';
import { realDate, text } from './transport-clean';
import { nowIso, safeJson } from './utils';
import type { ApiBody, ApiResult } from './types';

/**
 * หน้า "ตรวจข้อมูลกับชีต" (admin เท่านั้น) — ผู้ใช้กำหนด 7 ธ.ค. 69
 * เทียบทุก BL ในตารางขนส่งของระบบ (transport_records) กับชีต Transport Request ว่าช่องไหนไม่ตรงกัน — อ่านอย่างเดียว ไม่แก้ทั้งสองฝั่ง
 *
 * ชีตไฟล์เดียวมี 2 แท็บตามไฟล์งาน: MAESOT FREEZONE · TRANSIT — ชุดเดียวกับที่ ERP-KOLA อ่าน
 * อ่านสดทุกครั้งที่กดตรวจ ผ่านลิงก์ export CSV ของ Google (ชีตต้องเปิดสิทธิ์ "ทุกคนที่มีลิงก์ดูได้" — ปิดสิทธิ์ = แท็บนั้นขึ้นว่าอ่านไม่ได้)
 *
 * ID ของชีตอยู่ใน env TRANSPORT_REQUEST_SHEET_ID เท่านั้น ไม่ใส่ในโค้ด — ชีตเปิดด้วยลิงก์ได้ ID จึงเท่ากับกุญแจเปิดข้อมูลลูกค้าทั้งแผ่น
 * และ repo นี้เปิดสาธารณะ · ไม่ตั้ง = sheet_not_configured · แท็บเปลี่ยนได้ที่ TRANSPORT_REQUEST_SHEET_GID · TRANSPORT_REQUEST_TRANSIT_GID
 */
const sheetId = () => (process.env.TRANSPORT_REQUEST_SHEET_ID || '').trim();
const TABS = [
  { source: 'MAESOT FREEZONE', gid: (process.env.TRANSPORT_REQUEST_SHEET_GID || '727115354').trim() },
  { source: 'TRANSIT', gid: (process.env.TRANSPORT_REQUEST_TRANSIT_GID || '983177311').trim() },
];
const FETCH_MS = 20_000;

type Tab = { source: string; gid: string; rows: number; error: string; index: Map<string, SheetRow[]> };

async function readTab(tab: { source: string; gid: string }): Promise<Tab> {
  const fail = (error: string): Tab => ({ ...tab, rows: 0, error, index: new Map() });
  try {
    const res = await fetch(
      `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId())}/export?format=csv&gid=${encodeURIComponent(tab.gid)}`,
      { cache: 'no-store', signal: AbortSignal.timeout(FETCH_MS) });
    // ชีตที่ไม่ได้เปิดสิทธิ์ตอบเป็นหน้าเข้าสู่ระบบ (HTML) ไม่ใช่ CSV
    if (!res.ok || !(res.headers.get('content-type') || '').includes('text/csv')) return fail('unreadable');
    const rows = sheetRows(await res.text());
    return rows.length ? { ...tab, rows: rows.length, error: '', index: indexSheet(rows) } : fail('no_header');
  } catch {
    return fail('unreachable');
  }
}

/**
 * body.from = วันลากตั้งแต่ (yyyy-MM-dd) · ไม่ส่ง / ผิดรูปแบบ = ทุกแถว
 * สถานะราย BL: match (ตรงทุกช่อง) · diff (มีช่องไม่ตรง) · missing (ไม่พบ BL ในชีต) · unread (อ่านแท็บของไฟล์งานนั้นไม่ได้)
 */
export async function sheetCheck(body: ApiBody): Promise<ApiResult> {
  if (!sheetId()) return { ok: false, error: 'sheet_not_configured' };
  const from = realDate(text(body.from, 10)) ? text(body.from, 10) : '';
  const recs = await db.select({
    bl: transportRecords.bl, transportDate: transportRecords.transportDate, eta: transportRecords.eta, source: transportRecords.source,
    customer: transportRecords.customer, quantity: transportRecords.quantity, containersJson: transportRecords.containersJson,
    vessel: transportRecords.vessel, vesselName: transportRecords.vesselName, port: transportRecords.port,
  }).from(transportRecords).where(from ? gte(transportRecords.transportDate, from) : undefined)
    .orderBy(desc(transportRecords.transportDate), asc(transportRecords.bl));

  const tabs = await Promise.all(TABS.map(readTab));
  const tabOf = new Map(tabs.map((t) => [t.source, t]));
  const summary = { total: recs.length, match: 0, diff: 0, missing: 0, unread: 0 };
  const fields: Record<string, number> = {};

  const items = recs.map((r) => {
    const tab = tabOf.get(r.source);
    const base = { bl: r.bl, transportDate: r.transportDate, source: r.source, customer: r.customer, gid: tab?.gid ?? '' };
    if (!tab || tab.error) {
      summary.unread += 1;
      return { ...base, status: 'unread', diffs: [] as Diff[], sheetRow: null, sheetRows: 0 };
    }
    const res = checkRecord({
      bl: r.bl, transportDate: r.transportDate, eta: r.eta, customer: r.customer, quantity: r.quantity,
      containers: safeJson<string[]>(r.containersJson, []), vessel: r.vessel, vesselName: r.vesselName, port: r.port,
    }, tab.index);
    summary[res.status] += 1;
    for (const d of res.diffs) fields[d.field] = (fields[d.field] || 0) + 1;
    return { ...base, ...res };
  });

  return {
    ok: true, checkedAt: nowIso(), from, sheetId: sheetId(),
    tabs: tabs.map((t) => ({ source: t.source, gid: t.gid, rows: t.rows, error: t.error })),
    summary, fields, items,
  };
}
