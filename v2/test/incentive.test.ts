import test from 'node:test';
import assert from 'node:assert/strict';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../src/db';
import { appOptions, jobPlanItems, jobPlans, transportJobs } from '../src/db/schema';
import { applyIncentivePatch, daysInMonth, incentiveData, incentiveLoad, incentiveSave, validMonth, type IncentiveManual } from '../src/lib/incentive';

const AT = '2028-01-01T00:00:00Z', D5 = '2028-02-05', D29 = '2028-02-29';   // เดือนที่เทสต์อื่นไม่ใช้
const item = (id: string, date: string, username: string, source = 'MAESOT FREEZONE') =>
  ({ id, inspectDate: date, bl: id, containerNo: id, username, source, createdAt: AT, updatedAt: AT });

test('month helpers', () => {
  assert.equal(validMonth('2026-12'), true);
  assert.equal(validMonth('2026-13'), false);
  assert.equal(validMonth("2026-12'"), false);
  assert.deepEqual([daysInMonth('2026-12'), daysInMonth('2028-02'), daysInMonth('2027-02')], [31, 29, 28]);
});

test('incentiveData: plan rows per day and shipper, transit apart, nobody dropped silently', async () => {
  const dates = [D5, D29], key = 'incentive:2028-02';
  const clean = async () => {
    await db.delete(jobPlans).where(inArray(jobPlans.inspectDate, dates));
    await db.delete(appOptions).where(eq(appOptions.key, key));
  };
  await clean();
  try {
    await db.insert(jobPlans).values(dates.map((d) => ({ inspectDate: d, createdAt: AT, updatedAt: AT })));
    await db.insert(jobPlanItems).values([
      item('INC1', D5, 'folk'), item('INC2', D5, 'FOLK'), item('INC3', D5, 'best', 'TRANSIT'),
      item('INC4', D29, 'aun'), item('INC5', D29, '')
    ]);
    await db.insert(appOptions).values({ key, valueJson: JSON.stringify({ cells: { 'should|8|best': 1 } }), updatedAt: AT });
    const r = await incentiveData('2028-02');
    assert.equal(r.source, 'plan');
    assert.equal(r.days, 29);
    assert.deepEqual(r.auto, { 'free|5|folk': 2, 'transit|5|best': 1, 'free|29|aun': 1 });
    assert.deepEqual(r.skipped, [{ name: '', count: 1 }]);
    assert.deepEqual(r.shippers.map((s) => s.username), ['folk', 'best', 'aun', 'non']);
    assert.deepEqual(r.manual, { cells: { 'should|8|best': 1 }, heads: {}, days: {}, ot: {} });
    assert.equal(r.otRate, 500);
  } finally { await clean(); }
});

test('incentiveData: months before Dec 2026 count the transport sheet', async () => {
  const clean = () => db.delete(transportJobs).where(inArray(transportJobs.bl, ['ZZINC1', 'ZZINC2', 'ZZINC3', 'ZZRORO1', 'ZZRORO2']));
  await clean();
  try {
    await db.insert(transportJobs).values([
      { transportDate: '2025-02-03', shipping: 'AUN', bl: 'ZZINC1', containerNo: 'A', sourceFile: 'MAESOT FREEZONE', importedAt: AT },
      { transportDate: '2025-02-03', shipping: 'BEST', bl: 'ZZINC2', containerNo: 'B', sourceFile: 'TRANSIT', importedAt: AT },
      { transportDate: '2025-02-04', shipping: 'ชิปปิ้งนอก', bl: 'ZZINC2', containerNo: 'C', sourceFile: 'MAESOT FREEZONE', importedAt: AT },
      // แถวว่างที่ลาก BL ลงมาในชีต (เช่น 272206078 ก.ค. 69) ไม่ใช่ตู้ · ตู้ซ้ำของ BL เดียวกันนับครั้งเดียว · ช่องเดียวสองตู้ = 2
      { transportDate: '2025-02-05', shipping: 'non', bl: 'ZZINC3', containerNo: 'TCNU1', sourceFile: 'TRANSIT', importedAt: AT },
      ...Array.from({ length: 5 }, () => ({ transportDate: '2025-02-05', shipping: 'non', bl: 'ZZINC3', containerNo: ' ', sourceFile: 'TRANSIT', importedAt: AT })),
      { transportDate: '2025-02-05', shipping: 'non', bl: 'ZZINC3', containerNo: 'tcnu 1', sourceFile: 'TRANSIT', importedAt: AT },
      { transportDate: '2025-02-06', shipping: 'folk', bl: 'ZZINC1', containerNo: 'MRSU1\nMRSU2', sourceFile: 'MAESOT FREEZONE', importedAt: AT },
      // รถ RORO: เลขตู้เป็นคำว่า RORO ทุกคัน แยกกันด้วย BL
      { transportDate: '2025-02-06', shipping: 'folk', bl: 'ZZRORO1', containerNo: 'RORO', sourceFile: 'MAESOT FREEZONE', importedAt: AT },
      { transportDate: '2025-02-06', shipping: 'folk', bl: 'ZZRORO2', containerNo: 'RORO', sourceFile: 'MAESOT FREEZONE', importedAt: AT }
    ]);
    const r = await incentiveData('2025-02');
    assert.equal(r.source, 'sheet');
    assert.deepEqual(r.auto, { 'free|3|aun': 1, 'transit|3|best': 1, 'transit|5|non': 1, 'free|6|folk': 4 });
    assert.deepEqual(r.skipped, [{ name: 'ชิปปิ้งนอก', count: 1 }]);
  } finally { await clean(); }
});

