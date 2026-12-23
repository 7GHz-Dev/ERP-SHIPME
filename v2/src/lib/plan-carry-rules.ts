import { blKeyOf, realDate } from './transport-clean';
import { safeJson } from './utils';

/**
 * ตู้ตกค้าง — ตรวจปล่อย / ลากไม่สำเร็จในวันแพลน ย้ายทั้ง BL ไปลากวันใหม่ (ผู้ใช้กำหนด 23 ธ.ค. 69: กดที่ SHIPME ที่เดียว) · ฟังก์ชันล้วน
 * สเปก: ERP-KOLA docs/superpowers/specs/2026-12-23-shipme-carryover-design.md
 */

export type CarryStep = { fromDate: string; toDate: string; reason: string };
/** สถานะตกค้างของ BL หลังเหตุการณ์ (ส่งต่อให้ KOLA / TTN ทำป้าย) — count 0 = ไม่ตกค้างแล้ว · log = ทุกวันที่เคยค้าง */
export type CarryState = { count: number; first: string; from: string; reason: string; log: { from: string; to: string; reason: string }[] };

/** chain = ครั้งที่ตกค้างซึ่งยังนับอยู่ เรียงเก่าก่อน */
export function carryOf(chain: CarryStep[]): CarryState {
  const last = chain[chain.length - 1];
  return {
    count: chain.length, first: chain[0]?.fromDate ?? '', from: last?.fromDate ?? '', reason: last?.reason ?? '',
    log: chain.map((c) => ({ from: c.fromDate, to: c.toDate, reason: c.reason }))
  };
}

const dm = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;
/** ป้ายของวันใหม่ — ถ้อยคำเดียวกับหน้ากลาง KOLA / Transport plan ของ TTN */
export function carryLine(c: CarryState): string {
  if (!c.count) return '';
  return `${c.count > 1 ? `ตกค้างครั้งที่ ${c.count} · ตั้งแต่ ${dm(c.first)}` : `ตกค้างจาก ${dm(c.from)}`}${c.reason ? ` · ${c.reason}` : ''}`;
}

/** '' = ใช้ได้ · นอกนั้น = error code */
export function checkCarry(v: { date: string; toDate: string; bl: string; reason: string }, today: string): string {
  if (!realDate(v.date) || !realDate(v.toDate)) return 'bad_date';
  if (!blKeyOf(v.bl)) return 'bl_required';
  if (!v.reason) return 'reason_required';
  if (v.toDate <= v.date) return 'carry_after';
  return v.toDate < today ? 'carry_past' : '';
}

/** มีรอบจาก KOLA ของ BL นี้รอรับทราบอยู่ไหม — รอบนั้นอ้างวันเดิม ต้องรับทราบก่อนจึงย้ายได้ */
export function blockedBy(roundsOpsJson: string[], bl: string): boolean {
  const key = blKeyOf(bl);
  return roundsOpsJson.some((json) => {
    const ops = safeJson<unknown>(json, []);
    return Array.isArray(ops) && ops.some((o) => blKeyOf(o?.bl) === key || (o?.prevBl && blKeyOf(o.prevBl) === key));
  });
}

/** การรับทราบของระบบอื่นที่ KOLA รายงานกลับมา */
export type DestAck = { state: string; by: string; at: string; detail: string };
export type CarryDest = { kola: DestAck; ttn: DestAck };
const STATES = new Set(['pending', 'acked', 'none', 'failed', 'queued']);
export function cleanDest(v: any): CarryDest | null {
  const one = (d: any): DestAck | null => (d && STATES.has(d.state)
    ? { state: d.state, by: String(d.by ?? '').slice(0, 80), at: String(d.at ?? '').slice(0, 40), detail: String(d.detail ?? '').slice(0, 300) } : null);
  const kola = one(v?.kola), ttn = one(v?.ttn);
  return kola && ttn ? { kola, ttn } : null;
}
