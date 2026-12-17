import { and, asc, desc, eq, inArray, isNull, lt, or, gte, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { jobPlanItems, transportDocs, transportJobs, transportRecords } from '@/db/schema';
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
 * BL แบบมีวงเล็บในแพลน / ตารางขนส่ง จับคู่กับไฟล์ได้ทั้งเลขเต็มและเลขในวงเล็บ (ผู้ใช้กำหนด 17 ธ.ค. 69)
 *   เช่น KG1062026-76591(JJCHALCMNA6YA17) ↔ ไฟล์ JJCHALCMNA6YA17
 * ไม่อยู่ในแพลน (เช่นงานก่อนมีแพลนในระบบ 8 ต.ค. 69) ใช้วันขนส่งล่าสุดจากตารางขนส่ง / ชีตงานขนส่งแทน
 *   ขนส่งไปแล้ว = แท็บปล่อยแล้ว (ผู้ใช้ถาม 17 ธ.ค. 69: ไฟล์ 274475009 งาน 31 ส.ค. ค้างอยู่ "ยังไม่อยู่ในแพลน")
 */
export const EOFFICE_PAGE = 40;
const MAX_OFFSET = 5000;
export const EOFFICE_TABS = ['pending', 'released'] as const;
export type EofficeTab = (typeof EOFFICE_TABS)[number];

/** คำค้น → key A-Z0-9 ('' = ไม่ค้น) — ตัดอักขระพิเศษทิ้งจึงไม่มี % / _ หลุดเข้า LIKE */
export const eofficeQuery = (q: unknown) => docKey(String(q ?? '').slice(0, 60));
export const eofficeTab = (t: unknown): EofficeTab => (t === 'released' ? 'released' : 'pending');

const norm = (col: unknown) => sql<string>`regexp_replace(upper(${col}), '[^A-Z0-9]', '', 'g')`;
/** เลขในวงเล็บท้าย BL — "KG1062026-76591(JJCHALCMNA6YA17)" → JJCHALCMNA6YA17 */
const INNER_RE = '\\(([^()]+)\\)\\s*$';
/** key ที่ใช้จับคู่ของ BL หนึ่งตัว: เลขเต็ม + เลขในวงเล็บ (ถ้ามี) */
export function blMatchKeys(bl: string): string[] {
  const full = docKey(bl), m = String(bl || '').match(new RegExp(INNER_RE));
  const inner = m ? docKey(m[1]) : '';
  return [...new Set([full, inner].filter(Boolean))];
}

/** today = วันนี้ (เวลาไทย) — เทสต์ส่งวันที่กำหนดเองได้ */
export async function eofficeFiles(body: ApiBody, today: string = ymd()): Promise<ApiResult> {
  const q = eofficeQuery(body.q);
  const tab = eofficeTab(body.tab);
  const offset = Math.min(MAX_OFFSET, Math.max(0, Math.round(Number(body.offset) || 0)));

  // วันตรวจปล่อยล่าสุด + ท่าของ BL จากแพลนงาน — แถวละ 2 key ถ้า BL มีวงเล็บ (g=1 เลขเต็ม · g=2 เลขในวงเล็บ)
  const plan = db.$with('plan').as(
    db.select({
      k: sql<string>`case when g = 1 then ${norm(jobPlanItems.bl)} else ${norm(sql`substring(${jobPlanItems.bl} from ${INNER_RE})`)} end`.as('k'),
      d: sql<string>`max(${jobPlanItems.inspectDate})`.as('d'),
      port: sql<string>`(array_agg(${jobPlanItems.port} order by ${jobPlanItems.inspectDate} desc) filter (where ${jobPlanItems.port} <> ''))[1]`.as('port')
    }).from(jobPlanItems).innerJoin(sql`generate_series(1, 2) as g`, sql`true`)
      .where(sql`g = 1 or ${jobPlanItems.bl} ~ ${INNER_RE}`)
      .groupBy(sql`1`)
  );

  // วันขนส่งล่าสุด — ใช้แทนเมื่อ BL ไม่อยู่ในแพลน (ตารางขนส่งของระบบ: เลขเต็ม + ในวงเล็บ · ชีตงานขนส่งเดิม)
  const recd = db.$with('recd').as(
    db.select({
      k: sql<string>`case when g = 1 then ${norm(transportRecords.blKey)} else ${norm(sql`substring(${transportRecords.blKey} from ${INNER_RE})`)} end`.as('rk'),
      d: sql<string>`max(${transportRecords.transportDate})`.as('rd')
    }).from(transportRecords).innerJoin(sql`generate_series(1, 2) as g`, sql`true`)
      .where(sql`g = 1 or ${transportRecords.blKey} ~ ${INNER_RE}`)
      .groupBy(sql`1`)
  );
  const sheetKey = norm(transportJobs.bl);
  const sheetd = db.$with('sheetd').as(
    db.select({ k: sql<string>`${sheetKey}`.as('sk'), d: sql<string>`max(${transportJobs.transportDate})`.as('sd') })
      .from(transportJobs)
      .where(sql`${sheetKey} in (select bl_key from transport_docs where kind = 'EOFFICE' and current)`)
      .groupBy(sql`1`)
  );
  /** วันที่ใช้แบ่งแท็บ: วันตรวจปล่อยในแพลน ไม่มี = วันขนส่งล่าสุด */
  const effD = sql<string>`coalesce(${plan.d}, greatest(${recd.d}, ${sheetd.d}))`;

  const base: SQL[] = [eq(transportDocs.kind, 'EOFFICE'), eq(transportDocs.current, true)];
  if (q) {
    const like = `%${q}%`;
    base.push(sql`(${transportDocs.blKey} like ${like} or ${norm(transportDocs.fileName)} like ${like})`);
  }
  const releasedCond = lt(effD, today);
  const pendingCond = or(isNull(effD), gte(effD, today))!;
  const joined = () => db.with(plan, recd, sheetd);

  const [counts] = await joined().select({
    pending: sql<number>`count(*) filter (where ${pendingCond})`.mapWith(Number),
    released: sql<number>`count(*) filter (where ${releasedCond})`.mapWith(Number)
  }).from(transportDocs).leftJoin(plan, eq(plan.k, transportDocs.blKey))
    .leftJoin(recd, eq(recd.k, transportDocs.blKey)).leftJoin(sheetd, eq(sheetd.k, transportDocs.blKey))
    .where(and(...base));

  // ยังไม่ได้ปล่อย: วันใกล้สุดก่อน (ไม่มีวันเลยไว้ท้าย) · ปล่อยแล้ว: ล่าสุดก่อน
  const rows = await joined().select({ doc: transportDocs, planDate: plan.d, planPort: plan.port })
    .from(transportDocs).leftJoin(plan, eq(plan.k, transportDocs.blKey))
    .leftJoin(recd, eq(recd.k, transportDocs.blKey)).leftJoin(sheetd, eq(sheetd.k, transportDocs.blKey))
    .where(and(...base, tab === 'released' ? releasedCond : pendingCond))
    .orderBy(...(tab === 'released'
      ? [desc(effD), desc(transportDocs.uploadedAt)]
      : [sql`${effD} asc nulls last`, desc(transportDocs.uploadedAt)]))
    .limit(EOFFICE_PAGE + 1).offset(offset);
  const more = rows.length > EOFFICE_PAGE;
  const page = rows.slice(0, EOFFICE_PAGE);

  // วันขนส่ง + ชิปเปอร์ (+ ท่าถ้าแพลนไม่มี) จากตารางขนส่ง (วันล่าสุดของ BL) — ไฟล์มาก่อนแถวได้ ไม่มีก็เว้นว่าง
  const keys = [...new Set(page.map((r) => r.doc.blKey))];
  const info = new Map<string, { date: string; customer: string; port: string }>();
  if (keys.length) {
    const recKey = norm(transportRecords.blKey), innerKey = norm(sql`substring(${transportRecords.blKey} from ${INNER_RE})`);
    const recs = await db.select({ bl: transportRecords.blKey, date: transportRecords.transportDate, customer: transportRecords.customer, port: transportRecords.port })
      .from(transportRecords).where(or(inArray(recKey, keys), inArray(innerKey, keys)));
    for (const r of recs) {
      for (const k of blMatchKeys(r.bl)) {
        const cur = info.get(k);
        if (!cur || r.date > cur.date) info.set(k, { date: r.date, customer: r.customer, port: r.port });
      }
    }
    // ไม่มีในตารางขนส่งของระบบ (งานก่อน ธ.ค. 69) — ดูชีตงานขนส่งเดิม (แถวละตู้)
    const rest = keys.filter((k) => !info.has(k));
    if (rest.length) {
      const jobs = await db.select({ key: sheetKey, date: transportJobs.transportDate, customer: transportJobs.customer, port: transportJobs.port })
        .from(transportJobs).where(inArray(sheetKey, rest));
      for (const r of jobs) {
        const cur = info.get(r.key);
        if (!cur || r.date > cur.date || (r.date === cur.date && !cur.port && r.port)) info.set(r.key, { date: r.date, customer: r.customer, port: r.port });
      }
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
