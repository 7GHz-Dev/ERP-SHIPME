import crypto from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { jobPlanItems, releaseCards, transportDocFlags, transportDocs, transportRecords, transportReschedules } from '@/db/schema';
import { env } from './env';
import { supabaseAdmin } from './supabase';
import { docKey, validDocInput } from './transport-docs-rules';
import { id, nowIso } from './utils';
import { runTransportImport } from './transport-records';
import { blKeyOf, hasCosts, realDate, text } from './transport-clean';
import { planReschedule } from './plan-reschedule';
import type { ApiBody, ApiResult } from './types';

/**
 * ERP-KOLA (MAY) → ตารางขนส่ง + ไฟล์ใบขน / E-Office — เมนูชั่วคราวฝั่ง KOLA ระหว่างที่ KOLA ยังส่งเองไม่ได้
 * สเปก: ERP-KOLA docs/SHIPME-TRANSPORT-REQUEST.md
 *
 * ยืนยันตัวด้วย KOLA_SYNC_TOKEN (ฝั่ง KOLA ชื่อ SHIPME_SYNC_TOKEN ค่าเดียวกัน) ไม่ใช้ session ผู้ใช้ · เว้นว่าง = ปิดรับ
 */

export function kolaDenied(body: ApiBody): ApiResult | null {
  const token = (process.env.KOLA_SYNC_TOKEN || '').trim();
  if (!token) return { ok: false, error: 'sync_not_configured' };
  const given = Buffer.from(text(body.token, 300));
  const want = Buffer.from(token);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return { ok: false, error: 'invalid_token' };
  return null;
}

/**
 * Transport Request จาก KOLA — ตรรกะเดียวกับปุ่ม "📥 รับ Transport Request" (BL + วันที่ TRANSPORT เดิม = อัปเดตแถวเดิม)
 * commit = false: ตรวจ/ดูตัวอย่าง · true: บันทึก
 */
export async function kolaTransportPush(body: ApiBody): Promise<ApiResult> {
  const no = kolaDenied(body);
  if (no) return no;
  return runTransportImport(body.rows, {
    source: text(body.source), commit: body.commit === true,
    actor: `kola:${text(body.sentBy, 60) || 'MAY'}`, importedFrom: 'kola'
  });
}

/**
 * ERP-KOLA ย้ายวัน TRANSPORT ของ BL ที่ส่งมาแล้ว (MAY แก้หลังส่ง) — ใช้ตรรกะเดียวกับปุ่มเลื่อนวันในแพลนงาน
 * ย้ายแถวพร้อมค่าใช้จ่าย · เอา BL ออกจากแพลนวันเดิม · ป้าย "เลื่อนมาจาก" ที่วันใหม่ · ประวัติ transport_reschedules
 *   body: { bl, fromDate, toDate, sentBy } · ไม่พบแถววันเดิม = { ok:false, error:'not_found' }
 */
export async function kolaTransportMove(body: ApiBody): Promise<ApiResult> {
  const no = kolaDenied(body);
  if (no) return no;
  const sentBy = text(body.sentBy, 60) || 'MAY';
  return planReschedule(
    { date: text(body.fromDate, 10), bl: text(body.bl, 120), toDate: text(body.toDate, 10), reason: `แก้จาก ERP-KOLA (${sentBy})` },
    { username: `kola:${sentBy}` }
  );
}

/**
 * ERP-KOLA ลบ BL ที่ส่งมาแล้วออกจากตารางขนส่ง — ลบเฉพาะแถวที่ KOLA ส่งมาเอง (imported_from = kola)
 *   body: { rows: [{ bl, transportDate }], force, sentBy }
 *   ไม่พบ / ไม่ใช่ของ KOLA → missing · กรอกค่าใช้จ่ายแล้วและไม่ force → hasCosts (ไม่ลบ) · ที่เหลือ → removed
 * แพลนที่ยังเป็นร่างอ่านจากตารางขนส่ง จึงหายเอง · แพลนที่ Confirm แล้วไม่แตะ (ทีมเห็นจากกลุ่ม LINE)
 */
