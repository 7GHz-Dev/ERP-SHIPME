import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { db } from '@/db';
import { appOptions, jobPlanItems, overtimeRequests } from '@/db/schema';
import { activeShippers } from './plans';
import { settlementExtrasToTransport } from './settlement-transport';
import { blKeyOf } from './transport-clean';
import type { ApiBody, ApiResult } from './types';
import { SYSTEM_FROM } from './transport-table';
import { id, nowIso, safeJson, validYmd, ymd } from './utils';

/**
 * แพลนงาน → เวรขอล่วงเวลา (ไม่รวมปิดบัญชี) — ผู้ใช้กำหนด 9 ธ.ค. 69
 *
 * 1 รายการ = ชิปปิ้ง 1 คนไปขอล่วงเวลา "วันที่ขอ" 1 วัน ครอบคลุมได้หลายวันตรวจปล่อย
 *   เช่น ขอวันศุกร์ที่ 4 สำหรับตรวจปล่อยเสาร์ที่ 5 + จันทร์ที่ 7 — ตั้งคู่วันที่ ตั้งค่าระบบ → เวรขอล่วงเวลา
 *   ไม่ได้ตั้ง = ตรวจปล่อยวันถัดไป
 * ผู้จัดการ / admin เลือกวันที่ขอ → ติ๊กชุดงาน (1 BL = 1 ชุด) จากแพลนของวันตรวจปล่อยเหล่านั้น → เลือกชิปปิ้ง → บันทึก
 * 1 ชุด = 2 ใบ ใบละ 200 บาท = 400 บาท · แยกตามวันตรวจปล่อย แล้วตามตารางต้นทาง (แม่สอดฟรีโซน / ผ่านแดน)
 * หน้าเว็บสร้างรูปข้อความจากรายการที่บันทึกแล้ว (plan-overtime.js)
 * BL + วันตรวจปล่อยเดียวกันอยู่ได้รายการเดียว (กันนับซ้ำ) · ไม่เกี่ยวกับใบปิดบัญชี
 * ตารางขนส่ง (งานตั้งแต่ ธ.ค. 69): บันทึก / แก้ / ลบ → คิดคอลัมน์ค่าล่วงเวลาของ BL ใหม่ = ใบปิดบัญชี + รายการนี้ (settlement-transport.ts)
 */

export const OT_SLIPS_PER_SET = 2;
export const OT_SLIP_PRICE = 200;
const MAX_SETS = 100;
const MAX_DATES = 7;
const DATES_KEY = 'overtimeDutyDates';

/**
 * date = วันตรวจปล่อยของ BL (รายการเก่าก่อนมีช่องนี้ = วันที่ของรายการ)
 * owner / ownerName = ชิปปิ้งของ BL ในแพลนตอนบันทึก (แสดงในวงเล็บท้าย BL ในรูป — หน้าเว็บใช้ของแพลนปัจจุบันก่อน)
 */
export type OtItem = { bl: string; date?: string; source: string; group: string; slips: number; amount: number; owner?: string; ownerName?: string };
/** username = ชิปปิ้งที่ไปขอวันนั้น (ตั้งไว้ = หน้าเวรขอล่วงเวลาเลือกให้) */
export type OtDateRule = { request: string; dates: string[]; username?: string };

/** ตารางต้นทางของแพลน → ชื่อกลุ่มในรูป */
export function otGroup(source: string) {
  const s = String(source || '').toUpperCase();
  if (s.includes('TRANSIT')) return 'ผ่านแดน';
  if (s.includes('FREEZONE') || s.includes('FREE ZONE')) return 'แม่สอดฟรีโซน';
  return 'อื่น ๆ';
}
const GROUP_ORDER = ['แม่สอดฟรีโซน', 'ผ่านแดน', 'อื่น ๆ'];

/** เรียงรายการ: วันตรวจปล่อย → กลุ่มแม่สอดฟรีโซน → ผ่านแดน → อื่น ๆ (ในกลุ่มคงลำดับเดิม) */
export function otSort(items: OtItem[]) {
  return items.map((item, i) => ({ item, i }))
    .sort((a, b) => String(a.item.date || '').localeCompare(String(b.item.date || ''))
      || (GROUP_ORDER.indexOf(a.item.group) - GROUP_ORDER.indexOf(b.item.group)) || a.i - b.i)
    .map((x) => x.item);
}

