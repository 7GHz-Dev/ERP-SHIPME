import { and, asc, desc, eq, gte, inArray, like, ne } from 'drizzle-orm';
import { db } from '@/db';
import { kolaPlanRounds, transportRecords } from '@/db/schema';
import { kolaDenied, renameBl } from './kola-transport';
import { planDropBl, planFollowBl } from './kola-round-plan';
import { cancelOnly, cleanOps, emptyResult, kolaPokeUrl, moveReason, noticesOf, removeKey, sameJobBl, summaryOf, type RoundOp, type RoundResult } from './kola-round-rules';
import { closeCarries, repokeCarries } from './plan-carry';
import { planReschedule } from './plan-reschedule';
import { blKeyOf, hasCosts, text } from './transport-clean';
import { runTransportImport } from './transport-records';
import { nowIso, safeJson } from './utils';
import type { ApiBody, ApiResult } from './types';

/**
 * รอบการส่งแพลนลากตู้จาก ERP-KOLA ที่รอทีม SHIPME กด "รับทราบ" — ผู้ใช้กำหนด 7 ธ.ค. 69
 *
 * KOLA เป็นหลัก: KOLA กดส่ง 1 ครั้ง = 1 รอบ (เพิ่ม · แก้ · ย้ายวัน · ลด) เก็บไว้ที่ KOLA แล้วส่งมา "รอ" ที่นี่ (kola_plan_rounds)
 * ตารางขนส่ง / แพลนงานยังไม่เปลี่ยน จนกว่าผู้จัดการ / admin กด "รับทราบและปรับแพลน" ที่หน้าแพลนงาน
 * แล้วระบบปรับตามรายการของทุกรอบที่ค้าง เรียงตามเวลาที่ KOLA ส่ง (เก่าก่อน) ด้วยตรรกะเดิมของแต่ละอย่าง:
 *   เปลี่ยนเลข BL → renameBl · ย้ายวัน → planReschedule (ค่าใช้จ่ายตามไป) · เพิ่ม / แก้ → runTransportImport
 *   ลด → ลบแถวที่ KOLA ส่งมาเอง · แถวที่กรอกค่าใช้จ่าย / หมายเหตุ / วันส่งเอกสารแล้ว ผู้รับทราบต้องติ๊กยืนยันจึงลบ ไม่ติ๊ก = คงแถวไว้
 *   ตารางแพลนของวันที่มีแพลนแล้วตามด้วย (9 ธ.ค. 69): เพิ่ม / แก้ → ตู้ของ BL ตามตารางขนส่ง · ลด (ลบแถวตารางจริง) → ลบ BL ออกจากแพลน — kola-round-plan.ts
 * ทำซ้ำได้ (รับทราบค้างกลางทาง กดใหม่ได้ผลเท่าเดิม) · KOLA ถามผลกลับด้วย kolaRoundStatus
 */

type RoundDb = typeof kolaPlanRounds.$inferSelect;
const opsOf = (r: RoundDb) => cleanOps(safeJson<unknown[]>(r.opsJson, []));