export async function kolaTransportRemove(body: ApiBody): Promise<ApiResult> {
  const no = kolaDenied(body);
  if (no) return no;
  const rows = (Array.isArray(body.rows) ? body.rows : []).slice(0, 300)
    .map((r: { bl?: unknown; transportDate?: unknown }) => ({ bl: text(r?.bl, 120), transportDate: text(r?.transportDate, 10) }))
    .filter((r: { bl: string; transportDate: string }) => r.bl && realDate(r.transportDate));
  if (!rows.length) return { ok: false, error: 'no_rows' };
  const force = body.force === true;
  const removed: string[] = [], missing: string[] = [], costly: string[] = [];
  for (const r of rows) {
    const [rec] = await db.select().from(transportRecords)
      .where(and(eq(transportRecords.blKey, blKeyOf(r.bl)), eq(transportRecords.transportDate, r.transportDate))).limit(1);
    if (!rec || rec.importedFrom !== 'kola') { missing.push(r.bl); continue; }
    if (!force && hasCosts(rec)) { costly.push(r.bl); continue; }
    await db.delete(transportRecords).where(eq(transportRecords.id, rec.id));
    removed.push(r.bl);
  }
  return { ok: true, removed, missing, hasCosts: costly };
}

/**
 * ERP-KOLA แก้เลข BL ของงานที่ส่งมาแล้ว — ข้อมูล KOLA เป็นหลัก ตามทันทีที่ KOLA บันทึก (ผู้ใช้กำหนด 4 ธ.ค. 69
 * เช่น KG1042026-75147-2(AMP0571960) → KG1042026-75147-2(AMP0571960A1))
 * เปลี่ยน BL ทุกที่ที่อ้าง BL เดิม: ตารางขนส่ง (ทุกวัน) · แพลนงาน · ไฟล์ใบขน/E-Office · การ์ดงานปล่อย · ประวัติเลื่อนวัน
 * ค่าใช้จ่าย / คนขับ / สถานะคงเดิม (id แถวเดิม)
 * BL ใหม่มีแถววันเดียวกันอยู่แล้ว (เคยส่งเป็นงานใหม่) → แถว BL เดิมที่ยังไม่กรอกค่าใช้จ่ายถูกลบ (ใช้แถว BL ใหม่) · กรอกแล้ว = conflicts ไม่แตะ
 *   body: { fromBl, toBl, sentBy } → { ok, records, merged, conflicts, planItems, docs, cards }
 */
export async function kolaTransportRename(body: ApiBody): Promise<ApiResult> {
  const no = kolaDenied(body);
  if (no) return no;
  return renameBl(text(body.fromBl, 120), text(body.toBl, 120), `kola:${text(body.sentBy, 60) || 'MAY'}`);
}

