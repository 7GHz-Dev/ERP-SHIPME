import { and, desc, eq, ne, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { jobPlanItems, transportRecords, transportReschedules } from '@/db/schema';
import { TRANSPORT_SOURCE_ORDER as TRANSPORT_SOURCES } from './constants';
import { blKeyOf, realDate } from './transport-clean';
import type { ApiBody, ApiResult } from './types';
import { id, nowIso, safeJson } from './utils';

const text = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);
const cnt = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** แถวแพลนที่ ERP-KOLA ส่งมา (job_plan_items.source) — แก้ได้จาก ERP-KOLA เท่านั้น */
const KOLA_SOURCE_NAME = 'KOLA';
const itemBlKey = sql`upper(regexp_replace(${jobPlanItems.bl}, '\\s+', '', 'g'))`;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** สิ่งที่ถูกย้าย — ค่าก่อนย้าย */
export type Moved = {
  id: string; key: string; bl: string; at: string; containers: string[];
  items: (typeof jobPlanItems.$inferSelect)[]; rec: typeof transportRecords.$inferSelect | undefined;
};
/** ส่วนเพิ่มของตู้ตกค้าง (plan-carry.ts) — ทำใน transaction เดียวกับการย้าย */
export type MoveMore = {
  /** วันใหม่มี BL นี้อยู่แล้ว = ไม่ย้าย (ค่าเริ่ม: รวมเลขตู้) */
  refuseTarget?: boolean;
  /** ช่องเพิ่มของแถวประวัติ */
  row?: (m: Moved) => Partial<typeof transportReschedules.$inferInsert>;
  after?: (tx: Tx, m: Moved) => Promise<void>;
};
/** มีคนย้าย / ลบ BL นี้ไปก่อนระหว่างที่กด — ทั้งหมดถูกย้อน */
export class StaleMove extends Error {}

/**
 * เลื่อนวัน TRANSPORT ของ BL จากหน้าแพลนงาน (เช่น ตรวจปล่อยไม่สำเร็จ) — ทั้ง BL ต้องมีเหตุผล
 *   body: { date (วันของแพลน), bl, toDate, reason }
 *   1) ตารางขนส่งของระบบ: แถวของ BL วันเดิม → ย้ายไปวันใหม่ (เก็บค่าใช้จ่าย/ETA ไว้ครบ)
 *      วันใหม่มี BL นี้อยู่แล้ว = รวมเลขตู้เข้าแถวนั้น แล้วลบแถววันเดิม · ยังไม่มีแถวเลย (แถวที่เพิ่มเองในแพลน) = สร้างใหม่
 *   2) เอา BL ออกจากแพลนของวันเดิม (ชิปปิ้งไม่เห็นงานนี้ในวันเดิมแล้ว) — แถวที่ ERP-KOLA ส่งมาไม่แตะ
 *   3) แพลนของวันใหม่: BL ขึ้นเป็น "งานใหม่ที่ยังไม่อยู่ในแพลน" ให้กดเพิ่มเข้าแพลน + ป้ายเลื่อนมาจากวันไหน เพราะอะไร
 *   4) เก็บประวัติใน transport_reschedules
 */
