import test from 'node:test';
import assert from 'node:assert/strict';
import { settleExtras } from '../src/lib/settlement-transport';

test('settleExtras: overtime + seal per BL — sums rows of the same BL (case / spaces ignored), ignores other costs and bad numbers', () => {
  const m = settleExtras([
    { bl: 'AMP0571774', costs: { overtime: 300, seal: 150, lift_on: 1040 } },
    { bl: ' amp0571774 ', costs: { seal: '150' } },
    { bl: 'KG1042026-75147-2(AMP0571960A1)', costs: { overtime: -5, seal: 'x' } },
    { bl: '', costs: { overtime: 99 } },
    { bl: 'NOCOSTS' }
  ]);
  assert.deepEqual(m.get('AMP0571774'), { bl: 'AMP0571774', overtime: 300, seal: 300 });
  assert.deepEqual(m.get('KG1042026-75147-2(AMP0571960A1)'), { bl: 'KG1042026-75147-2(AMP0571960A1)', overtime: 0, seal: 0 });
  assert.deepEqual(m.get('NOCOSTS'), { bl: 'NOCOSTS', overtime: 0, seal: 0 });
  assert.equal(m.size, 3, 'row without BL is skipped');
});
