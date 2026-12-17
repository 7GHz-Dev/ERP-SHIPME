/**
 * กติกาไฟล์ใบขน / E-Office ที่ ERP-KOLA ส่งมา (transport_docs) — ฟังก์ชันล้วน ไม่แตะฐานข้อมูล
 */
export const DOC_KINDS = ['DECL', 'EOFFICE'] as const;
export type DocKind = (typeof DOC_KINDS)[number];
export const DOC_MAX_BYTES = 20 * 1024 * 1024;

/** key ของ BL สำหรับจับคู่เอกสาร — ตัดทุกอย่างที่ไม่ใช่ A-Z0-9 (ต่างจาก blKeyOf ของตารางขนส่งที่ตัดแค่ช่องว่าง) */
export const docKey = (bl: unknown) => String(bl ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** เลขในวงเล็บท้าย BL (regex แบบ POSIX ใช้ได้ทั้ง JS และ Postgres) — "KG1062026-76591(JJCHALCMNA6YA17)" → JJCHALCMNA6YA17 */
export const INNER_BL_RE = '\\(([^()]+)\\)\\s*$';

/**
 * key ที่ใช้จับคู่ไฟล์ของ BL หนึ่งตัว: เลขเต็มก่อน แล้วเลขในวงเล็บ (ถ้ามี)
 * ไฟล์ที่ KOLA ส่งมามักตั้งชื่อด้วยเลขในวงเล็บ (ผู้ใช้กำหนด 17 ธ.ค. 69)
 */
export function blMatchKeys(bl: unknown): string[] {
  const full = docKey(bl), m = String(bl ?? '').match(new RegExp(INNER_BL_RE));
  const inner = m ? docKey(m[1]) : '';
  return [...new Set([full, inner].filter(Boolean))];
}

export function validDocInput(input: { bl?: unknown; kind?: unknown; fileName?: unknown; size?: unknown }): string | null {
  if (!docKey(input.bl)) return 'bad_bl';
  if (!DOC_KINDS.includes(String(input.kind) as DocKind)) return 'bad_kind';
  if (!/\.pdf$/i.test(String(input.fileName ?? '').trim())) return 'pdf_only';
  const size = Number(input.size);
  if (!Number.isFinite(size) || size <= 0) return 'bad_size';
  if (size > DOC_MAX_BYTES) return 'file_too_large';
  return null;
}