const cleanDate = (value: unknown) => {
  const raw = String(value ?? '').trim();
  if (!validYmd(raw)) return '';
  const [y, m, d] = raw.split('-');
  const out = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return Number.isNaN(Date.parse(`${out}T00:00:00Z`)) ? '' : out;
};
export const shiftDay = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 864e5).toISOString().slice(0, 10);
/** วันตรวจปล่อยของรายการ (รายการเก่าไม่มี date = วันที่ของรายการ) */
export const itemDate = (item: { date?: string }, listDate: string) => cleanDate(item?.date) || listDate;

// ---------------- ตั้งค่า: วันที่ขอ → วันตรวจปล่อย ----------------

/** ตัวตรวจค่าตั้ง — วันซ้ำ / ผิดรูปแบบทิ้ง · วันตรวจปล่อยต้องหลังวันที่ขอ (ไม่เกิน 14 วัน)
 *  ไม่มีวันแต่เลือกชิปปิ้ง = วันถัดไป · ไม่มีทั้งสองอย่าง = ไม่มีกติกา */
export function cleanRule(input: unknown): OtDateRule | null {
  const request = cleanDate((input as any)?.request);
  if (!request) return null;
  const raw: unknown[] = Array.isArray((input as any)?.dates) ? (input as any).dates : [];
  const dates = [...new Set(raw.map(cleanDate))]
    .filter((d) => !!d && d > request && d <= shiftDay(request, 14)).sort().slice(0, MAX_DATES);
  const username = String((input as any)?.username ?? '').trim().slice(0, 60);
  if (!dates.length && username) dates.push(shiftDay(request, 1));
  if (!dates.length) return null;
  return username ? { request, dates, username } : { request, dates };
}

async function readRules(): Promise<OtDateRule[]> {
  const [row] = await db.select({ v: appOptions.valueJson }).from(appOptions).where(eq(appOptions.key, DATES_KEY)).limit(1);
  return safeJson<unknown[]>(row?.v, []).map(cleanRule).filter((r): r is OtDateRule => !!r);
}

/** วันตรวจปล่อยของวันที่ขอ — ตั้งไว้ใช้ที่ตั้ง · ไม่ได้ตั้ง = วันถัดไป */
export function datesFor(rules: OtDateRule[], request: string) {
  const rule = rules.find((r) => r.request === request);
  return { dates: rule ? rule.dates : [shiftDay(request, 1)], custom: !!rule, username: rule?.username || '' };
}

/** หน้าตั้งค่า: กติกาตั้งแต่ 30 วันก่อนวันนี้ */
export async function overtimeDatesLoad(): Promise<ApiResult> {
  const from = shiftDay(ymd(), -30);
  const [rules, shippers] = await Promise.all([readRules(), activeShippers()]);
  return { ok: true, rules: rules.filter((r) => r.request >= from).sort((a, b) => a.request.localeCompare(b.request)), shippers };
}

/** บันทึก / ลบกติกาของวันที่ขอ 1 วัน — dates ว่าง = ลบ (กลับเป็นวันถัดไป) · เก็บย้อนหลังไม่เกิน 180 วัน */
export async function overtimeDatesSave(body: ApiBody): Promise<ApiResult> {
  const request = cleanDate(body.request);
  if (!request) return { ok: false, error: 'bad_date' };
  const username = String(body.username ?? '').trim();
  if (username && !(await activeShippers()).some((x) => x.username.toLowerCase() === username.toLowerCase())) {
    return { ok: false, error: 'unknown_shipper' };
  }
  const rule = cleanRule({ request, dates: body.dates, username });
  if (!rule && Array.isArray(body.dates) && body.dates.length) return { ok: false, error: 'ot_bad_dates' };
  const keepFrom = shiftDay(ymd(), -180);
  const rules = (await readRules()).filter((r) => r.request !== request && r.request >= keepFrom);
  if (rule) rules.push(rule);
  rules.sort((a, b) => a.request.localeCompare(b.request));
  const at = nowIso();
  await db.insert(appOptions).values({ key: DATES_KEY, valueJson: JSON.stringify(rules), updatedAt: at })
    .onConflictDoUpdate({ target: appOptions.key, set: { valueJson: JSON.stringify(rules), updatedAt: at } });
  return overtimeDatesLoad();
}

// ---------------- รายการขอล่วงเวลา ----------------

type PlanSet = { bl: string; key: string; date: string; source: string; group: string; customer: string; port: string; containers: number; username: string };

