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
/** ตู้ตกค้าง: ป้ายของ BL หลังย้ายวัน (ครั้งที่ · วันแรกที่ค้าง · วันที่เพิ่งย้ายออก · เหตุผล) — count 0 = ยกเลิกตกค้าง */
export type Carry = { count: number; first: string; from: string; reason: string };
export type RoundOp = {
  action: RoundAction; bl: string; source: string; transportDate: string; fromDate: string;
  fields: Record<string, [string, string]>; customer: string; boxes: number;
  /** เลข BL เดิม เมื่องาน KOLA แก้เลข BL หลังส่ง */
  prevBl?: string;
  /** เหตุผลขอยกเลิก (เฉพาะรายการลดจากปุ่ม Request Cancellation ของหน้ากลาง KOLA) — แสดงใน pop-up / กระดิ่ง / แถบรอรับทราบ */
  reason?: string;
  /** มีเฉพาะการย้ายวันจากปุ่ม "ตกค้าง" / "ยกเลิกตกค้าง" ของหน้ากลาง KOLA */
  carry?: Carry;
  row?: RoundRow;
};

const MAX_OPS = 400;

function cleanCarry(v: any): Carry | undefined {
  if (!v || typeof v !== 'object' || !Number.isInteger(v.count) || v.count < 0) return undefined;
  if (v.count === 0) return { count: 0, first: '', from: '', reason: '' };
  const first = text(v.first, 10), from = text(v.from, 10);
  return realDate(first) && realDate(from) ? { count: v.count, first, from, reason: text(v.reason, 200) } : undefined;
}

const dm = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;
/** เหตุผลของการเลื่อนวันที่เก็บในแพลนงาน (แสดงต่อท้าย "ย้ายมาจาก …" ในหน้าแพลนงาน) */
export function moveReason(op: RoundOp, sentBy: string): string {
  const c = op.carry;
  if (!c) return `แก้จาก ERP-KOLA (${sentBy || 'MAY'})`;
  const by = `(ERP-KOLA ${sentBy || 'MAY'})`;
  if (!c.count) return `ยกเลิกตกค้าง ${by}`;
  return `ตกค้าง${c.count > 1 ? `ครั้งที่ ${c.count} ` : ''}จาก ${dm(c.from)}${c.reason ? ` · ${c.reason}` : ''} ${by}`;
}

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
    const carry = action === 'move' ? cleanCarry(o?.carry) : undefined;
    out.push({
      action, bl, source: text(o?.source, 40), transportDate, fromDate, fields,
      customer: text(o?.customer, 200), boxes: Math.max(0, Math.round(Number(o?.boxes) || 0)),
      ...(prevBl && blKeyOf(prevBl) !== blKeyOf(bl) ? { prevBl } : {}),
      ...(reason ? { reason } : {}),
      ...(carry ? { carry } : {}),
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
 * กระดิ่ง / pop-up การเปลี่ยนแพลนจาก ERP KOLA (public/kola-notices.js) — ผู้ใช้กำหนด 9 ธ.ค. 69
 * เริ่มจากคำขอยกเลิก แล้วขยายเป็นทุกการเปลี่ยนแพลน: 1 รอบ = 1 การแจ้งเตือน (Confirm = เพิ่ม / แก้ / ย้ายวัน · Request Cancellation = ลด) · ใหม่ก่อน
 */
export type NoticeItem = {
  action: RoundAction; bl: string; prevBl: string; customer: string; date: string; fromDate: string; source: string; boxes: number;
  fields: Record<string, [string, string]>;
};
export type KolaNotice = {
  id: string; sentAt: string; receivedAt: string; by: string;
  /** ยังรอทีม SHIPME กดรับทราบ */
  pending: boolean; ackedBy: string; ackedAt: string | null;
  /** ไม่มี = เบราว์เซอร์ที่ถามมาจำรายการของรอบนี้ไว้แล้ว (known) — รายการของรอบไม่เปลี่ยนหลัง KOLA ส่ง */
  reason?: string; items?: NoticeItem[];
};
/** หัวของรอบ (ไม่มี opsJson) */
export type NoticeHead = {
  id: string; sentAt: string; sentBy: string; receivedAt: string; status: string; ackedAt: string | null; ackedBy: string;
};

/** heads = รอบที่จะแสดง · bodies = opsJson ของรอบที่ต้องส่งรายการ (รอบที่ไม่มีใน bodies ส่งแค่หัว) */
export function noticesOf(heads: NoticeHead[], bodies: Map<string, string>): KolaNotice[] {
  const out: KolaNotice[] = [];
  for (const h of heads) {
    const head: KolaNotice = {
      id: h.id, sentAt: h.sentAt, receivedAt: h.receivedAt, by: h.sentBy || '',
      pending: h.status === 'pending', ackedBy: h.ackedBy || '', ackedAt: h.ackedAt || null   // ยังไม่รับทราบ = '' ในตาราง
    };
    const json = bodies.get(h.id);
    if (json === undefined) { out.push(head); continue; }
    let raw: unknown = [];
    try { raw = JSON.parse(json); } catch { continue; }
    const ops = cleanOps(raw);
    if (!ops.length) continue;
    out.push({
      ...head, reason: ops.find((o) => o.reason)?.reason ?? '',
      items: ops.map((o) => ({
        action: o.action, bl: o.bl, prevBl: o.prevBl ?? '', customer: o.customer, date: o.transportDate, fromDate: o.fromDate,
        source: o.source, boxes: o.boxes, fields: o.fields
      }))
    });
  }
  return out.sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt));
}

