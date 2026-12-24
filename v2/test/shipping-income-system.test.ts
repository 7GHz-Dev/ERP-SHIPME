import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildShippingIncome, incomeRowOfRecord } from '@/lib/shipping-income';

const rec = (over: object) => ({
  transportDate: '2026-12-10', bl: 'BL1', vessel: 'ONE', source: 'MAESOT FREEZONE', note: '', username: 'best',
  containers: ['AAAU1111111'], quantity: 1, prbService: 0,
  inspectorFee: 0, transit: 0, er: 0, knock: 0, tire: 0, falseDecl: 0, ...over
});
const income = (...recs: object[]) => buildShippingIncome(recs.map((r) => incomeRowOfRecord(rec(r) as any)));

test('รายได้ชิปปิ้ง ธ.ค. 69 เป็นต้นไป: ค่านายตรวจ + ค่าพิเศษของ BL นับครั้งเดียว แยกตามชิปปิ้ง ไม่นับ พรบ.', () => {
  const r = income(
    { bl: 'A', containers: ['A1', 'A2', 'A3'], quantity: 3, inspectorFee: 1500, tire: 1000, prbService: 98.75 },
    { bl: 'B', username: 'folk', inspectorFee: 500, knock: 200, er: 100 }
  );
  assert.deepEqual(r.groups.map((g) => [g.shipping, g.fullName !== '', g.total]), [['BEST', true, 2500], ['FOLK', true, 800]]);
  assert.deepEqual(r.groups[0].byLabel, { 'ค่าบริการนายตรวจ': 1500, 'ยางเกิน': 1000 });
  assert.equal(r.total, 3300);
});

test('รายได้ชิปปิ้ง: RORO และ BL ที่มีทั้งตู้ปกติกับ RORO ไม่นับค่านายตรวจซ้ำ', () => {
  assert.equal(income({ containers: ['RORO'], inspectorFee: 500 }).total, 500);
  assert.equal(income({ containers: ['C1', 'RORO'], quantity: 2, inspectorFee: 700 }).total, 700);
});

test('รายได้ชิปปิ้ง: TRANSIT + NO CAR ที่ไม่มีค่านายตรวจ = 100 · ไม่มียอดเลย = ไม่ขึ้นในรายงาน', () => {
  assert.equal(income({ source: 'TRANSIT', note: 'NO CAR' }).total, 100);
  assert.deepEqual(income({}).groups, []);
});