/** ชุดงานของแพลนวันนั้น — 1 BL = 1 ชุด (หลายตู้รวมเป็นชุดเดียว) เรียงตามลำดับในแพลน */
async function planSets(date: string): Promise<PlanSet[]> {
  const rows = await db.select().from(jobPlanItems).where(eq(jobPlanItems.inspectDate, date)).orderBy(asc(jobPlanItems.seq));
  const sets = new Map<string, PlanSet>();
  for (const row of rows) {
    const key = blKeyOf(row.bl);
    if (!key) continue;
    const cur = sets.get(key);
    if (cur) { cur.containers += 1; if (!cur.username && row.username) cur.username = String(row.username); continue; }
    sets.set(key, {
      bl: row.bl.trim(), key, date, source: row.source, group: otGroup(row.source), customer: row.customer,
      port: row.port, containers: 1, username: String(row.username || '')
    });
  }
  return [...sets.values()];
}

function view(row: typeof overtimeRequests.$inferSelect) {
  const items = safeJson<OtItem[]>(row.itemsJson, []).map((it) => ({ ...it, date: itemDate(it, row.requestDate) }));
  return {
    id: row.id, date: row.requestDate, username: String(row.username), shipperName: row.shipperName,
    items, sets: row.sets, slips: row.slips, amount: row.amount,
    createdBy: String(row.createdBy), createdAt: row.createdAt, updatedBy: String(row.updatedBy), updatedAt: row.updatedAt
  };
}
type OtList = ReturnType<typeof view>;

async function listsBetween(from: string, to: string) {
  const rows = await db.select().from(overtimeRequests)
    .where(and(gte(overtimeRequests.requestDate, from), lte(overtimeRequests.requestDate, to))).orderBy(asc(overtimeRequests.createdAt));
  return rows.map(view);
}
const listsOf = (request: string) => listsBetween(request, request);

/** "วันตรวจปล่อย|BL" → ชื่อชิปปิ้งของรายการอื่น (ติ๊กซ้ำไม่ได้) — ดูรายการที่ขอย้อนไป 14 วันก่อนวันตรวจปล่อยแรก */
async function takenFor(dates: string[], exceptId: string) {
  const taken: Record<string, string> = {};
  if (!dates.length) return taken;
  const sorted = [...dates].sort();
  for (const l of await listsBetween(shiftDay(sorted[0], -14), sorted[sorted.length - 1])) {
    if (l.id === exceptId) continue;
    for (const it of l.items) if (dates.includes(it.date)) taken[`${it.date}|${blKeyOf(it.bl)}`] = l.shipperName || l.username;
  }
  return taken;
}

export async function overtimeLoad(body: ApiBody): Promise<ApiResult> {
  const date = cleanDate(body.date);
  if (!date) return { ok: false, error: 'bad_date' };
  const rules = await readRules();
  const { dates, custom, username: dutyUser } = datesFor(rules, date);
  // วันที่ไปขอที่ตั้งไว้ (ตั้งแต่ 7 วันก่อน) — ปุ่มลัดบนหน้าเวรขอล่วงเวลา
  const upcoming = rules.filter((r) => r.request >= shiftDay(ymd(), -7)).sort((a, b) => a.request.localeCompare(b.request)).slice(0, 20);
  const [setsByDate, lists, shippers, taken] = await Promise.all([
    Promise.all(dates.map(planSets)), listsOf(date), activeShippers(), takenFor(dates, '')
  ]);
  return {
    ok: true, date, dates, customDates: custom, dutyUser, rules: upcoming, sets: setsByDate.flat(), lists, shippers, taken,
    slipsPerSet: OT_SLIPS_PER_SET, slipPrice: OT_SLIP_PRICE
  };
}

