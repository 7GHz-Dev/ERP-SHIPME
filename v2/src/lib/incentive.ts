import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import { db } from '@/db';
import { appOptions, jobPlanItems, transportJobs, users } from '@/db/schema';
import { guard } from './auth';
import type { ApiBody, ApiResult } from './types';
import { nowIso } from './utils';

/**
 * สรุปเบี้ยขยันชิปปิ้งรายเดือน (ADMIN) — แทนชีตที่กรอกมือ (ผู้ใช้กำหนด 21 ธ.ค. 69)
 *
 * 4 ตาราง วันที่ × ชิปปิ้ง:
 *   free    ตรวจปล่อยฟรีโซน        50/ตู้   ┐ ระบบนับให้: ตั้งแต่ ธ.ค. 69 จากแพลนงาน (1 แถว = 1 ตู้)
 *   transit ตรวจปล่อย (ผ่านแดน)    100/ตู้  ┘            ก่อนหน้านั้นจากชีตงานขนส่ง (transport_jobs)
 *   agri    ผ่านเกษตร, ป่าไม้       200/ชุด  ┐ ระบบไม่มีข้อมูล — กรอกเอง
 *   should  Should be & ยกเลิกใบขน  300/ชุด  ┘
 * ช่องที่กรอกเองทับค่าที่ระบบนับเสมอ (ล้างช่อง = กลับไปใช้ค่าของระบบ)
 * OT 500/วัน — เลือกวันรายคนในหน้าต่างรายงานรายคน (ผู้ใช้กำหนด 25 ธ.ค. 69) ไม่รวมใน 4 ตาราง
 * เก็บเฉพาะค่าที่กรอกเองใน app_options 'incentive:<yyyy-MM>' — ค่าที่นับได้อ่านสดทุกครั้ง แพลนเปลี่ยนยอดเปลี่ยนตาม
 */
export const INCENTIVE_TABLES = [
  { key: 'free', rate: 50 }, { key: 'transit', rate: 100 }, { key: 'agri', rate: 200 }, { key: 'should', rate: 300 }
] as const;
/** OT ชิปปิ้ง บาท/วัน */
export const OT_RATE = 500;
export type IncentiveTable = (typeof INCENTIVE_TABLES)[number]['key'];
const TABLE_KEYS = INCENTIVE_TABLES.map((t) => t.key) as string[];
/** แพลนงานมีครบทุกงานตั้งแต่เดือนนี้ (ก่อนหน้านั้นลงแพลนบางวัน) */
const PLAN_FROM = '2026-12';
/** ลำดับคอลัมน์ตามชีตเดิม — ชิปปิ้งคนอื่นที่มีงานในเดือนนั้นต่อท้าย */
const BASE_SHIPPERS = [
  { username: 'folk', name: 'ชิปปิ้งโฟค' }, { username: 'best', name: 'ชิปปิ้งเบส' },
  { username: 'aun', name: 'ชิปปิ้งอั๋น' }, { username: 'non', name: 'ชิปปิ้งนนท์' }
];

export type DayMark = { color?: 'red' | 'orange' | 'none'; closed?: boolean; note?: string };
export type IncentiveManual = {
  /** 'free|5|folk' → จำนวนที่กรอกเอง */
  cells: Record<string, number>;
  /** 'free|kola' / 'free|other' → ช่อง KOLA / อื่นๆ หัวตาราง */
  heads: Record<string, number>;
  days: Record<string, DayMark>;
  /** '5|folk' → 1 = วันที่ 5 มี OT */
  ot: Record<string, number>;
};
type Counts = Record<string, number>;   // 'free|5|folk' → จำนวนที่ระบบนับ

const optionKey = (month: string) => `incentive:${month}`;
export const validMonth = (m: unknown) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(String(m ?? ''));
export const daysInMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();

function parseManual(json: string | undefined): IncentiveManual {
  let v: Partial<IncentiveManual> = {};
  try { v = JSON.parse(json || '{}') || {}; } catch { v = {}; }
  return { cells: v.cells || {}, heads: v.heads || {}, days: v.days || {}, ot: v.ot || {} };
}

