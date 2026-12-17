import crypto from 'node:crypto';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { appOptions, jobEvents, jobPlanItems, jobSteps, releaseCards, users } from '@/db/schema';
import { lineMode, pushToDriver, replyLine } from './coord-line';
import { contextToken } from './line-accounts';
import { loadBatch, logEvents } from './coord';
import { env } from './env';
import { smsPhone, thShortDate } from './sms';
import type { ApiBody, ApiResult } from './types';
import { id, nowIso, validYmd } from './utils';

/**
 * การ์ดงานปล่อยตู้ในกลุ่ม LINE ของชิปปิ้ง (ผู้ใช้กำหนด 2 ธ.ค. 69)
 *
 * - แยกกลุ่มรายชิปปิ้ง: ผูกกลุ่ม LINE กับชิปปิ้งที่ แพลนงาน → "ส่งการ์ดเข้ากลุ่ม LINE" (app_options.releaseCardGroups)
 * - ผู้จัดการกดส่ง (หลัง Confirm): ส่งเฉพาะ BL ที่ข้อมูลรถ (คนขับ · ทะเบียน · เบอร์) ครบทุกตู้ และยังไม่เคยส่ง — BL ละครั้งเดียว
 *   1 ข้อความ = การ์ดแรก: แยกประเภทงาน MSFZ / TRANSIT แต่ละประเภทมีทุก BL (เลข BL · จำนวนตู้ · ท่า) + ปุ่ม "อัปเดตสถานะ"
 *              + การ์ดราย BL: ทุกตู้ (เลขตู้ · ทะเบียน · คนขับ) + ปุ่มโทรเต็มความกว้าง — ไม่มีสถานะ/ปุ่มสถานะในการ์ด
 * - สถานะ 6 ขั้นเก็บใน job_steps เดิมของระบบประสานคนขับ (หน้า /staff เห็นตรงกัน):
 *     รอแจกการ์ด → แจกการ์ดแล้ว (card_handed_at) → Fast แล้ว (xray_status scanned) → ผล Fast ผ่านแล้ว (passed)
 *     → ตรวจปล่อยแล้ว (released_at) → แจก ER แล้ว (eir_handed_at)
 * - ปุ่ม "อัปเดตสถานะ" เปิดหน้าสถานะ /release-board.html?t=… (ลิงก์ลงนาม 3 วัน ไม่ต้องล็อกอิน)
 *   2 แท็บ: สรุปสถานะทั้งวัน · อัปเดตสถานะ (กรอบแยกชุด BL · กดปุ่มสถานะ 6 ปุ่มได้เลย)
 * - การ์ดรุ่นก่อนที่ส่งไปแล้ว (ปุ่ม postback ในแชท / quick reply) ยังกดได้ — handleReleasePostback
 * - push เข้ากลุ่มนับโควตาข้อความตามจำนวนสมาชิก — ส่งการ์ดครั้งเดียวต่อ BL
 */

export const RELEASE_STEPS = ['รอแจกการ์ด', 'แจกการ์ดแล้ว', 'Fast แล้ว', 'ผล Fast ผ่านแล้ว', 'ตรวจปล่อยแล้ว', 'แจก ER แล้ว'];
const NEXT_LABEL = ['แจกการ์ดแล้ว', 'Fast แล้ว', 'ผล Fast ผ่าน', 'ตรวจปล่อยแล้ว', 'แจก ER แล้ว', ''];
const COLORS = ['#8A94A3', '#2F80ED', '#8E5BD6', '#E08A00', '#0F9D8A', '#06A64B'];
const NAVY = '#0B2A52', AMBER = '#D4A044', GREEN = '#06C755';
const MAP_KEY = 'releaseCardGroups', GROUPS_KEY = 'lineGroups';
const BOARD_DAYS = 3;
const MAX_BUBBLES = 12, MAX_JSON = 45000;
const BOXES_PER_BUBBLE = 10;   // การ์ด 1 ใบ ≤ 30KB ของ LINE — ตู้ 8 ตู้ ≈ 11KB · BL ที่ตู้เยอะแบ่งเป็นหลายใบ (1/2, 2/2)

type Step = typeof jobSteps.$inferSelect;
type Item = typeof jobPlanItems.$inferSelect;
type Box = { item: Item; step: Step | undefined; status: number };
type BlJob = { bl: string; key: string; port: string; type: JobType; boxes: Box[]; complete: boolean; signature: string };
type JobType = 'MSFZ' | 'TRANSIT';
/** ประเภทงานจาก job_plan_items.source — TRANSIT = ผ่านแดน · ที่เหลือ (MAESOT FREEZONE / ไฟล์คนขับ / เพิ่มเอง) = ฟรีโซน */
export const jobTypeOf = (source: unknown): JobType => (/TRANSIT/i.test(String(source || '')) ? 'TRANSIT' : 'MSFZ');
const TYPE_LABEL: Record<JobType, string> = { MSFZ: 'MSFZ • ฟรีโซน', TRANSIT: 'TRANSIT • ผ่านแดน' };