/** KOLA → ส่งรอบมารอ · ส่งซ้ำ id เดิมได้ (ยังไม่รับทราบ = ใช้รายการล่าสุด · รับทราบแล้ว = ไม่แตะ) */
export async function kolaRoundPush(body: ApiBody): Promise<ApiResult> {
  const no = kolaDenied(body);
  if (no) return no;
  const id = text(body.roundId, 60);
  if (!/^[A-Za-z0-9_-]{6,60}$/.test(id)) return { ok: false, error: 'bad_round' };
  const ops = cleanOps(body.ops);
  const sent = new Date(text(body.sentAt, 40));
  const sentAt = Number.isNaN(sent.getTime()) ? nowIso() : sent.toISOString();
  const [old] = await db.select({ status: kolaPlanRounds.status }).from(kolaPlanRounds).where(eq(kolaPlanRounds.id, id)).limit(1);
  if (old?.status === 'acked') return { ok: true, status: 'acked' };
  const at = nowIso();
  // ไม่มีรายการที่ทำตามได้ = ไม่มีอะไรให้รับทราบ ปิดรอบเลย (KOLA จะไม่ค้าง "รอรับทราบ")
  const values = ops.length
    ? { sentAt, sentBy: text(body.sentBy, 60), opsJson: JSON.stringify(ops), status: 'pending' }
    : { sentAt, sentBy: text(body.sentBy, 60), opsJson: '[]', status: 'acked', ackedAt: at, ackedBy: 'ระบบ', resultJson: JSON.stringify(emptyResult()) };
  // setWhere: รอบที่เพิ่งถูกรับทราบระหว่างนี้ไม่ถูกเปิดกลับเป็น "รอรับทราบ"
  await db.insert(kolaPlanRounds).values({ id, receivedAt: at, ...values })
    .onConflictDoUpdate({ target: kolaPlanRounds.id, set: values, setWhere: eq(kolaPlanRounds.status, 'pending') });
  const [now] = await db.select({ status: kolaPlanRounds.status }).from(kolaPlanRounds).where(eq(kolaPlanRounds.id, id)).limit(1);
  return { ok: true, status: now?.status ?? values.status };
}

/** KOLA → ถามว่ารอบไหนรับทราบแล้ว (ใคร · เมื่อไร · สรุปสิ่งที่ปรับ) */
export async function kolaRoundStatus(body: ApiBody): Promise<ApiResult> {
  const no = kolaDenied(body);
  if (no) return no;
  const ids = (Array.isArray(body.ids) ? body.ids : []).map((v: unknown) => text(v, 60)).filter(Boolean).slice(0, 300);
  if (!ids.length) return { ok: true, rounds: [] };
  const rows = await db.select().from(kolaPlanRounds).where(inArray(kolaPlanRounds.id, ids));
  return {
    ok: true,
    rounds: rows.map((r) => ({
      id: r.id, status: r.status, ackedAt: r.ackedAt, ackedBy: r.ackedBy,
      summary: r.status === 'acked' ? summaryOf({ ...emptyResult(), ...safeJson<Partial<RoundResult>>(r.resultJson, {}) }) : ''
    }))
  };
}

const pendingRounds = () => db.select().from(kolaPlanRounds).where(eq(kolaPlanRounds.status, 'pending'))
  .orderBy(asc(kolaPlanRounds.sentAt), asc(kolaPlanRounds.receivedAt));

const recordOf = async (bl: string, transportDate: string) => (await db.select().from(transportRecords)
  .where(and(eq(transportRecords.blKey, blKeyOf(bl)), eq(transportRecords.transportDate, transportDate))).limit(1))[0];

const NOTICE_DAYS = 14;
const NOTICE_MAX = 30;

/**
 * กระดิ่ง / pop-up การเปลี่ยนแพลนจาก ERP KOLA — รอบของ 14 วันล่าสุด ทั้งที่รอและรับทราบแล้ว (ใหม่ก่อน ไม่เกิน 30)
 * ถามทุก 30 วินาที: หัวของรอบ (สถานะ) ทุกครั้ง · opsJson (มีแถวของ BL — ใหญ่) ดึงเฉพาะรอบที่เบราว์เซอร์นั้นยังไม่มี (known)
 * known = null: หน้าที่เปิดค้างจากกระดิ่งรุ่นแรก (ไม่ส่ง known) — คำขอยกเลิกแบบเดิมเท่านั้น
 */
async function recentNotices(known: Set<string> | null) {
  const since = new Date(Date.now() - NOTICE_DAYS * 86_400_000).toISOString();
  const heads = await db.select({
    id: kolaPlanRounds.id, sentAt: kolaPlanRounds.sentAt, sentBy: kolaPlanRounds.sentBy, receivedAt: kolaPlanRounds.receivedAt,
    status: kolaPlanRounds.status, ackedAt: kolaPlanRounds.ackedAt, ackedBy: kolaPlanRounds.ackedBy
  }).from(kolaPlanRounds)
    .where(and(gte(kolaPlanRounds.receivedAt, since), ne(kolaPlanRounds.opsJson, '[]'),
      known ? undefined : like(kolaPlanRounds.opsJson, '%"remove"%')))
    .orderBy(desc(kolaPlanRounds.sentAt)).limit(NOTICE_MAX);
  const need = heads.map((h) => h.id).filter((id) => !known?.has(id));
  const bodies = need.length
    ? await db.select({ id: kolaPlanRounds.id, opsJson: kolaPlanRounds.opsJson }).from(kolaPlanRounds).where(inArray(kolaPlanRounds.id, need))
    : [];
  const list = noticesOf(heads, new Map(bodies.map((b) => [b.id, b.opsJson])));
  return known ? list : cancelOnly(list);
}