/** body: { date (วันที่ขอ), id?, username, sets:[{ bl, date (วันตรวจปล่อย) }] } */
export async function overtimeSave(body: ApiBody, user: { username: string }): Promise<ApiResult> {
  const date = cleanDate(body.date);
  if (!date) return { ok: false, error: 'bad_date' };
  const editId = String(body.id || '').trim();
  const raw: unknown[] = Array.isArray(body.sets) ? body.sets : [];
  const wanted = raw.map((s: any) => ({ bl: String(s?.bl ?? '').trim(), date: cleanDate(s?.date) })).filter((s) => s.bl && s.date);
  if (!wanted.length) return { ok: false, error: 'ot_no_sets' };
  if (wanted.length > MAX_SETS) return { ok: false, error: 'ot_too_many' };
  const username = String(body.username || '').trim();
  const shippers = await activeShippers();
  const nameOf = (u: string) => shippers.find((s) => s.username.toLowerCase() === u.toLowerCase())?.name || u;
  const shipper = shippers.find((s) => s.username.toLowerCase() === username.toLowerCase());
  if (!shipper) return { ok: false, error: 'unknown_shipper' };

  const { dates } = datesFor(await readRules(), date);
  const lists = await listsOf(date);
  const mine: OtList | null = editId ? lists.find((l) => l.id === editId) || null : null;
  if (editId && !mine) return { ok: false, error: 'not_found' };
  const old = new Map((mine?.items || []).map((it) => [`${it.date}|${blKeyOf(it.bl)}`, it]));
  const allDates = [...new Set([...dates, ...wanted.map((w) => w.date)])];
  const [setsByDate, taken] = await Promise.all([Promise.all(dates.map(planSets)), takenFor(allDates, editId)]);
  const bySet = new Map(setsByDate.flat().map((s) => [`${s.date}|${s.key}`, s]));

  const items: OtItem[] = [];
  const seen = new Set<string>();
  for (const w of wanted) {
    const k = `${w.date}|${blKeyOf(w.bl)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (taken[k]) return { ok: false, error: 'ot_bl_taken', detail: `${w.bl} — ${taken[k]}` };
    const prev = old.get(k);
    // BL ต้องอยู่ในแพลนของวันตรวจปล่อยที่ผูกกับวันที่ขอ (ของเดิมในรายการที่แก้ เก็บไว้ได้แม้แพลน / ค่าตั้งเปลี่ยนแล้ว)
    const set = bySet.get(k);
    if (!set && !prev) return { ok: false, error: 'ot_not_in_plan', detail: w.bl };
    const source = set?.source ?? prev!.source;
    const owner = set ? set.username : prev?.owner || '';
    items.push({
      bl: set?.bl ?? prev!.bl, date: w.date, source, group: otGroup(source),
      slips: prev?.slips ?? OT_SLIPS_PER_SET, amount: prev?.amount ?? OT_SLIPS_PER_SET * OT_SLIP_PRICE,
      owner, ownerName: owner ? nameOf(owner) : (set ? '' : prev?.ownerName || '')
    });
  }
  const sorted = otSort(items);
  const values = {
    username: shipper.username, shipperName: shipper.name || shipper.username,
    itemsJson: JSON.stringify(sorted), sets: sorted.length,
    slips: sorted.reduce((a, it) => a + it.slips, 0), amount: sorted.reduce((a, it) => a + it.amount, 0),
    updatedBy: user.username, updatedAt: nowIso()
  };
  // BL ของรายการ (รวมที่ถูกเอาออกตอนแก้ — ยอดกลับไปเหลือเฉพาะใบปิดบัญชี) ที่วันตรวจปล่อยของแต่ละตัว
  const touched = [...sorted, ...(mine?.items || [])].map((it) => ({ bl: it.bl, date: it.date || date }));
  let rowId = mine?.id || '';
  if (mine) {
    await db.update(overtimeRequests).set(values).where(and(eq(overtimeRequests.id, mine.id), eq(overtimeRequests.requestDate, date)));
  } else {
    rowId = id('ot_');
    await db.insert(overtimeRequests).values({ id: rowId, requestDate: date, ...values, createdBy: user.username, createdAt: values.updatedAt });
  }
  const table = await settlementExtrasToTransport(touched, `overtime:${user.username}`);
  return { ok: true, id: rowId, lists: await listsOf(date), taken: await takenFor(dates, ''), table: tableResult(table, touched) };
}

/** ผลลงตารางขนส่ง → หน้าเว็บ (งานก่อน ธ.ค. 69 ไม่มีตารางของระบบ = skipped) */
function tableResult(r: Awaited<ReturnType<typeof settlementExtrasToTransport>>, jobs: { date: string }[]) {
  return { skipped: jobs.every((j) => j.date < SYSTEM_FROM), updated: r.updated, missing: r.missing, error: 'error' in r ? r.error : undefined };
}

export async function overtimeDelete(body: ApiBody, user: { username: string }): Promise<ApiResult> {
  const rid = String(body.id || '').trim();
  if (!rid) return { ok: false, error: 'not_found' };
  const [row] = await db.delete(overtimeRequests).where(eq(overtimeRequests.id, rid))
    .returning({ date: overtimeRequests.requestDate, itemsJson: overtimeRequests.itemsJson });
  if (!row) return { ok: false, error: 'not_found' };
  const touched = safeJson<OtItem[]>(row.itemsJson, []).map((it) => ({ bl: it.bl, date: itemDate(it, row.date) }));
  const table = await settlementExtrasToTransport(touched, `overtime:${user.username}`);
  const { dates } = datesFor(await readRules(), row.date);
  return { ok: true, lists: await listsOf(row.date), taken: await takenFor(dates, ''), table: tableResult(table, touched) };
}
