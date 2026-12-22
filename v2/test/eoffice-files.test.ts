import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '@/db';
import { inArray } from 'drizzle-orm';
import { jobPlanItems, jobPlans, transportDocs, transportJobs, transportRecords } from '@/db/schema';
import { blMatchKeys, eofficeFiles, eofficeQuery } from '@/lib/eoffice-files';
import { transportDocFlags } from '@/db/schema';
import { docStatusFor } from '@/lib/doc-status';
import { docKey } from '@/lib/transport-docs-rules';

const TODAY = '2026-12-10';
const AT = '2026-12-09T00:00:00Z';
const doc = (id: string, bl: string, fileName: string, at: string, extra: Partial<typeof transportDocs.$inferInsert> = {}) => ({
  id, bl, blKey: bl.toUpperCase().replace(/[^A-Z0-9]/g, ''), kind: 'EOFFICE', fileName,
  storageKey: `kola-docs/x/${id}.pdf`, size: 1000, current: true, uploadedAt: at, ...extra
});
const item = (id: string, date: string, bl: string, port: string) =>
  ({ id, inspectDate: date, bl, port, createdAt: AT, updatedAt: AT } as any);
const ids = (res: any) => res.rows.map((r: any) => r.id);

before(async () => {
  // ลบเฉพาะแถวของเทสต์นี้ — ไฟล์เทสต์อื่นรันพร้อมกันบนฐานเดียวกัน
  await db.delete(transportDocs).where(inArray(transportDocs.id, ['EO1', 'EO2', 'EO3', 'EO4', 'EO5', 'EO6', 'EO7', 'EO8', 'EO9', 'EO10', 'DC1']));
  await db.insert(transportDocs).values([
    doc('EO1', 'ONEY TYO 1111', 'ONEYTYO1111.pdf', '2026-12-09T01:00:00Z'),   // แพลนวันนี้ → ยังไม่ปล่อย
    doc('EO2', 'MEDU-2222', 'e-office 2222.pdf', '2026-12-09T03:00:00Z'),      // แพลนเมื่อวาน + วันนี้ → ล่าสุด = วันนี้
    doc('EO3', 'MEDU-2222', 'old.pdf', '2026-12-08T03:00:00Z', { current: false }),
    doc('EO4', 'COSU3333', '9988776655.pdf', '2026-12-09T02:00:00Z'),          // แพลนเมื่อวาน → ปล่อยแล้ว
    doc('EO5', 'HLCU4444', 'HLCU4444.pdf', '2026-12-09T05:00:00Z'),            // ไม่อยู่ในแพลน → ยังไม่ปล่อย (ท้าย)
    doc('EO6', 'ZIMU5555', 'ZIMU5555.pdf', '2026-12-09T00:30:00Z'),            // แพลนพรุ่งนี้
    doc('DC1', 'COSU3333', 'COSU3333.pdf', '2026-12-09T04:00:00Z', { kind: 'DECL' }),
    doc('EO7', 'JJCHALCMNA6YA17', 'JJCHALCMNA6YA17 E-790174.pdf', '2026-12-09T06:00:00Z'),          // แพลนเป็น KG…(JJCHALCMNA6YA17) วันนี้
    doc('EO8', 'KG0872026-75840(JJCHALCMNA6YA15)', 'JJCHALCMNA6YA15 E-771664.pdf', '2026-12-08T07:00:00Z'), // ไฟล์มาด้วยเลขเต็ม แพลนเมื่อวาน
    doc('EO9', 'ZZOLD274475009', 'ZZOLD274475009 E-537574.pdf', '2026-11-26T12:00:00Z'),   // งาน ส.ค. ก่อนมีแพลน — มีแค่ในชีตงานขนส่ง → ปล่อยแล้ว
    doc('EO10', 'ZZFUT7777', 'ZZFUT7777.pdf', '2026-12-09T00:10:00Z')                     // ไม่อยู่ในแพลน แต่ตารางขนส่งวันที่ 20 → ยังไม่ปล่อย
  ]);
  await db.delete(transportJobs).where(inArray(transportJobs.bl, ['ZZOLD274475009']));
  await db.insert(transportJobs).values([
    { transportDate: '2026-08-31', bl: 'ZZOLD274475009', containerNo: 'BEAU5093826', customer: 'AE TRADING COMPANY', sourceFile: 'MAESOT FREEZONE', importedAt: AT },
    { transportDate: '2026-08-31', bl: 'ZZOLD274475009', containerNo: 'HASU4453697', customer: 'AE TRADING COMPANY', sourceFile: 'MAESOT FREEZONE', importedAt: AT }
  ]);
  await db.delete(jobPlanItems).where(inArray(jobPlanItems.id, ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7']));
  await db.delete(jobPlans).where(inArray(jobPlans.inspectDate, ['2026-12-09', '2026-12-10', '2026-12-11']));
  await db.insert(jobPlans).values(['2026-12-09', '2026-12-10', '2026-12-11'].map((d) => ({ inspectDate: d, createdAt: AT, updatedAt: AT } as any)));
  await db.insert(jobPlanItems).values([
    item('P1', '2026-12-10', 'ONEYTYO1111', 'A0'),
    item('P2', '2026-12-09', 'MEDU2222', 'B5'),
    item('P3', '2026-12-10', 'MEDU 2222', ''),        // วันล่าสุดไม่มีท่า → ใช้ท่าของวันก่อน
    item('P4', '2026-12-09', 'COSU3333', 'C1C2'),
    item('P5', '2026-12-11', 'ZIMU5555', ''),         // ไม่มีท่าในแพลน → ใช้ของตารางขนส่ง
    item('P6', '2026-12-10', 'KG1062026-76591(JJCHALCMNA6YA17)', 'B5'),
    item('P7', '2026-12-09', 'KG0872026-75840(JJCHALCMNA6YA15)', 'C3')
  ]);
  await db.delete(transportRecords).where(inArray(transportRecords.id, ['TR1', 'TR2', 'TR3', 'TR4', 'TR5']));
  await db.insert(transportRecords).values([
    { id: 'TR1', transportDate: '2026-12-10', customer: 'ACME', bl: 'MEDU-2222', blKey: 'MEDU-2222', createdAt: AT, updatedAt: AT } as any,
    { id: 'TR2', transportDate: '2026-12-12', customer: 'ACME2', bl: 'MEDU-2222', blKey: 'MEDU-2222', createdAt: AT, updatedAt: AT } as any,
    { id: 'TR3', transportDate: '2026-12-11', customer: 'Z', bl: 'ZIMU5555', blKey: 'ZIMU5555', port: 'KERRY', createdAt: AT, updatedAt: AT } as any,
    { id: 'TR4', transportDate: '2026-12-10', customer: 'KASHIF', bl: 'KG1062026-76591(JJCHALCMNA6YA17)', blKey: 'KG1062026-76591(JJCHALCMNA6YA17)', createdAt: AT, updatedAt: AT } as any,
    { id: 'TR5', transportDate: '2026-12-20', customer: 'FUT', bl: 'ZZFUT7777', blKey: 'ZZFUT7777', createdAt: AT, updatedAt: AT } as any
  ]);
});

test('eofficeQuery strips to A-Z0-9 (no LIKE wildcards)', () => {
  assert.equal(eofficeQuery(' oney-tyo %_1 '), 'ONEYTYO1');
  assert.equal(eofficeQuery(''), '');
});

test('pending tab: plan today or later (nearest first), then not in plan; with port', async () => {
  const res: any = await eofficeFiles({}, TODAY);
  assert.equal(res.ok, true);
  assert.equal(res.tab, 'pending');
  assert.deepEqual(res.counts, { pending: 6, released: 3 });
  assert.deepEqual(ids(res), ['EO7', 'EO2', 'EO1', 'EO6', 'EO10', 'EO5'], 'not in plan but delivery on the 20th sorts by that date');
  const by = Object.fromEntries(res.rows.map((r: any) => [r.id, r]));
  assert.equal(by.EO1.port, 'A0');
  assert.equal(by.EO2.port, 'B5');
  assert.equal(by.EO2.inspectDate, '2026-12-10');
  assert.equal(by.EO2.transportDate, '2026-12-12');
  assert.equal(by.EO2.customer, 'ACME2');
  assert.equal(by.EO6.port, 'KERRY');
  assert.equal(by.EO5.port, '');
  assert.equal(by.EO5.inspectDate, '');
});

test('released tab: plan before today', async () => {
  const res: any = await eofficeFiles({ tab: 'released' }, TODAY);
  assert.deepEqual(ids(res), ['EO4', 'EO8', 'EO9']);
  assert.equal(res.rows[0].port, 'C1C2');
  assert.equal(res.rows[1].port, 'C3', 'file sent with the full KG…(…) BL still matches');
});

test('not in plan + delivered long ago (sheet only) = released tab, with delivery date and shipper', async () => {
  const res: any = await eofficeFiles({ q: 'ZZOLD274475009', tab: 'released' }, TODAY);
  assert.deepEqual(ids(res), ['EO9']);
  assert.equal(res.rows[0].inspectDate, '');
  assert.equal(res.rows[0].transportDate, '2026-08-31');
  assert.equal(res.rows[0].customer, 'AE TRADING COMPANY');
  assert.deepEqual((await eofficeFiles({ q: 'ZZOLD274475009' }, TODAY)).counts, { pending: 0, released: 1 });
});

test('BL with brackets in the plan matches a file named by the BL inside the brackets', async () => {
  assert.deepEqual(blMatchKeys('KG1062026-76591(JJCHALCMNA6YA17)'), ['KG106202676591JJCHALCMNA6YA17', 'JJCHALCMNA6YA17']);
  assert.deepEqual(blMatchKeys('ONEY TYO 1111'), ['ONEYTYO1111']);
  const res: any = await eofficeFiles({ q: 'JJCHALCMNA6YA17' }, TODAY);
  assert.deepEqual(ids(res), ['EO7']);
  assert.equal(res.rows[0].inspectDate, '2026-12-10');
  assert.equal(res.rows[0].port, 'B5');
  assert.equal(res.rows[0].customer, 'KASHIF');
  assert.equal(res.rows[0].transportDate, '2026-12-10');
});

test('search by BL ignores spaces/dashes; also matches file name; counts per tab', async () => {
  assert.deepEqual(ids(await eofficeFiles({ q: 'oneytyo 1111' }, TODAY)), ['EO1']);
  assert.deepEqual(ids(await eofficeFiles({ q: 'MEDU2222' }, TODAY)), ['EO2']);
  const c: any = await eofficeFiles({ q: '998877' }, TODAY);   // ชื่อไฟล์เป็นเลข อยู่แท็บปล่อยแล้ว
  assert.equal(c.rows.length, 0);
  assert.deepEqual(c.counts, { pending: 0, released: 1 });
  assert.deepEqual(ids(await eofficeFiles({ q: '998877', tab: 'released' }, TODAY)), ['EO4']);
});

// ---- ป้ายเอกสารแพลนงาน (doc-status.ts) — อยู่ไฟล์เดียวกันเพราะใส่ไฟล์ E-Office ลงฐานเดียวกัน (รันพร้อมกันแล้วยอดนับของเทสต์บนเพี้ยน) ----
// แพลนงาน: BL KG…(JJ…) ต้องเห็นไฟล์ E-Office ที่ KOLA ส่งมาด้วยเลขในวงเล็บ (ผู้ใช้แจ้ง 17 ธ.ค. 69)
const PLAN = 'KG9992026-11111(ZZDOCINNER17)';
const AT17 = '2026-12-17T00:00:00Z';
const docAt = (id: string, bl: string, kind: string, at = AT17) =>
  ({ id, bl, blKey: docKey(bl), kind, fileName: `${bl}.pdf`, storageKey: `kola-docs/x/${id}.pdf`, size: 1, current: true, uploadedAt: at });

test('blMatchKeys (transport-docs-rules): full key first, then the BL inside brackets', () => {
  assert.deepEqual(blMatchKeys(PLAN), ['KG999202611111ZZDOCINNER17', 'ZZDOCINNER17']);
  assert.deepEqual(blMatchKeys('ONEY TYO 1'), ['ONEYTYO1']);
  assert.deepEqual(blMatchKeys('(ABC)'), ['ABC']);
  assert.deepEqual(blMatchKeys(''), []);
});

test('docStatusFor: E-Office file named by the inner BL counts for the plan BL; full-BL file wins', async () => {
  const ids = ['DSI1', 'DSI2', 'DSI3'];
  await db.delete(transportDocs).where(inArray(transportDocs.id, ids));
  await db.delete(transportDocFlags).where(inArray(transportDocFlags.blKey, ['ZZDOCINNER17', 'KG999202611111ZZDOCINNER17', 'ZZDOCFULL18', 'KG999202622222ZZDOCFULL18']));
  await db.insert(transportDocs).values([
    docAt('DSI1', 'ZZDOCINNER17', 'EOFFICE'),
    docAt('DSI2', 'ZZDOCFULL18', 'EOFFICE'),
    docAt('DSI3', 'KG9992026-22222(ZZDOCFULL18)', 'EOFFICE')
  ]);
  await db.insert(transportDocFlags).values({ blKey: 'ZZDOCINNER17', bl: 'ZZDOCINNER17', decl: true, updatedBy: 'fern', updatedAt: AT17 });
  try {
    const res = await docStatusFor([PLAN, 'KG9992026-22222(ZZDOCFULL18)', 'NOFILE999']);
    const a = res[docKey(PLAN)];
    assert.equal(a.eoffice?.id, 'DSI1');
    assert.equal(a.declMark?.by, 'fern', 'tick stored under the inner BL counts too');
    assert.equal(res['KG999202622222ZZDOCFULL18'].eoffice?.id, 'DSI3', 'file sent with the full BL comes first');
    assert.equal(res['NOFILE999'].eoffice, null);
    assert.deepEqual(Object.keys(res).sort(), ['KG999202611111ZZDOCINNER17', 'KG999202622222ZZDOCFULL18', 'NOFILE999'], 'keyed by the full BL only');
  } finally {
    await db.delete(transportDocs).where(inArray(transportDocs.id, ids));
    await db.delete(transportDocFlags).where(inArray(transportDocFlags.blKey, ['ZZDOCINNER17']));
  }
});
