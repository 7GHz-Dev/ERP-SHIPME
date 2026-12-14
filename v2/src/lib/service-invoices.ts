import { and, asc, gte, lt, lte } from 'drizzle-orm';
import { db } from '@/db';
import { transportJobs } from '@/db/schema';
import {
  INVOICE_COMPANY, INVOICE_CUSTOMER, REUSED_BL_VESSELS, SERVICE_EXTRA_RULES, SERVICE_RATES,
  SERVICE_BANK_ACCOUNT_NO, SERVICE_BRIDGE_INSPECTOR_FEE, SERVICE_BRIDGE_INSPECTOR_LABEL,
  SERVICE_NO_CAR_PATTERN, SERVICE_RORO_INSPECTOR_LABEL, SERVICE_WITHHOLDING_RATE, VAT_RATE
} from './constants';
import { serviceRecords } from './transport-records';
import { SYSTEM_FROM } from './transport-table';
import type { ApiBody, ApiResult } from './types';
import { round2, validYmd } from './utils';

/** ชื่อที่พิมพ์บนใบสรุปจำนวนตู้ เช่น "(แม่สอดฟรีโซน)" */
const SOURCE_LABEL: Record<string, string> = {
  'MAESOT FREEZONE': 'แม่สอดฟรีโซน',
  TRANSIT: 'TRANSIT'
};
const SOURCE_ORDER = ['MAESOT FREEZONE', 'TRANSIT'];

export const isRoro = (containerNo: unknown) => /^\s*RORO\s*$/i.test(String(containerNo ?? ''));
/** งาน TRANSIT ที่หมายเหตุเขียน NO CAR — ไม่คิดค่าบริการตรวจปล่อย คิดค่านายตรวจข้ามสะพานแทน */
export const isNoCar = (row: { sourceFile: string; note: string }) =>
  row.sourceFile === 'TRANSIT' && SERVICE_NO_CAR_PATTERN.test(String(row.note || ''));

/** ยอดท้ายรายการ เช่น "ยางเกิน 2000" / "ค่าบริการ พรบ. 98.75" — ไม่มียอด = null */
function trailingAmount(segment: string) {
  const match = segment.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(?:บาท|บ\.)?\s*$/);
  return match ? Number(match[1]) : null;
}

export type JobRow = {
  id: number; transportDate: string; bl: string; containerNo: string;
  inspectorFee: number; otherFee: number; note: string; sourceFile: string; vessel?: string;
  /** จำนวนตู้ของแถว (ชีต = 1 แถว 1 ตู้ · ตารางระบบ = BL ละแถว) */
  count?: number;
  /** ค่าบริการเพิ่มเติมที่คิดไว้แล้ว (ตารางระบบ) — ไม่มี = อ่านจากหมายเหตุ/ค่านายตรวจของแถว */
  extras?: ExtraLine[];
};

export type ExtraLine = { label: string; amount: number; bl: string; date: string; source: string; segment: string };

/**
 * รายการค่าบริการจากช่องหมายเหตุของแถวเดียว (คั่นด้วย //) ตาม SERVICE_EXTRA_RULES
 * รายการที่ไม่มียอดในหมายเหตุ ใช้ คชจ. อื่นๆ หักยอดที่เขียนไว้ในหมายเหตุออก
 * (หมายเหตุ "ยางเกิน" + คชจ.อื่นๆ 1000 → ยางเกิน 1000)
 * ใช้ร่วมกันทั้งใบแจ้งหนี้ค่าบริการเพิ่มเติม และรายงานรายได้ชิปปิ้ง
 */