const text = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);
const blKey = (bl: unknown) => String(bl ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hm = (iso: string) => new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
const TH_DAY = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
/** "2026-12-09" → "พุธ 9 ธ.ค. 69" (วันที่งาน ตัวใหญ่หัวการ์ด / หน้าสถานะ) */
export function thJobDate(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return `${TH_DAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${thShortDate(date)} ${String(y + 543).slice(2)}`;
}
const fmtPhone = (p: string) => (p.length === 10 ? `${p.slice(0, 3)}-${p.slice(3, 6)}-${p.slice(6)}` : p);

/** ตู้ 1 ตู้ตามที่กลุ่มรู้ตอนส่ง (release_cards.snapshot) */
export type Snap = { c: string; d: string; p: string; t: string };
const snapOf = (j: BlJob): Snap[] => j.boxes.map((b) => ({ c: text(b.item.containerNo), d: text(b.item.driverName), p: text(b.item.plate), t: smsPhone(b.item.phone) }));
const readSnap = (v: string | null | undefined): Snap[] | null => { try { const a = JSON.parse(v || ''); return Array.isArray(a) ? a : null; } catch { return null; } };

/**
 * เปลี่ยนอะไรไปบ้างตั้งแต่รอบก่อน — 1 บรรทัดต่อตู้ แบบกระชับ (ผู้ใช้กำหนด 3 ธ.ค. 69) แสดงใต้เลข BL ในการ์ดแรกของรอบต่อไป
 *   "ECMU4773182 - เปลี่ยน คนขับ,ทะเบียน" · "CCCU3333333 - เปลี่ยน เลขตู้ (เดิม AAAU1111111)" · "DDDU4444444 - เพิ่มตู้" · "EEEU5555555 - เอาออก"
 * จับคู่ตามเลขตู้ก่อน · ที่เหลือจับคู่ตามลำดับ = เปลี่ยนเลขตู้ · เกินมา = เพิ่ม / เอาออก · ไม่มีสำเนารอบก่อน = []
 */
export function boxChanges(before: Snap[] | null, after: Snap[]): string[] {
  if (!before) return [];
  const k = (x: Snap) => blKey(x.c);
  const fields = (a: Snap, b: Snap) => [a.d !== b.d ? 'คนขับ' : '', a.p !== b.p ? 'ทะเบียน' : '', a.t !== b.t ? 'เบอร์' : ''].filter(Boolean);
  const out: string[] = [], prev = [...before], rest: Snap[] = [];
  for (const b of after) {
    const i = prev.findIndex((a) => k(a) && k(a) === k(b));
    if (i < 0) { rest.push(b); continue; }
    const f = fields(prev.splice(i, 1)[0], b);
    if (f.length) out.push(`${b.c} - เปลี่ยน ${f.join(',')}`);
  }
  while (rest.length && prev.length) {
    const a = prev.shift()!, b = rest.shift()!;
    out.push(`${b.c || '(ไม่มีเลขตู้)'} - เปลี่ยน ${['เลขตู้', ...fields(a, b)].join(',')} (เดิม ${a.c || '-'})`);
  }
  for (const b of rest) out.push(`${b.c || '(ไม่มีเลขตู้)'} - เพิ่มตู้`);
  for (const a of prev) out.push(`${a.c || '(ไม่มีเลขตู้)'} - เอาออก`);
  return out;
}

/** ปุ่มของชุด BL ในหน้าอัปเดต (ผล Fast ผ่านแล้ว / ตรวจปล่อยแล้ว) — เลื่อนเฉพาะตู้ที่ยังไม่ถึง ไม่ถอยตู้ที่ไปไกลกว่าแล้ว */
export function groupAdvance(boxes: { id: string; status: number }[], to: number) {
  return boxes.filter((b) => b.status < to).map((b) => ({ id: b.id, from: b.status }));
}

// ---------------- สถานะ ----------------

/** ขั้นปัจจุบันของตู้ (0–5) จาก job_steps */
export function releaseStatus(s: Partial<Step> | undefined): number {
  if (!s) return 0;
  if (s.eirHandedAt) return 5;
  if (s.releasedAt) return 4;
  if (s.xrayStatus === 'passed') return 3;
  if (s.xrayStatus && s.xrayStatus !== 'pending') return 2;   // scanned / waiting / hold
  if (s.cardHandedAt || s.cardAckAt) return 1;
  return 0;
}

/** ค่าที่ต้องเขียนลง job_steps ให้ขั้นเป็น target — ขั้นที่ผ่านมาแล้วเติมเวลาให้ ขั้นที่เกิน target ล้างออก */
export function statusPatch(s: Partial<Step>, target: number, actor: string, at: string) {
  const p: Partial<Step> = {};
  if (target >= 1) { if (!s.cardHandedAt && !s.cardAckAt) { p.cardHandedAt = at; p.cardHandedBy = actor; } }
  else { if (s.cardHandedAt) { p.cardHandedAt = ''; p.cardHandedBy = ''; } if (s.cardAckAt) p.cardAckAt = ''; }
  if (target >= 3) { if (s.xrayStatus !== 'passed') { p.xrayStatus = 'passed'; p.xrayAt = at; p.xrayNote = ''; } }
  else if (target === 2) { if (!s.xrayStatus || s.xrayStatus === 'pending' || s.xrayStatus === 'passed') { p.xrayStatus = 'scanned'; p.xrayAt = at; } }
  else if (s.xrayStatus && s.xrayStatus !== 'pending') { p.xrayStatus = 'pending'; p.xrayAt = ''; p.xrayNote = ''; }
  if (target >= 4) { if (!s.releasedAt) { p.releasedAt = at; p.releasedBy = actor; } }
  else if (s.releasedAt) { p.releasedAt = ''; p.releasedBy = ''; }
  if (target >= 5) { if (!s.eirHandedAt) { p.eirHandedAt = at; p.eirHandedBy = actor; } }
  else if (s.eirHandedAt) { p.eirHandedAt = ''; p.eirHandedBy = ''; }
  return p;
}

/** เปลี่ยนสถานะ 1 ตู้ — from ต้องตรงกับสถานะปัจจุบัน (ปุ่มจากการ์ดเก่าไม่ทำให้ถอยหลัง) */
async function applyStatus(itemId: string, from: number, to: number, actor: { type: string; id: string; name: string }) {
  if (!(to >= 0 && to <= 5)) return { ok: false as const, error: 'bad_status' };
  const [s] = await db.select().from(jobSteps).where(eq(jobSteps.itemId, itemId)).limit(1);
  if (!s) return { ok: false as const, error: 'not_found' };
  const cur = releaseStatus(s);
  if (cur !== from) return { ok: false as const, error: 'stale', step: s, current: cur };
  const at = nowIso();
  const patch = statusPatch(s, to, `${actor.type}:${actor.name}`.slice(0, 120), at);
  if (Object.keys(patch).length) {
    const done = await db.update(jobSteps).set({ ...patch, updatedAt: at, version: s.version + 1 })
      .where(and(eq(jobSteps.itemId, itemId), eq(jobSteps.version, s.version))).returning({ itemId: jobSteps.itemId });
    if (!done.length) return { ok: false as const, error: 'stale', step: s, current: cur };
    await logEvents([{ itemId, inspectDate: s.inspectDate, username: String(s.username) }], actor.type, actor.id,
      'RELEASE_STATUS', { from: RELEASE_STEPS[from], to: RELEASE_STEPS[to], by: actor.name });
  }
  return { ok: true as const, step: { ...s, ...patch } as Step, status: to, at };
}

// ---------------- กลุ่ม LINE ของชิปปิ้ง ----------------

async function readOption<T>(key: string, fallback: T): Promise<T> {
  const [row] = await db.select().from(appOptions).where(eq(appOptions.key, key)).limit(1);
  try { return row ? JSON.parse(row.valueJson) as T : fallback; } catch { return fallback; }
}
async function writeOption(key: string, value: unknown) {
  const valueJson = JSON.stringify(value), updatedAt = nowIso();
  await db.insert(appOptions).values({ key, valueJson, updatedAt }).onConflictDoUpdate({ target: appOptions.key, set: { valueJson, updatedAt } });
}
type LineGroup = { id: string; type: string; name: string; active: boolean };
const groupMap = () => readOption<Record<string, string>>(MAP_KEY, {});
const knownGroups = () => readOption<LineGroup[]>(GROUPS_KEY, []);

/** ผูก / ยกเลิกผูก กลุ่ม LINE กับชิปปิ้ง: { username, groupId ('' = ยกเลิก) } */
export async function releaseGroupSet(body: ApiBody): Promise<ApiResult> {
  const username = text(body.username, 60).toLowerCase(), groupId = text(body.groupId, 80);
  if (!username) return { ok: false, error: 'bad_request' };
  const [u] = await db.select({ username: users.username }).from(users)
    .where(and(eq(users.username, username), eq(users.role, 'employee-shipping'))).limit(1);
  if (!u) return { ok: false, error: 'unknown_shipper' };
  if (groupId && !(await knownGroups()).some((g) => g.id === groupId)) return { ok: false, error: 'group_not_found' };
  const map = await groupMap();
  if (groupId) map[username] = groupId; else delete map[username];
  await writeOption(MAP_KEY, map);
  return { ok: true, username, groupId };
}

// ---------------- งานของวัน ----------------

async function dayJobs(date: string, username: string) {
  const { items, steps } = await loadBatch(date, username);
  const byBl = new Map<string, BlJob>();
  for (const item of items) {
    const key = blKey(item.bl) || `#${item.id}`;
    const job = byBl.get(key) || { bl: item.bl || '(ไม่มี BL)', key, port: item.port, type: jobTypeOf(item.source), boxes: [], complete: true, signature: '' };
    const step = steps.get(item.id);
    job.boxes.push({ item, step, status: releaseStatus(step) });
    byBl.set(key, job);
  }
  const jobs = [...byBl.values()];
  for (const j of jobs) {
    j.complete = j.boxes.every((b) => text(b.item.driverName) && text(b.item.plate) && smsPhone(b.item.phone));
    j.signature = crypto.createHash('sha1').update(JSON.stringify(j.boxes.map((b) =>
      [b.item.containerNo, b.item.driverName, b.item.plate, smsPhone(b.item.phone)]))).digest('hex');
  }
  const cmp = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
  jobs.sort((a, b) => cmp(a.type, b.type) || cmp(a.port, b.port) || cmp(a.bl, b.bl));
  return jobs;
}

async function shipperName(username: string) {
  const [u] = await db.select({ name: users.name, code: users.shippingCode }).from(users).where(eq(users.username, username)).limit(1);
  return u?.code || u?.name || username;
}

// ---------------- ลิงก์หน้าอัปเดตสถานะ (ลงนาม) ----------------

const boardSecret = () => env.driverSessionSecret
  || crypto.createHash('sha256').update('release-board:' + (process.env.DATABASE_URL || 'dev')).digest('hex');
export function boardToken(date: string, username: string, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ d: date, u: username.toLowerCase(), e: now + BOARD_DAYS * 864e5 })).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', boardSecret()).update(payload).digest('base64url')}`;
}
export function readBoardToken(t: unknown, now = Date.now()): { date: string; username: string } | null {
  const [payload, sig] = String(t || '').split('.');
  if (!payload || !sig) return null;
  const want = crypto.createHmac('sha256', boardSecret()).update(payload).digest('base64url');
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { d: string; u: string; e: number };
    return validYmd(p.d) && p.u && p.e > now ? { date: p.d, username: p.u } : null;
  } catch { return null; }
}
const boardUrl = (origin: string, date: string, username: string, itemId = '') =>
  `${origin.replace(/\/+$/, '')}/release-board.html?t=${encodeURIComponent(boardToken(date, username))}${itemId ? `&i=${encodeURIComponent(itemId)}` : ''}`;
