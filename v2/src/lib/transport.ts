import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { transportJobs, transportRecords } from '@/db/schema';
import { TRANSPORT_SOURCE_ORDER, TRANSPORT_SOURCE_STYLE } from './constants';
import { inConfirmedPlan } from './transport-records';
import { SYSTEM_FROM } from './transport-table';
import { safeJson } from './utils';

/** ตัดช่องว่าง จุด และ zero-width space ที่มักติดมาจากชีตงานขนส่ง */
const normPerson = (value: unknown) => String(value ?? '').toLowerCase().replace(/[\s​.]+/g, '');

type LookupUser = { username: string; name: string; shippingCode?: string };

export function personMatches(value: unknown, user: LookupUser) {
  const cell = normPerson(value);
  if (!cell) return false;
  // ตั้งรหัสชิปปิ้งไว้ = ใช้รหัสตรง ๆ อย่างเดียว แม่นกว่าเดาจากชื่อ
  const shippingCode = normPerson(user.shippingCode);
  if (shippingCode) return cell === shippingCode;
  for (const key of [normPerson(user.username), normPerson(user.name)]) {
    if (!key) continue;
    if (cell === key || (key.length >= 3 && cell.includes(key)) || (cell.length >= 3 && key.includes(cell))) return true;
  }
  return false;
}

function sourcePriority(source: unknown) {
  const value = String(source || '').toUpperCase();
  const index = TRANSPORT_SOURCE_ORDER.findIndex((item) => value.includes(item));
  return index < 0 ? TRANSPORT_SOURCE_ORDER.length : index;
}

/**
 * งานของชิปปิ้งในวันนั้น (หน้าปิดบัญชีของชิปปิ้ง → เลือก BL)
 *   ตั้งแต่ ธ.ค. 69 (SYSTEM_FROM): ตารางขนส่งของระบบเป็นฐานข้อมูลหลัก — BL ในแพลนที่ Confirm แล้ว ช่องชิปปิ้ง = ผู้ใช้คนนี้
 *   ก่อนหน้านั้น: ชีตงานขนส่ง (transport_jobs) จับชื่อ/รหัสชิปปิ้งในช่อง SHIPPING
 */
export async function lookupTransport(date: string, user: LookupUser) {
  if (date >= SYSTEM_FROM) return lookupSystem(date, user);
  const all = await db.select().from(transportJobs)
    .where(eq(transportJobs.transportDate, date))
    .orderBy(asc(transportJobs.id));
  const sourceRows = all.filter((row) => personMatches(row.shipping, user));

  type Group = {
    bl: string; port: string; customer: string;
    source: string; sheet: string; file: string;
    quantity: number; containers: Set<string>; rowCount: number; first: number;
  };
  const groups = new Map<string, Group>();

  for (const row of sourceRows) {
    // แถวเดียวกันของ BL เดียวกันรวมเป็นรายการเดียว (1 BL อาจมีหลายตู้หลายแถว)
    const key = String(row.bl || `(ไม่มีเลข BL) ${row.id}`).toUpperCase();
    if (!groups.has(key)) {
      groups.set(key, {
        bl: row.bl, port: row.port, customer: row.customer,
        source: row.sourceName, sheet: row.sourceSheet, file: row.sourceFile,
        quantity: 0, containers: new Set(), rowCount: 0, first: row.id
      });
    }
    const group = groups.get(key)!;
    if (!group.port) group.port = row.port;
    if (!group.customer) group.customer = row.customer;
    group.quantity += Number(row.quantity) || 0;
    if (row.containerNo) group.containers.add(String(row.containerNo).toUpperCase());
    group.rowCount++;
  }

  const rows = [...groups.values()]
    .sort((a, b) => sourcePriority(a.source) - sourcePriority(b.source) || a.first - b.first)
    .map((group) => ({
      bl: group.bl,
      port: group.port,
      customer: group.customer,
      // มีคอลัมน์จำนวนตู้ใช้อันนั้น ไม่มีก็นับเบอร์ตู้ที่ไม่ซ้ำ ไม่มีอีกก็นับจำนวนแถว
      containers: Math.round(group.quantity || group.containers.size || group.rowCount),
      // เลขตู้ของ BL — หน้าปิดบัญชีใช้ให้เลือกตู้ที่มีค่ายางเกิน / สำแดงเท็จ
      containerNos: [...group.containers],
      sheet: group.sheet,
      file: group.file,
      source: group.source,
      style: TRANSPORT_SOURCE_STYLE[group.source] || ''
    }));

  return {
    ok: true,
    rows,
    totalContainers: rows.reduce((sum, row) => sum + row.containers, 0),
    rowsMatched: sourceRows.length,
    scanned: [...new Set(sourceRows.map((row) => `${row.sourceFile}\0${row.sourceSheet}`))].map((key) => {
      const [file, sheet] = key.split('\0');
      return {
        file, sheet, used: true,
        matched: sourceRows.filter((row) => row.sourceFile === file && row.sourceSheet === sheet).length
      };
    }),
    sourceOrder: TRANSPORT_SOURCE_ORDER
  };
}

