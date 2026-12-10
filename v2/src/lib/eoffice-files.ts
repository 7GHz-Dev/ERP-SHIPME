import { and, asc, desc, eq, inArray, isNull, lt, or, gte, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { jobPlanItems, transportDocs, transportRecords } from '@/db/schema';
import { signedDocUrls } from './kola-transport';
import { docKey } from './transport-docs-rules';
import { ymd } from './utils';
import type { ApiBody, ApiResult } from './types';

/**
 * หน้ารวมไฟล์ E-Office ที่ ERP-KOLA ส่งมา (/eoffice — เปิดบนมือถือ) — ผู้ใช้กำหนด 10 ธ.ค. 69
 * แสดงเฉพาะไฟล์ปัจจุบันของแต่ละ BL (ไฟล์ที่ถูกอัปทับไม่แสดง)
 * 2 แท็บตามวันตรวจปล่อยในแพลนงาน (วันล่าสุดของ BL):
 *   ยังไม่ได้ปล่อย = แพลนวันนี้เป็นต้นไป หรือยังไม่อยู่ในแพลน · ปล่อยแล้ว = แพลนก่อนวันนี้
 * ค้นด้วยเลข BL หรือชื่อไฟล์ (ส่วนมากชื่อไฟล์ = เลข BL) — เทียบแบบตัดทุกอย่างที่ไม่ใช่ A-Z0-9 ทั้งสองฝั่ง
 * ท่าเรือ: จากแพลนงาน (วันล่าสุดที่มีท่า) ไม่มีใช้ของตารางขนส่ง
 */
export const EOFFICE_PAGE = 40;
const MAX_OFFSET = 5000;
export const EOFFICE_TABS = ['pending', 'released'] as const;
export type EofficeTab = (typeof EOFFICE_TABS)[number];

/** คำค้น → key A-Z0-9 ('' = ไม่ค้น) — ตัดอักขระพิเศษทิ้งจึงไม่มี % / _ หลุดเข้า LIKE */
export const eofficeQuery = (q: unknown) => docKey(String(q ?? '').slice(0, 60));
export const eofficeTab = (t: unknown): EofficeTab => (t === 'released' ? 'released' : 'pending');

const norm = (col: unknown) => sql<string>`regexp_replace(upper(${col}), '[^A-Z0-9]', '', 'g')`;

/** today = วันนี้ (เวลาไทย) — เทสต์ส่งวันที่กำหนดเองได้ */
export async function eofficeFiles(body: ApiBody, today: string = ymd()): Promise<ApiResult> {
  const q = eofficeQuery(body.q);
  const tab = eofficeTab(body.tab);
  const offset = Math.min(MAX_OFFSET, Math.max(0, Math.round(Number(body.offset) || 0)));

  // วันตรวจปล่อยล่าสุด + ท่าของ BL จากแพลนงาน
  const planKey = norm(jobPlanItems.bl);
  const plan = db.$with('plan').as(
    db.select({
      k: sql<string>`${planKey}`.as('k'),
      d: sql<string>`max(${jobPlanItems.inspectDate})`.as('d'),
      port: sql<string>`(array_agg(${jobPlanItems.port} order by ${jobPlanItems.inspectDate} desc) filter (where ${jobPlanItems.port} <> ''))[1]`.as('port')
    }).from(jobPlanItems).groupBy(planKey)
  );

  const base: SQL[] = [eq(transportDocs.kind, 'EOFFICE'), eq(transportDocs.current, true)];
  if (q) {
    const like = `%${q}%`;
    base.push(sql`(${transportDocs.blKey} like ${like} or ${norm(transportDocs.fileName)} like ${like})`);
  }
  const releasedCond = lt(plan.d, today);
  const pendingCond = or(isNull(plan.d), gte(plan.d, today))!;

  const [counts] = await db.with(plan).select({
    pending: sql<number>`count(*) filter (where ${pendingCond})`.mapWith(Number),
    released: sql<number>`count(*) filter (where ${releasedCond})`.mapWith(Number)
  }).from(transportDocs).leftJoin(plan, eq(plan.k, transportDocs.blKey)).where(and(...base));

  // ยังไม่ได้ปล่อย: วันตรวจปล่อยใกล้สุดก่อน (ยังไม่อยู่ในแพลนไว้ท้าย) · ปล่อยแล้ว: ล่าสุดก่อน
  const rows = await db.with(plan).select({ doc: transportDocs, planDate: plan.d, planPort: plan.port })
    .from(transportDocs).leftJoin(plan, eq(plan.k, transportDocs.blKey))
    .where(and(...base, tab === 'released' ? releasedCond : pendingCond))
    .orderBy(...(tab === 'released'
      ? [desc(plan.d), desc(transportDocs.uploadedAt)]
      : [sql`${plan.d} asc nulls last`, desc(transportDocs.uploadedAt)]))
    .limit(EOFFICE_PAGE + 1).offset(offset);
  const more = rows.length > EOFFICE_PAGE;
  const page = rows.slice(0, EOFFICE_PAGE);

  // วันขนส่ง + ชิปเปอร์ (+ ท่าถ้าแพลนไม่มี) จากตารางขนส่ง (วันล่าสุดของ BL) — ไฟล์มาก่อนแถวได้ ไม่มีก็เว้นว่าง
  const keys = [...new Set(page.map((r) => r.doc.blKey))];
  const info = new Map<string, { date: string; customer: string; port: string }>();
  if (keys.length) {
    const recKey = norm(transportRecords.blKey);
    const recs = await db.select({ key: recKey, date: transportRecords.transportDate, customer: transportRecords.customer, port: transportRecords.port })
      .from(transportRecords).where(inArray(recKey, keys));
    for (const r of recs) {
      const cur = info.get(r.key);
      if (!cur || r.date > cur.date) info.set(r.key, { date: r.date, customer: r.customer, port: r.port });
    }
  }
  const urls = await signedDocUrls(page.map((r) => r.doc.storageKey));
  return {
    ok: true, q, tab, today, offset, more, counts: counts || { pending: 0, released: 0 },
    rows: page.map(({ doc: r, planDate, planPort }) => {
      const t = info.get(r.blKey);
      return {
        id: r.id, bl: r.bl, fileName: r.fileName, size: r.size,
        uploadedAt: r.uploadedAt, uploadedBy: r.uploadedBy,
        inspectDate: planDate || '', port: planPort || t?.port || '',
        transportDate: t?.date || '', customer: t?.customer || '',
        url: urls.get(r.storageKey) || ''
      };
    })
  };
}
