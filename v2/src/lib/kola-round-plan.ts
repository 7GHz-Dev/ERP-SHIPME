import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { jobPlanItems, jobPlans, portAssignments, transportRecords } from '@/db/schema';
import { portKey } from './options';
import { blKeyOf } from './transport-clean';
import { id, nowIso, safeJson } from './utils';

/**
 * รับทราบรอบแพลนจาก ERP-KOLA → ตารางแพลน (job_plan_items) ปรับตามด้วย — ผู้ใช้กำหนด 9 ธ.ค. 69
 * (ย้ายวันทำอยู่แล้วใน planReschedule · ไฟล์นี้ทำ เพิ่ม / แก้ / ลด)
 *
 * เฉพาะวันที่มีแพลนแล้ว (job_plans) — ยังไม่มีแพลน = ผู้จัดการวางแพลนเองจากตารางขนส่งตามปกติ
 * เพิ่ม / แก้ → ตู้ของ BL ในแพลน = ตู้ในตารางขนส่งหลังนำเข้าแล้ว (KOLA เป็นหลัก)
 *   ตู้ใหม่ใส่ในแถวที่ยังไม่มีเลขตู้ก่อน แล้วค่อยเพิ่มแถว · ตู้ที่ KOLA ไม่มีแล้วลบออก · ท่า / ลูกค้าตามตาราง
 *   แถวใหม่ใช้ชิปปิ้งเดียวกับตู้อื่นของ BL นั้น ไม่มีใช้ชิปปิ้งประจำท่าของเดือน · ข้อมูลคนขับของแถวเดิมไม่แตะ
 * ลด → ลบทุกแถวของ BL ในแพลนวันนั้น (เรียกเฉพาะเมื่อแถวตารางขนส่งถูกลบจริง)
 * แถวที่ source = KOLA (แพลนที่ MAY ส่งมาโดยตรง) ไม่แตะ — กติกาเดียวกับ planReschedule
 */

const KOLA_SOURCE_NAME = 'KOLA';
const itemBlKey = sql`upper(regexp_replace(${jobPlanItems.bl}, '\\s+', '', 'g'))`;
const cntKey = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

async function hasPlan(date: string) {
  const [plan] = await db.select({ d: jobPlans.inspectDate }).from(jobPlans).where(eq(jobPlans.inspectDate, date)).limit(1);
  return !!plan;
}

async function itemsOf(bl: string, date: string) {
  return db.select().from(jobPlanItems)
    .where(and(eq(jobPlanItems.inspectDate, date), sql`${itemBlKey} = ${blKeyOf(bl)}`, ne(jobPlanItems.source, KOLA_SOURCE_NAME)))
    .orderBy(asc(jobPlanItems.seq));
}

/** ลด: ลบแถวของ BL ในแพลนวันนั้น → จำนวนแถวที่ลบ */
export async function planDropBl(bl: string, date: string) {
  const items = await itemsOf(bl, date);
  if (!items.length) return 0;
  await db.delete(jobPlanItems).where(inArray(jobPlanItems.id, items.map((i) => i.id)));
  return items.length;
}

/** เพิ่ม / แก้: ตู้ของ BL ในแพลนวันนั้นให้ตรงกับตารางขนส่ง → { added, removed } (จำนวนตู้) */
export async function planFollowBl(bl: string, date: string) {
  const out = { added: 0, removed: 0 };
  if (!(await hasPlan(date))) return out;
  const [rec] = await db.select().from(transportRecords)
    .where(and(eq(transportRecords.blKey, blKeyOf(bl)), eq(transportRecords.transportDate, date))).limit(1);
  if (!rec) return out;
  const boxes: string[] = [];
  for (const c of safeJson<unknown[]>(rec.containersJson, [])) {
    const s = String(c ?? '').trim();
    if (s && !boxes.some((b) => cntKey(b) === cntKey(s))) boxes.push(s);
  }
  const items = await itemsOf(bl, date);
  const at = nowIso();
  const have = new Set(items.map((i) => cntKey(i.containerNo)).filter(Boolean));
  const missing = boxes.filter((b) => !have.has(cntKey(b)));
  const blanks = items.filter((i) => !cntKey(i.containerNo));
  const want = new Set(boxes.map(cntKey));

  // แถวที่ตู้ไม่อยู่ใน KOLA แล้ว (มีเลขตู้แต่ไม่ตรง) · แถวว่างที่เหลือเมื่อ KOLA มีเลขตู้ครบ
  const drop = items.filter((i) => cntKey(i.containerNo) ? boxes.length > 0 && !want.has(cntKey(i.containerNo)) : false);
  // เติมเลขตู้ให้แถวที่ยังว่างก่อน (เก็บข้อมูลคนขับเดิมไว้)
  for (const item of blanks) {
    const box = missing.shift();
    if (box === undefined) { if (boxes.length) drop.push(item); continue; }
    await db.update(jobPlanItems).set({ containerNo: box, updatedAt: at }).where(eq(jobPlanItems.id, item.id));
    out.added += 1;
  }
  if (drop.length) {
    await db.delete(jobPlanItems).where(inArray(jobPlanItems.id, drop.map((i) => i.id)));
    out.removed += drop.length;
  }
  // ท่า / ลูกค้า ตามตาราง
  const keep = items.filter((i) => !drop.includes(i));
  for (const item of keep) {
    if (item.port !== rec.port || item.customer !== rec.customer) {
      await db.update(jobPlanItems).set({ port: rec.port, customer: rec.customer, updatedAt: at }).where(eq(jobPlanItems.id, item.id));
    }
  }
  // แถวใหม่: ตู้ที่ยังไม่มี · BL ใหม่ที่ไม่มีเลขตู้เลย = 1 แถว
  const toAdd = keep.length || missing.length ? missing : [''];
  if (!toAdd.length) return out;
  const owner = keep.find((i) => String(i.username || ''));
  let username = owner ? String(owner.username) : '';
  let assignedBy = owner ? owner.assignedBy : '';
  if (!username && rec.port) {
    const pk = portKey(rec.port);
    const [a] = await db.select({ username: portAssignments.username }).from(portAssignments)
      .where(and(eq(portAssignments.period, date.slice(0, 7).replace('-', '')), eq(portAssignments.portKey, pk))).limit(1);
    if (a) { username = String(a.username); assignedBy = 'port'; }
  }
  const [{ top }] = await db.select({ top: sql<number>`coalesce(max(${jobPlanItems.seq}), 0)::int` })
    .from(jobPlanItems).where(eq(jobPlanItems.inspectDate, date));
  let seq = Number(top) || 0;
  for (const box of toAdd) {
    await db.insert(jobPlanItems).values({
      id: id('jpi_'), inspectDate: date, seq: ++seq, bl: rec.bl, containerNo: box, port: rec.port,
      customer: rec.customer, source: rec.source, username, assignedBy, createdAt: at, updatedAt: at
    });
    out.added += 1;
  }
  return out;
}