/** ลิงก์หน้าอัปเดตสถานะของการ์ดชุดหนึ่ง — ไม่ส่ง itemId = หน้ารวม */
type Link = (itemId?: string) => string;

// ---------------- Flex ----------------

const pill = (s: number) => ({ type: 'box', layout: 'vertical', flex: 0, backgroundColor: COLORS[s], cornerRadius: '10px', paddingStart: '8px', paddingEnd: '8px', paddingTop: '2px', paddingBottom: '2px',
  contents: [{ type: 'text', text: RELEASE_STEPS[s], color: '#FFFFFF', size: 'xxs', weight: 'bold' }] });

function boxButtons(b: Box) {
  const phone = smsPhone(b.item.phone);
  const next = b.status < 5 ? {
    type: 'button', style: 'primary', color: GREEN, height: 'sm', flex: 1,
    action: { type: 'postback', label: `✔ ${NEXT_LABEL[b.status]}`.slice(0, 20), data: `rc=n&i=${b.item.id}&f=${b.status}&t=${b.status + 1}`,
      displayText: `${b.item.containerNo || b.item.bl} → ${RELEASE_STEPS[b.status + 1]}` }
  } : { type: 'button', style: 'secondary', height: 'sm', flex: 1, action: { type: 'postback', label: '✅ ครบแล้ว', data: `rc=x` } };
  return {
    type: 'box', layout: 'horizontal', spacing: 'sm', margin: 'sm',
    contents: [
      ...(phone ? [{ type: 'button', style: 'secondary', height: 'sm', flex: 1, action: { type: 'uri', label: `📞 ${fmtPhone(phone)}`.slice(0, 20), uri: `tel:${phone}` } }] : []),
      next
    ]
  };
}

/**
 * แถวตู้ในการ์ดที่ส่งเข้ากลุ่ม — "1. เลขตู้" ซ้าย · คนขับ ชิดขวาบรรทัดเดียวกัน (ขนาดพอ ๆ กัน) · ทะเบียน · ปุ่มโทรเต็มความกว้าง
 * n = ลำดับตู้ในชุด BL (เริ่ม 1 ใหม่ทุก BL · ต่อเนื่องข้ามใบเมื่อ BL แบ่งหลายใบ) · ไม่มีสถานะ/ปุ่มสถานะ — อัปเดตที่หน้าสถานะ
 */
function cardRow(b: Box, first: boolean, n: number) {
  const phone = smsPhone(b.item.phone);
  return {
    type: 'box', layout: 'vertical', paddingTop: 'md', paddingBottom: 'sm',
    contents: [
      ...(first ? [] : [{ type: 'separator', margin: 'none', color: '#EBEDF0' }]),
      { type: 'box', layout: 'horizontal', alignItems: 'center', spacing: 'sm', margin: first ? 'none' : 'md', contents: [
        { type: 'text', text: `${n}. ${b.item.containerNo || '(ไม่มีเลขตู้)'}`, weight: 'bold', size: 'md', flex: 5, wrap: true },
        { type: 'text', text: b.item.driverName || '-', size: 'md', color: '#333333', flex: 4, align: 'end', wrap: true }] },
      { type: 'text', text: `🚚 ${b.item.plate || '-'}`, size: 'xs', color: '#555555', wrap: true, margin: 'xs' },
      phone
        ? { type: 'button', style: 'primary', color: GREEN, height: 'sm', margin: 'sm', action: { type: 'uri', label: `📞 โทร ${fmtPhone(phone)}`.slice(0, 20), uri: `tel:${phone}` } }
        : { type: 'text', text: 'ไม่มีเบอร์โทร', size: 'xs', color: '#B91C1C', margin: 'sm' }
    ]
  };
}

function boxRow(b: Box, first: boolean) {
  return {
    type: 'box', layout: 'vertical', paddingTop: 'md', paddingBottom: 'sm',
    contents: [
      ...(first ? [] : [{ type: 'separator', margin: 'none', color: '#EBEDF0' }]),
      { type: 'box', layout: 'horizontal', margin: first ? 'none' : 'md', alignItems: 'center', contents: [
        { type: 'text', text: b.item.containerNo || '(ไม่มีเลขตู้)', weight: 'bold', size: 'md', flex: 1, wrap: true }, pill(b.status)] },
      { type: 'text', text: `🚚 ${b.item.plate || '-'} • ${b.item.driverName || '-'}`, size: 'xs', color: '#555555', wrap: true, margin: 'xs' },
      boxButtons(b)
    ]
  };
}

/** ป้ายบนการ์ด BL: "➕ ใหม่" / "✏️ เปลี่ยนแล้ว" + รายตู้ที่เปลี่ยน (ตู้ละบรรทัด) · ไม่มีป้าย = note '' */
export type CardMark = { note: string; lines: string[] };
const NO_MARK: CardMark = { note: '', lines: [] };
/** ตู้ละบรรทัด สูงสุด 8 บรรทัดต่อ BL (การ์ด 1 ใบ ≤ 30KB) */
const capLines = (lines: string[]) => (lines.length > 8 ? [...lines.slice(0, 7), `…และอีก ${lines.length - 7} ตู้`] : lines);

/**
 * ป้ายของการ์ด BL ในรอบที่ 2 ขึ้นไป เทียบกับที่กลุ่มรู้ล่าสุด (release_cards ที่ยังส่งอยู่)
 *   ยังไม่เคยส่ง BL นี้ = "➕ ใหม่" · ข้อมูลรถ/ตู้ต่างจากที่ส่งไป = "✏️ เปลี่ยนแล้ว" + รายตู้ที่เปลี่ยน · เหมือนเดิม = ไม่มีป้าย
 * ใช้ทั้งรอบปกติและ "ส่งซ้ำทั้งชุด" — ส่งซ้ำทั้งชุดส่งการ์ดทุกงาน แต่การ์ดที่แก้ไขขึ้นว่า เปลี่ยนแล้ว (ผู้ใช้กำหนด 4 ธ.ค. 69)
 */
export function cardMark(j: Pick<BlJob, 'key' | 'signature' | 'boxes'>, live: Map<string, Pick<CardRow, 'signature' | 'snapshot'>>, rounds: number): CardMark {
  if (!rounds) return NO_MARK;
  const r = live.get(j.key);
  if (!r) return { note: '➕ ใหม่', lines: [] };
  if (r.signature === j.signature) return NO_MARK;
  return { note: '✏️ เปลี่ยนแล้ว', lines: capLines(boxChanges(readSnap(r.snapshot), snapOf(j as BlJob))) };
}

/** การ์ดราย BL — link = การ์ดที่ส่งเข้ากลุ่ม (ปุ่มเปิดหน้าอัปเดต) · ไม่มี link = ตอบในแชทจากการ์ดรุ่นแรก (มีสถานะ + ปุ่มในแชท) */
function blBubbles(j: BlJob, ship: string, mark: CardMark = NO_MARK, link?: Link) {
  const parts: Box[][] = [];
  for (let i = 0; i < j.boxes.length; i += BOXES_PER_BUBBLE) parts.push(j.boxes.slice(i, i + BOXES_PER_BUBBLE));
  return parts.map((boxes, i) => blBubble(j, ship, mark, boxes, parts.length > 1 ? ` (${i + 1}/${parts.length})` : '', link, i * BOXES_PER_BUBBLE));
}

