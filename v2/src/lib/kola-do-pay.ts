import { kolaConfig, type KolaConfig } from './doc-status-kola';

/**
 * ยอดชำระค่าแลก DO ที่ตั้งเบิกแล้วใน ERP KOLA (MAY → รอแลก DO — ยอดชำระ) → คอลัมน์ตารางขนส่ง (ส่วน 2)
 * GET <โดเมน KOLA>/api/shipme/do-payment?bl=..  (สเปก: ERP-KOLA docs/SHIPME-TRANSPORT-REQUEST.md)
 *
 *   แลก DO     = ค่า DO + ค่าแลก DO ล่าช้า (กดที่ตัวเลขดูแยกรายการ)
 *   DEM        = ค่า Demurrage
 *   Detention  = ค่า Detention
 *   คชจ. อื่นๆ = ค่าอื่นๆ
 *   ค่ามัดจำตู้ไม่เอามา (KOLA ไม่ส่งมาอยู่แล้ว · กันไว้อีกชั้น)
 * ถามสดทุกครั้งที่เปิดตาราง ไม่เก็บซ้ำ — ยอดเปลี่ยนที่ KOLA ได้ภายหลัง (เพิ่มค่าใช้จ่ายหลังตั้งเบิก)
 * ถามไม่ได้ (ไม่มีคีย์ · KOLA ล่ม · ช้าเกิน) = null → ตารางใช้ยอดที่บันทึกในระบบ แล้วบอกว่าดึง KOLA ไม่ได้
 */
export type DoPayCol = 'doFee' | 'dem' | 'detention' | 'otherFee';
export type DoPayLine = { col: DoPayCol; label: string; amount: number };
export type DoPay = { jobNo: string; claimedAt: string | null; lines: DoPayLine[]; totals: Partial<Record<DoPayCol, number>> };

type Charge = { topic?: string; note?: string; amount?: number; claimedAt?: string };
type Item = { found?: boolean; jobNo?: string; claimedAt?: string | null; doAmount?: number | null; charges?: Charge[] };

const CHUNK = 150;          // ส่ง BL เต็ม (ยาวกว่า key) — ให้ URL ไม่ยาวเกิน
const TIMEOUT_MS = 5000;
const key = (bl: unknown) => String(bl ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const r2 = (n: number) => Math.round(n * 100) / 100;

/** หัวข้อค่าใช้จ่ายของ KOLA → คอลัมน์ · null = ไม่เอามา (มัดจำ) */
export function chargeColumn(topic: string): DoPayCol | null {
  const t = String(topic || '');
  if (/มัดจำ/.test(t)) return null;
  if (/ล่าช้า/.test(t)) return 'doFee';
  if (/demurrage|\bDEM\b/i.test(t)) return 'dem';
  if (/detention|\bDET\b/i.test(t)) return 'detention';
  return 'otherFee';
}

/** คำตอบ 1 BL → ยอดราย คอลัมน์ + รายการแยก · ไม่มีอะไรที่ตั้งเบิกแล้ว = null */
export function toDoPay(item: Item | undefined): DoPay | null {
  if (!item?.found) return null;
  const lines: DoPayLine[] = [];
  if (item.doAmount != null && Number(item.doAmount) > 0) lines.push({ col: 'doFee', label: 'ค่า DO', amount: r2(Number(item.doAmount)) });
  for (const c of item.charges || []) {
    const col = chargeColumn(String(c.topic || ''));
    const amount = Number(c.amount) || 0;
    if (!col || !c.claimedAt || !(amount > 0)) continue;
    const note = String(c.note || '').trim();
    lines.push({ col, label: note ? `${c.topic}: ${note}` : String(c.topic), amount: r2(amount) });
  }
  if (!lines.length) return null;
  const totals: Partial<Record<DoPayCol, number>> = {};
  for (const l of lines) totals[l.col] = r2((totals[l.col] || 0) + l.amount);
  return { jobNo: String(item.jobNo || ''), claimedAt: item.claimedAt || null, lines, totals };
}

export function kolaDoPayUrl(baseUrl: string, bls: string[]) {
  const params = new URLSearchParams();
  bls.forEach((b) => params.append('bl', b));
  return `${new URL(baseUrl).origin}/api/shipme/do-payment?${params}`;
}

/** BL (ตามที่เขียน) → ยอดที่ตั้งเบิกแล้ว · คีย์ของ Map = BL ตัดเหลือ A-Z0-9 */
export async function fetchKolaDoPay(
  bls: string[], cfg: KolaConfig = kolaConfig(), fetcher: typeof fetch = fetch
): Promise<Map<string, DoPay | null> | null> {
  if (!cfg.key) return null;
  const list = [...new Map(bls.map((b) => [key(b), String(b).trim()] as const).filter(([k]) => k)).values()];
  const out = new Map<string, DoPay | null>();
  try {
    for (let i = 0; i < list.length; i += CHUNK) {
      const res = await fetcher(kolaDoPayUrl(cfg.url, list.slice(i, i + CHUNK)), {
        headers: { Authorization: `Bearer ${cfg.key}` }, signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store'
      });
      if (!res.ok) return null;
      const body = await res.json() as { ok?: boolean; items?: Record<string, Item> };
      if (!body?.ok) return null;
      for (const [k, v] of Object.entries(body.items || {})) out.set(k, toDoPay(v));
    }
  } catch {
    return null;
  }
  return out;
}
