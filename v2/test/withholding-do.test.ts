import test from 'node:test';
import assert from 'node:assert/strict';

// withholding.ts import db ตอนโหลด (ยังไม่ต่อจริงจนกว่าจะ query) — ใส่ค่าหลอกให้ requireEnv ผ่าน
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';

const entry = (bl: string, amount: number) => ({ date: '2026-11-20', bl, amount, raw: String(amount), note: '', tab: 'พ.ย.' });

test('KNOT GLOBAL DO uses fixed base 1,000 and withholding 30 (sheet amount not used)', async () => {
  const { buildDoLines } = await import('../src/lib/withholding');
  const vessels = new Map([['KG1042026-74915(AMP0574862)', 'KNOT GLOBAL'], ['SEAL1', 'SEALS']]);
  const { lines } = buildDoLines([entry('KG1042026-74915(AMP0574862)', 18300), entry('SEAL1', 5200)], vessels, '2026-11-01', '2026-11-30');
  const knot = lines.find((l) => l.vessel === 'KNOT GLOBAL')!;
  assert.deepEqual((knot as any).fixed, { base: 1000, wht: 30 });
  const seal = lines.find((l) => l.vessel === 'SEALS')!;
  assert.equal((seal as any).fixed, undefined);
  assert.equal(seal.amount, 5200);
});

import fs from 'node:fs';
import vm from 'node:vm';

test('withholding page shows "-" for sheet amount and uses fixed base/withholding', () => {
  const ctx: Record<string, any> = { $: () => ({ value: '1.04' }) };
  vm.runInNewContext(fs.readFileSync(new URL('../public/withholding.js', import.meta.url), 'utf8'), ctx);
  const knot = { category: 'DO', amount: 18300, fixed: { base: 1000, wht: 30 } };
  const seal = { category: 'DO', amount: 5200 };
  assert.equal(ctx.whtSheetText(knot), '-');
  assert.equal(ctx.whtSheet(knot), 0);
  assert.equal(ctx.whtBase(knot), 1000);
  assert.equal(ctx.whtAmount(knot), 30);
  assert.equal(ctx.whtSheetText(seal), '5,200.00');
  assert.equal(ctx.whtBase(seal), 5000);
});

test('HQ: house BL E######TH counts as HQ — not in transport sheet, or sheet lists the master line (ONE)', async () => {
  const { buildDoLines, whtDoVessel } = await import('../src/lib/withholding');
  assert.equal(whtDoVessel('HQ'), 'HQ');
  const missing = buildDoLines([entry('E260970TH(ONEYRICGEH245800)', 9060)], new Map(), '2026-11-01', '2026-11-30');
  assert.equal(missing.unmatched.length, 0);
  assert.equal(missing.lines[0].vessel, 'HQ');
  assert.equal(missing.lines[0].amount, 9060);
  const asOne = buildDoLines([entry('E260970TH(ONEYRICGEH245800)', 9060)], new Map([['E260970TH(ONEYRICGEH245800)', 'ONE']]), '2026-11-01', '2026-11-30');
  assert.equal(asOne.lines[0]?.vessel, 'HQ');
  assert.match(asOne.lines[0].detail, /VESSEL ONE/);
  // BL ทั่วไปของ ONE ยังไม่นับ
  const plain = buildDoLines([entry('ONEYRICGEH245800', 9060)], new Map([['ONEYRICGEH245800', 'ONE']]), '2026-11-01', '2026-11-30');
  assert.equal(plain.lines.length, 0);
});

test('TOKO LINE DO counts (sheet VESSEL TOKO LINE, or BL YHLO-… not yet in the sheet)', async () => {
  const { buildDoLines, whtDoVessel } = await import('../src/lib/withholding');
  assert.equal(whtDoVessel('TOKO LINE'), 'TOKO LINE');
  const inSheet = buildDoLines([entry('YHLO-0290-6001', 1560)], new Map([['YHLO-0290-6001', 'TOKO LINE']]), '2026-11-01', '2026-11-30');
  assert.equal(inSheet.lines[0]?.vessel, 'TOKO LINE');
  assert.equal(inSheet.lines[0].amount, 1560);
  const missing = buildDoLines([entry('YHLO-0120-6975', 1000)], new Map(), '2026-11-01', '2026-11-30');
  assert.equal(missing.lines[0]?.vessel, 'TOKO LINE');
});