/**
 * หน้าแพลนงาน → รอบที่รอรับทราบ (เก่าก่อน) · รายการลดที่แถวกรอกค่าใช้จ่ายแล้วติด costly ให้ติ๊กยืนยัน
 * notices = รายการของกระดิ่งแจ้งเตือนที่หัวหน้า (ถามทุก 30 วินาทีจากทุกเมนู — kola-notices.js)
 *   body.known   = รอบที่เบราว์เซอร์นั้นจำรายการไว้แล้ว (ส่งแค่สถานะ) · body.notices = false: แถบในหน้าแพลนงาน ไม่ต้องการกระดิ่ง
 */
export async function kolaRoundsPending(body: ApiBody = {}): Promise<ApiResult> {
  await repokeCarries().catch(() => undefined);
  const rounds = await pendingRounds();
  const out = [];
  for (const r of rounds) {
    const ops = [];
    for (const op of opsOf(r)) {
      const rec = op.action === 'remove' ? await recordOf(op.bl, op.transportDate) : undefined;
      ops.push({
        action: op.action, bl: op.bl, prevBl: op.prevBl || '', source: op.source, transportDate: op.transportDate, fromDate: op.fromDate,
        customer: op.customer, boxes: op.boxes, fields: op.fields, reason: op.reason || '',
        costly: Boolean(rec && rec.importedFrom === 'kola' && hasCosts(rec)), key: removeKey(op.bl, op.transportDate)
      });
    }
    out.push({ id: r.id, sentAt: r.sentAt, sentBy: r.sentBy, receivedAt: r.receivedAt, ops });
  }
  if (body.notices === false) return { ok: true, rounds: out };
  const known = Array.isArray(body.known)
    ? new Set(body.known.slice(0, 100).map((v: unknown) => text(v, 60)).filter(Boolean)) : null;
  return { ok: true, rounds: out, notices: await recentNotices(known) };
}

const THAI_ERROR: Record<string, string> = {
  bad_date: 'วันที่ไม่ถูกต้อง', same_date: 'วันเดิมกับวันใหม่เป็นวันเดียวกัน', bl_required: 'ไม่มีเลข BL', reason_required: 'ไม่มีเหตุผล',
  no_rows: 'ไม่มีแถว', bad_bl: 'เลข BL ไม่ถูกต้อง'
};
const why = (code: unknown) => THAI_ERROR[String(code)] || String(code || 'ไม่สำเร็จ');

