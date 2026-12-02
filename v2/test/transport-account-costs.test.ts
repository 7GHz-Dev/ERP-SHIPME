import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNT_COST_COLUMNS, ACCOUNT_COST_ROLES, hideAccountCosts } from '../src/lib/transport-table';

test('account-only cost columns: zeroed for other departments, DO kept, note reduced to *', () => {
  const row: Record<string, any> = { bl: 'AMP1', doFee: 7103.54, note: 'สำแดงเท็จ 2000 // ค่าพรบ 401.25*',
    kola: { jobNo: 'K1', claimedAt: null, cols: ['doFee', 'dem', 'detention'], lines: [
      { col: 'doFee', label: 'ค่า DO', amount: 7103.54 }, { col: 'dem', label: 'ค่า Demurrage', amount: 3000 },
      { col: 'detention', label: 'ค่า Detention', amount: 800 }] } };
  for (const k of ACCOUNT_COST_COLUMNS) row[k] = 123;
  const out = hideAccountCosts(row);
  for (const k of ACCOUNT_COST_COLUMNS) assert.equal(out[k], 0, k);
  assert.equal(out.doFee, 7103.54);
  assert.equal(out.note, '*');
  assert.deepEqual(out.kola.cols, ['doFee']);
  assert.deepEqual(out.kola.lines.map((l: any) => l.col), ['doFee']);
  assert.equal(row.dem, 123, 'input not mutated');
  assert.equal(hideAccountCosts({ kola: { cols: ['dem'], lines: [{ col: 'dem', amount: 1 }] } }).kola, null);
});

test('who sees costs: admin + accounting only', () => {
  assert.deepEqual(ACCOUNT_COST_ROLES, ['admin', 'manager-account', 'employee-account']);
  assert.equal(ACCOUNT_COST_COLUMNS.length, 18);
});