test('applyIncentivePatch: set, override with 0, clear, reject bad input', () => {
  const m: IncentiveManual = { cells: {}, heads: {}, days: {}, ot: {} }, M = '2026-12';
  const cell = (o: object) => applyIncentivePatch(m, M, { kind: 'cell', table: 'should', day: 8, username: 'best', value: 1, ...o });
  assert.equal(cell({}), true);
  assert.equal(cell({ table: 'free', value: 0 }), true);
  assert.deepEqual(m.cells, { 'should|8|best': 1, 'free|8|best': 0 }, '0 is a real override');
  for (const bad of [{ value: -1 }, { value: 1.5 }, { value: 'x' }, { day: 32 }, { day: 0 }, { table: 'nope' }, { username: '' }, { username: 'a|b' }]) assert.equal(cell(bad), false, JSON.stringify(bad));
  assert.equal(cell({ value: null }), true);
  assert.deepEqual(m.cells, { 'free|8|best': 0 });
  assert.equal(applyIncentivePatch(m, M, { kind: 'head', table: 'free', field: 'kola', value: '120' }), true);
  assert.equal(applyIncentivePatch(m, M, { kind: 'head', table: 'free', field: 'x', value: 1 }), false);
  assert.deepEqual(m.heads, { 'free|kola': 120 });
  assert.equal(applyIncentivePatch(m, M, { kind: 'day', day: 26, color: '', closed: true, note: ' หยุดปีใหม่ ' }), true);
  assert.deepEqual(m.days, { 26: { closed: true, note: 'หยุดปีใหม่' } });
  assert.equal(applyIncentivePatch(m, M, { kind: 'day', day: 26, color: 'url(x)' }), false);
  assert.equal(applyIncentivePatch(m, M, { kind: 'day', day: 26 }), true);
  assert.deepEqual(m.days, {});
  const ot = (o: object) => applyIncentivePatch(m, M, { kind: 'ot', day: 5, username: 'FOLK', on: true, ...o });
  assert.equal(ot({}), true);
  assert.equal(ot({}), true, 'pressing the same day twice keeps one day');
  assert.equal(ot({ day: 12 }), true);
  assert.deepEqual(m.ot, { '5|folk': 1, '12|folk': 1 });
  for (const bad of [{ day: 32 }, { day: 1.5 }, { username: '' }, { username: 'a|b' }, { on: 'yes' }, { on: undefined }]) assert.equal(ot(bad), false, JSON.stringify(bad));
  assert.equal(ot({ on: false }), true);
  assert.deepEqual(m.ot, { '12|folk': 1 });
  assert.equal(applyIncentivePatch(m, M, { kind: 'other' }), false);
});

test('load / save need a login', async () => {
  assert.equal((await incentiveLoad({ month: '2026-12' })).ok, false);
  assert.equal((await incentiveSave({ month: '2026-12', kind: 'cell', table: 'free', day: 1, username: 'folk', value: 1 })).ok, false);
});
