/**
 * ตรวจแถว Transport Request (ส่วน 1 ของตารางขนส่ง) — ฟังก์ชันล้วน ไม่แตะฐานข้อมูล
 * ใช้ร่วมกันทั้งปุ่ม "📥 รับ Transport Request" ในแพลนงาน และแถวที่ ERP-KOLA ส่งมา (kola-transport.ts)
 * วันที่ = คอลัมน์ TRANSPORT (วันลากตู้/ตรวจปล่อย) ไม่ใช่ ETA
 */
export const MAX_IMPORT = 500;
export const text = (value: unknown, max = 200) => String(value ?? '').trim().slice(0, max);
export const blKeyOf = (bl: unknown) => String(bl ?? '').toUpperCase().replace(/\s+/g, '');

export const realDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};
const splitContainers = (value: unknown) => [...new Set(String(value ?? '')
  .toUpperCase().split(/[\s,;/]+/).map((x) => x.replace(/[^A-Z0-9]/g, '')).filter((x) => x.length >= 4))];

type ImportRow = {
  transportDate: string; eta: string; customer: string; quantity: number; bl: string; blKey: string;
  containers: string[]; vessel: string; vesselName: string; port: string;
};

/** ตรวจแถวที่หน้าเว็บอ่านจากไฟล์/ที่วางมา — คืนแถวที่ใช้ได้ + ข้อผิดพลาดรายแถว */
export function cleanImport(input: unknown) {
  const rows: (ImportRow & { line: number; error?: string; warning?: string })[] = [];
  for (const [i, raw] of (Array.isArray(input) ? input.slice(0, MAX_IMPORT) : []).entries()) {
    const r = raw as any;
    const transportDate = text(r?.transportDate, 10);
    const bl = text(r?.bl, 120);
    const containers = splitContainers(r?.containers);
    const given = Math.round(Number(r?.quantity) || 0);
    const row = {
      line: Number(r?.line) || i + 1, transportDate, customer: text(r?.customer, 200), bl, blKey: blKeyOf(bl),
      // ETA (วันเรือเข้า) แสดงอย่างเดียว — ผิดรูปแบบ = เว้นว่าง ไม่ทำให้แถวตก
      eta: realDate(text(r?.eta, 10)) ? text(r?.eta, 10) : '',
      containers, quantity: given > 0 ? given : containers.length,
      vessel: text(r?.vessel, 80), vesselName: text(r?.vesselName, 120), port: text(r?.port, 60)
    };
    let error = '';
    if (!bl) error = 'ไม่มีเลข BL';
    else if (!realDate(transportDate)) error = 'วันที่ TRANSPORT ไม่ถูกต้อง';
    // CON ไม่ตรงกับจำนวนเลขตู้ = เตือน (ยังนำเข้าได้ ใช้ CON ตามไฟล์)
    const warning = given > 0 && containers.length && given !== containers.length ? `CON ${given} แต่มีเลขตู้ ${containers.length} ตู้` : '';
    rows.push({ ...row, ...(error ? { error } : {}), ...(warning ? { warning } : {}) });
  }
  return rows;
}


/** แถวตารางขนส่งที่ SHIPME กรอกค่าใช้จ่าย (ส่วน 2–3) / หมายเหตุ / วันส่งเอกสารแล้ว — ERP-KOLA ลบได้ต่อเมื่อยืนยัน (force) */
export function hasCosts(r: {
  doFee: number; dem: number; extraMovement: number; storage: number; relocation?: number; liftOn: number; liftOff: number; overtime: number;
  sealFee: number; prb: number; prbService: number; detention: number; repairFee: number; note: string; docSentDate: string;
  orderForm?: number; otherCostsJson?: string;
}): boolean {
  const money = [r.doFee, r.dem, r.extraMovement, r.storage, r.relocation ?? 0, r.liftOn, r.liftOff, r.overtime, r.sealFee, r.prb, r.prbService, r.detention, r.repairFee, r.orderForm ?? 0];
  return money.some((v) => Number(v) !== 0) || Boolean(String(r.note ?? '').trim()) || Boolean(String(r.docSentDate ?? '').trim())
    || /\S/.test(String(r.otherCostsJson ?? '').replace(/^\s*\[\s*\]\s*$/, ''));
}

/**
 * ค่าใช้จ่ายอื่น ๆ ของแถวตารางขนส่ง (ADMIN เพิ่มเอง — ผู้ใช้กำหนด 9 ธ.ค. 69) — หัวข้อ + รายการย่อย
 * เช่น SHOULD BE: ค่าธรรมเนียม 1,000 · ค่านายตรวจ 500 → ช่อง คชจ. อื่นๆ แสดงทุกหัวข้อ ยอดรวมเข้าช่องนี้
 * ทิ้งรายการว่าง (ไม่มีชื่อและยอด 0) · หัวข้อที่ไม่มีชื่อและไม่มีรายการ · ยอดติดลบ / ไม่ใช่ตัวเลข = ใช้ไม่ได้ (คืน null)
 */
export type OtherCostGroup = { topic: string; items: { label: string; amount: number }[] };
export function cleanOtherCosts(input: unknown): OtherCostGroup[] | null {
  if (!Array.isArray(input)) return null;
  const out: OtherCostGroup[] = [];
  for (const g of input.slice(0, 20)) {
    const topic = String((g as any)?.topic ?? '').trim().slice(0, 80);
    const items: OtherCostGroup['items'] = [];
    for (const it of (Array.isArray((g as any)?.items) ? (g as any).items : []).slice(0, 30)) {
      const label = String(it?.label ?? '').trim().slice(0, 80);
      const raw = String(it?.amount ?? '').replace(/,/g, '').trim();
      const amount = raw === '' ? 0 : Number(raw);
      if (!Number.isFinite(amount) || amount < 0 || amount > 1e9) return null;
      if (!label && !amount) continue;
      items.push({ label, amount: Math.round(amount * 100) / 100 });
    }
    if (!topic && !items.length) continue;
    out.push({ topic, items });
  }
  return out;
}
export const otherCostsTotal = (groups: OtherCostGroup[]) =>
  Math.round(groups.reduce((a, g) => a + g.items.reduce((b, it) => b + it.amount, 0), 0) * 100) / 100;
