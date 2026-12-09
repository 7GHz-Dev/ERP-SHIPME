import { and, asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { jobPlanItems, overtimeRequests } from '@/db/schema';
import { activeShippers } from './plans';
import { settlementExtrasToTransport } from './settlement-transport';
import { blKeyOf } from './transport-clean';
import type { ApiBody, ApiResult } from './types';
import { SYSTEM_FROM } from './transport-table';
import { id, nowIso, safeJson, validYmd } from './utils';

/**
 * แพลนงาน → เวรขอล่วงเวลา (ไม่รวมปิดบัญชี) — ผู้ใช้กำหนด 9 ธ.ค. 69
 *
 * ผู้จัดการ / admin เลือกวันที่ → ติ๊กชุดงาน (1 BL = 1 ชุด) จากแพลนของวันนั้น → เลือกชิปปิ้งที่ไปขอล่วงเวลา → บันทึก
 * 1 ชุด = 2 ใบ ใบละ 200 บาท = 400 บาท · แยกกลุ่มตามตารางต้นทาง (แม่สอดฟรีโซน / ผ่านแดน)
 * หน้าเว็บสร้างรูปข้อความจากรายการที่บันทึกแล้ว (plan-overtime.js)
 * 1 BL อยู่ได้รายการเดียวต่อวัน (กันนับซ้ำ) · ไม่เกี่ยวกับใบปิดบัญชี
 * ตารางขนส่ง (งานตั้งแต่ ธ.ค. 69): บันทึก / แก้ / ลบ → คิดคอลัมน์ค่าล่วงเวลาของ BL ใหม่ = ใบปิดบัญชี + รายการนี้ (settlement-transport.ts)
 */

export const OT_SLIPS_PER_SET = 2;
export const OT_SLIP_PRICE = 200;
const MAX_SETS = 100;

/** owner / ownerName = ชิปปิ้งของ BL ในแพลนตอนบันทึก (แสดงในวงเล็บท้าย BL ในรูป — หน้าเว็บใช้ของแพลนปัจจุบันก่อน) */
export type OtItem = { bl: string; source: string; group: string; slips: number; amount: number; owner?: string; ownerName?: string };

/** ตารางต้นทางของแพลน → ชื่อกลุ่มในรูป */
export function otGroup(source: string) {
  const s = String(source || '').toUpperCase();
  if (s.includes('TRANSIT')) return 'ผ่านแดน';
  if (s.includes('FREEZONE') || s.includes('FREE ZONE')) return 'แม่สอดฟรีโซน';
  return 'อื่น ๆ';
}
const GROUP_ORDER = ['แม่สอดฟรีโซน', 'ผ่านแดน', 'อื่น ๆ'];

/** เรียงรายการ: กลุ่มแม่สอดฟรีโซน → ผ่านแดน → อื่น ๆ (ในกลุ่มคงลำดับเดิม) */
export function otSort(items: OtItem[]) {
  return items.map((item, i) => ({ item, i }))
    .sort((a, b) => (GROUP_ORDER.indexOf(a.item.group) - GROUP_ORDER.indexOf(b.item.group)) || a.i - b.i)
    .map((x) => x.item);
}

/** ชุดงานของแพลนวันนั้น — 1 BL = 1 ชุด (หลายตู้รวมเป็นชุดเดียว) เรียงตามลำดับในแพลน */
async function planSets(date: string) {
  const rows = await db.select().from(jobPlanItems).where(eq(jobPlanItems.inspectDate, date)).orderBy(asc(jobPlanItems.seq));
  const sets = new Map<string, { bl: string; key: string; source: string; group: string; customer: string; port: string; containers: number; username: string }>();
  for (const row of rows) {
    const key = blKeyOf(row.bl);
    if (!key) continue;
    const cur = sets.get(key);
    if (cur) { cur.containers += 1; if (!cur.username && row.username) cur.username = String(row.username); continue; }
    sets.set(key, {
      bl: row.bl.trim(), key, source: row.source, group: otGroup(row.source), customer: row.customer,
      port: row.port, containers: 1, username: String(row.username || '')
    });
  }
  return [...sets.values()];
}

function view(row: typeof overtimeRequests.$inferSelect) {
  return {
    id: row.id, date: row.inspectDate, username: String(row.username), shipperName: row.shipperName,
    items: safeJson<OtItem[]>(row.itemsJson, []), sets: row.sets, slips: row.slips, amount: row.amount,
    createdBy: String(row.createdBy), createdAt: row.createdAt, updatedBy: String(row.updatedBy), updatedAt: row.updatedAt
  };
}

async function listsOf(date: string) {
  const rows = await db.select().from(overtimeRequests).where(eq(overtimeRequests.inspectDate, date)).orderBy(asc(overtimeRequests.createdAt));
  return rows.map(view);
}

const cleanDate = (value: unknown) => {
  const raw = String(value ?? '').trim();
  if (!validYmd(raw)) return '';
  const [y, m, d] = raw.split('-');
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
};

export async function overtimeLoad(body: ApiBody): Promise<ApiResult> {
  const date = cleanDate(body.date);
  if (!date) return { ok: false, error: 'bad_date' };
  const [sets, lists, shippers] = await Promise.all([planSets(date), listsOf(date), activeShippers()]);
  return { ok: true, date, sets, lists, shippers, slipsPerSet: OT_SLIPS_PER_SET, slipPrice: OT_SLIP_PRICE };
}

export async function overtimeSave(body: ApiBody, user: { username: string }): Promise<ApiResult> {
  const date = cleanDate(body.date);
  if (!date) return { ok: false, error: 'bad_date' };
  const editId = String(body.id || '').trim();
  const wanted = (Array.isArray(body.bls) ? body.bls : []).map((v) => String(v ?? '').trim()).filter(Boolean);
  if (!wanted.length) return { ok: false, error: 'ot_no_sets' };
  if (wanted.length > MAX_SETS) return { ok: false, error: 'ot_too_many' };
  const username = String(body.username || '').trim();
  const shippers = await activeShippers();
  const nameOf = (u: string) => shippers.find((s) => s.username.toLowerCase() === u.toLowerCase())?.name || u;
  const shipper = shippers.find((s) => s.username.toLowerCase() === username.toLowerCase());
  if (!shipper) return { ok: false, error: 'unknown_shipper' };

  const [sets, lists] = await Promise.all([planSets(date), listsOf(date)]);
  const mine = editId ? lists.find((l) => l.id === editId) : null;
  if (editId && !mine) return { ok: false, error: 'not_found' };
  // BL ที่อยู่ในรายการอื่นของวันเดียวกันแล้ว
  const taken = new Map<string, string>();
  for (const l of lists) if (l.id !== editId) for (const it of l.items) taken.set(blKeyOf(it.bl), l.shipperName || l.username);
  const bySet = new Map(sets.map((s) => [s.key, s]));
  const old = new Map((mine?.items || []).map((it) => [blKeyOf(it.bl), it]));

  const items: OtItem[] = [];
  const seen = new Set<string>();
  for (const bl of wanted) {
    const key = blKeyOf(bl);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (taken.has(key)) return { ok: false, error: 'ot_bl_taken', detail: `${bl} — ${taken.get(key)}` };
    const set = bySet.get(key);
    const prev = old.get(key);
    // BL ต้องอยู่ในแพลนของวันนั้น (ของเดิมในรายการที่แก้ เก็บไว้ได้แม้แพลนเปลี่ยนแล้ว)
    if (!set && !prev) return { ok: false, error: 'ot_not_in_plan', detail: bl };
    const source = set?.source ?? prev!.source;
    const owner = set ? set.username : prev?.owner || '';
    items.push({
      bl: set?.bl ?? prev!.bl, source, group: otGroup(source),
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
  // BL ของรายการ (รวมที่ถูกเอาออกตอนแก้ — ยอดกลับไปเหลือเฉพาะใบปิดบัญชี)
  const touched = [...sorted, ...(mine?.items || [])].map((it) => ({ bl: it.bl, date }));
  let rowId = mine?.id || '';
  if (mine) {
    await db.update(overtimeRequests).set(values).where(and(eq(overtimeRequests.id, mine.id), eq(overtimeRequests.inspectDate, date)));
  } else {
    rowId = id('ot_');
    await db.insert(overtimeRequests).values({ id: rowId, inspectDate: date, ...values, createdBy: user.username, createdAt: values.updatedAt });
  }
  const table = await settlementExtrasToTransport(touched, `overtime:${user.username}`);
  return { ok: true, id: rowId, lists: await listsOf(date), table: tableResult(table, date) };
}

/** ผลลงตารางขนส่ง → หน้าเว็บ (งานก่อน ธ.ค. 69 ไม่มีตารางของระบบ = skipped) */
function tableResult(r: Awaited<ReturnType<typeof settlementExtrasToTransport>>, date: string) {
  return { skipped: date < SYSTEM_FROM, updated: r.updated, missing: r.missing, error: 'error' in r ? r.error : undefined };
}

export async function overtimeDelete(body: ApiBody, user: { username: string }): Promise<ApiResult> {
  const rid = String(body.id || '').trim();
  if (!rid) return { ok: false, error: 'not_found' };
  const [row] = await db.delete(overtimeRequests).where(eq(overtimeRequests.id, rid))
    .returning({ date: overtimeRequests.inspectDate, itemsJson: overtimeRequests.itemsJson });
  if (!row) return { ok: false, error: 'not_found' };
  const touched = safeJson<OtItem[]>(row.itemsJson, []).map((it) => ({ bl: it.bl, date: row.date }));
  const table = await settlementExtrasToTransport(touched, `overtime:${user.username}`);
  return { ok: true, lists: await listsOf(row.date), table: tableResult(table, row.date) };
}
