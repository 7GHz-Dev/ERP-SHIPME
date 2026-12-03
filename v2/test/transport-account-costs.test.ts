import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNT_COST_COLUMNS, ACCOUNT_COST_ROLES, hideAccountCosts, kolaRow } from '../src/lib/transport-table';

test('account-only cost columns: zeroed for other departments (DO amount too — shown as status), note reduced to *', () => {
  const row: Record<string, any> = { bl: 'AMP1', doFee: 7103.54, note: 'สำแดงเท็จ 2000 // ค่าพรบ 401.25*',
    kola: { jobNo: 'K1', claimedAt: null, cols: ['doFee', 'dem', 'detention'], lines: [
      { col: 'doFee', label: 'ค่า DO', amount: 7103.54 }, { col: 'dem', label: 'ค่า Demurrage', amount: 3000 },
      { col: 'detention', label: 'ค่า Detention', amount: 800 }] } };
  for (const k of ACCOUNT_COST_COLUMNS) row[k] = 123;
  const out = hideAccountCosts(row);
  for (const k of ACCOUNT_COST_COLUMNS) assert.equal(out[k], 0, k);
  assert.equal(out.doFee, 0);
  assert.equal(out.note, '*');
  assert.equal(out.kola, null);
  assert.equal(row.dem, 123, 'input not mutated');
  assert.equal(row.doFee, 7103.54, 'input not mutated');
});

test('who sees costs: admin + accounting only', () => {
  assert.deepEqual(ACCOUNT_COST_ROLES, ['admin', 'manager-account', 'employee-account']);
  assert.equal(ACCOUNT_COST_COLUMNS.length, 18);
});

test('kolaRow: ERP-KOLA sees the transport table like the accounting view (all costs, note as *, invoice, settled)', () => {
  const r = { id: 7, eta: '2026-12-01', transportDate: '2026-12-02', customer: 'FAISAL', vessel: 'CMA', bl: 'AMP0567290', containerNo: 'A\nB', quantity: 2,
    doFee: 1200, dem: 500, extraMovement: 0, storage: 300, liftOn: 0, liftOff: 0, orderForm: 0, overtime: 0, sealFee: 0, prb: 0, prbService: 0,
    inspectorFee: 400, er: 0, knock: 0, tire: 0, falseDecl: 0, detention: 0, repairFee: 0, otherFee: 50, note: 'ส่ง * แล้ว **', port: 'C3',
    importPort: 'SIAM', shipping: 'S01', invoiceNo: 'V6912001', settled: true };
  const out = kolaRow(r, { do: 'yes', eoffice: true, declMark: false });
  assert.equal(out.id, '7');
  assert.equal(out.costs.doFee, 1200);
  assert.equal(out.costs.dem, 500);
  assert.equal(out.costs.inspectorFee, 400);
  assert.equal(out.costs.otherFee, 50);
  assert.equal(Object.keys(out.costs).length, ACCOUNT_COST_COLUMNS.length + 1, 'doFee + every account cost column');
  assert.equal(out.note, '***', 'note shows only the * marks, same as the accounting view');
  assert.equal(out.invoiceNo, 'V6912001');
  assert.equal(out.settled, true);
  assert.deepEqual(out.docs, { do: 'yes', eoffice: true, decl: false });
});
