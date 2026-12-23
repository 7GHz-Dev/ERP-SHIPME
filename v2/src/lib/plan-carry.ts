import { and, asc, eq, gte, inArray, lt, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { jobPlanItems, jobPlans, kolaPlanRounds, transportRecords, transportReschedules } from '@/db/schema';
import { blockedBy, carryLine, carryOf, checkCarry, cleanDest, type CarryDest, type CarryState } from './plan-carry-rules';
import { kolaPokeUrl } from './kola-round-rules';
import { planFollowBl } from './kola-round-plan';
import { kolaDenied } from './kola-transport';
import { planReschedule, StaleMove, type Moved } from './plan-reschedule';
import { blKeyOf, text } from './transport-clean';
import type { ApiBody, ApiResult } from './types';
import { id, nowIso, safeJson, ymd } from './utils';

/**
 * ตู้ตกค้าง — ผู้จัดการกดที่แพลนงาน (ผู้ใช้กำหนด 23 ธ.ค. 69: SHIPME เป็นต้นทางที่เดียว)
 *   1) แพลน / ตารางขนส่งของ SHIPME ย้ายทันที (planReschedule — ค่าใช้จ่ายตามไป)
 *      วันใหม่มีแพลนแล้ว = เข้าแพลนต่อท้าย ชิปปิ้งคนเดิม ข้อมูลคนขับว่าง · ยังไม่มีแพลน = รออยู่ในรายการงานของวันนั้น
 *   2) เก็บเป็นเหตุการณ์ใน transport_reschedules (kind = carry / undo) แล้วสะกิดหน้ากลาง KOLA
 *   3) KOLA มาดึง (kolaCarryEvents) → แจ้ง KOLA + ส่งต่อ ERP TTN ให้กดรับทราบ → รายงานกลับ (kolaCarryStatus)
 *      สะกิดไม่ถึง: หน้าแพลนงานที่เปิดอยู่สะกิดซ้ำเอง (kolaRoundsPending → repokeCarries) · KOLA จำเหตุการณ์ด้วย id จึงไม่ซ้ำ
 */

type Row = typeof transportReschedules.$inferSelect;
type Item = typeof jobPlanItems.$inferSelect;
type Snapshot = {
  by: string; boxes: number; source: string; eta: string; customer: string; port: string; destination: string; username: string; items: Item[];
};
type Actor = { username: string; name?: string | null };
const T = transportReschedules;
const itemKey = sql<string>`upper(regexp_replace(${jobPlanItems.bl}, '\\s+', '', 'g'))`;
const nameOf = (u: Actor) => text(u.name, 80) || u.username;

const openChain = (key: string) => db.select().from(T)
  .where(and(eq(T.blKey, key), eq(T.kind, 'carry'), eq(T.state, 'open'))).orderBy(asc(T.createdAt), asc(T.id));

async function waitingKola(bl: string) {
  const rows = await db.select({ ops: kolaPlanRounds.opsJson }).from(kolaPlanRounds).where(eq(kolaPlanRounds.status, 'pending'));
  return blockedBy(rows.map((r) => r.ops), bl);
}

const snapshot = (m: Moved, by: string): Snapshot => ({
  by, boxes: m.containers.length || m.rec?.quantity || m.items.length,
  source: m.rec?.source || m.items[0]?.source || '', eta: m.rec?.eta || '', customer: m.rec?.customer || m.items[0]?.customer || '',
  port: m.rec?.port || m.items[0]?.port || '', destination: m.items[0]?.destination || '',
  username: [...new Set(m.items.map((i) => String(i.username)).filter(Boolean))].join(', '), items: m.items
});

/** สะกิดหน้ากลาง KOLA ให้มาดึงเหตุการณ์ — ล้ม / ช้า = ข้าม (สะกิดซ้ำภายหลัง) */
const poke = (ms: number) => fetch(kolaPokeUrl(), { method: 'POST', signal: AbortSignal.timeout(ms) }).catch(() => undefined);

/** กด "ตกค้าง": body { date (วันของแพลน), bl, toDate, reason } — ทั้ง BL เสมอ */
export async function planCarry(body: ApiBody, user: Actor): Promise<ApiResult> {
  const v = { date: text(body.date, 10), toDate: text(body.toDate, 10), bl: text(body.bl, 120), reason: text(body.reason, 200).replace(/\s+/g, ' ') };
  const bad = checkCarry(v, ymd());
  if (bad) return { ok: false, error: bad };
  if (await waitingKola(v.bl)) return { ok: false, error: 'kola_pending' };
  const chain = await openChain(blKeyOf(v.bl));
  const state = carryOf([...chain, { fromDate: v.date, toDate: v.toDate, reason: v.reason }]);
  const res = await planReschedule(v, user, {
    refuseTarget: true,
    row: (m) => ({ kind: 'carry', state: 'open', rowJson: JSON.stringify(snapshot(m, nameOf(user))), carryJson: JSON.stringify(state) }),
    after: async (tx, m) => {
      const [plan] = await tx.select({ d: jobPlans.inspectDate }).from(jobPlans).where(eq(jobPlans.inspectDate, v.toDate)).limit(1);
      if (!plan || !m.items.length) return;
      const [{ top }] = await tx.select({ top: sql<number>`coalesce(max(${jobPlanItems.seq}), 0)::int` })
        .from(jobPlanItems).where(eq(jobPlanItems.inspectDate, v.toDate));
      // คนขับ / ทะเบียน / เบอร์ ของวันเดิมใช้ต่อไม่ได้ — เว้นว่างรอจัดใหม่
      await tx.insert(jobPlanItems).values(m.items.map((i, n) => ({
        ...i, id: id('jpi_'), inspectDate: v.toDate, seq: Number(top) + n + 1, driverName: '', plate: '', phone: '', createdAt: m.at, updatedAt: m.at
      })));
    }
  });
  if (!res.ok) return res;
  // แถวแพลนวันเดิมไม่มี / ไม่ครบ = เติมตู้จากตารางขนส่ง
  await planFollowBl(String(res.bl), v.toDate);
  await poke(3000);
  return res;
}

/** กด "ยกเลิกตกค้าง": body { id } — เฉพาะครั้งล่าสุดของ BL ที่ยังอยู่วันนั้น · ย้ายกลับ + คืนแถวแพลนวันเดิมพร้อมคนขับ */
export async function planCarryUndo(body: ApiBody, user: Actor): Promise<ApiResult> {
  const [row] = await db.select().from(T).where(and(eq(T.id, text(body.id, 60)), eq(T.kind, 'carry'), eq(T.state, 'open'))).limit(1);
  if (!row) return { ok: false, error: 'carry_gone' };
  const chain = await openChain(row.blKey);
  if (chain[chain.length - 1]?.id !== row.id) return { ok: false, error: 'carry_gone' };
  if (await waitingKola(row.bl)) return { ok: false, error: 'kola_pending' };
  const state = carryOf(chain.slice(0, -1));
  const res = await planReschedule({ date: row.toDate, toDate: row.fromDate, bl: row.bl, reason: 'ยกเลิกตกค้าง' }, user, {
    refuseTarget: true,
    row: (m) => ({ kind: 'undo', refId: row.id, rowJson: JSON.stringify(snapshot(m, nameOf(user))), carryJson: JSON.stringify(state) }),
    after: async (tx, m) => {
      const hit = await tx.update(T).set({ state: 'undone' }).where(and(eq(T.id, row.id), eq(T.state, 'open'))).returning({ id: T.id });
      if (!hit.length) throw new StaleMove();
      const [plan] = await tx.select({ d: jobPlans.inspectDate }).from(jobPlans).where(eq(jobPlans.inspectDate, row.fromDate)).limit(1);
      const old = safeJson<Partial<Snapshot>>(row.rowJson, {}).items ?? [];
      if (plan && old.length) await tx.insert(jobPlanItems).values(old.map((i) => ({ ...i, bl: m.bl, updatedAt: m.at }))).onConflictDoNothing();
    }
  });
  if (!res.ok) return res.error === 'not_found' ? { ok: false, error: 'carry_moved' } : res;
  await planFollowBl(String(res.bl), row.fromDate);
  await poke(3000);
  return res;
}

// ---------------- หน้าแพลนงาน ----------------

const destOf = (r: Row): CarryDest | null => cleanDest(safeJson<unknown>(r.destJson, null));
const waitingDest = (r: Row) => { const d = destOf(r); return !d || [d.kola, d.ttn].some((x) => !['acked', 'none'].includes(x.state)); };

/** BL ที่ตกค้างออกจากวันนี้ไปแล้ว (คีย์) — กลับมาอยู่วันนี้อีก (KOLA ย้ายกลับ) ไม่นับ */
async function outRows(date: string): Promise<Row[]> {
  const rows = await db.select().from(T).where(and(eq(T.fromDate, date), eq(T.kind, 'carry'), ne(T.state, 'undone'))).orderBy(asc(T.createdAt));
  if (!rows.length) return [];
  const here = new Set((await db.select({ k: transportRecords.blKey }).from(transportRecords)
    .where(and(eq(transportRecords.transportDate, date), inArray(transportRecords.blKey, rows.map((r) => r.blKey))))).map((r) => r.k));
  return rows.filter((r) => !here.has(r.blKey));
}
/** กันหน้าแพลนวันเดิมที่เปิดค้างไว้ บันทึกแล้วพา BL ที่ตกค้างไปแล้วกลับมา (plans.planSave) */
export const carriedOutKeys = async (date: string) => new Set((await outRows(date)).map((r) => r.blKey));

/**
 * ตู้ตกค้างของวันนั้น: out = แถวทึบของวันเดิม · in = ป้ายของ BL ที่ค้างมา (id = ครั้งล่าสุด · undo = กดยกเลิกได้)
 * undone = เพิ่งยกเลิกตกค้างกลับมาวันนี้ และอีกสองระบบยังรับทราบไม่ครบ
 */
export async function carriesFor(date: string) {
  const out = await outRows(date);
  const open = await db.select().from(T).where(and(eq(T.kind, 'carry'), eq(T.state, 'open'),
    sql`${T.blKey} in (select ${transportRecords.blKey} from ${transportRecords} where ${transportRecords.transportDate} = ${date}
      union select ${itemKey} from ${jobPlanItems} where ${jobPlanItems.inspectDate} = ${date})`)).orderBy(asc(T.createdAt), asc(T.id));
  const undone = await db.select().from(T).where(and(eq(T.kind, 'undo'), eq(T.toDate, date),
    gte(T.createdAt, new Date(Date.now() - 3 * 86_400_000).toISOString()))).orderBy(asc(T.createdAt));
  const chains = new Map<string, Row[]>();
  for (const r of open) chains.set(r.blKey, [...(chains.get(r.blKey) ?? []), r]);
  return {
    out: out.map((r) => {
      const s = safeJson<Partial<Snapshot>>(r.rowJson, {});
      return {
        id: r.id, bl: r.bl, toDate: r.toDate, reason: r.reason, by: s.by || String(r.createdBy), at: r.createdAt, boxes: s.boxes ?? 0,
        containers: safeJson<string[]>(r.containersJson, []), source: s.source ?? '', eta: s.eta ?? '', port: s.port ?? '',
        destination: s.destination ?? '', username: s.username ?? ''
      };
    }),
    in: [...chains].flatMap(([blKey, chain]) => {
      const last = chain[chain.length - 1];
      if (chain.some((r) => r.fromDate === date) && last.toDate !== date) return [];
      return [{ id: last.id, blKey, text: carryLine(carryOf(chain)), undo: last.toDate === date, dest: destOf(last) }];
    }),
    undone: undone.filter(waitingDest).map((r) => ({ id: r.id, blKey: r.blKey, dest: destOf(r) }))
  };
}

// ---------------- ERP KOLA ----------------

/** KOLA → เหตุการณ์ที่ยังไม่เคยได้รับ (ยังไม่มีรายงานกลับ) เก่าก่อน */
export async function kolaCarryEvents(body: ApiBody): Promise<ApiResult> {
  const no = kolaDenied(body);
  if (no) return no;
  const rows = await db.select().from(T).where(and(inArray(T.kind, ['carry', 'undo']), eq(T.destJson, '')))
    .orderBy(asc(T.createdAt), asc(T.id)).limit(100);
  return {
    ok: true,
    events: rows.map((r) => {
      const s = safeJson<Partial<Snapshot>>(r.rowJson, {});
      return {
        id: r.id, kind: r.kind, refId: r.refId, bl: r.bl, fromDate: r.fromDate, toDate: r.toDate, reason: r.reason,
        by: s.by || String(r.createdBy), at: r.createdAt, boxes: s.boxes ?? 0, carry: safeJson<CarryState>(r.carryJson, carryOf([]))
      };
    })
  };
}

/** KOLA → ใครรับทราบแล้ว: items [{ id, kola, ttn }] */
export async function kolaCarryStatus(body: ApiBody): Promise<ApiResult> {
  const no = kolaDenied(body);
  if (no) return no;
  let saved = 0;
  for (const item of Array.isArray(body.items) ? body.items.slice(0, 200) : []) {
    const dest = cleanDest(item);
    if (!dest) continue;
    const hit = await db.update(T).set({ destJson: JSON.stringify(dest) })
      .where(and(eq(T.id, text(item?.id, 60)), inArray(T.kind, ['carry', 'undo']))).returning({ id: T.id });
    saved += hit.length;
  }
  return { ok: true, saved };
}

/** หน้าที่เปิดอยู่ถามทุก 30 วินาที — มีเหตุการณ์ที่ KOLA ยังไม่มารับเกิน 10 วินาที = สะกิดซ้ำ */
export async function repokeCarries(): Promise<void> {
  const [late] = await db.select({ id: T.id }).from(T)
    .where(and(inArray(T.kind, ['carry', 'undo']), eq(T.destJson, ''), lt(T.createdAt, new Date(Date.now() - 10_000).toISOString()))).limit(1);
  if (late) await poke(1500);
}

/** KOLA ขอยกเลิก BL แล้ว SHIPME ลบแถวจริง — จบการนับ (BL ที่เข้ามาใหม่เริ่มนับใหม่ · แถวทึบของวันเก่ายังอยู่) */
export async function closeCarries(bl: string): Promise<void> {
  await db.update(T).set({ state: 'closed' }).where(and(eq(T.blKey, blKeyOf(bl)), eq(T.kind, 'carry'), eq(T.state, 'open')));
}