function blBubble(j: BlJob, ship: string, mark: CardMark, boxes: Box[], part: string, link?: Link, offset = 0) {
  const er = j.boxes.filter((b) => b.status === 5).length;
  const changed = mark.note.startsWith('✏️');
  return {
    type: 'bubble', size: 'mega',
    header: { type: 'box', layout: 'vertical', backgroundColor: NAVY, paddingAll: '14px', contents: [
      // ป้าย ใหม่ / เปลี่ยนแล้ว เป็นแถบสีเด่นบนสุดของการ์ด
      ...(mark.note ? [{ type: 'box', layout: 'vertical', backgroundColor: changed ? '#F59E0B' : GREEN, cornerRadius: '6px',
        paddingAll: '6px', margin: 'none', contents: [
          { type: 'text', text: mark.note, color: changed ? '#1F1300' : '#FFFFFF', size: 'sm', weight: 'bold', align: 'center' }] }] : []),
      { type: 'text', text: `${j.type} • ท่า ${j.port || '-'} • ${ship}`, color: AMBER, size: 'xs', weight: 'bold', wrap: true, margin: mark.note ? 'md' : 'none' },
      { type: 'text', text: j.bl + part, color: '#FFFFFF', weight: 'bold', size: j.bl.length > 18 ? 'md' : 'lg', wrap: true, margin: 'xs' },
      { type: 'text', text: link ? `${j.boxes.length} ตู้` : `${j.boxes.length} ตู้ • แจก ER แล้ว ${er}/${j.boxes.length}`, color: '#FFFFFF', size: 'xs', margin: 'xs' },
      ...mark.lines.map((t, i) => ({ type: 'text', text: t, color: '#FCD34D', size: 'xs', wrap: true, margin: i ? 'none' : 'sm' }))
    ] },
    body: { type: 'box', layout: 'vertical', paddingTop: 'sm', contents: boxes.map((b, i) => (link ? cardRow(b, i === 0, offset + i + 1) : boxRow(b, i === 0))) }
  };
}

/** การ์ดใบแรกที่ส่งเข้ากลุ่ม — แยกประเภทงาน MSFZ / TRANSIT แต่ละประเภทแสดงทุก BL (เลข BL · จำนวนตู้ · ท่า) + ปุ่มอัปเดตสถานะ */
function introBubble(date: string, ship: string, jobs: BlJob[], link: Link) {
  const all = jobs.flatMap((j) => j.boxes);
  const COLOR: Record<JobType, { bg: string; fg: string }> = { MSFZ: { bg: '#FFF6E0', fg: '#7C4A03' }, TRANSIT: { bg: '#E8F1FF', fg: '#1E3A8A' } };
  const section = (t: JobType) => {
    const list = jobs.filter((j) => j.type === t);
    if (!list.length) return [];
    const box = list.reduce((n, j) => n + j.boxes.length, 0);
    const cell = (text: string, flex: number, align: string, extra: object = {}) => ({ type: 'text', text, size: 'xs', flex, align, wrap: true, ...extra });
    return [{
      type: 'box', layout: 'vertical', backgroundColor: COLOR[t].bg, cornerRadius: '10px', paddingAll: '10px', spacing: 'xs',
      contents: [
        { type: 'box', layout: 'horizontal', alignItems: 'center', contents: [
          { type: 'text', text: TYPE_LABEL[t], weight: 'bold', size: 'sm', color: COLOR[t].fg, flex: 1, wrap: true },
          { type: 'text', text: `${box} ตู้ • ${list.length} BL`, weight: 'bold', size: 'sm', color: COLOR[t].fg, flex: 0 }] },
        { type: 'box', layout: 'horizontal', margin: 'sm', contents: [
          cell('เลข BL', 6, 'start', { color: '#888888' }), cell('ตู้', 2, 'center', { color: '#888888' }), cell('ท่า', 3, 'end', { color: '#888888' })] },
        { type: 'separator', color: '#D9DDE3' },
        ...list.map((j) => ({ type: 'box', layout: 'horizontal', alignItems: 'center', paddingTop: 'xs', contents: [
          cell(j.bl, 6, 'start', { weight: 'bold', color: '#111111' }), cell(String(j.boxes.length), 2, 'center', { weight: 'bold', color: '#111111' }),
          cell(j.port || '-', 3, 'end', { color: '#333333' })] }))
      ]
    }];
  };
  return {
    type: 'bubble', size: 'mega',
    header: { type: 'box', layout: 'vertical', backgroundColor: NAVY, paddingAll: '16px', contents: [
      { type: 'text', text: `SHIPME • งานปล่อยตู้ • ชิปปิ้ง ${ship}`, color: '#C7D2E3', size: 'xs', weight: 'bold', wrap: true },
      { type: 'text', text: `📅 ${thJobDate(date)}`, color: AMBER, weight: 'bold', size: 'xxl', margin: 'sm', wrap: true },
      { type: 'text', text: `${all.length} ตู้ • ${jobs.length} BL`, color: '#FFFFFF', weight: 'bold', size: 'lg', margin: 'sm' },
      { type: 'text', text: 'เลื่อนขวาดูราย BL →', color: '#C7D2E3', size: 'xs', margin: 'xs' }
    ] },
    body: { type: 'box', layout: 'vertical', spacing: 'md', contents: [...section('MSFZ'), ...section('TRANSIT')] },
    footer: { type: 'box', layout: 'vertical', contents: [
      { type: 'button', style: 'primary', color: GREEN, height: 'md', action: { type: 'uri', label: '📋 อัปเดตสถานะ', uri: link() } }
    ] }
  };
}

function summaryBubble(date: string, username: string, ship: string, jobs: BlJob[], origin: string) {
  const all = jobs.flatMap((j) => j.boxes);
  const c = [0, 0, 0, 0, 0, 0];
  all.forEach((b) => { c[b.status]++; });
  const max = Math.max(1, ...c);
  return {
    type: 'bubble', size: 'mega',
    header: { type: 'box', layout: 'vertical', backgroundColor: NAVY, paddingAll: '14px', contents: [
      { type: 'text', text: `SHIPME • งานปล่อยตู้ ${thShortDate(date)} • ${ship}`, color: AMBER, size: 'xs', weight: 'bold', wrap: true },
      { type: 'text', text: `${all.length} ตู้ • ${jobs.length} BL`, color: '#FFFFFF', weight: 'bold', size: 'xl', margin: 'xs' },
      { type: 'text', text: `แจก ER แล้ว ${c[5]}/${all.length} ตู้ • เลื่อนขวาดูราย BL →`, color: '#FFFFFF', size: 'xs', margin: 'xs' }
    ] },
    body: { type: 'box', layout: 'vertical', spacing: 'sm', contents: RELEASE_STEPS.map((label, k) => ({
      type: 'box', layout: 'horizontal', alignItems: 'center', spacing: 'sm', contents: [
        { type: 'text', text: label, size: 'xs', flex: 4, color: '#333333' },
        { type: 'box', layout: 'vertical', flex: 5, height: '8px', backgroundColor: '#ECEFF3', cornerRadius: '4px', contents: c[k] ? [
          { type: 'box', layout: 'vertical', width: `${Math.max(4, Math.round(c[k] / max * 100))}%`, height: '8px', backgroundColor: COLORS[k], cornerRadius: '4px', contents: [] }] : [] },
        { type: 'text', text: String(c[k]), size: 'xs', flex: 1, align: 'end', weight: 'bold' }
      ] })) },
    footer: { type: 'box', layout: 'vertical', spacing: 'sm', contents: [
      { type: 'button', style: 'primary', color: GREEN, height: 'sm', action: { type: 'uri', label: '📋 เปิดหน้าอัปเดตสถานะ', uri: boardUrl(origin, date, username) } },
      { type: 'button', style: 'secondary', height: 'sm', action: { type: 'postback', label: '🔄 ขอสรุปล่าสุด', data: `rc=sum&d=${date}&u=${username}`, displayText: 'ขอสรุปสถานะล่าสุด' } }
    ] }
  };
}