export async function transportDiagnostics() {
  const stats = await db.select({
    file: transportJobs.sourceFile,
    sheet: transportJobs.sourceSheet,
    rows: sql<number>`count(*)::int`,
    firstDate: sql<string>`min(${transportJobs.transportDate})`,
    lastDate: sql<string>`max(${transportJobs.transportDate})`
  })
    .from(transportJobs)
    .groupBy(transportJobs.sourceFile, transportJobs.sourceSheet)
    .orderBy(transportJobs.sourceFile, transportJobs.sourceSheet);

  const files = [...new Set(stats.map((row) => row.file || 'CSV import'))].map((name) => ({
    id: name, name, ok: true,
    tabs: stats.filter((row) => (row.file || 'CSV import') === name).length
  }));

  return {
    ok: true,
    files,
    sheetIds: [],
    sheetName: files.map((file) => file.name).join(' + '),
    countMode: 'auto',
    sourceOrder: TRANSPORT_SOURCE_ORDER,
    sheets: stats.map((row) => ({
      file: row.file || 'CSV import', sheet: row.sheet || 'ข้อมูลนำเข้า', rows: row.rows,
      usable: true, score: 7, found: {}, missing: [], headers: [],
      note: `${row.firstDate || '-'} ถึง ${row.lastDate || '-'}`
    }))
  };
}

/** ตั้งแต่ ธ.ค. 69 — จากตารางขนส่งของระบบ (transport_records) รูปแบบคำตอบเดียวกับแบบชีต */
async function lookupSystem(date: string, user: LookupUser) {
  const recs = await db.select().from(transportRecords)
    .where(and(eq(transportRecords.transportDate, date), eq(transportRecords.username, user.username), inConfirmedPlan))
    .orderBy(asc(transportRecords.createdAt), asc(transportRecords.bl));
  const sheet = 'ตารางขนส่ง (ระบบ)';
  const rows = recs
    .sort((a, b) => sourcePriority(a.source) - sourcePriority(b.source))
    .map((r) => {
      const containerNos = safeJson<string[]>(r.containersJson, []).map((c) => String(c).toUpperCase());
      return {
        bl: r.bl, port: r.port, customer: r.customer,
        containers: Math.round(r.quantity || containerNos.length || 1),
        containerNos, sheet, file: r.source, source: r.source,
        style: TRANSPORT_SOURCE_STYLE[r.source] || ''
      };
    });
  return {
    ok: true,
    rows,
    totalContainers: rows.reduce((sum, row) => sum + row.containers, 0),
    rowsMatched: recs.length,
    scanned: [...new Set(recs.map((r) => r.source))].map((file) => ({
      file, sheet, used: true, matched: recs.filter((r) => r.source === file).length
    })),
    sourceOrder: TRANSPORT_SOURCE_ORDER,
    system: true
  };
}
