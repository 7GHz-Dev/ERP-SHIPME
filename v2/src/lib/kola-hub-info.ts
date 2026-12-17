import { and, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { jobPlanItems, transportDocs, transportJobs, users } from '@/db/schema';
import { kolaDenied } from './kola-transport';
import { blVariants } from './kola-round-rules';
import { text } from './transport-clean';
import type { ApiBody, ApiResult } from './types';

/**
 * หน้ากลางแพลนลากตู้ของ ERP-KOLA (/tr/plan) ขอชื่อชิปปิ้ง + สถานะไฟล์ E-Office ของ BL — อ่านอย่างเดียว · KOLA_SYNC_TOKEN (ผู้ใช้กำหนด 17 ธ.ค. 69)
 * body: { items: [{ bl, date }] } (date = วันลาก yyyy-mm-dd) → rows: ลำดับเดียวกับ items
 *   shipping = ชิปปิ้งที่รับผิดชอบในแพลนงาน (ชื่อผู้ใช้ · ยังไม่กำหนดใช้ชิปปิ้งจากชีต) ของวันนั้น ไม่มีใช้วันล่าสุดของ BL
 *              ไม่อยู่ในแพลนงาน = คอลัมน์ SHIPPING ของตารางขนส่ง (วันเดียวกันก่อน แล้ววันล่าสุด)
 *   phone    = เบอร์มือถือของชิปปิ้ง (ผู้ใช้ SHIPME) ลำดับเดียวกับชื่อ — KOLA ไม่แสดงที่หน้ากลาง ส่งต่อให้ Transport plan ของ ERP TTN (ผู้ใช้กำหนด 17 ธ.ค. 69)
 *   eoffice  = ไฟล์ E-Office ปัจจุบันที่ KOLA อัปมา (เวลา / คนอัป) · null = ยังไม่มีไฟล์
 * BL แบบมีวงเล็บจับคู่ได้ทั้งเลขเต็ม / นอกวงเล็บ / ในวงเล็บ ทั้งสองฝั่ง เช่น KG1062026-76591 ↔ KG1062026-76591(JJCHALCMNA6YA17)
 */
const MAX_ITEMS = 300;
/** ดูแพลนงาน / ตารางขนส่งย้อนหลังจากวันลากแรกไม่เกินเท่านี้ (กันสแกนทั้งตาราง) */
const BACK_DAYS = 45;
const INNER_RE = '\\(([^()]+)\\)\\s*$';
const OUTER_RE = '\\([^()]*\\)\\s*$';

/** key ที่ใช้จับคู่: เลขเต็ม · นอกวงเล็บ · ในวงเล็บ (kola-round-rules.blVariants) */
export const hubKeys = blVariants;

const norm = (col: unknown) => sql<string>`regexp_replace(upper(${col}), '[^A-Z0-9]', '', 'g')`;
const keyCond = (col: unknown, keys: string[]) => or(
  inArray(norm(col), keys),
  inArray(norm(sql`substring(${col} from ${INNER_RE})`), keys),
  inArray(norm(sql`regexp_replace(${col}, ${OUTER_RE}, '')`), keys)
)!;

/** แถวของ BL ตามวัน: วันเดียวกันก่อน ไม่มีใช้วันล่าสุด */
function pick<T extends { date: string }>(list: T[], date: string): T[] {
  const same = list.filter((r) => r.date === date);
  if (same.length) return same;
  const last = list.reduce((m, r) => (r.date > m ? r.date : m), '');
  return list.filter((r) => r.date === last);
}

export async function kolaHubInfo(body: ApiBody): Promise<ApiResult> {
  const no = kolaDenied(body);
  if (no) return no;
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, MAX_ITEMS)
    .map((i: any) => ({ bl: text(i?.bl, 120), date: text(i?.date, 10), keys: hubKeys(text(i?.bl, 120)) }));
  const keys = [...new Set(items.flatMap((i) => i.keys))];
  if (!keys.length) return { ok: true, rows: items.map(() => ({ shipping: '', phone: '', eoffice: null })) };

  const first = items.map((i) => i.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()[0] || new Date().toISOString().slice(0, 10);
  const since = new Date(Date.parse(`${first}T00:00:00Z`) - BACK_DAYS * 86400_000).toISOString().slice(0, 10);
  const [plan, jobs, docs] = await Promise.all([
    db.select({ bl: jobPlanItems.bl, date: jobPlanItems.inspectDate, user: users.name, phone: users.phone, sheet: jobPlanItems.sheetShipping })
      .from(jobPlanItems).leftJoin(users, eq(users.username, jobPlanItems.username)).where(and(gte(jobPlanItems.inspectDate, since), keyCond(jobPlanItems.bl, keys))),
    db.select({ bl: transportJobs.bl, date: transportJobs.transportDate, shipping: transportJobs.shipping })
      .from(transportJobs).where(and(gte(transportJobs.transportDate, since), keyCond(transportJobs.bl, keys))),
    db.select({ blKey: transportDocs.blKey, at: transportDocs.uploadedAt, by: transportDocs.uploadedBy })
      .from(transportDocs).where(and(eq(transportDocs.kind, 'EOFFICE'), eq(transportDocs.current, true), inArray(transportDocs.blKey, keys)))
  ]);
  const hit = (bl: string, want: string[]) => hubKeys(bl).some((k) => want.includes(k));

  // ชิปปิ้งจากชีต / ตารางขนส่งเป็นข้อความ — ตรงกับชื่อผู้ใช้ SHIPME ที่เปิดใช้งาน = ได้เบอร์ด้วย
  const people = await db.select({ name: users.name, phone: users.phone }).from(users).where(eq(users.active, true));
  const phoneOf = new Map(people.filter((u) => u.phone.trim()).map((u) => [u.name.trim().toLowerCase(), u.phone.trim()]));
  const contact = (list: { name: string; phone?: string | null }[]) => {
    const seen = new Map<string, string>();
    for (const c of list) {
      const n = c.name.trim();
      if (n && !seen.has(n)) seen.set(n, (c.phone || '').trim() || phoneOf.get(n.toLowerCase()) || '');
    }
    return { shipping: [...seen.keys()].join(', '), phone: [...new Set([...seen.values()].filter(Boolean))].join(', ') };
  };

  const rows = items.map((i) => {
    const p = pick(plan.filter((r) => hit(r.bl, i.keys)), i.date);
    let c = contact(p.map((r) => ({ name: r.user || r.sheet, phone: r.user ? r.phone : '' })));
    if (!c.shipping) c = contact(pick(jobs.filter((r) => hit(r.bl, i.keys)), i.date).map((r) => ({ name: r.shipping })));
    const doc = docs.filter((d) => i.keys.includes(d.blKey)).sort((a, b) => b.at.localeCompare(a.at))[0];
    return { ...c, eoffice: doc ? { at: doc.at, by: doc.by } : null };
  });
  return { ok: true, rows };
}