/** ปรับตารางขนส่ง / แพลนงานตามรายการของรอบ 1 รอบ — force = คีย์ของรายการลดที่ยืนยันลบแม้กรอกค่าใช้จ่ายแล้ว */
async function applyRound(ops: RoundOp[], sentBy: string, force: Set<string>): Promise<RoundResult> {
  const res = emptyResult();
  const actor = `kola:${sentBy || 'MAY'}`;
  /** แถวที่จะบันทึก แยกตามไฟล์งาน — line = ลำดับรายการ ใช้จับคู่ข้อผิดพลาดกลับ */
  const bySource = new Map<string, (NonNullable<RoundOp['row']> & { line: number })[]>();
  for (const [i, op] of ops.entries()) {
    if (op.prevBl) {
      const r = await renameBl(op.prevBl, op.bl, actor);
      if (!r.ok) { res.errors.push(`${op.bl}: เปลี่ยนเลข BL ไม่ได้ (${why(r.error)})`); continue; }
      if (r.records || r.merged) res.renamed += 1;
      if (r.conflicts?.length) res.errors.push(`${op.prevBl}: แถววันที่ ${r.conflicts.join(', ')} กรอกค่าใช้จ่ายแล้วและมีแถวของ ${op.bl} อยู่แล้ว — ไม่ได้รวม`);
    }
    // BL สะกดต่างจากแถวเดิมของงานเดียวกัน (วันเดียวกัน · ตู้เดียวกัน) = เปลี่ยนเลข BL ของแถวเดิม ไม่เพิ่มแถว / แพลนงานซ้ำ (ผู้ใช้แจ้ง 17 ธ.ค. 69)
    if (op.row && (op.action === 'add' || op.action === 'edit') && !op.prevBl) {
      const recs = await db.select({ bl: transportRecords.bl, containersJson: transportRecords.containersJson })
        .from(transportRecords).where(eq(transportRecords.transportDate, op.transportDate));
      const from = sameJobBl(op.bl, op.row.containers, recs);
      if (from) {
        const r = await renameBl(from, op.bl, actor);
        if (!r.ok) res.errors.push(`${op.bl}: เปลี่ยนเลข BL จาก ${from} ไม่ได้ (${why(r.error)})`);
        else if (r.records || r.merged) res.renamed += 1;
      }
    }
    if (op.action === 'remove') {
      const rec = await recordOf(op.bl, op.transportDate);
      if (!rec || rec.importedFrom !== 'kola') { res.missing.push(op.bl); continue; }
      if (hasCosts(rec) && !force.has(removeKey(op.bl, op.transportDate))) { res.kept.push(op.bl); continue; }
      await db.delete(transportRecords).where(eq(transportRecords.id, rec.id));
      res.removed += 1;
      await closeCarries(op.bl);
      res.planRemoved = (res.planRemoved || 0) + await planDropBl(op.bl, op.transportDate);
      continue;
    }
    if (op.action === 'move') {
      const r = await planReschedule(
        { date: op.fromDate, bl: op.bl, toDate: op.transportDate, reason: moveReason(op, sentBy) }, { username: actor });
      // ไม่พบแถววันเดิม (ถูกลบ / ย้ายไปแล้ว) = บันทึกที่วันใหม่ได้เลย · ย้ายไม่ได้ด้วยเหตุอื่น = ไม่บันทึกที่วันใหม่ (กัน BL ซ้ำ 2 วัน)
      if (r.ok) res.moved += 1;
      else if (r.error !== 'not_found' && r.error !== 'same_date') { res.errors.push(`${op.bl}: ย้ายวันไม่ได้ (${why(r.error)})`); continue; }
    }
    if (op.row) bySource.set(op.source, [...(bySource.get(op.source) ?? []), { ...op.row, line: i + 1 }]);
  }
  for (const [source, rows] of bySource) {
    const r = await runTransportImport(rows, { source, commit: true, actor, importedFrom: 'kola' });
    if (!r.ok) { res.errors.push(...rows.map((x) => `${x.bl}: ${why(r.error)}`)); continue; }
    const bad = new Map<number, string>((r.preview as { line: number; status: string; error: string }[])
      .filter((p) => p.status === 'error').map((p) => [p.line, p.error]));
    for (const x of rows) {
      if (bad.has(x.line)) { res.errors.push(`${x.bl}: ${bad.get(x.line)}`); continue; }
      res.saved += 1;
      const p = await planFollowBl(x.bl, x.transportDate);
      res.planAdded = (res.planAdded || 0) + p.added;
      res.planRemoved = (res.planRemoved || 0) + p.removed;
    }
  }
  return res;
}

