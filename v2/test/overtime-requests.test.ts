import test from 'node:test';
import assert from 'node:assert/strict';
import { OT_SLIPS_PER_SET, OT_SLIP_PRICE, otGroup, otSort } from '../src/lib/overtime-requests';

/** เวรขอล่วงเวลา (ไม่รวมปิดบัญชี) — กลุ่มในรูป + ราคา 1 ชุด */

test('one set is 2 slips at 200 baht', () => {
  assert.equal(OT_SLIPS_PER_SET * OT_SLIP_PRICE, 400);
});

test('otGroup names the plan source the way the picture shows it', () => {
  assert.equal(otGroup('MAESOT FREEZONE'), 'แม่สอดฟรีโซน');
  assert.equal(otGroup('TRANSIT'), 'ผ่านแดน');
  assert.equal(otGroup('DRIVER FILE'), 'อื่น ๆ');
});

test('otSort puts Mae Sot free zone first, then transit, keeping order inside a group', () => {
  const it = (bl: string, source: string) => ({ bl, source, group: otGroup(source), slips: 2, amount: 400 });
  const out = otSort([it('T1', 'TRANSIT'), it('F1', 'MAESOT FREEZONE'), it('X1', ''), it('F2', 'MAESOT FREEZONE')]);
  assert.deepEqual(out.map((x) => x.bl), ['F1', 'F2', 'T1', 'X1']);
});
