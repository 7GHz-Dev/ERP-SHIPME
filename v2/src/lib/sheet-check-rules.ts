/**
 * ตรวจข้อมูลตารางขนส่งของระบบ (transport_records) เทียบกับชีต Transport Request ราย BL — ผู้ใช้กำหนด 7 ธ.ค. 69
 * ฟังก์ชันล้วน ไม่แตะฐานข้อมูล / เครือข่าย (ทดสอบได้) · ตัวดึงชีต + ฐานข้อมูลอยู่ที่ sheet-check.ts
 *
 * ชีตเป็นของที่คนกรอกเอง รูปแบบจึงไม่นิ่ง:
 *   - หัวตารางหาจากชื่อคอลัมน์ ไม่ใช้ตำแหน่ง (แท็บ MSFZ กับ TRANSIT เรียงคอลัมน์ไม่เหมือนกัน)
 *   - แท็บ TRANSIT ใส่ตู้ละแถว แถวที่มีแต่เลขตู้ = ตู้ถัดไปของ BL แถวบน
 *   - ช่อง TRANSPORT มีทั้งวันที่ · เลขวันที่ของสเปรดชีต (46031) · เวลา (17:00) · "-" · ว่าง
 *   - เลข BL สั้น ๆ ถูกใช้ซ้ำข้ามเดือน (เช่น AB-003) จึงเลือกแถวที่วันลากตรงกันก่อน
 */

export type SheetRow = {
  /** เลขแถวจริงในชีต (แถวหัวตาราง = 1 เมื่อหัวอยู่บรรทัดแรก) — ใช้ทำลิงก์เปิดชีตที่แถวนั้น */
  rowNo: number;
  bl: string;
  /** ช่อง TRANSPORT ตามที่เขียนในชีต */
  transportRaw: string;
  /** yyyy-MM-dd · ช่องที่ไม่ใช่วันที่ = '' */
  transportDate: string;
  eta: string; customer: string; quantity: number; containers: string[];
  /** SHIPLINE */
  vessel: string;
  /** VESSEL (ชื่อเรือ + เที่ยว) */
  vesselName: string;
  port: string;
};

export type ErpRow = {
  bl: string; transportDate: string; eta: string; customer: string; quantity: number; containers: string[];
  vessel: string; vesselName: string; port: string;
};

/** ช่องที่ไม่ตรง — field = ชื่อช่อง (หน้าเว็บแปลเป็นไทย) · detail = คำอธิบายเพิ่ม (เลขตู้ที่ขาด) */
export type Diff = { field: string; erp: string; sheet: string; detail?: string };
export type CheckResult = {
  status: 'match' | 'diff' | 'missing';
  diffs: Diff[];
  /** แถวในชีตที่ใช้เทียบ */
  sheetRow: number | null;
  /** ชีตมี BL นี้กี่แถว (มากกว่า 1 = เลข BL ซ้ำในชีต) */
  sheetRows: number;
};

const HEADER_SEARCH_ROWS = 15;

/** ตัวใหญ่ เหลือแค่ A-Z0-9 — ใช้จับคู่เลข BL / เลขตู้ */
export const keyOf = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const str = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
/** เทียบข้อความ: ไม่สนช่องว่าง / ตัวพิมพ์ · "-" ในชีต = ว่าง */
const same = (a: unknown, b: unknown) => loose(a) === loose(b);
const loose = (v: unknown) => { const s = String(v ?? '').toUpperCase().replace(/\s+/g, ''); return s === '-' ? '' : s; };

/** BL ที่ควรลองจับคู่ — `XX0001-00001(INNERBL000001)` ลองทั้งค่าเต็ม · ส่วนนอกวงเล็บ · ส่วนในวงเล็บ */
export function blCandidates(bl: string): string[] {
  const out = [keyOf(bl)];
  const m = /^(.*?)\((.*?)\)\s*$/.exec(String(bl ?? ''));
  if (m) out.push(keyOf(m[1]), keyOf(m[2]));
  return [...new Set(out.filter((k) => k.length >= 4))];
}