/**
 * หน้าแพลนงาน → "รับทราบและปรับแพลน" — ปรับตามทุกรอบที่ค้าง เก่าก่อน แล้วปิดรอบ (ใคร · เมื่อไร · ผล)
 *   body.ids   = รอบที่ผู้ใช้เห็นบนหน้าจอตอนกด (รอบที่เพิ่งมาถึงหลังจากนั้นยังค้างให้ดูก่อน) · ไม่ส่ง = ทุกรอบที่ค้าง
 *   body.force = คีย์ของรายการลดที่ยืนยันลบแม้กรอกค่าใช้จ่ายแล้ว (key จาก kolaRoundsPending)
 * รอบหนึ่งล้มกลางทาง = หยุด รอบนั้นและรอบถัดไปยังค้าง (ลำดับต้องคงเดิม) กดใหม่ได้ ทำซ้ำไม่เสียหาย
 */
export async function kolaRoundAck(body: ApiBody, user: { username: string; name?: string | null }): Promise<ApiResult> {
  const force = new Set((Array.isArray(body.force) ? body.force : []).map((v: unknown) => text(v, 140)).slice(0, 500));
  const who = text(user.name, 80) || user.username;
  const only = Array.isArray(body.ids) ? new Set(body.ids.map((v: unknown) => text(v, 60))) : null;
  const done: { id: string; summary: string; result: RoundResult }[] = [];
  for (const r of await pendingRounds()) {
    if (only && !only.has(r.id)) continue;
    let result: RoundResult;
    try {
      result = await applyRound(opsOf(r), r.sentBy, force);
    } catch (e) {
      return { ok: false, error: 'apply_failed', detail: e instanceof Error ? e.message.slice(0, 200) : '', round: r.id, done };
    }
    const upd = await db.update(kolaPlanRounds)
      .set({ status: 'acked', ackedAt: nowIso(), ackedBy: who, resultJson: JSON.stringify(result) })
      .where(and(eq(kolaPlanRounds.id, r.id), eq(kolaPlanRounds.status, 'pending'))).returning({ id: kolaPlanRounds.id });
    // อีกคนกดรับทราบรอบนี้ไปพร้อมกัน — ผลเท่ากัน (ทำซ้ำได้) ไม่นับซ้ำ
    if (upd.length) done.push({ id: r.id, summary: summaryOf(result), result });
  }
  // สะกิดหน้ากลางของ KOLA ให้มาถามสถานะทันที — ผลของการรับทราบไม่ขึ้นกับการสะกิด (ล้ม / ช้าเกิน 3 วินาที = ข้าม)
  if (done.length) await fetch(kolaPokeUrl(), { method: 'POST', signal: AbortSignal.timeout(3000) }).catch(() => undefined);
  return { ok: true, done };
}

/**
 * ERP KOLA → "รับทราบและปรับแพลน" แทนทีม SHIPME — กดจากการแจ้งเตือน / หน้ากลางแพลนลากตู้ของ KOLA (ผู้ใช้กำหนด 13 ธ.ค. 69)
 * ไม่ต้องมากดซ้ำที่เมนูแพลนงาน: ทำงานเหมือนปุ่มที่แถบ "แพลนจาก ERP KOLA รอรับทราบ" ทุกอย่าง ยกเว้นติ๊กยืนยันไม่ได้
 *   → รายการลดที่แถวกรอกค่าใช้จ่าย / หมายเหตุ / วันส่งเอกสารแล้ว "คงแถวไว้" เสมอ (ผู้ใช้เลือก) ผลรายงานเป็น "คงไว้" ให้ลบเองที่ SHIPME ถ้าต้องการ
 * ยืนยันตัวด้วย KOLA_SYNC_TOKEN · body.ids = รอบที่ KOLA เห็นว่ารอรับทราบ (ต้องส่ง) · body.by = ชื่อที่ผู้กดตั้งไว้ในเครื่อง
 */
export async function kolaRoundAckFromKola(body: ApiBody): Promise<ApiResult> {
  const no = kolaDenied(body);
  if (no) return no;
  const ids = (Array.isArray(body.ids) ? body.ids : []).map((v: unknown) => text(v, 60)).filter(Boolean).slice(0, 300);
  if (!ids.length) return { ok: true, done: [] };
  const by = text(body.by, 60) || 'ไม่ระบุชื่อ';
  return kolaRoundAck({ ids }, { username: 'kola-hub', name: `${by} (หน้ากลาง KOLA)` });
}
