import { blKeyOf, realDate, text } from './transport-clean';

/**
 * รอบการส่งแพลนลากตู้จาก ERP-KOLA — ส่วนที่เป็นฟังก์ชันล้วน (ไม่แตะฐานข้อมูล · ทดสอบได้)
 * รายการของรอบ (op) = 1 BL ต่อ 1 การเปลี่ยน: add · edit · move · remove (สเปกฝั่ง KOLA: src/lib/transport-request/rounds.ts)
 */

export const ROUND_ACTIONS = ['add', 'edit', 'move', 'remove'] as const;
export type RoundAction = (typeof ROUND_ACTIONS)[number];

/** แถวแบบเดียวกับที่ kolaTransportPush รับ */
export type RoundRow = {
  transportDate: string; eta: string; customer: string; quantity: number; bl: string; containers: string;
  vessel: string; vesselName: string; port: string;
};
export type RoundOp = {
  action: RoundAction; bl: string; source: string; transportDate: string; fromDate: string;
  fields: Record<string, [string, string]>; customer: string; boxes: number;
  /** เลข BL เดิม เมื่องาน KOLA แก้เลข BL หลังส่ง */
  prevBl?: string;
  /** เหตุผลขอยกเลิก (เฉพาะรายการลดจากปุ่ม Request Cancellation ของหน้ากลาง KOLA) — แสดงใน pop-up / กระดิ่ง / แถบรอรับทราบ */
  reason?: string;
  row?: RoundRow;
};

const MAX_OPS = 400;

/** รายการที่ KOLA ส่งมาเชื่อรูปแบบไม่ได้ — ตัดความยาว / ทิ้งรายการที่ทำตามไม่ได้ (ไม่มี BL · วันผิด · เพิ่ม/แก้ที่ไม่มีแถว) */
export function cleanOps(input: unknown): RoundOp[] {
  const out: RoundOp[] = [];
  for (const raw of (Array.isArray(input) ? input.slice(0, MAX_OPS) : [])) {
    const o = raw as any;
    const action = ROUND_ACTIONS.find((a) => a === o?.action);
    const bl = text(o?.bl, 120), transportDate = text(o?.transportDate, 10);
    if (!action || !blKeyOf(bl) || !realDate(transportDate)) continue;
    const fromDate = realDate(text(o?.fromDate, 10)) ? text(o?.fromDate, 10) : '';
    if (action === 'move' && !fromDate) continue;
    const r = o?.row;
    if (action !== 'remove' && (!r || typeof r !== 'object')) continue;
    const fields: RoundOp['fields'] = {};
    for (const [k, v] of Object.entries(o?.fields && typeof o.fields === 'object' ? o.fields : {}).slice(0, 20)) {
      if (Array.isArray(v)) fields[text(k, 40)] = [text(v[0], 300), text(v[1], 300)];
    }
    const prevBl = text(o?.prevBl, 120);
    const reason = action === 'remove' ? text(o?.reason, 1000).replace(/\s+/g, ' ').slice(0, 200) : '';
    out.push({
      action, bl, source: text(o?.source, 40), transportDate, fromDate, fields,
      customer: text(o?.customer, 200), boxes: Math.max(0, Math.round(Number(o?.boxes) || 0)),
      ...(prevBl && blKeyOf(prevBl) !== blKeyOf(bl) ? { prevBl } : {}),
      ...(reason ? { reason } : {}),
      ...(action !== 'remove' ? {
        row: {
          transportDate, eta: text(r.eta, 10), customer: text(r.customer, 200), quantity: Math.max(0, Math.round(Number(r.quantity) || 0)),
          bl, containers: text(r.containers, 2000), vessel: text(r.vessel, 80), vesselName: text(r.vesselName, 120), port: text(r.port, 60)
        }
      } : {})
    });
  }
  return out;
}

/** ผลของการปรับแพลนตามรอบ 1 รอบ — เก็บใน result_json และสรุปให้ KOLA */
export type RoundResult = {
  saved: number; moved: number; removed: number; renamed: number;
  /** ลดแล้วไม่พบแถว / ไม่ใช่แถวที่ KOLA ส่งมา (ถือว่าเรียบร้อย) */
  missing: string[];
  /** ลดแต่แถวกรอกค่าใช้จ่ายแล้ว และผู้รับทราบไม่ได้ยืนยันลบ — แถวยังอยู่ */
  kept: string[];
  errors: string[];
  /** ตารางแพลน (job_plan_items) ของวันที่มีแพลนแล้ว: ตู้ที่เพิ่ม / ลด ตามรายการ (kola-round-plan.ts) — รอบเก่าที่บันทึกก่อนมีช่องนี้ไม่มี */
  planAdded?: number;
  planRemoved?: number;
};
export const emptyResult = (): RoundResult => ({ saved: 0, moved: 0, removed: 0, renamed: 0, missing: [], kept: [], errors: [], planAdded: 0, planRemoved: 0 });