/**
 * เดือนก่อนมีแพลน (ชีตงานขนส่ง) — นับคู่ BL + เลขตู้ไม่ซ้ำ ข้ามแถวที่ไม่มีเลขตู้
 * ชีตมีแถวว่างที่ลาก BL ลงมา (เช่น 272206078 วันที่ 24 ก.ค. 69: 83 แถว ตู้จริง 1 ตู้ → นนท์ขึ้น 88 ตู้ผ่านแดน)
 * นับคู่กับ BL เพราะรถ RORO ใช้คำว่า "RORO" แทนเลขตู้ (BL ละคัน)
 */
async function sheetCounts(from: string, to: string) {
  const rows = await db.execute(sql`
    select j.transport_date as date, lower(trim(j.shipping)) as who, upper(j.source_file) like '%TRANSIT%' as transit,
      count(distinct (upper(regexp_replace(coalesce(j.bl, ''), '\\s+', '', 'g')), upper(regexp_replace(x, '\\s+', '', 'g'))))::int as n
    from ${transportJobs} j cross join lateral unnest(regexp_split_to_array(coalesce(j.container_no, ''), '[\\n,]+')) as x
    where j.transport_date between ${from} and ${to} and regexp_replace(x, '\\s+', '', 'g') <> ''
    group by 1, 2, 3`);
  return (rows as unknown as { date: string; who: string | null; transit: boolean; n: number }[])
    .map((r) => ({ date: r.date, who: r.who ?? '', transit: !!r.transit, n: Number(r.n) }));
}

/** นับตู้ต่อวันต่อชิปปิ้ง — ชื่อชิปปิ้งเป็นตัวเล็ก ('' = ยังไม่กำหนด) */
async function autoCounts(month: string): Promise<Counts> {
  const from = `${month}-01`, to = `${month}-31`;
  const rows = month >= PLAN_FROM
    ? await db.select({
      date: jobPlanItems.inspectDate, who: sql<string>`lower(trim(${jobPlanItems.username}::text))`,
      transit: sql<boolean>`upper(${jobPlanItems.source}) like '%TRANSIT%'`, n: sql<number>`count(*)`.mapWith(Number)
    }).from(jobPlanItems).where(and(gte(jobPlanItems.inspectDate, from), lte(jobPlanItems.inspectDate, to))).groupBy(sql`1, 2, 3`)
    : await sheetCounts(from, to);
  const out: Counts = {};
  for (const r of rows) {
    const k = `${r.transit ? 'transit' : 'free'}|${Number(r.date.slice(8, 10))}|${r.who}`;
    out[k] = (out[k] || 0) + r.n;
  }
  return out;
}

export async function incentiveData(month: string) {
  const [auto, saved, staff] = await Promise.all([
    autoCounts(month),
    db.select({ v: appOptions.valueJson }).from(appOptions).where(eq(appOptions.key, optionKey(month))).limit(1),
    db.select({ username: users.username, name: users.name }).from(users).where(eq(users.role, 'employee-shipping')).orderBy(asc(users.username))
  ]);
  const manual = parseManual(saved[0]?.v);
  const used = new Set([...[...Object.keys(auto), ...Object.keys(manual.cells)].map((k) => k.split('|')[2]), ...Object.keys(manual.ot).map((k) => k.split('|')[1])]);
  const base = new Set(BASE_SHIPPERS.map((s) => s.username));
  const shippers = [...BASE_SHIPPERS, ...staff.map((u) => ({ username: String(u.username).toLowerCase(), name: u.name || String(u.username) }))
    .filter((u) => !base.has(u.username) && used.has(u.username))];
  // ตู้ที่ไม่มีคอลัมน์ให้ลง (ยังไม่กำหนดชิปปิ้ง / ชิปปิ้งนอก) — แจ้งไว้ ไม่ให้หายไปเงียบ ๆ
  const known = new Set(shippers.map((s) => s.username));
  const skipped: Record<string, number> = {};
  for (const [k, n] of Object.entries(auto)) {
    const who = k.split('|')[2];
    if (!known.has(who)) { skipped[who] = (skipped[who] || 0) + n; delete auto[k]; }
  }
  return {
    ok: true, month, days: daysInMonth(month), source: month >= PLAN_FROM ? 'plan' : 'sheet',
    tables: INCENTIVE_TABLES, otRate: OT_RATE, shippers, auto, manual, skipped: Object.entries(skipped).map(([name, count]) => ({ name, count }))
  };
}