export function noteExtras(row: JobRow): ExtraLine[] {
  const out: ExtraLine[] = [];
  const base = { bl: row.bl, date: row.transportDate, source: row.sourceFile };
  // * ในหมายเหตุเป็นเครื่องหมายนับใบหัก ณ ที่จ่าย (ดู withholding.ts) ไม่ใช่ส่วนของยอด — "98.75**" ต้องอ่านได้ 98.75
  const segments = String(row.note || '').replace(/\*/g, '').split('//').map((s) => s.trim()).filter(Boolean);
  const written = segments.reduce((sum, s) => sum + (trailingAmount(s) || 0), 0);
  for (const segment of segments) {
    const rule = SERVICE_EXTRA_RULES.find((r) => r.pattern.test(segment));
    if (!rule) continue;
    const amount = trailingAmount(segment) ?? round2(Number(row.otherFee) - written);
    if (amount > 0) out.push({ ...base, label: rule.label, amount: round2(amount), segment });
  }
  return out;
}

/** ค่าบริการเพิ่มเติมของแถวเดียว (ใบแจ้งหนี้) = ค่านายตรวจของงาน RORO + รายการในหมายเหตุ */
export function extrasFromRow(row: JobRow): ExtraLine[] {
  const out: ExtraLine[] = [];
  if (isRoro(row.containerNo) && Number(row.inspectorFee) > 0) {
    out.push({ bl: row.bl, date: row.transportDate, source: row.sourceFile,
      label: SERVICE_RORO_INSPECTOR_LABEL, amount: round2(row.inspectorFee), segment: 'ค่านายตรวจ (RORO)' });
  }
  return out.concat(noteExtras(row));
}

/**
 * ข้อมูลทำใบแจ้งหนี้ค่าบริการตามช่วงวันที่ตรวจปล่อย
 * - ใบสรุปจำนวนตู้ + ใบแจ้งหนี้ค่าบริการตรวจปล่อย แยกตามไฟล์ชีต (แม่สอดฟรีโซน / TRANSIT)
 * - ค่าบริการเพิ่มเติม รวมทุกไฟล์เป็นชุดเดียว
 * 1 แถวในชีต = 1 ตู้ (ช่องจำนวนในชีตไม่ได้กรอก)
 */
export async function serviceInvoiceData(body: ApiBody): Promise<ApiResult> {
  const from = String(body.from || ''), to = String(body.to || '');
  if (!validYmd(from) || !validYmd(to) || from > to) return { ok: false, error: 'bad_date' };

  // ก่อน ธ.ค. 69 = ชีตงานขนส่ง (transport_jobs) · ตั้งแต่ SYSTEM_FROM = ตารางขนส่งของระบบ (transport_records)
  // ชีตเดือน ธ.ค. ยังมีแถวค้างอยู่บางวัน — ไม่ใช้ ไม่งั้นนับซ้ำกับตารางระบบ
  const rows: JobRow[] = from < SYSTEM_FROM ? await db.select({
    id: transportJobs.id, transportDate: transportJobs.transportDate, bl: transportJobs.bl,
    containerNo: transportJobs.containerNo, inspectorFee: transportJobs.inspectorFee,
    otherFee: transportJobs.otherFee, note: transportJobs.note, sourceFile: transportJobs.sourceFile,
    vessel: transportJobs.vessel
  }).from(transportJobs)
    .where(and(gte(transportJobs.transportDate, from), lte(transportJobs.transportDate, to), lt(transportJobs.transportDate, SYSTEM_FROM)))
    .orderBy(asc(transportJobs.transportDate), asc(transportJobs.id)) : [];
  if (to >= SYSTEM_FROM) {
    for (const rec of await serviceRecords(from > SYSTEM_FROM ? from : SYSTEM_FROM, to)) rows.push(...recordRows(rec));
  }

  return {
    ok: true, from, to, ...buildServiceData(rows),
    rates: SERVICE_RATES, vatRate: VAT_RATE, withholdingRate: SERVICE_WITHHOLDING_RATE,
    // หัวใบ โลโก้ ตราประทับ เหมือนใบ ADV ต่างกันแค่เลขบัญชีรับเงิน
    company: { ...INVOICE_COMPANY, bankAccountNo: SERVICE_BANK_ACCOUNT_NO }, customer: INVOICE_CUSTOMER
  };
}