/** เปลี่ยนเลข BL ทุกที่ที่อ้าง BL เดิม — ใช้ทั้ง kolaTransportRename (ทันที) และตอนรับทราบรอบการส่งของ KOLA (kola-rounds.ts) */
export async function renameBl(fromBl: string, toBl: string, actor: string): Promise<ApiResult> {
  const from = blKeyOf(fromBl), to = blKeyOf(toBl);
  if (!from || !to) return { ok: false, error: 'bad_bl' };
  const at = nowIso();
  const alnum = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');   // key ของไฟล์ใบขน / การ์ดงานปล่อย
  const out = { records: 0, merged: 0, conflicts: [] as string[], planItems: 0, docs: 0, cards: 0, flags: 0 };
  await db.transaction(async (tx) => {
    for (const rec of await tx.select().from(transportRecords).where(eq(transportRecords.blKey, from))) {
      if (from !== to) {
        const [dup] = await tx.select({ id: transportRecords.id }).from(transportRecords)
          .where(and(eq(transportRecords.blKey, to), eq(transportRecords.transportDate, rec.transportDate))).limit(1);
        if (dup) {
          if (hasCosts(rec)) { out.conflicts.push(rec.transportDate); continue; }
          await tx.delete(transportRecords).where(eq(transportRecords.id, rec.id));
          out.merged++;
          continue;
        }
      }
      await tx.update(transportRecords).set({ bl: toBl, blKey: to, updatedBy: actor, updatedAt: at }).where(eq(transportRecords.id, rec.id));
      out.records++;
    }
    const items = await tx.update(jobPlanItems).set({ bl: toBl })
      .where(sql`upper(regexp_replace(${jobPlanItems.bl}, '\\s+', '', 'g')) = ${from}`).returning({ id: jobPlanItems.id });
    out.planItems = items.length;
    const docs = await tx.update(transportDocs).set({ bl: toBl, blKey: alnum(toBl) })
      .where(eq(transportDocs.blKey, alnum(fromBl))).returning({ id: transportDocs.id });
    out.docs = docs.length;
    await tx.update(transportReschedules).set({ bl: toBl, blKey: to }).where(eq(transportReschedules.blKey, from));
    // ติ๊ก "มีใบขนแล้ว" (ไม่มีไฟล์) ต้องตามไปด้วย ไม่อย่างนั้นเปลี่ยน BL แล้วสถานะใบขนหาย · BL ใหม่ติ๊กไว้อยู่แล้ว = รวมกัน (ติ๊กอันไหนก็นับ)
    const [flag] = await tx.select().from(transportDocFlags).where(eq(transportDocFlags.blKey, alnum(fromBl))).limit(1);
    if (flag && alnum(fromBl) !== alnum(toBl)) {
      const [has] = await tx.select().from(transportDocFlags).where(eq(transportDocFlags.blKey, alnum(toBl))).limit(1);
      if (has) await tx.update(transportDocFlags).set({ bl: toBl, decl: has.decl || flag.decl }).where(eq(transportDocFlags.blKey, has.blKey));
      else await tx.insert(transportDocFlags).values({ ...flag, blKey: alnum(toBl), bl: toBl });
      await tx.delete(transportDocFlags).where(eq(transportDocFlags.blKey, flag.blKey));
      out.flags++;
    } else if (flag) await tx.update(transportDocFlags).set({ bl: toBl }).where(eq(transportDocFlags.blKey, flag.blKey));
    // การ์ดงานปล่อย: กลุ่มรู้จักงานนี้แล้ว — เปลี่ยน key ตาม รอบหน้าจะไม่ขึ้นเป็น "เอาออก + BL ใหม่"
    for (const c of await tx.select().from(releaseCards).where(eq(releaseCards.blKey, alnum(fromBl)))) {
      if (alnum(fromBl) === alnum(toBl)) { await tx.update(releaseCards).set({ bl: toBl }).where(eq(releaseCards.id, c.id)); continue; }
      const [dup] = await tx.select({ id: releaseCards.id }).from(releaseCards)
        .where(and(eq(releaseCards.inspectDate, c.inspectDate), eq(releaseCards.username, c.username), eq(releaseCards.blKey, alnum(toBl)))).limit(1);
      if (dup) await tx.delete(releaseCards).where(eq(releaseCards.id, c.id));
      else await tx.update(releaseCards).set({ bl: toBl, blKey: alnum(toBl) }).where(eq(releaseCards.id, c.id));
      out.cards++;
    }
  });
  return { ok: true, ...out };
}

// ---------------- ไฟล์ใบขน / E-Office ----------------

const DOC_URL_SECONDS = 60 * 60;
const docDir = (key: string) => `kola-docs/${key}`;

/** ลิงก์เปิดไฟล์ชั่วคราว 1 ชม. ของหลายไฟล์ในครั้งเดียว — storageKey → url ('' = สร้างไม่ได้) */
export async function signedDocUrls(keys: string[]) {
  const out = new Map<string, string>();
  if (!keys.length) return out;
  const { data } = await supabaseAdmin.storage.from(env.bucket).createSignedUrls(keys, DOC_URL_SECONDS);
  for (const d of data || []) if (d.path) out.set(d.path, d.error ? '' : d.signedUrl);
  return out;
}

/** ขอลิงก์อัปโหลดตรง — เบราว์เซอร์ของ MAY PUT ไฟล์เข้า Storage เอง (ไฟล์สแกนใหญ่เกินเพดาน body ของ Vercel) */
export async function kolaDocUploadUrl(body: ApiBody): Promise<ApiResult> {
  const no = kolaDenied(body);
  if (no) return no;
  const bad = validDocInput(body);
  if (bad) return { ok: false, error: bad };
  const storageKey = `${docDir(docKey(body.bl))}/${text(body.kind)}-${id('D')}.pdf`;
  const { data, error } = await supabaseAdmin.storage.from(env.bucket).createSignedUploadUrl(storageKey);
  if (error || !data) return { ok: false, error: 'storage_failed', detail: error?.message || '' };
  return { ok: true, storageKey, signedUrl: data.signedUrl };
}