/** แบ่งการ์ดเป็นข้อความ (carousel ละ ≤ 12 ใบ และ ≤ 45KB) — ส่งได้ ≤ 5 ข้อความต่อครั้ง */
export function carousels(bubbles: object[], altText: string) {
  const out: object[][] = [];
  let cur: object[] = [], size = 0;
  for (const b of bubbles) {
    const n = JSON.stringify(b).length;
    if (cur.length && (cur.length >= MAX_BUBBLES || size + n > MAX_JSON)) { out.push(cur); cur = []; size = 0; }
    cur.push(b); size += n;
  }
  if (cur.length) out.push(cur);
  return out.slice(0, 5).map((list, i) => ({
    type: 'flex', altText: (out.length > 1 ? `${altText} (${i + 1}/${out.length})` : altText).slice(0, 400),
    contents: { type: 'carousel', contents: list }
  }));
}

function miniBubble(b: Box, bl: string, by: string, at: string) {
  return {
    type: 'bubble', size: 'kilo',
    body: { type: 'box', layout: 'vertical', spacing: 'xs', contents: [
      { type: 'box', layout: 'horizontal', contents: [pill(b.status)] },
      { type: 'text', text: b.item.containerNo || bl, weight: 'bold', size: 'md', wrap: true, margin: 'sm' },
      { type: 'text', text: `🚚 ${b.item.plate || '-'} • ${b.item.driverName || '-'}`, size: 'xs', color: '#555555', wrap: true },
      { type: 'text', text: by ? `BL ${bl} • กดโดย ${by} ${hm(at)}` : `BL ${bl} • อัปเดตล่าสุด ${hm(at)}`, size: 'xxs', color: '#888888', wrap: true },
      boxButtons(b)
    ] }
  };
}

// ---------------- ส่งการ์ด (ผู้จัดการกดที่แพลนงาน) ----------------

/**
 * การส่งเป็นรอบ (ผู้ใช้กำหนด 3 ธ.ค. 69 — แพลนเปลี่ยนได้หลายครั้งในวัน แต่ส่งเข้ากลุ่มแค่ 1-2 รอบ):
 *   รอบแรก  = การ์ดแรก + การ์ดทุก BL ที่ข้อมูลรถครบ
 *   รอบต่อไป = ส่งเฉพาะที่เปลี่ยนตั้งแต่รอบก่อน ในข้อความเดียว: การ์ดสรุปการเปลี่ยนแปลง (➕ BL ใหม่ · ✏️ เปลี่ยนรถ/คนขับ/ตู้ · ➖ เอาออก)
 *             + การ์ดของ BL ที่เพิ่ม/เปลี่ยน
 *   release_cards = สถานะล่าสุดที่กลุ่มรู้ต่อ BL (signature ตอนส่ง) · state removed = แจ้งเอาออกแล้ว · failed = ส่งไม่สำเร็จ (ส่งใหม่ได้)
 *   จำนวนรอบ = จำนวนครั้งที่ส่งสำเร็จ (sent_at ไม่ซ้ำ)
 */
type CardRow = typeof releaseCards.$inferSelect;
const LIVE = (r: CardRow) => r.state === 'sent' || r.state === 'demo';
const missingOf = (j: BlJob) => j.boxes.filter((b) => !(text(b.item.driverName) && text(b.item.plate) && smsPhone(b.item.phone))).length;

function diffRound(jobs: BlJob[], rows: CardRow[]) {
  return roundPlan(jobs, rows, false);
}

/**
 * สิ่งที่จะส่งในรอบถัดไป
 *   full = false → เฉพาะที่เปลี่ยนตั้งแต่รอบก่อน (ไม่มีอะไรเปลี่ยน = ไม่ส่ง)
 *   full = true  → ส่งซ้ำทั้งชุด: การ์ดแรก + ทุก BL ที่ข้อมูลรถครบ แม้ไม่ได้เปลี่ยน (ผู้ใช้ขอ 3 ธ.ค. 69 — ส่งได้หลายครั้ง) · BL ที่เอาออกยังแจ้งด้วย
 */
export function roundPlan(jobs: BlJob[], rows: CardRow[], full: boolean) {
  const live = new Map(rows.filter(LIVE).map((r) => [r.blKey, r]));
  const keys = new Set(jobs.map((j) => j.key));
  const removed = [...live.values()].filter((r) => !keys.has(r.blKey));
  const rounds = new Set(rows.filter((r) => r.state !== 'failed').map((r) => r.sentAt)).size;
  if (full) return { full, rounds, live, added: jobs.filter((j) => j.complete), changed: [] as BlJob[], removed, waiting: jobs.filter((j) => !j.complete) };
  return {
    full, rounds, live,
    added: jobs.filter((j) => j.complete && !live.has(j.key)),
    changed: jobs.filter((j) => j.complete && live.has(j.key) && live.get(j.key)!.signature !== j.signature),
    removed,
    waiting: jobs.filter((j) => !j.complete && (!live.has(j.key) || live.get(j.key)!.signature !== j.signature))
  };
}

/** หน้าต่างส่งการ์ด: ชิปปิ้งในแพลนของวัน (+ คนที่เคยได้การ์ดวันนั้น) · กลุ่มที่ผูก · รอบที่ส่งแล้ว · อะไรเปลี่ยนตั้งแต่รอบก่อน */
export async function releaseCardsInfo(body: ApiBody): Promise<ApiResult> {
  const date = text(body.date, 10);
  if (!validYmd(date)) return { ok: false, error: 'bad_date' };
  const owners = await db.selectDistinct({ username: jobPlanItems.username }).from(jobPlanItems).where(eq(jobPlanItems.inspectDate, date));
  const [map, groups, sent] = await Promise.all([groupMap(), knownGroups(),
    db.select().from(releaseCards).where(eq(releaseCards.inspectDate, date))]);
  const names = [...new Set([...owners.map((o) => String(o.username || '').toLowerCase()), ...sent.map((r) => String(r.username).toLowerCase())])].filter(Boolean);
  const shippers = [];
  for (const username of names) {
    const jobs = await dayJobs(date, username);
    const d = diffRound(jobs, sent.filter((r) => String(r.username).toLowerCase() === username));
    shippers.push({
      username, name: await shipperName(username), groupId: map[username] || '', rounds: d.rounds,
      boxes: jobs.reduce((n, j) => n + j.boxes.length, 0), bls: jobs.length, sendable: jobs.filter((j) => j.complete).length,
      added: d.added.map((j) => j.bl), changed: d.changed.map((j) => j.bl), removed: d.removed.map((r) => r.bl),
      incomplete: d.waiting.map((j) => ({ bl: j.bl, missing: missingOf(j) })),
      ready: d.added.map((j) => j.bl)          // ชื่อเดิม (หน้าต่างรุ่นก่อน)
    });
  }
  return { ok: true, date, mode: lineMode(), shippers, groups: groups.filter((g) => g.active).map((g) => ({ id: g.id, name: g.name || `กลุ่ม ${g.id.slice(-6)}` })) };
}

