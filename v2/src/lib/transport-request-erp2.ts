import crypto from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { db } from '@/db';
import { transportRecords } from '@/db/schema';
import { env } from './env';
import { blKeyOf, realDate, text } from './transport-clean';
import { runTransportImport } from './transport-records';
import type { ApiBody, ApiResult } from './types';
import { safeJson } from './utils';

/**
 * สคริปต์แจ้งลากตู้ (v2/TransportReq_Appscript) ส่งแบบ ERP2 — 1 แถว = 1 ตู้ (ชีต ERP2_CONTAINERS)
 *   rows: [{ BL_NO, CONTAINER_NO, ETA, TRANSPORT_DATE, SHIPPER, SHIPLINE, VESSEL, VOYAGE, PORT }]  (วันที่ yyyy-MM-dd)
 * รวมเป็น BL + วัน TRANSPORT แล้วเข้าตารางขนส่งของระบบด้วยตรรกะเดียวกับ Transport Request (→ แพลนงานของวันนั้น)
 * ต่างจากแบบ BL (kolaTransportPush) ตรงที่ตู้ของ BL เดิมที่ส่งมาทีหลัง "เพิ่มเข้า" ตู้เดิม ไม่แทนที่ทั้งรายการ
 * (ตู้ที่สคริปต์ตรวจไม่ผ่านไม่ถูกส่งมา — BL ส่งได้เฉพาะตู้ที่ผ่าน แล้วส่งตู้ที่เหลือตามมาทีหลังได้)
 * ยืนยันตัวด้วย KOLA_SYNC_TOKEN หรือ TRANSPORT_SYNC_TOKEN (กุญแจของสคริปต์ sync ชีตงานขนส่ง — ผู้ใช้เปิดดูได้ใน Apps Script
 * ของชีตนั้น ส่วน KOLA_SYNC_TOKEN เป็น Secret บน Vercel อ่านกลับไม่ได้) · สคริปต์เก็บไว้ใน Script Properties ชื่อ SHIPME_SYNC_TOKEN
 */
const MAX_ROWS = 3000;
const cnt = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

type Group = {
  bl: string; blKey: string; transportDate: string; eta: string; customer: string;
  vessel: string; vesselName: string; port: string; containers: string[]; lines: number[];
};

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
function denied(body: ApiBody): ApiResult | null {
  const keys = [(process.env.KOLA_SYNC_TOKEN || '').trim(), String(env.transportSyncToken || '').trim()].filter(Boolean);
  if (!keys.length) return { ok: false, error: 'sync_not_configured' };
  const given = text(body.token, 300);
  return given && keys.some((k) => same(given, k)) ? null : { ok: false, error: 'invalid_token' };
}

export async function transportRequestPush(body: ApiBody): Promise<ApiResult> {
  const no = denied(body);
  if (no) return no;
  const input = Array.isArray(body.rows) ? body.rows.slice(0, MAX_ROWS) : [];
  if (!input.length) return { ok: false, error: 'no_rows' };

  // ตู้ละแถว → BL + วัน TRANSPORT
  const groups = new Map<string, Group>();
  const rejected: { line: number; bl: string; container: string; error: string }[] = [];
  input.forEach((raw: any, i: number) => {
    const line = Number(raw?.line) || i + 1;
    const bl = text(raw?.BL_NO ?? raw?.bl, 120);
    const container = cnt(raw?.CONTAINER_NO ?? raw?.containerNo);
    const transportDate = text(raw?.TRANSPORT_DATE ?? raw?.transportDate, 10);
    if (!bl || !container) { rejected.push({ line, bl, container, error: 'ไม่มีเลข BL หรือเลขตู้' }); return; }
    if (!realDate(transportDate)) { rejected.push({ line, bl, container, error: 'วันที่ TRANSPORT ไม่ถูกต้อง' }); return; }
    const key = `${blKeyOf(bl)}|${transportDate}`;
    let g = groups.get(key);
    if (!g) {
      const vessel = text(raw?.VESSEL ?? raw?.vesselName, 100);
      const voyage = text(raw?.VOYAGE, 40);
      g = {
        bl, blKey: blKeyOf(bl), transportDate, eta: text(raw?.ETA ?? raw?.eta, 10),
        customer: text(raw?.SHIPPER ?? raw?.customer, 200), vessel: text(raw?.SHIPLINE ?? raw?.vessel, 80),
        vesselName: [vessel, voyage ? `V.${voyage}` : ''].filter(Boolean).join(' '), port: text(raw?.PORT ?? raw?.port, 60),
        containers: [], lines: []
      };
      groups.set(key, g);
    }
    if (!g.containers.includes(container)) g.containers.push(container);
    g.lines.push(line);
  });
  const list = [...groups.values()];
  if (!list.length) return { ok: false, error: 'no_rows', rejected };

  // ตู้ที่ BL นี้ (วันเดียวกัน) มีอยู่แล้วในระบบ — รวมกับตู้ที่ส่งมารอบนี้
  const existing = await db.select({ blKey: transportRecords.blKey, transportDate: transportRecords.transportDate, containersJson: transportRecords.containersJson })
    .from(transportRecords)
    .where(inArray(transportRecords.blKey, [...new Set(list.map((g) => g.blKey))]));
  const before = new Map(existing.map((e) => [`${e.blKey}|${e.transportDate}`, safeJson<string[]>(e.containersJson, [])]));
  const rows = list.map((g, i) => {
    const merged = [...new Set([...(before.get(`${g.blKey}|${g.transportDate}`) || []), ...g.containers])];
    return {
      line: i + 1, transportDate: g.transportDate, eta: g.eta, customer: g.customer, quantity: merged.length,
      bl: g.bl, containers: merged.join(','), vessel: g.vessel, vesselName: g.vesselName, port: g.port
    };
  });

  const res = await runTransportImport(rows, {
    source: text(body.source), commit: body.commit === true,
    actor: `script:${text(body.sentBy, 60) || 'แจ้งลากตู้'}`, importedFrom: 'kola'
  });
  if (!res.ok) return { ...res, rejected };
  // ผลราย BL + ตู้ที่ส่งมารอบนี้ — สคริปต์ใช้ติดสถานะ SENT ทีละตู้
  const results = (res.preview as any[]).map((p, i) => ({
    bl: list[i].bl, transportDate: list[i].transportDate, status: p.status, error: p.error || '', warning: p.warning || '',
    shipping: p.shipping || '', sent: list[i].containers, totalContainers: rows[i].quantity,
    added: list[i].containers.filter((c) => !(before.get(`${list[i].blKey}|${list[i].transportDate}`) || []).includes(c)).length
  }));
  return { ok: true, committed: res.committed, summary: res.summary, results, rejected };
}

