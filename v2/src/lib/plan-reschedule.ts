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

/**
 * เลื่อนวัน TRANSPORT ของ BL จากหน้าแพลนงาน (เช่น ตรวจปล่อยไม่สำเร็จ) — ทั้ง BL ต้องมีเหตุผล
 *   body: { date (วันของแพลน), bl, toDate, reason }
 *   1) ตารางขนส่งของระบบ: แถวของ BL วันเดิม → ย้ายไปวันใหม่ (เก็บค่าใช้จ่าย/ETA ไว้ครบ)
 *      วันใหม่มี BL นี้อยู่แล้ว = รวมเลขตู้เข้าแถวนั้น แล้วลบแถววันเดิม · ยังไม่มีแถวเลย (แถวที่เพิ่มเองในแพลน) = สร้างใหม่
 *   2) เอา BL ออกจากแพลนของวันเดิม (ชิปปิ้งไม่เห็นงานนี้ในวันเดิมแล้ว) — แถวที่ ERP-KOLA ส่งมาไม่แตะ
 *   3) แพลนของวันใหม่: BL ขึ้นเป็น "งานใหม่ที่ยังไม่อยู่ในแพลน" ให้กดเพิ่มเข้าแพลน + ป้ายเลื่อนมาจากวันไหน เพราะอะไร
 *   4) เก็บประวัติใน transport_reschedules
 */
export async function planReschedule(body: ApiBody, user: { username: string }): Promise<ApiResult> {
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

  const containers: string[] = [];
  for (const c of [...safeJson<string[]>(rec?.containersJson, []), ...items.map((i) => i.containerNo)]) {
    const k = cnt(c);
    if (k && !containers.includes(k)) containers.push(k);
  }
  const at = nowIso();
  const first = items[0];
  await db.transaction(async (tx) => {
    if (target) {
      const merged = [...safeJson<string[]>(target.containersJson, [])];
      for (const c of containers) if (!merged.some((m) => cnt(m) === c)) merged.push(c);
      await tx.update(transportRecords).set({
        containersJson: JSON.stringify(merged), quantity: merged.length, updatedBy: user.username, updatedAt: at
      }).where(eq(transportRecords.id, target.id));
      if (rec) await tx.delete(transportRecords).where(eq(transportRecords.id, rec.id));
    } else if (rec) {
      await tx.update(transportRecords).set({
        transportDate: toDate, containersJson: JSON.stringify(containers), quantity: containers.length,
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
      await tx.delete(jobPlanItems)
        .where(and(eq(jobPlanItems.inspectDate, date), sql`${itemBlKey} = ${key}`, ne(jobPlanItems.source, KOLA_SOURCE_NAME)));
    }
    await tx.insert(transportReschedules).values({
      id: id('RS'), bl: rec?.bl || first?.bl || bl, blKey: key, fromDate: date, toDate, reason,
      containersJson: JSON.stringify(containers), createdBy: user.username, createdAt: at
    });
  });
  return { ok: true, bl: rec?.bl || first?.bl || bl, from: date, to: toDate, containers: containers.length, merged: !!target, removedFromPlan: items.length };
}

/** ประวัติการเลื่อนที่เกี่ยวกับวันนั้น (เลื่อนเข้า + เลื่อนออก) — หน้าแพลนงาน */
export async function reschedulesFor(date: string) {
  const rows = await db.select().from(transportReschedules)
    .where(or(eq(transportReschedules.fromDate, date), eq(transportReschedules.toDate, date)))
    .orderBy(desc(transportReschedules.createdAt)).limit(200);
  return rows.map((r) => ({
    bl: r.bl, blKey: r.blKey, fromDate: r.fromDate, toDate: r.toDate, reason: r.reason,
    containers: safeJson<string[]>(r.containersJson, []).length, by: String(r.createdBy), at: r.createdAt
  }));
}