export async function planReschedule(body: ApiBody, user: { username: string }, more: MoveMore = {}): Promise<ApiResult> {
  const date = text(body.date, 10), toDate = text(body.toDate, 10);
  const bl = text(body.bl, 120), key = blKeyOf(bl), reason = text(body.reason, 300);
  if (!realDate(date) || !realDate(toDate)) return { ok: false, error: 'bad_date' };
  if (toDate === date) return { ok: false, error: 'same_date' };
  if (!key) return { ok: false, error: 'bl_required' };
  if (!reason) return { ok: false, error: 'reason_required' };

  const items = await db.select().from(jobPlanItems)
    .where(and(eq(jobPlanItems.inspectDate, date), sql`${itemBlKey} = ${key}`, ne(jobPlanItems.source, KOLA_SOURCE_NAME)));
  const [rec] = await db.select().from(transportRecords)
    .where(and(eq(transportRecords.blKey, key), eq(transportRecords.transportDate, date))).limit(1);
  if (!items.length && !rec) return { ok: false, error: 'not_found' };
  const [target] = await db.select().from(transportRecords)
    .where(and(eq(transportRecords.blKey, key), eq(transportRecords.transportDate, toDate))).limit(1);

  if (target && more.refuseTarget) return { ok: false, error: 'carry_target' };

  const containers: string[] = [];
  for (const c of [...safeJson<string[]>(rec?.containersJson, []), ...items.map((i) => i.containerNo)]) {
    const k = cnt(c);
    if (k && !containers.includes(k)) containers.push(k);
  }
  const at = nowIso();
  const first = items[0];
  const moved: Moved = { id: id('RS'), key, bl: rec?.bl || first?.bl || bl, at, containers, items, rec };
  const move = async (tx: Tx) => {
    if (rec) {
      // ล็อกแถวก่อน: กดพร้อมกัน 2 คน คนที่สองเห็นว่าย้ายไปแล้ว
      const [held] = await tx.select({ id: transportRecords.id }).from(transportRecords)
        .where(and(eq(transportRecords.id, rec.id), eq(transportRecords.transportDate, date))).for('update');
      if (!held) throw new StaleMove();
    }
    if (target) {
      const merged = [...safeJson<string[]>(target.containersJson, [])];
      for (const c of containers) if (!merged.some((m) => cnt(m) === c)) merged.push(c);
      await tx.update(transportRecords).set({
        containersJson: JSON.stringify(merged), quantity: merged.length, updatedBy: user.username, updatedAt: at
      }).where(eq(transportRecords.id, target.id));
      if (rec) await tx.delete(transportRecords).where(eq(transportRecords.id, rec.id));
    } else if (rec) {
      await tx.update(transportRecords).set({
        transportDate: toDate, containersJson: JSON.stringify(containers), quantity: containers.length || rec.quantity,
        updatedBy: user.username, updatedAt: at
      }).where(eq(transportRecords.id, rec.id));
    } else {
      const src = String(first?.source || '').toUpperCase();
      await tx.insert(transportRecords).values({
        id: id('TR'), transportDate: toDate, blKey: key, bl: first?.bl || bl,
        source: TRANSPORT_SOURCES.find((s) => src.includes(s)) || TRANSPORT_SOURCES[0],
        customer: first?.customer || '', port: first?.port || '', username: String(first?.username || ''),
        containersJson: JSON.stringify(containers), quantity: containers.length,
        importedFrom: 'plan', createdBy: user.username, createdAt: at, updatedBy: user.username, updatedAt: at
      });
    }
    if (items.length) {
      const gone = await tx.delete(jobPlanItems)
        .where(and(eq(jobPlanItems.inspectDate, date), sql`${itemBlKey} = ${key}`, ne(jobPlanItems.source, KOLA_SOURCE_NAME)))
        .returning({ id: jobPlanItems.id });
      if (!rec && !gone.length) throw new StaleMove();
    }
    await tx.insert(transportReschedules).values({
      id: moved.id, bl: moved.bl, blKey: key, fromDate: date, toDate, reason,
      containersJson: JSON.stringify(containers), createdBy: user.username, createdAt: at, ...more.row?.(moved)
    });
    await more.after?.(tx, moved);
  };
  try { await db.transaction(move); } catch (e) {
    if (e instanceof StaleMove) return { ok: false, error: 'not_found' };
    throw e;
  }
  return { ok: true, id: moved.id, bl: moved.bl, from: date, to: toDate, containers: containers.length, merged: !!target, removedFromPlan: items.length };
}

/** ประวัติการเลื่อนทั่วไปที่เกี่ยวกับวันนั้น (เลื่อนเข้า + เลื่อนออก) — หน้าแพลนงาน · ตู้ตกค้างแยกไปแสดงเป็นแถวในตาราง (plan-carry.ts) */
export async function reschedulesFor(date: string) {
  const rows = await db.select().from(transportReschedules)
    .where(and(eq(transportReschedules.kind, ''), or(eq(transportReschedules.fromDate, date), eq(transportReschedules.toDate, date))))
    .orderBy(desc(transportReschedules.createdAt)).limit(200);
  return rows.map((r) => ({
    bl: r.bl, blKey: r.blKey, fromDate: r.fromDate, toDate: r.toDate, reason: r.reason,
    containers: safeJson<string[]>(r.containersJson, []).length, by: String(r.createdBy), at: r.createdAt
  }));
}
