import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import { db } from '@/db';
import { overtimeRequests, settlements, transportRecords } from '@/db/schema';
import { pickRecord } from './invoice-transport';
import { blKeyOf } from './transport-clean';
import { SYSTEM_FROM } from './transport-table';
import { nowIso, round2, safeJson } from './utils';

/**
 * ใบปิดบัญชีชิปปิ้ง → ตารางขนส่งของระบบ: ค่าล่วงเวลา + ค่าตะกั่ว (ผู้ใช้กำหนด 9 ธ.ค. 69) — งานที่ตรวจปล่อยตั้งแต่ ธ.ค. 69 (SYSTEM_FROM)
 *
 * ชิปปิ้งบันทึก / แก้ใบปิดบัญชี → เขียน 2 คอลัมน์นี้ของ BL ในใบลงตารางทันที (ยอดตามใบ ไม่คูณ/หาร)
 *   แถวตาราง = วันเดียวกับวันตรวจปล่อยของใบก่อน ไม่มีใช้แถวที่ใกล้ที่สุดภายใน 30 วัน (pickRecord — กติกาเดียวกับใบแจ้งหนี้)
 *   ยอดของแถว = ผลรวมจากทุกใบปิดบัญชีที่ชี้มาแถวเดียวกัน (BL เดียวกันหลายใบ / หลายคน) — แก้ใบแล้วยอดลด ตารางลดตาม · ไม่มีในใบ = 0
 * ใบปิดบัญชีเป็นต้นทางของ 2 คอลัมน์นี้ ค่าที่พิมพ์เองในตารางจะถูกแทนเมื่อใบของงานนั้นถูกบันทึก
 * ค่าล่วงเวลา = ใบปิดบัญชี + เวรขอล่วงเวลา (ไม่รวมปิดบัญชี — overtime-requests.ts, ผู้ใช้กำหนด 9 ธ.ค. 69: 400 บาท/BL)
 *   บันทึก / แก้ / ลบ ทั้งสองฝั่งเรียกฟังก์ชันนี้ คิดยอดใหม่จากทั้งสองแหล่งทุกครั้ง จึงไม่ทับกัน
 * ไม่ทำให้การบันทึกใบล้ม: ผิดพลาด = คืน error
 */

type Row = { bl?: unknown; costs?: Record<string, unknown> };
export type ExtraChange = { bl: string; date: string; overtime: [number, number]; sealFee: [number, number] };
const DAY = 864e5;
const shift = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };

/** แถวของใบปิดบัญชี 1 ใบ → blKey → ยอดรวมค่าล่วงเวลา / ค่าตะกั่ว (1 BL อาจมีหลายแถว) */
export function settleExtras(rows: Row[]) {
  const out = new Map<string, { bl: string; overtime: number; seal: number }>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = blKeyOf(row?.bl);
    if (!key) continue;
    const cur = out.get(key) || { bl: String(row.bl).trim(), overtime: 0, seal: 0 };
    cur.overtime = round2(cur.overtime + num(row?.costs?.overtime));
    cur.seal = round2(cur.seal + num(row?.costs?.seal));
    out.set(key, cur);
  }
  return out;
}

/**
 * jobs = BL + วันตรวจปล่อยของใบที่เพิ่งบันทึก (รวม BL ที่ถูกเอาออกจากใบตอนแก้ — ยอดจะกลับเป็นของใบอื่น / 0)
 * dry = ดูอย่างเดียว (รายการที่จะเปลี่ยน) ไม่เขียน
 */
export async function settlementExtrasToTransport(jobs: { bl: string; date: string }[], actor: string, dry = false) {
  try {
    const mine = jobs.filter((j) => j.date >= SYSTEM_FROM && blKeyOf(j.bl));
    if (!mine.length) return { updated: 0, missing: [] as string[], changes: [] as ExtraChange[] };
    const keys = [...new Set(mine.map((j) => blKeyOf(j.bl)))];
    const dates = mine.map((j) => j.date).sort();
    const from = [shift(dates[0], -60), SYSTEM_FROM].sort()[1], to = shift(dates[dates.length - 1], 60);
    const [recs, sheets, otLists] = await Promise.all([
      db.select().from(transportRecords).where(and(inArray(transportRecords.blKey, keys), gte(transportRecords.transportDate, SYSTEM_FROM))),
      db.select({ inspectDate: settlements.inspectDate, rowsJson: settlements.rowsJson }).from(settlements)
        .where(and(gte(settlements.inspectDate, from), lte(settlements.inspectDate, to))),
      // วันที่ขอมาก่อนวันตรวจปล่อย — ดูย้อนเพิ่ม 14 วัน · แต่ละรายการจับคู่ด้วยวันตรวจปล่อยของตัวเอง (items[].date)
      db.select({ requestDate: overtimeRequests.requestDate, itemsJson: overtimeRequests.itemsJson }).from(overtimeRequests)
        .where(and(gte(overtimeRequests.requestDate, shift(from, -14)), lte(overtimeRequests.requestDate, to)))
    ]);
    // ยอดรวมต่อแถวตาราง จากทุกใบปิดบัญชีที่ชี้มาแถวนั้น
    const sums = new Map<string, { overtime: number; seal: number }>();
    for (const s of sheets) {
      for (const [key, v] of settleExtras(safeJson<Row[]>(s.rowsJson, []))) {
        if (!keys.includes(key)) continue;
        const rec = pickRecord(recs, key, s.inspectDate);
        if (!rec) continue;
        const cur = sums.get(rec.id) || { overtime: 0, seal: 0 };
        sums.set(rec.id, { overtime: round2(cur.overtime + v.overtime), seal: round2(cur.seal + v.seal) });
      }
    }
    // เวรขอล่วงเวลา → บวกเข้าค่าล่วงเวลาของแถวเดียวกัน
    for (const list of otLists) {
      for (const item of safeJson<{ bl?: unknown; amount?: unknown; date?: unknown }[]>(list.itemsJson, [])) {
        const key = blKeyOf(item?.bl);
        if (!key || !keys.includes(key)) continue;
        const rec = pickRecord(recs, key, /^\d{4}-\d{2}-\d{2}$/.test(String(item?.date ?? '')) ? String(item.date) : list.requestDate);
        if (!rec) continue;
        const cur = sums.get(rec.id) || { overtime: 0, seal: 0 };
        sums.set(rec.id, { overtime: round2(cur.overtime + num(item?.amount)), seal: cur.seal });
      }
    }
    const at = nowIso(), missing: string[] = [], changes: ExtraChange[] = [], done = new Set<string>();
    for (const job of mine) {
      const rec = pickRecord(recs, blKeyOf(job.bl), job.date);
      if (!rec) { if (!missing.includes(job.bl)) missing.push(job.bl); continue; }
      if (done.has(rec.id)) continue;
      done.add(rec.id);
      const want = sums.get(rec.id) || { overtime: 0, seal: 0 };
      if (round2(rec.overtime) === want.overtime && round2(rec.sealFee) === want.seal) continue;
      changes.push({ bl: rec.bl, date: rec.transportDate, overtime: [round2(rec.overtime), want.overtime], sealFee: [round2(rec.sealFee), want.seal] });
      if (!dry) {
        await db.update(transportRecords).set({ overtime: want.overtime, sealFee: want.seal, updatedBy: actor, updatedAt: at })
          .where(eq(transportRecords.id, rec.id));
      }
    }
    return { updated: dry ? 0 : changes.length, missing, changes };
  } catch (error) {
    console.error('settlementExtrasToTransport', error);
    return { updated: 0, missing: [] as string[], changes: [] as ExtraChange[], error: 'transport_write_failed' };
  }
}