/** หน้าที่เปิดค้างไว้จากกระดิ่งรุ่นแรก (เข้าใจแต่คำขอยกเลิก) — เฉพาะรายการลด ไม่งั้นรอบเพิ่มแพลนจะขึ้นเป็น "ขอยกเลิก" */
export function cancelOnly(list: KolaNotice[]): KolaNotice[] {
  return list.map((n) => ({ ...n, items: (n.items ?? []).filter((i) => i.action === 'remove') })).filter((n) => n.items.length);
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

const BL_INNER = /\(([^()]+)\)\s*$/;
const alnum = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** key ของ BL หนึ่งตัว: เลขเต็ม · นอกวงเล็บ · ในวงเล็บ — "KG1062026-76591(JJCHALCMNA6YA17)" → 3 key · ไม่มีวงเล็บ → 1 key */
export function blVariants(bl: string): string[] {
  const s = String(bl || ''), m = s.match(BL_INNER);
  return [...new Set([alnum(s), m ? alnum(s.replace(/\([^()]*\)\s*$/, '')) : '', m ? alnum(m[1]) : ''].filter(Boolean))];
}

/**
 * KOLA เพิ่ม / แก้ BL ที่วันนั้นยังไม่มีแถว แต่มีแถวของงานเดียวกันอยู่ด้วยเลข BL ที่สะกดต่าง (ผู้ใช้แจ้ง 17 ธ.ค. 69)
 *   เช่น KG1062026-76591(JJCHALCMNA6YA17) อยู่แล้ว · KOLA ส่ง KG1062026-76591(JJCHALCMNA6Y17) ตู้เดียวกัน
 *   = เปลี่ยนเลข BL ของแถวเดิม (ไม่เพิ่มแถว / แพลนงานซ้ำ ชิปปิ้งที่วางไว้ไม่หาย)
 * งานเดียวกัน = วันเดียวกัน · มีเลขตู้ร่วมกันอย่างน้อย 1 ตู้ · เลข BL มีส่วนร่วม (เลขเต็ม / นอกวงเล็บ / ในวงเล็บ)
 * คืนเลข BL ของแถวเดิมที่ควรเปลี่ยน · '' = มีแถวเลขตรงอยู่แล้ว / ไม่พบ / พบมากกว่า 1 แถว (ไม่เดา)
 */
export function sameJobBl(bl: string, containers: string, records: { bl: string; containersJson: string }[]): string {
  const key = blKeyOf(bl);
  if (records.some((r) => blKeyOf(r.bl) === key)) return '';
  const mine = blVariants(bl);
  const boxes = new Set(String(containers || '').split(/[,;/\n]+/).map(alnum).filter((c) => c.length >= 4));
  if (!mine.length || !boxes.size) return '';
  const hits = records.filter((r) => {
    let list: unknown[] = [];
    try { const v = JSON.parse(r.containersJson || '[]'); if (Array.isArray(v)) list = v; } catch { /* ไม่มีตู้ */ }
    return list.some((c) => boxes.has(alnum(c))) && blVariants(r.bl).some((k) => mine.includes(k));
  });
  return hits.length === 1 ? hits[0].bl : '';
}
