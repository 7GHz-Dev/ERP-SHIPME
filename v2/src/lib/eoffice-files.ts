import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { transportDocs, transportRecords } from '@/db/schema';
import { signedDocUrls } from './kola-transport';
import { docKey } from './transport-docs-rules';
import type { ApiBody, ApiResult } from './types';

/**
 * หน้ารวมไฟล์ E-Office ที่ ERP-KOLA ส่งมา (/eoffice — เปิดบนมือถือ) — ผู้ใช้กำหนด 10 ธ.ค. 69
 * แสดงเฉพาะไฟล์ปัจจุบันของแต่ละ BL (ไฟล์ที่ถูกอัปทับไม่แสดง) ล่าสุดก่อน
 * ค้นด้วยเลข BL หรือชื่อไฟล์ (ส่วนมากชื่อไฟล์ = เลข BL) — เทียบแบบตัดทุกอย่างที่ไม่ใช่ A-Z0-9 ทั้งสองฝั่ง
 */
export const EOFFICE_PAGE = 40;
const MAX_OFFSET = 5000;

/** คำค้น → key A-Z0-9 ('' = ไม่ค้น) — ตัดอักขระพิเศษทิ้งจึงไม่มี % / _ หลุดเข้า LIKE */
export const eofficeQuery = (q: unknown) => docKey(String(q ?? '').slice(0, 60));

export async function eofficeFiles(body: ApiBody): Promise<ApiResult> {
  const q = eofficeQuery(body.q);
  const offset = Math.min(MAX_OFFSET, Math.max(0, Math.round(Number(body.offset) || 0)));
  const where = [eq(transportDocs.kind, 'EOFFICE'), eq(transportDocs.current, true)];
  if (q) {
    const like = `%${q}%`;
    where.push(sql`(${transportDocs.blKey} like ${like}
      or regexp_replace(upper(${transportDocs.fileName}), '[^A-Z0-9]', '', 'g') like ${like})`);
  }
  const rows = await db.select().from(transportDocs).where(and(...where))
    .orderBy(desc(transportDocs.uploadedAt)).limit(EOFFICE_PAGE + 1).offset(offset);
  const more = rows.length > EOFFICE_PAGE;
  const page = rows.slice(0, EOFFICE_PAGE);

  // วันขนส่ง + ชิปเปอร์จากตารางขนส่ง (วันล่าสุดของ BL) — ไฟล์มาก่อนแถวได้ ไม่มีก็เว้นว่าง
  const keys = [...new Set(page.map((r) => r.blKey))];
  const info = new Map<string, { date: string; customer: string }>();
  if (keys.length) {
    const norm = sql<string>`regexp_replace(upper(${transportRecords.blKey}), '[^A-Z0-9]', '', 'g')`;
    const recs = await db.select({ key: norm, date: transportRecords.transportDate, customer: transportRecords.customer })
      .from(transportRecords).where(inArray(norm, keys));
    for (const r of recs) {
      const cur = info.get(r.key);
      if (!cur || r.date > cur.date) info.set(r.key, { date: r.date, customer: r.customer });
    }
  }
  const urls = await signedDocUrls(page.map((r) => r.storageKey));
  return {
    ok: true, q, offset, more,
    rows: page.map((r) => ({
      id: r.id, bl: r.bl, fileName: r.fileName, size: r.size,
      uploadedAt: r.uploadedAt, uploadedBy: r.uploadedBy,
      transportDate: info.get(r.blKey)?.date || '', customer: info.get(r.blKey)?.customer || '',
      url: urls.get(r.storageKey) || ''
    }))
  };
}