/** d/m/yyyy (พ.ศ. ก็ได้) · yyyy-mm-dd · เลขวันที่ของสเปรดชีต (46031.00) → yyyy-MM-dd · ไม่ใช่วันที่ = '' */
export function sheetDate(value: unknown): string {
  const s = String(value ?? '').trim();
  let y: number, mo: number, d: number;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s))) [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if (/^\d{5}(\.\d+)?$/.test(s)) {
    // เลขวันที่ของสเปรดชีต = จำนวนวันนับจาก 30 ธ.ค. 1899 (ช่องที่จัดรูปแบบเป็นตัวเลข)
    const serial = Math.floor(Number(s));
    if (serial < 30000 || serial > 80000) return '';
    return new Date(Date.UTC(1899, 11, 30) + serial * 86400_000).toISOString().slice(0, 10);
  } else return '';
  if (y < 100) y += 2000;
  if (y > 2400) y -= 543;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : '';
}

/** CSV ที่ export จาก Google Sheet → ตาราง · ช่องที่มีลูกน้ำ / ขึ้นบรรทัดใหม่อยู่ใน "…" · บรรทัดว่างเก็บไว้ (เลขแถวต้องตรงกับชีต) */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  const src = String(text ?? '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const splitContainers = (v: unknown) => [...new Set(String(v ?? '').split(/[\s,;/]+/).map(keyOf).filter((x) => x.length >= 4))];
const intOf = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/,/g, '').trim());
  return Number.isInteger(n) && n > 0 ? n : 0;
};

// ลำดับสำคัญ: SHIPLINE ก่อน VESSEL · CON ต้องตรงทั้งคำ (ไม่ใช่ CONTAINER) · ท่า ต้องตรงทั้งคำ (แท็บ TRANSIT มี "ท่าส่งออก" อยู่ก่อน PORT)
const HEADERS: [string, RegExp][] = [
  ['transport', /^TRANSPORT/i],
  ['eta', /^ETA/i],
  ['customer', /SHIPPER|ชิปเปอร์/i],
  ['quantity', /^(CON|CONT|QTY)\.?$|^TOTAL$|จำนวนตู้/i],
  ['bl', /BILL\s*OF\s*LADING|^B\s*\/?\s*L$|เลข\s*BL/i],
  ['containers', /CONTAINER/i],
  ['vessel', /SHIP\s*LINE|สายเรือ/i],
  ['vesselName', /^VESSEL/i],
  ['port', /^PORT\b|^ท่า$/i],
];
const IS_BL_HEAD = /BILL\s*OF\s*LADING|^B\s*\/?\s*L$/i;

/** CSV ของแท็บ Transport Request → แถวงานราย BL · หาหัวตารางไม่เจอ (ชีตปิดสิทธิ์ / ไม่ใช่ CSV) = [] */
export function sheetRows(csv: string): SheetRow[] {
  const table = parseCsv(csv);
  const headIdx = table.slice(0, HEADER_SEARCH_ROWS).findIndex((cells) => cells.some((c) => IS_BL_HEAD.test(str(c))));
  if (headIdx < 0) return [];
  const col = new Map<string, number>();
  table[headIdx].forEach((cell, i) => {
    const head = str(cell);
    const hit = HEADERS.find(([k, re]) => !col.has(k) && re.test(head));
    if (hit) col.set(hit[0], i);
  });
  const out: SheetRow[] = [];
  let last: SheetRow | null = null;
  for (let i = headIdx + 1; i < table.length; i++) {
    const cells = table[i];
    const get = (k: string) => (col.has(k) ? str(cells[col.get(k)!]) : '');
    if (!get('bl') && !get('containers')) continue;
    if (!get('bl')) {
      // แถวที่มีแต่เลขตู้ = ตู้ที่ 2+ ของ BL แถวบน
      if (last && !get('transport') && !get('eta') && !get('customer')) {
        last.containers = [...new Set([...last.containers, ...splitContainers(get('containers'))])];
      }
      continue;
    }
    out.push(last = {
      rowNo: i + 1, bl: get('bl'), transportRaw: get('transport'), transportDate: sheetDate(get('transport')), eta: sheetDate(get('eta')),
      customer: get('customer'), quantity: intOf(get('quantity')), containers: splitContainers(get('containers')),
      vessel: get('vessel'), vesselName: get('vesselName'), port: get('port'),
    });
  }
  return out;
}

