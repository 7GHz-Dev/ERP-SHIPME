import { and, eq, inArray, ne, notInArray } from 'drizzle-orm';
import { db } from '@/db';
import { transportRecords } from '@/db/schema';
import { TRANSPORT_SOURCE_ORDER } from './constants';
import { blKeyOf } from './transport-clean';
import { SYSTEM_FROM } from './transport-table';
import { id, nowIso, safeJson } from './utils';

type PlanRow = { bl?: string | null; containerNo?: string | null; port?: string | null; customer?: string | null; source?: string | null; username?: string | null };
const cnt = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * ปุ่ม "📋 บันทึกตารางขนส่ง" ที่แพลนงาน (งานตั้งแต่ ธ.ค. 69) → กรอกลงตารางขนส่งของระบบ (transport_records) ของวันนั้น
 * (ผู้ใช้กำหนด 3 ธ.ค. 69: แยกจาก Confirm — บันทึก/Confirm แพลนไม่ลงตารางเอง)
 *   BL ที่มีแล้ว (มาจาก ERP KOLA / Transport Request) : เพิ่มตู้ที่ยังไม่มี · ชิปปิ้ง = ชิปปิ้งที่เลือกในแพลน
 *                                                       ท่า/ชิปเปอร์ เติมเฉพาะช่องที่ยังว่าง
 *   BL ที่ยังไม่มี (แถวที่ผู้จัดการเพิ่มเองในแพลน)   : สร้างแถวใหม่ (imported_from = plan)
 * ตารางขนส่งแสดงตามที่กดบันทึกครั้งล่าสุด: BL ในแพลน → table_saved_at = เวลาที่กด · BL ของวันนั้นที่ไม่อยู่ในแพลนแล้ว → ''
 * ไม่ลบแถว/ตู้ (ค่าใช้จ่ายที่กรอกไว้ไม่หาย) — แค่ไม่แสดงในตารางขนส่ง
 * ส่วน 2–5 (DO/DEM · ค่าใช้จ่าย · ค่านายตรวจ · เลขใบแจ้งหนี้) ไม่แตะ
 */
export async function planToTransportTable(date: string, items: PlanRow[], actor: string) {
  if (date < SYSTEM_FROM) return null;
  const groups = new Map<string, { bl: string; containers: string[]; port: string; customer: string; source: string; username: string }>();
  for (const it of items) {
    const bl = String(it.bl || '').trim();
    const key = blKeyOf(bl);
    if (!key) continue;                       // แถวที่ยังไม่มี BL ไม่ลงตาราง
    const g = groups.get(key) || { bl, containers: [], port: '', customer: '', source: '', username: '' };
    const c = cnt(it.containerNo);
    if (c && !g.containers.includes(c)) g.containers.push(c);
    g.port ||= String(it.port || '').trim();
    g.customer ||= String(it.customer || '').trim();
    g.username ||= String(it.username || '').trim();
    const src = String(it.source || '').toUpperCase();
    g.source ||= TRANSPORT_SOURCE_ORDER.find((s) => src.includes(s)) || '';
    groups.set(key, g);
  }

  const existing = groups.size ? await db.select().from(transportRecords)
    .where(and(eq(transportRecords.transportDate, date), inArray(transportRecords.blKey, [...groups.keys()]))) : [];
  const byKey = new Map(existing.map((r) => [r.blKey, r]));
  const at = nowIso();
  let created = 0, updated = 0, hidden = 0;
  await db.transaction(async (tx) => {
    for (const [key, g] of groups) {
      const r = byKey.get(key);
      if (!r) {
        await tx.insert(transportRecords).values({
          id: id('TR'), transportDate: date, blKey: key, bl: g.bl, source: g.source || TRANSPORT_SOURCE_ORDER[0],
          customer: g.customer, port: g.port, username: g.username,
          containersJson: JSON.stringify(g.containers), quantity: g.containers.length,
          importedFrom: 'plan', tableSavedAt: at, createdBy: actor, createdAt: at, updatedBy: actor, updatedAt: at
        });
        created++;
        continue;
      }
      const before = safeJson<string[]>(r.containersJson, []);
      const merged = [...before];
      for (const c of g.containers) if (!merged.some((b) => cnt(b) === c)) merged.push(c);
      const set = {
        ...(merged.length !== before.length ? { containersJson: JSON.stringify(merged), quantity: merged.length } : {}),
        ...(g.username && g.username.toLowerCase() !== String(r.username).toLowerCase() ? { username: g.username } : {}),
        ...(!r.port && g.port ? { port: g.port } : {}),
        ...(!r.customer && g.customer ? { customer: g.customer } : {})
      };
      if (Object.keys(set).length) {
        await tx.update(transportRecords).set({ ...set, updatedBy: actor, updatedAt: at }).where(eq(transportRecords.id, r.id));
        updated++;
      }
    }
    // แสดงในตารางขนส่ง = BL ที่อยู่ในแพลนตอนกดบันทึก
    const keys = [...groups.keys()];
    if (keys.length) await tx.update(transportRecords).set({ tableSavedAt: at })
      .where(and(eq(transportRecords.transportDate, date), inArray(transportRecords.blKey, keys)));
    const gone = await tx.update(transportRecords).set({ tableSavedAt: '' })
      .where(and(eq(transportRecords.transportDate, date), ne(transportRecords.tableSavedAt, ''),
        ...(keys.length ? [notInArray(transportRecords.blKey, keys)] : [])))
      .returning({ id: transportRecords.id });
    hidden = gone.length;
  });
  return { created, updated, shown: groups.size, hidden, at };
}