/** การ์ดสรุปการเปลี่ยนแปลงของรอบที่ 2 ขึ้นไป — ➕ BL ใหม่ · ✏️ เปลี่ยนรถ/คนขับ/ตู้ · ➖ เอาออกจากแพลน */
function changeBubble(date: string, ship: string, round: number, d: { added: BlJob[]; changed: BlJob[]; removed: CardRow[]; live?: Map<string, CardRow> }, link: Link) {
  const cell = (t: string, flex: number, align: string, extra: object = {}) => ({ type: 'text', text: t, size: 'xs', flex, align, wrap: true, ...extra });
  const section = (title: string, color: { bg: string; fg: string }, rows: { bl: string; n: string; port: string; detail?: string[] }[], strike = false) => rows.length ? [{
    type: 'box', layout: 'vertical', backgroundColor: color.bg, cornerRadius: '10px', paddingAll: '10px', spacing: 'xs',
    contents: [
      { type: 'text', text: `${title} (${rows.length} BL)`, weight: 'bold', size: 'sm', color: color.fg, wrap: true },
      ...rows.map((r) => ({ type: 'box', layout: 'horizontal', paddingTop: 'xs', contents: [
        cell(r.bl, 6, 'start', { weight: 'bold', color: '#111111', ...(strike ? { decoration: 'line-through' } : {}) }),
        cell(r.n, 2, 'center', { color: '#111111' }), cell(r.port, 3, 'end', { color: '#333333' })] }))
        .flatMap((line, i) => [line, ...(rows[i].detail || []).map((t) => ({ type: 'text', text: t, size: 'xs', color: '#7C4A03', wrap: true, margin: 'xs' }))])
    ]
  }] : [];
  const row = (j: BlJob) => ({ bl: j.bl, n: `${j.boxes.length} ตู้`, port: j.port || '-' });
  return {
    type: 'bubble', size: 'mega',
    header: { type: 'box', layout: 'vertical', backgroundColor: NAVY, paddingAll: '16px', contents: [
      { type: 'text', text: `📣 อัปเดตงาน รอบที่ ${round} • ชิปปิ้ง ${ship}`, color: '#C7D2E3', size: 'xs', weight: 'bold', wrap: true },
      { type: 'text', text: `📅 ${thJobDate(date)}`, color: AMBER, weight: 'bold', size: 'xxl', margin: 'sm', wrap: true },
      { type: 'text', text: 'เฉพาะที่เปลี่ยนจากรอบก่อน • เลื่อนขวาดูการ์ด BL →', color: '#C7D2E3', size: 'xs', margin: 'sm', wrap: true }
    ] },
    body: { type: 'box', layout: 'vertical', spacing: 'md', contents: [
      ...section('➕ BL ใหม่', { bg: '#E7F8EE', fg: '#05794A' }, d.added.map(row)),
      ...section('✏️ เปลี่ยนรถ / คนขับ / ตู้', { bg: '#FFF6E0', fg: '#7C4A03' }, d.changed.map((j) => {
        // เปลี่ยนจากอะไรเป็นอะไร (ตู้ละบรรทัด สูงสุด 8 บรรทัดต่อ BL — การ์ด 1 ใบ ≤ 30KB)
        return { ...row(j), detail: capLines(boxChanges(readSnap(d.live?.get(j.key)?.snapshot), snapOf(j))) };
      })),
      ...section('➖ เอาออกจากแพลน', { bg: '#FDECEC', fg: '#B91C1C' }, d.removed.map((r) => ({ bl: r.bl, n: '-', port: '-' })), true)
    ] },
    footer: { type: 'box', layout: 'vertical', contents: [
      { type: 'button', style: 'primary', color: GREEN, height: 'md', action: { type: 'uri', label: '📋 อัปเดตสถานะ', uri: link() } }
    ] }
  };
}

/** ส่ง 1 รอบของชิปปิ้ง 1 คน (ข้อความเดียว) แล้วจำสิ่งที่กลุ่มรู้ล่าสุด */
async function pushRound(date: string, username: string, jobs: BlJob[], d: ReturnType<typeof diffRound>, origin: string, actor: string) {
  const groupId = (await groupMap())[username];
  if (!groupId) return { state: 'no_group' as const };
  const ship = await shipperName(username);
  const link: Link = (itemId) => boardUrl(origin, date, username, itemId);
  const round = d.rounds + 1;
  const first = d.rounds === 0 || d.full;
  // ส่งซ้ำทั้งชุด = การ์ดทุกงาน แต่ BL ที่แก้ไขตั้งแต่รอบก่อนขึ้นว่า ✏️ เปลี่ยนแล้ว (+ ➕ ใหม่ สำหรับ BL ที่ยังไม่เคยส่ง)
  const mark = (j: BlJob) => cardMark(j, d.live, d.rounds);
  const edited = d.full && d.rounds ? d.added.filter((j) => mark(j).note.startsWith('✏️')).length : 0;
  const bubbles = first
    ? [introBubble(date, ship, jobs, link), ...d.added.flatMap((j) => blBubbles(j, ship, mark(j), link)),
      ...(d.removed.length ? [changeBubble(date, ship, round, { added: [], changed: [], removed: d.removed }, link)] : [])]
    : [changeBubble(date, ship, round, d, link),
      ...d.added.flatMap((j) => blBubbles(j, ship, mark(j), link)), ...d.changed.flatMap((j) => blBubbles(j, ship, mark(j), link))];
  const alt = d.full && d.rounds ? `ส่งซ้ำทั้งชุด รอบที่ ${round} • งานปล่อยตู้ ${thShortDate(date)} • ${ship} ${jobs.reduce((n, j) => n + j.boxes.length, 0)} ตู้ ${jobs.length} BL${edited ? ` • เปลี่ยน ${edited} BL` : ''}`
    : first ? `งานปล่อยตู้ ${thShortDate(date)} • ${ship} ${jobs.reduce((n, j) => n + j.boxes.length, 0)} ตู้ ${jobs.length} BL`
    : `อัปเดตงาน รอบที่ ${round} ${thShortDate(date)} • ${ship}: ใหม่ ${d.added.length} · เปลี่ยน ${d.changed.length} · เอาออก ${d.removed.length} BL`;
  const at = nowIso();
  const res = await pushToDriver({ lineUserId: groupId, driverId: '', kind: 'RELEASE_CARD', ref: `rc:${date}:${username}:r${round}:${at}`, messages: carousels(bubbles, alt) });
  const ok = res.state !== 'failed';
  const state = res.state === 'duplicate' ? 'sent' : res.state;
  // ส่งซ้ำทั้งชุดไม่สำเร็จ = ไม่ทับสถานะเดิมของ BL ที่กลุ่มรู้อยู่แล้ว
  for (const j of [...(ok || !d.full ? d.added : []), ...(ok ? d.changed : [])]) {
    const row = { bl: j.bl, groupId, signature: j.signature, snapshot: JSON.stringify(snapOf(j)), sentAt: at, sentBy: actor, state };
    await db.insert(releaseCards).values({ id: id('rc_'), inspectDate: date, username, blKey: j.key, ...row })
      .onConflictDoUpdate({ target: [releaseCards.inspectDate, releaseCards.username, releaseCards.blKey], set: row });
  }
  if (ok) for (const r of d.removed) await db.update(releaseCards).set({ state: 'removed', sentAt: at, sentBy: actor }).where(eq(releaseCards.id, r.id));
  return { ...res, round };
}

/**
 * ส่งการ์ดเข้ากลุ่ม: { date, usernames?: [], full?: true } — รอบแรกส่งทั้งชุด รอบต่อไปส่งเฉพาะที่เปลี่ยน · ไม่มีอะไรเปลี่ยน = ไม่ส่ง
 * full = ส่งซ้ำทั้งชุด (ทุก BL ที่ข้อมูลรถครบ) — ส่งได้กี่ครั้งก็ได้
 */
export async function releaseCardsSend(body: ApiBody, user: { username: string }): Promise<ApiResult> {
  const date = text(body.date, 10);
  if (!validYmd(date)) return { ok: false, error: 'bad_date' };
  const origin = String(body._origin || '');
  const want = Array.isArray(body.usernames) ? body.usernames.map((u: unknown) => text(u, 60).toLowerCase()).filter(Boolean) : [];
  const info = await releaseCardsInfo({ date });
  if (!info.ok) return info;
  const results = [];
  for (const s of (info.shippers as any[]).filter((x) => !want.length || want.includes(x.username))) {
    if (!s.groupId) { results.push({ username: s.username, name: s.name, state: 'no_group', count: 0 }); continue; }
    const jobs = await dayJobs(date, s.username);
    const rows = await db.select().from(releaseCards).where(and(eq(releaseCards.inspectDate, date), eq(releaseCards.username, s.username)));
    const d = roundPlan(jobs, rows, body.full === true);
    const count = d.added.length + d.changed.length + d.removed.length;
    if (!count) { results.push({ username: s.username, name: s.name, state: 'nothing', count: 0 }); continue; }
    const res = await pushRound(date, s.username, jobs, d, origin, user.username);
    results.push({ username: s.username, name: s.name, state: res.state, error: (res as any).error || '', count, round: (res as any).round || 0,
      added: d.added.length, changed: d.changed.length, removed: d.removed.length });
  }
  return { ok: true, date, mode: lineMode(), results };
}

