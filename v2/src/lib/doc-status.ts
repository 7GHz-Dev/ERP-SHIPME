import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { transportDocFlags, transportDocs } from '@/db/schema';
import { fetchKolaDo } from './doc-status-kola';
import { signedDocUrls } from './kola-transport';
import { blMatchKeys, docKey } from './transport-docs-rules';
import type { ApiBody, ApiResult } from './types';
import { nowIso } from './utils';

/**
 * ความพร้อมเอกสารต่อ BL สำหรับแพลนงาน / งานปล่อย — DO (ถาม ERP-KOLA สด) · ใบขน · E-Office (ไฟล์ที่ KOLA ส่งมา)
 * do: yes = ANN ส่งแลก DO แล้ว · no = ยัง · notfound = ไม่มี BL นี้ใน KOLA · unknown = ถาม KOLA ไม่ได้
 * declMark: "มีใบขน" ที่ติ๊กเอง (transport_doc_flags) — ป้ายใบขนใช้ตัวนี้ ไม่ดูไฟล์ decl แล้ว (ผู้ใช้กำหนด 2 ธ.ค. 69)
 * ผลลัพธ์ใช้ key เลขเต็ม (docKey ของ BL) — ไฟล์ / ติ๊ก ที่เก็บด้วยเลขในวงเล็บก็นับให้ BL นั้น (เลขเต็มมาก่อน)
 *   เช่น แพลน KG1062026-76591(JJCHALCMNA6YA17) ↔ ไฟล์ E-Office JJCHALCMNA6YA17
 */
export type DocFile = { id: string; url: string; fileName: string };
export type DeclMark = { by: string; at: string };
export type DocState = { do: 'yes' | 'no' | 'notfound' | 'unknown'; decl: DocFile | null; eoffice: DocFile | null; declMark: DeclMark | null };

export async function docStatusFor(bls: string[]): Promise<Record<string, DocState>> {
  // ป้ายเอกสารเป็นส่วนเสริม — อ่านไม่ได้ (เช่น ยังไม่ได้รัน migration 0024) ต้องไม่ทำให้แพลนงาน / งานปล่อยเปิดไม่ขึ้น
  try {
    return await readDocStatus(bls);
  } catch (e) {
    console.error('docStatusFor', e);
    return {};
  }
}

async function readDocStatus(bls: string[]): Promise<Record<string, DocState>> {
  // key เลขเต็ม → [เลขเต็ม, เลขในวงเล็บ]
  const match = new Map<string, string[]>();
  for (const bl of bls) { const ks = blMatchKeys(bl); if (ks.length) match.set(ks[0], ks); }
  const keys = [...match.keys()];
  if (!keys.length) return {};
  const all = [...new Set([...match.values()].flat())];
  const [kolaDo, flags, files] = await Promise.all([
    fetchKolaDo(keys),
    db.select().from(transportDocFlags).where(and(inArray(transportDocFlags.blKey, all), eq(transportDocFlags.decl, true))),
    db.select({ id: transportDocs.id, blKey: transportDocs.blKey, kind: transportDocs.kind, fileName: transportDocs.fileName, storageKey: transportDocs.storageKey })
      .from(transportDocs).where(and(inArray(transportDocs.blKey, all), eq(transportDocs.current, true)))
  ]);
  const urls = await signedDocUrls(files.map((f) => f.storageKey));
  const flagBy = new Map(flags.map((f) => [f.blKey, f]));
  const fileBy = new Map<string, DocFile>();
  for (const f of files) fileBy.set(`${f.kind}:${f.blKey}`, { id: f.id, url: urls.get(f.storageKey) || '', fileName: f.fileName });
  const first = <T>(ks: string[], get: (k: string) => T | undefined) => { for (const k of ks) { const v = get(k); if (v) return v; } return undefined; };
  const out: Record<string, DocState> = {};
  for (const [k, ks] of match) {
    const flag = first(ks, (x) => flagBy.get(x));
    out[k] = {
      do: kolaDo ? (kolaDo.get(k) || 'notfound') : 'unknown',
      decl: first(ks, (x) => fileBy.get(`DECL:${x}`)) ?? null,
      eoffice: first(ks, (x) => fileBy.get(`EOFFICE:${x}`)) ?? null,
      declMark: flag ? { by: String(flag.updatedBy), at: flag.updatedAt } : null
    };
  }
  return out;
}

/** ติ๊ก / เอาติ๊ก "มีใบขน" ของ BL — body: { bl, value } · แพลนงาน (ADMIN/ผู้จัดการ) + ตารางขนส่ง (แผนกที่ไม่ใช่บัญชี) */
export async function setDeclFlag(body: ApiBody, actor: { username: string }): Promise<ApiResult> {
  const bl = String(body.bl ?? '').trim().slice(0, 120), key = docKey(bl);
  if (!key) return { ok: false, error: 'bl_required' };
  const decl = body.value === true;
  const at = nowIso();
  await db.insert(transportDocFlags).values({ blKey: key, bl, decl, updatedBy: actor.username, updatedAt: at })
    .onConflictDoUpdate({ target: transportDocFlags.blKey, set: { bl, decl, updatedBy: actor.username, updatedAt: at } });
  return { ok: true, key, declMark: decl ? { by: actor.username, at } : null };
}

/** สถานะเอกสารแบบย่อสำหรับตารางขนส่ง (แผนกที่ไม่ใช่บัญชี) — DO · E-Office · มีใบขน */
export function docSummary(d: DocState | undefined) {
  return {
    do: d?.do || 'unknown',
    eoffice: d?.eoffice ? { url: d.eoffice.url, fileName: d.eoffice.fileName } : null,
    declMark: d?.declMark || null
  };
}