/** ลงทะเบียนไฟล์หลังเบราว์เซอร์อัปเสร็จ — ไฟล์เดิมของ BL + ประเภทเดียวกันเลิกเป็นไฟล์ปัจจุบัน */
export async function kolaDocRegister(body: ApiBody): Promise<ApiResult> {
  const no = kolaDenied(body);
  if (no) return no;
  const bad = validDocInput(body);
  if (bad) return { ok: false, error: bad };
  const key = docKey(body.bl);
  const storageKey = text(body.storageKey, 300);
  const dir = docDir(key);
  if (!storageKey.startsWith(`${dir}/`)) return { ok: false, error: 'bad_storage_key' };
  const name = storageKey.slice(dir.length + 1);
  const { data: found } = await supabaseAdmin.storage.from(env.bucket).list(dir, { search: name, limit: 5 });
  if (!(found || []).some((f) => f.name === name)) return { ok: false, error: 'file_missing' };
  const kind = text(body.kind);
  const row = {
    id: id('TD'), bl: text(body.bl, 120), blKey: key, kind, fileName: text(body.fileName, 200), storageKey,
    size: Math.round(Number(body.size)), mime: 'application/pdf', current: true,
    kolaJobId: text(body.kolaJobId, 60), declarationNo: text(body.declarationNo, 40),
    uploadedBy: text(body.sentBy, 60), uploadedAt: nowIso()
  };
  await db.transaction(async (tx) => {
    await tx.update(transportDocs).set({ current: false })
      .where(and(eq(transportDocs.blKey, key), eq(transportDocs.kind, kind), eq(transportDocs.current, true)));
    await tx.insert(transportDocs).values(row);
  });
  return { ok: true, id: row.id };
}

/** ไฟล์ที่ส่งมาล่าสุด (หน้าอัปของ KOLA) */
export async function kolaDocList(body: ApiBody): Promise<ApiResult> {
  const no = kolaDenied(body);
  if (no) return no;
  const limit = Math.min(50, Math.max(1, Math.round(Number(body.limit) || 50)));
  const rows = await db.select().from(transportDocs).orderBy(desc(transportDocs.uploadedAt)).limit(limit);
  const urls = await signedDocUrls(rows.map((r) => r.storageKey));
  return {
    ok: true,
    rows: rows.map((r) => ({
      id: r.id, bl: r.bl, kind: r.kind, fileName: r.fileName, size: r.size, current: r.current,
      uploadedBy: r.uploadedBy, uploadedAt: r.uploadedAt, url: urls.get(r.storageKey) || ''
    }))
  };
}

/** ลบไฟล์ — ถ้าเป็นไฟล์ปัจจุบัน ไฟล์ล่าสุดที่เหลือของ BL + ประเภทเดียวกันกลับมาเป็นไฟล์ปัจจุบัน */
export async function kolaDocDelete(body: ApiBody): Promise<ApiResult> {
  const no = kolaDenied(body);
  if (no) return no;
  const docId = text(body.id, 60);
  const [doc] = await db.select().from(transportDocs).where(eq(transportDocs.id, docId)).limit(1);
  if (!doc) return { ok: false, error: 'not_found' };
  await db.transaction(async (tx) => {
    await tx.delete(transportDocs).where(eq(transportDocs.id, docId));
    if (!doc.current) return;
    const [prev] = await tx.select({ id: transportDocs.id }).from(transportDocs)
      .where(and(eq(transportDocs.blKey, doc.blKey), eq(transportDocs.kind, doc.kind)))
      .orderBy(desc(transportDocs.uploadedAt)).limit(1);
    if (prev) await tx.update(transportDocs).set({ current: true }).where(eq(transportDocs.id, prev.id));
  });
  await supabaseAdmin.storage.from(env.bucket).remove([doc.storageKey]).catch(() => undefined);
  return { ok: true };
}