/** แถว BL ของตารางขนส่งระบบ (transport-records.ts serviceRecords) */
export type ServiceRecord = {
  transportDate: string; bl: string; vessel: string; source: string; note: string;
  containers: string[]; quantity: number; prbService: number;
  inspectorFee: number; transit: number; er: number; knock: number; tire: number; falseDecl: number;
};

/**
 * ค่าบริการเพิ่มเติมที่ตารางระบบมีช่องเก็บแยกแล้ว (ชีตเดิมเขียนในหมายเหตุ) — ชื่อรายการเดียวกับ SERVICE_EXTRA_RULES
 * ค่าบริการ พรบ. = ช่องที่ ADMIN กรอก · ที่เหลือ = ค่าพิเศษจากใบปิดบัญชีชิปปิ้ง (เช่น "ค่าน็อคตู้")
 */
export const RECORD_EXTRA_COLUMNS: [keyof ServiceRecord, string][] = [
  ['prbService', 'ค่าบริการ พรบ.'], ['tire', 'ยางเกิน'], ['falseDecl', 'สำแดงเท็จ'],
  ['knock', 'ค่าน๊อคประตูออกจากท่า'], ['er', 'ค่าแลก ER']
];

/**
 * งาน TRANSIT — ระบบไม่ได้ให้เลือกไฟล์ตอนนำเข้า (เกือบทุก BL เข้ามาเป็นแม่สอดฟรีโซน)
 * ใบปิดบัญชีชิปปิ้งลงค่านายตรวจในช่อง "ผ่านแดน" เฉพาะงาน TRANSIT (ก.ย.–พ.ย. 69 ตรงกับไฟล์ชีตทุก BL)
 * ยังไม่ปิดบัญชี: นำเข้ามาเป็น TRANSIT หรือเขียน TRANSIT ในหมายเหตุ
 */
export const recordSource = (r: Pick<ServiceRecord, 'source' | 'transit' | 'note'>) =>
  (r.source === 'TRANSIT' || Number(r.transit) > 0 || /TRANSIT/i.test(String(r.note || ''))) ? 'TRANSIT' : 'MAESOT FREEZONE';

/**
 * BL หนึ่งของตารางระบบ → แถวแบบเดียวกับชีต (ตู้ปกติ / RORO แยกแถว เพราะคิดคนละราคา)
 * ค่าบริการเพิ่มเติมของ BL ติดไว้ที่แถวแรกแถวเดียว
 */
export function recordRows(r: ServiceRecord): JobRow[] {
  const source = recordSource(r);
  const roro = r.containers.filter(isRoro).length, normal = r.containers.length - roro;
  // ช่องจำนวนตู้มากกว่าเลขตู้ที่กรอก = นับเพิ่มให้ประเภทที่มี (ไม่มีเลขตู้เลย = ตู้ปกติ)
  const extra = Math.max(Number(r.quantity) || 0, r.containers.length, 1) - r.containers.length;
  const counts = normal || !roro ? { C: normal + extra, R: roro } : { C: 0, R: roro + extra };
  const base = { id: 0, transportDate: r.transportDate, bl: r.bl, inspectorFee: r.inspectorFee, otherFee: 0,
    note: r.note, sourceFile: source, vessel: r.vessel };

  const at = { bl: r.bl, date: r.transportDate, source };
  const extras: ExtraLine[] = [];
  if (roro && Number(r.inspectorFee) > 0) {
    extras.push({ ...at, label: SERVICE_RORO_INSPECTOR_LABEL, amount: round2(r.inspectorFee), segment: 'ค่านายตรวจ (RORO)' });
  }
  const fromColumns = new Set<string>();
  for (const [key, label] of RECORD_EXTRA_COLUMNS) {
    const amount = round2(Number(r[key]) || 0);
    if (amount > 0) { extras.push({ ...at, label, amount, segment: 'ตารางขนส่ง' }); fromColumns.add(label); }
  }
  // หมายเหตุที่ ADMIN เขียนเพิ่ม (มียอดท้ายรายการ) — รายการที่มีช่องยอดแล้วไม่คิดซ้ำ
  extras.push(...noteExtras({ ...base, containerNo: '', otherFee: 0 }).filter((x) => !fromColumns.has(x.label)));

  const rows: JobRow[] = [];
  if (counts.C) rows.push({ ...base, containerNo: '', count: counts.C, extras: [] });
  if (counts.R) rows.push({ ...base, containerNo: 'RORO', count: counts.R, extras: [] });
  rows[0].extras = extras;
  return rows;
}

