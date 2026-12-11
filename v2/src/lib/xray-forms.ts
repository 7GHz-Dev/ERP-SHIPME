import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { jobPlanItems, transportDocs, transportRecords } from '@/db/schema';
import { docKey } from './transport-docs-rules';
import { safeJson, validYmd, ymd } from './utils';
import type { ApiBody, ApiResult } from './types';

/**
 * ใบขวาง / ใบบันทึก / ใบขอ X-ray — ข้อมูลตั้งต้นจากแพลนงาน (ผู้ใช้กำหนด 11 ธ.ค. 69)
 * แทนไฟล์ Excel template/xray (หน้าหลัก → 3 ใบ) — ฟอร์มกรอกและรูปเอกสารอยู่ที่ public/xray-forms.js
 * เซิร์ฟเวอร์แค่ส่งชุดงานของวันตรวจปล่อย (หรือค้นด้วยเลข BL): เลขตู้ · ทะเบียนรถ · คนขับ · เบอร์ · ท่า · ประเภท
 * ไม่บันทึกฟอร์มลงฐานข้อมูล (ร่างเก็บในเบราว์เซอร์)
 */
export const XRAY_MAX_CONTAINERS = 12;

export type XrayContainer = { containerNo: string; plate: string; driverName: string; phone: string };
export type XraySet = {
  bl: string; blKey: string; inspectDate: string; port: string; source: string; customer: string;
  containers: XrayContainer[]; declarationNo: string;
};

/** ทะเบียนรถในแพลน "หัว - หาง" → ใช้ทะเบียนหัว (แบบในใบขวางเดิม เช่น 71-3794 นนทบุรี) */
export const headPlate = (plate: unknown) => String(plate ?? '').split(/\s+-\s+/)[0].trim();

/** แถวแพลน (1 แถว = 1 ตู้) → ชุดงานราย BL ตามลำดับในแพลน */
export function groupPlanSets(rows: Array<{
  inspectDate: string; bl: string; containerNo: string; port: string; source: string; customer: string;
  driverName: string; plate: string; phone: string;
}>): XraySet[] {
  const sets = new Map<string, XraySet>();
  for (const r of rows) {
    const key = docKey(r.bl);
    if (!key) continue;
    const k = `${r.inspectDate}|${key}`;
    let s = sets.get(k);
    if (!s) {
      s = { bl: r.bl.trim(), blKey: key, inspectDate: r.inspectDate, port: r.port.trim(), source: r.source.trim(),
        customer: r.customer.trim(), containers: [], declarationNo: '' };
      sets.set(k, s);
    }
    if (!s.port && r.port) s.port = r.port.trim();
    const no = r.containerNo.trim().toUpperCase();
    if (no && s.containers.some((c) => c.containerNo === no)) continue;
    if (!no && !r.plate && !r.driverName) continue;
    s.containers.push({ containerNo: no, plate: headPlate(r.plate), driverName: r.driverName.trim(), phone: r.phone.trim() });
  }
  return [...sets.values()];
}

const planCols = {
  inspectDate: jobPlanItems.inspectDate, bl: jobPlanItems.bl, containerNo: jobPlanItems.containerNo,
  port: jobPlanItems.port, source: jobPlanItems.source, customer: jobPlanItems.customer,
  driverName: jobPlanItems.driverName, plate: jobPlanItems.plate, phone: jobPlanItems.phone
};
const normBl = (col: unknown) => sql<string>`regexp_replace(upper(${col}), '[^A-Z0-9]', '', 'g')`;

/** เลขใบขนจากไฟล์ที่ ERP KOLA ส่งมา (ถ้ามี) */
async function fillDeclarations(sets: XraySet[]) {
  const keys = [...new Set(sets.map((s) => s.blKey))];
  if (!keys.length) return;
  const docs = await db.select({ blKey: transportDocs.blKey, no: transportDocs.declarationNo })
    .from(transportDocs)
    .where(and(inArray(transportDocs.blKey, keys), eq(transportDocs.current, true), sql`${transportDocs.declarationNo} <> ''`))
    .orderBy(desc(transportDocs.uploadedAt));
  const map = new Map<string, string>();
  for (const d of docs) if (!map.has(d.blKey)) map.set(d.blKey, d.no);
  for (const s of sets) s.declarationNo = map.get(s.blKey) || '';
}

/**
 * xrayLoad({ date }) = ชุดงานในแพลนของวันตรวจปล่อย
 * xrayLoad({ q })    = ค้นเลข BL — แพลนล่าสุดที่มี BL นี้ ไม่อยู่ในแพลนใช้ตู้จากตารางขนส่ง
 */
export async function xrayLoad(body: ApiBody): Promise<ApiResult> {
  const q = docKey(String(body.q ?? '').slice(0, 60));
  if (q) {
    if (q.length < 4) return { ok: false, error: 'xray_short_query' };
    const like = `%${q}%`;
    const hit = await db.select({ d: jobPlanItems.inspectDate }).from(jobPlanItems)
      .where(sql`${normBl(jobPlanItems.bl)} like ${like}`).orderBy(desc(jobPlanItems.inspectDate)).limit(1);
    let sets: XraySet[] = [];
    if (hit.length) {
      const rows = await db.select(planCols).from(jobPlanItems)
        .where(and(eq(jobPlanItems.inspectDate, hit[0].d), sql`${normBl(jobPlanItems.bl)} like ${like}`))
        .orderBy(jobPlanItems.seq);
      sets = groupPlanSets(rows);
    } else {
      const recs = await db.select().from(transportRecords)
        .where(sql`${normBl(transportRecords.blKey)} like ${like}`)
        .orderBy(desc(transportRecords.transportDate)).limit(5);
      sets = recs.map((r) => ({
        bl: r.bl, blKey: docKey(r.bl), inspectDate: r.transportDate, port: r.port, source: r.source, customer: r.customer,
        declarationNo: '',
        containers: safeJson<string[]>(r.containersJson, []).slice(0, XRAY_MAX_CONTAINERS)
          .map((c) => ({ containerNo: String(c || '').trim().toUpperCase(), plate: '', driverName: '', phone: '' }))
      }));
    }
    await fillDeclarations(sets);
    return { ok: true, q, sets };
  }
  const date = validYmd(body.date) ? String(body.date) : ymd();
  const rows = await db.select(planCols).from(jobPlanItems)
    .where(eq(jobPlanItems.inspectDate, date)).orderBy(jobPlanItems.seq);
  const sets = groupPlanSets(rows);
  await fillDeclarations(sets);
  return { ok: true, date, sets };
}