export async function incentiveLoad(body: ApiBody): Promise<ApiResult> {
  const s = await guard(body, ['admin']);
  if (s.error) return s.error;
  if (!validMonth(body.month)) return { ok: false, error: 'bad_month' };
  return incentiveData(String(body.month));
}

const count = (v: unknown) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 9999 ? n : undefined;   // undefined = ใช้ไม่ได้
};

/** แก้ทีละช่อง — คืน false ถ้าข้อมูลไม่ถูกต้อง (ไม่แตะค่าเดิม) */
export function applyIncentivePatch(m: IncentiveManual, month: string, p: ApiBody): boolean {
  const put = (rec: Record<string, number>, key: string, raw: unknown) => {
    const n = count(raw);
    if (n === undefined) return false;
    if (n === null) delete rec[key]; else rec[key] = n;
    return true;
  };
  const day = Number(p.day), dayOk = Number.isInteger(day) && day >= 1 && day <= daysInMonth(month);
  const who = String(p.username ?? '').trim().toLowerCase(), whoOk = /^[a-z0-9._-]{1,60}$/.test(who);
  if (p.kind === 'ot') {
    if (!dayOk || !whoOk || typeof p.on !== 'boolean') return false;
    if (p.on) m.ot[`${day}|${who}`] = 1; else delete m.ot[`${day}|${who}`];
    return true;
  }
  if (p.kind === 'cell') {
    if (!TABLE_KEYS.includes(String(p.table)) || !dayOk || !whoOk) return false;
    return put(m.cells, `${p.table}|${day}|${who}`, p.value);
  }
  if (p.kind === 'head') {
    if (!TABLE_KEYS.includes(String(p.table)) || !['kola', 'other'].includes(String(p.field))) return false;
    return put(m.heads, `${p.table}|${p.field}`, p.value);
  }
  if (p.kind === 'day') {
    if (!dayOk || !['', 'red', 'orange', 'none'].includes(String(p.color ?? ''))) return false;
    const mark: DayMark = {};
    if (p.color) mark.color = p.color;
    if (p.closed === true) mark.closed = true;
    const note = String(p.note ?? '').trim().slice(0, 200);
    if (note) mark.note = note;
    if (Object.keys(mark).length) m.days[day] = mark; else delete m.days[day];
    return true;
  }
  return false;
}

/** บันทึกหนึ่งช่อง: { month, kind:'cell'|'head'|'day'|'ot', … } — ล็อกต่อเดือน กรอกรัว ๆ หรือสองเครื่องพร้อมกันไม่ทับกัน */
export async function incentiveSave(body: ApiBody): Promise<ApiResult> {
  const s = await guard(body, ['admin']);
  if (s.error) return s.error;
  if (!validMonth(body.month)) return { ok: false, error: 'bad_month' };
  const month = String(body.month), key = optionKey(month);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
    const [row] = await tx.select({ v: appOptions.valueJson }).from(appOptions).where(eq(appOptions.key, key)).limit(1);
    const manual = parseManual(row?.v);
    if (!applyIncentivePatch(manual, month, body)) return { ok: false, error: 'bad_value' };
    const valueJson = JSON.stringify(manual), updatedAt = nowIso();
    await tx.insert(appOptions).values({ key, valueJson, updatedAt }).onConflictDoUpdate({ target: appOptions.key, set: { valueJson, updatedAt } });
    return { ok: true };
  });
}