/** BL เดียวกัน = งานเดียวกัน ยกเว้นสายเรือที่ใช้เลข BL ซ้ำ (SEALS) ต้องแยกตามวันที่ตรวจปล่อย */
function jobOf(row: JobRow) {
  const bl = String(row.bl).toUpperCase();
  return REUSED_BL_VESSELS.includes(String(row.vessel || '').trim().toUpperCase()) ? `${bl}|${row.transportDate}` : bl;
}

/** จัดกลุ่มแถวชีตเป็นใบสรุปจำนวนตู้ต่อไฟล์ + ค่าบริการเพิ่มเติม (แยกออกมาให้ทดสอบได้โดยไม่ต้องต่อฐานข้อมูล) */
export function buildServiceData(rows: JobRow[]) {
  const bySource = new Map<string, Map<string, { bl: string; containers: number; roro: boolean; date: string }>>();
  const extras: ReturnType<typeof extrasFromRow> = [];
  const bridgeDone = new Set<string>();
  for (const row of rows) {
    const source = row.sourceFile || 'อื่นๆ';
    if (isNoCar(row)) {
      // ค่านายตรวจข้ามสะพาน BL ละครั้ง (BL หลายแถวก็คิดครั้งเดียว) แล้วไม่นับตู้ของแถวนี้
      const blKey = jobOf(row);
      if (!bridgeDone.has(blKey)) {
        bridgeDone.add(blKey);
        extras.push({ label: SERVICE_BRIDGE_INSPECTOR_LABEL, amount: SERVICE_BRIDGE_INSPECTOR_FEE,
          bl: row.bl, date: row.transportDate, source: row.sourceFile, segment: 'NO CAR' });
      }
      // รายการอื่นในหมายเหตุของแถวเดียวกัน (เช่น ค่าน๊อคประตู) ยังคิดตามปกติ
      extras.push(...(row.extras ?? extrasFromRow(row)));
      continue;
    }
    const roro = isRoro(row.containerNo);
    // BL เดียวกันแต่มีทั้งตู้ปกติและ RORO แยกบรรทัด เพราะคิดคนละราคา
    const key = `${jobOf(row)}|${roro ? 'R' : 'C'}`;
    const group = bySource.get(source) || new Map();
    const entry = group.get(key) || { bl: row.bl, containers: 0, roro, date: row.transportDate };
    entry.containers += row.count ?? 1;
    group.set(key, entry);
    bySource.set(source, group);
    extras.push(...(row.extras ?? extrasFromRow(row)));
  }

  const sources = [...bySource.keys()]
    .sort((a, b) => (SOURCE_ORDER.indexOf(a) + 1 || 99) - (SOURCE_ORDER.indexOf(b) + 1 || 99))
    .map((file) => {
      const list = [...bySource.get(file)!.values()];
      return {
        file, label: SOURCE_LABEL[file] || file, rows: list,
        containers: list.filter((r) => !r.roro).reduce((s, r) => s + r.containers, 0),
        roro: list.filter((r) => r.roro).reduce((s, r) => s + r.containers, 0)
      };
    });

  return { sources, extras };
}