// ---------------- ปุ่มในกลุ่ม (webhook postback) ----------------

async function actorName(ev: any) {
  const uid = String(ev?.source?.userId || '');
  if (!uid) return 'สมาชิกกลุ่ม';
  const [u] = await db.select({ name: users.name }).from(users).where(eq(users.lineUserId, uid)).limit(1);
  if (u?.name) return u.name;
  const gid = String(ev?.source?.groupId || '');
  if (gid && lineMode() === 'live') {
    const res = await fetch(`https://api.line.me/v2/bot/group/${encodeURIComponent(gid)}/member/${encodeURIComponent(uid)}`, {
      headers: { authorization: `Bearer ${contextToken()}` }, signal: AbortSignal.timeout(5000)
    }).catch(() => null);
    const p = res?.ok ? await res.json().catch(() => null) as { displayName?: string } | null : null;
    if (p?.displayName) return p.displayName.slice(0, 60);
  }
  return 'สมาชิกกลุ่ม';
}

/** กดจากกลุ่มที่ผูกกับชิปปิ้งเจ้าของงาน หรือแชท 1:1 ของชิปปิ้งเจ้าของงาน / ผู้จัดการ / ADMIN ที่ผูก LINE แล้ว */
async function allowed(ev: any, username: string) {
  const src = ev?.source || {};
  const gid = String(src.groupId || src.roomId || '');
  if (gid) return (await groupMap())[username.toLowerCase()] === gid;
  const [u] = await db.select({ username: users.username, role: users.role }).from(users)
    .where(and(eq(users.lineUserId, String(src.userId || '')), eq(users.active, true))).limit(1);
  return !!u && (String(u.username).toLowerCase() === username.toLowerCase() || u.role === 'admin' || u.role === 'manager');
}

/**
 * เปลี่ยนสถานะในแชท: rc=p (กด "📝 สถานะ ▾") → ตอบ 1 บรรทัด + quick reply 6 สถานะ
 * rc=s (เลือกสถานะ) → บันทึกเงียบ ๆ — ข้อความ "<ตู้> → <สถานะ>" ของคนกดขึ้นในกลุ่มแทนการยืนยัน
 *   สถานะเปลี่ยนไปก่อนแล้ว (มีคนกดก่อน) = ตอบสถานะปัจจุบัน + ให้เลือกใหม่
 */
async function statusPick(ev: any, p: URLSearchParams, rc: string, replyToken: string) {
  const itemId = text(p.get('i'), 60);
  const [item] = await db.select().from(jobPlanItems).where(eq(jobPlanItems.id, itemId)).limit(1);
  const [step] = item ? await db.select().from(jobSteps).where(eq(jobSteps.itemId, itemId)).limit(1) : [];
  if (!item || !step || !(await allowed(ev, String(step.username)))) {
    await replyLine(replyToken, [{ type: 'text', text: 'ไม่พบตู้นี้ในงานของกลุ่มนี้ (อาจถูกเอาออกจากแพลนแล้ว)' }]);
    return true;
  }
  const cn = item.containerNo || item.bl;
  const picker = (cur: number, head: string) => ({
    type: 'text', text: `${head}${cn} • ${item.plate || '-'}\nสถานะตอนนี้: ${RELEASE_STEPS[cur]}\nเลือกสถานะใหม่ด้านล่าง ⬇`,
    quickReply: { items: RELEASE_STEPS.map((label, k) => ({ type: 'action', action: {
      type: 'postback', label: (k === cur ? `✓ ${label}` : label).slice(0, 20), data: `rc=s&i=${itemId}&f=${cur}&t=${k}`, displayText: `${cn} → ${label}`
    } })) }
  });
  const cur = releaseStatus(step);
  if (rc === 'p') { await replyLine(replyToken, [picker(cur, '📝 ')]); return true; }
  const from = Number(p.get('f')), to = Number(p.get('t'));
  if (to === cur) return true;                               // เลือกสถานะเดิม = ไม่ต้องทำอะไร
  const name = await actorName(ev);
  const res = await applyStatus(itemId, from, to, { type: 'line', id: String(ev?.source?.userId || ''), name });
  if (!res.ok) {
    if (res.error === 'stale') await replyLine(replyToken, [picker(res.current!, '⚠️ มีคนเปลี่ยนสถานะไปก่อนแล้ว\n')]);
    else await replyLine(replyToken, [{ type: 'text', text: 'เปลี่ยนสถานะไม่สำเร็จ ลองใหม่อีกครั้ง' }]);
  }
  return true;
}

export async function handleReleasePostback(ev: any, origin: string) {
  const p = new URLSearchParams(String(ev?.postback?.data || ''));
  const rc = p.get('rc');
  if (!rc) return false;
  const replyToken = String(ev?.replyToken || '');
  const say = (msg: string) => replyLine(replyToken, [{ type: 'text', text: msg }]);
  if (rc === 'x') return true;
  if (rc === 'sum') {
    const date = text(p.get('d'), 10), username = text(p.get('u'), 60).toLowerCase();
    if (!validYmd(date) || !(await allowed(ev, username))) { await say('การ์ดนี้ไม่ใช่ของกลุ่มนี้'); return true; }
    const jobs = await dayJobs(date, username);
    const ship = await shipperName(username);
    // ตอบเฉพาะการ์ดสรุป (ไม่ส่งการ์ดราย BL ซ้ำ — ไม่ให้กลุ่มรก)
    await replyLine(replyToken, [{ type: 'flex', altText: `สรุปล่าสุด ${thShortDate(date)} • ${ship}`, contents: summaryBubble(date, username, ship, jobs, origin) }]);
    return true;
  }
  if (rc === 'p' || rc === 's') return statusPick(ev, p, rc, replyToken);
  if (rc !== 'n') return true;
  const itemId = text(p.get('i'), 60), from = Number(p.get('f')), to = Number(p.get('t'));
  const [item] = await db.select().from(jobPlanItems).where(eq(jobPlanItems.id, itemId)).limit(1);
  const [step] = item ? await db.select().from(jobSteps).where(eq(jobSteps.itemId, itemId)).limit(1) : [];
  if (!item || !step || !(await allowed(ev, String(step.username)))) { await say('ไม่พบตู้นี้ในงานของกลุ่มนี้ (อาจถูกเอาออกจากแพลนแล้ว)'); return true; }
  const name = await actorName(ev);
  const res = await applyStatus(itemId, from, to, { type: 'line', id: String(ev?.source?.userId || ''), name });
  const cn = item.containerNo || item.bl;
  if (!res.ok) {
    if (res.error === 'stale') {
      const box = { item, step: res.step, status: res.current! };
      await replyLine(replyToken, [{ type: 'text', text: `${cn} เป็น "${RELEASE_STEPS[res.current!]}" อยู่แล้ว — ปุ่มนี้มาจากการ์ดเก่า ใช้ปุ่มด้านล่างแทน` },
        { type: 'flex', altText: `${cn} • ${RELEASE_STEPS[res.current!]}`, contents: miniBubble(box, item.bl, '', res.step!.updatedAt) }]);
    } else await say('เปลี่ยนสถานะไม่สำเร็จ ลองใหม่อีกครั้ง');
    return true;
  }
  const box = { item, step: res.step, status: res.status };
  await replyLine(replyToken, [{ type: 'flex', altText: `${cn} → ${RELEASE_STEPS[res.status]} (${name})`, contents: miniBubble(box, item.bl, name, res.at) }]);
  return true;
}

/**
 * ในกลุ่ม: เชิญบอทเข้ากลุ่ม = ตอบยืนยันพร้อมวิธีผูก · พิมพ์ "เช็คบอท" = บอกว่ากลุ่มนี้ผูกกับชิปปิ้งคนไหน (reply ไม่กินโควตา)
 * เรียกหลัง rememberLineGroup (ship-ask.ts) จำกลุ่มไว้แล้ว — คืน true ถ้าตอบไปแล้ว
 */