/** BL key (ค่าเต็ม / นอกวงเล็บ / ในวงเล็บ) → แถวในชีต */
export function indexSheet(rows: SheetRow[]): Map<string, SheetRow[]> {
  const index = new Map<string, SheetRow[]>();
  for (const r of rows) for (const k of blCandidates(r.bl)) index.set(k, [...(index.get(k) ?? []), r]);
  return index;
}

const TEXT_FIELDS = ['customer', 'vessel', 'vesselName', 'port'] as const;

/** เลือกแถวที่จะเทียบเมื่อชีตมี BL นี้หลายแถว — วันลากตรงกันก่อน · แล้วตู้ที่ตรงกันมากสุด · แล้วช่องอื่น · เท่ากัน = แถวล่างสุด (ใหม่สุด) */
function pick(erp: ErpRow, rows: SheetRow[]): SheetRow {
  const mine = new Set(erp.containers.map(keyOf));
  const score = (s: SheetRow) => (s.transportDate && s.transportDate === erp.transportDate ? 1000 : 0)
    + s.containers.filter((c) => mine.has(c)).length * 10
    + TEXT_FIELDS.filter((f) => same(erp[f], s[f])).length;
  return rows.reduce((best, s) => (score(s) > score(best) || (score(s) === score(best) && s.rowNo > best.rowNo) ? s : best));
}

/** เทียบแถวของระบบ 1 แถวกับชีต — ไม่พบ BL ในชีต = missing */
export function checkRecord(erp: ErpRow, index: Map<string, SheetRow[]>): CheckResult {
  const found = [...new Set(blCandidates(erp.bl).flatMap((k) => index.get(k) ?? []))];
  if (!found.length) return { status: 'missing', diffs: [], sheetRow: null, sheetRows: 0 };
  const s = pick(erp, found);
  const diffs: Diff[] = [];

  if (keyOf(erp.bl) !== keyOf(s.bl)) diffs.push({ field: 'bl', erp: erp.bl, sheet: s.bl });
  if (erp.transportDate !== s.transportDate) diffs.push({ field: 'transportDate', erp: erp.transportDate, sheet: s.transportDate || s.transportRaw });
  if (erp.eta !== s.eta) diffs.push({ field: 'eta', erp: erp.eta, sheet: s.eta });
  if (!same(erp.customer, s.customer)) diffs.push({ field: 'customer', erp: erp.customer, sheet: s.customer });
  if (erp.quantity !== s.quantity) diffs.push({ field: 'quantity', erp: String(erp.quantity), sheet: String(s.quantity) });

  const mine = [...new Set(erp.containers.map(keyOf).filter(Boolean))];
  const noErp = s.containers.filter((c) => !mine.includes(c)), noSheet = mine.filter((c) => !s.containers.includes(c));
  if (noErp.length || noSheet.length) {
    diffs.push({
      field: 'containers', erp: mine.join(', '), sheet: s.containers.join(', '),
      detail: [noErp.length ? `ระบบไม่มี ${noErp.join(', ')}` : '', noSheet.length ? `ชีตไม่มี ${noSheet.join(', ')}` : ''].filter(Boolean).join(' · '),
    });
  }
  for (const f of ['vessel', 'vesselName', 'port'] as const) {
    if (!same(erp[f], s[f])) diffs.push({ field: f, erp: erp[f], sheet: s[f] });
  }
  // จำนวนตู้ของแถวในระบบไม่เท่ากับจำนวนเลขตู้ที่เก็บไว้ (เช่น 2 ตู้ แต่มีเลขตู้เดียว) — ผิดในตัวเอง แม้ตรงกับชีต
  if (mine.length && erp.quantity !== mine.length) {
    diffs.push({ field: 'count', erp: `${erp.quantity} ตู้ · เลขตู้ ${mine.length}`, sheet: `${s.quantity} ตู้ · เลขตู้ ${s.containers.length}` });
  }
  return { status: diffs.length ? 'diff' : 'match', diffs, sheetRow: s.rowNo, sheetRows: found.length };
}