const few = (list: string[]) => `${list.slice(0, 5).join(', ')}${list.length > 5 ? ' …' : ''}`;

/** สรุปสั้น 1 บรรทัดที่ KOLA แสดงในประวัติรอบการส่ง */
export function summaryOf(r: RoundResult): string {
  return [
    r.saved ? `เพิ่ม/แก้ ${r.saved}` : '', r.moved ? `ย้ายวัน ${r.moved}` : '', r.removed ? `ลด ${r.removed}` : '',
    r.renamed ? `เปลี่ยนเลข BL ${r.renamed}` : '',
    r.planAdded || r.planRemoved
      ? `แพลนงาน ${[r.planAdded ? `เพิ่ม ${r.planAdded} ตู้` : '', r.planRemoved ? `ลด ${r.planRemoved} ตู้` : ''].filter(Boolean).join(' ')}` : '',
    r.missing.length ? `ไม่พบแถวที่จะลด ${r.missing.length}` : '',
    r.kept.length ? `คงไว้เพราะกรอกค่าใช้จ่ายแล้ว ${r.kept.length} (${few(r.kept)})` : '',
    r.errors.length ? `ทำไม่ได้ ${r.errors.length} (${few(r.errors)})` : ''
  ].filter(Boolean).join(' · ') || 'ไม่มีอะไรต้องปรับ';
}

/**
 * กระดิ่ง / pop-up "ERP KOLA ขอยกเลิกแพลน" (public/kola-notices.js) — ผู้ใช้กำหนด 9 ธ.ค. 69
 * 1 รอบที่มีรายการลด = 1 การแจ้งเตือน (KOLA กด Request Cancellation 1 ครั้ง = 1 รอบ) · เฉพาะ BL ที่ขอยกเลิก · ใหม่ก่อน
 */
export type KolaNotice = {
  id: string; sentAt: string; receivedAt: string; by: string; reason: string;
  /** ยังรอทีม SHIPME กดรับทราบ */
  pending: boolean; ackedBy: string; ackedAt: string | null;
  items: { bl: string; customer: string; date: string; source: string; boxes: number }[];
};
type NoticeRound = {
  id: string; sentAt: string; sentBy: string; receivedAt: string; status: string; ackedAt: string | null; ackedBy: string; opsJson: string;
};

export function noticesOf(rounds: NoticeRound[]): KolaNotice[] {
  const out: KolaNotice[] = [];
  for (const r of rounds) {
    let raw: unknown = [];
    try { raw = JSON.parse(r.opsJson); } catch { continue; }
    const removes = cleanOps(raw).filter((o) => o.action === 'remove');
    if (!removes.length) continue;
    out.push({
      id: r.id, sentAt: r.sentAt, receivedAt: r.receivedAt, by: r.sentBy || '', reason: removes.find((o) => o.reason)?.reason ?? '',
      pending: r.status === 'pending', ackedBy: r.ackedBy || '', ackedAt: r.ackedAt || null,   // ยังไม่รับทราบ = '' ในตาราง
      items: removes.map((o) => ({ bl: o.bl, customer: o.customer, date: o.transportDate, source: o.source, boxes: o.boxes }))
    });
  }
  return out.sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt));
}

/** คีย์ของรายการลดที่ต้องยืนยัน (BL + วันลาก) — หน้าเว็บส่งกลับมาใน force */
export const removeKey = (bl: string, transportDate: string) => `${blKeyOf(bl)}|${transportDate}`;

/**
 * ช่องสะกิดของหน้ากลางแพลนลากตู้ ERP KOLA — เรียกหลังทีม SHIPME กดรับทราบรอบแพลน (POST เปล่า ไม่มีข้อมูล ไม่ต้องยืนยันตัว)
 * KOLA จะถามสถานะรับทราบทันที: แจ้ง Web push + ลบ BL ที่ทั้งสองระบบยืนยันยกเลิกครบ (ไม่สะกิด = เห็นตอนมีคนเปิดหน้ากลาง)
 * โดเมนเดียวกับที่ใช้ส่งค่าพิเศษให้ KOLA (KOLA_SPECIALS_URL) · ไม่ตั้ง / ไม่ใช่ http(s) = https://erp-kola.vercel.app
 */
export function kolaPokeUrl(env: Record<string, string | undefined> = process.env): string {
  let origin = 'https://erp-kola.vercel.app';
  try {
    const u = new URL(String(env.KOLA_SPECIALS_URL ?? '').trim());
    if (u.protocol === 'https:' || u.protocol === 'http:') origin = u.origin;
  } catch { /* ไม่ได้ตั้ง / ไม่ใช่ URL = ค่าเริ่ม */ }
  return `${origin}/api/tr/poke`;
}