export async function handleReleaseGroupEvent(ev: any) {
  const gid = String(ev?.source?.groupId || ev?.source?.roomId || '');
  if (!gid) return false;
  const replyToken = String(ev?.replyToken || '');
  const how = 'ผู้จัดการเลือกกลุ่มนี้ให้ชิปปิ้งได้ที่ ERP → แพลนงาน (วันที่ Confirm แล้ว) → 📲 ส่งการ์ดเข้ากลุ่ม LINE';
  if (ev.type === 'join') {
    await replyLine(replyToken, [{ type: 'text', text: `✅ SHIPME เข้ากลุ่มนี้แล้ว
${how}
พิมพ์ "เช็คบอท" เพื่อดูว่ากลุ่มนี้ผูกกับชิปปิ้งคนไหน` }]);
    return true;
  }
  const msg = ev.type === 'message' && ev.message?.type === 'text' ? String(ev.message.text || '').trim() : '';
  if (!/^(เช็คบอท|เช็กบอท|shipme)$/i.test(msg)) return false;
  const map = await groupMap();
  const owners = Object.entries(map).filter(([, g]) => g === gid).map(([u]) => u);
  const names = await Promise.all(owners.map((u) => shipperName(u)));
  await replyLine(replyToken, [{ type: 'text', text: owners.length
    ? `✅ กลุ่มนี้ผูกกับชิปปิ้ง ${names.join(', ')} แล้ว — การ์ดงานปล่อยตู้ของ ${names.join(', ')} จะส่งเข้ากลุ่มนี้`
    : `กลุ่มนี้ยังไม่ได้ผูกกับชิปปิ้ง\n${how}` }]);
  return true;
}

// ---------------- หน้าอัปเดตสถานะ (ลิงก์ลงนาม — ไม่ต้องล็อกอิน) ----------------

/**
 * ข้อความรายตู้ในหน้าอัปเดต (ปุ่ม "+ ข้อความ" — ผู้ใช้กำหนด 3 ธ.ค. 69) เก็บใน job_events ไม่ต้องเพิ่มตาราง
 * RELEASE_NOTE { text, by } · ลบ = RELEASE_NOTE_DEL { ref: id ของข้อความ }
 */
const NOTE = 'RELEASE_NOTE', NOTE_DEL = 'RELEASE_NOTE_DEL';
export type BoxNote = { id: string; text: string; by: string; at: string };

export function notesFrom(rows: { id: string; itemId: string; event: string; metaJson: string; createdAt: string }[]) {
  const meta = (v: string) => { try { return JSON.parse(v || '{}') || {}; } catch { return {}; } };
  const gone = new Set(rows.filter((r) => r.event === NOTE_DEL).map((r) => String(meta(r.metaJson).ref || '')));
  const out: Record<string, BoxNote[]> = {};
  for (const r of rows) {
    if (r.event !== NOTE || gone.has(r.id)) continue;
    const m = meta(r.metaJson);
    (out[r.itemId] ||= []).push({ id: r.id, text: text(m.text, 300), by: text(m.by, 60), at: r.createdAt });
  }
  return out;
}

async function dayNotes(date: string, username: string) {
  const rows = await db.select({ id: jobEvents.id, itemId: jobEvents.itemId, event: jobEvents.event, metaJson: jobEvents.metaJson, createdAt: jobEvents.createdAt })
    .from(jobEvents).where(and(eq(jobEvents.inspectDate, date), eq(jobEvents.username, username), inArray(jobEvents.event, [NOTE, NOTE_DEL])))
    .orderBy(asc(jobEvents.createdAt), asc(jobEvents.id));
  return notesFrom(rows);
}

export async function releaseBoard(body: ApiBody): Promise<ApiResult> {
  const t = readBoardToken(body.t);
  if (!t) return { ok: false, error: 'link_expired' };
  const jobs = await dayJobs(t.date, t.username);
  const notes = await dayNotes(t.date, t.username);
  return {
    ok: true, date: t.date, dateTh: thShortDate(t.date), dateFull: thJobDate(t.date), shipper: await shipperName(t.username), steps: RELEASE_STEPS, colors: COLORS, next: NEXT_LABEL, groupSteps: GROUP_STEPS,
    jobs: jobs.map((j) => ({ bl: j.bl, port: j.port, type: j.type, boxes: j.boxes.map((b) => ({
      id: b.item.id, containerNo: b.item.containerNo, driverName: b.item.driverName, plate: b.item.plate,
      phone: smsPhone(b.item.phone), status: b.status, updatedAt: b.step?.updatedAt || '', notes: notes[b.item.id] || []
    })) }))
  };
}

/** ปุ่มของชุด BL ที่หน้าอัปเดต — กดทีเดียวทุกตู้ในชุด (เฉพาะ ผล Fast ผ่านแล้ว / ตรวจปล่อยแล้ว) · ตู้ที่ไปไกลกว่าแล้วไม่ถอย */
export const GROUP_STEPS = [3, 4];

async function boardGroupSet(t: { date: string; username: string }, body: ApiBody): Promise<ApiResult> {
  const to = Number(body.to);
  if (!GROUP_STEPS.includes(to)) return { ok: false, error: 'bad_status' };
  const job = (await dayJobs(t.date, t.username)).find((j) => j.key === blKey(body.bl));
  if (!job) return { ok: false, error: 'not_found' };
  const name = text(body.name, 60) || 'หน้าอัปเดตสถานะ';
  const statuses: Record<string, number> = {};
  let changed = 0, failed = 0;
  for (const m of groupAdvance(job.boxes.map((b) => ({ id: b.item.id, status: b.status })), to)) {
    const res = await applyStatus(m.id, m.from, to, { type: 'board', id: '', name });
    if (res.ok) { changed++; statuses[m.id] = res.status; } else { failed++; if (res.error === 'stale' && res.current !== undefined) statuses[m.id] = res.current; }
  }
  return { ok: true, changed, failed, statuses };
}

/** + ข้อความ { itemId, note } · ลบข้อความ { itemId, noteDel: id } */
async function boardNote(t: { date: string; username: string }, itemId: string, body: ApiBody, name: string): Promise<ApiResult> {
  const row = { itemId, inspectDate: t.date, username: t.username };
  if (body.noteDel !== undefined) {
    const ref = text(body.noteDel, 60);
    const [n] = await db.select({ id: jobEvents.id }).from(jobEvents)
      .where(and(eq(jobEvents.id, ref), eq(jobEvents.itemId, itemId), eq(jobEvents.event, NOTE))).limit(1);
    if (!n) return { ok: false, error: 'not_found' };
    await logEvents([row], 'board', '', NOTE_DEL, { ref, by: name });
  } else {
    const note = text(body.note, 300);
    if (!note) return { ok: false, error: 'empty' };
    await logEvents([row], 'board', '', NOTE, { text: note, by: name });
  }
  return { ok: true, notes: (await dayNotes(t.date, t.username))[itemId] || [] };
}

/** ตู้เดียว { itemId, from, to } · ทั้งชุด BL { bl, to } · ข้อความ { itemId, note | noteDel } (ไม่เพิ่ม action ใหม่ใน dispatch) */
export async function releaseBoardSet(body: ApiBody): Promise<ApiResult> {
  const t = readBoardToken(body.t);
  if (!t) return { ok: false, error: 'link_expired' };
  if (body.bl !== undefined && !body.itemId) return boardGroupSet(t, body);
  const itemId = text(body.itemId, 60);
  const [step] = await db.select({ username: jobSteps.username, inspectDate: jobSteps.inspectDate }).from(jobSteps).where(eq(jobSteps.itemId, itemId)).limit(1);
  if (!step || step.inspectDate !== t.date || String(step.username).toLowerCase() !== t.username) return { ok: false, error: 'forbidden' };
  const name = text(body.name, 60) || 'หน้าอัปเดตสถานะ';
  if (body.note !== undefined || body.noteDel !== undefined) return boardNote(t, itemId, body, name);
  const res = await applyStatus(itemId, Number(body.from), Number(body.to), { type: 'board', id: '', name });
  if (!res.ok) return res.error === 'stale' ? { ok: false, error: 'stale', current: res.current } : { ok: false, error: res.error };
  return { ok: true, status: res.status, updatedAt: res.at };
}
