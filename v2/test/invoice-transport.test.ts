import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceTableValues, pickRecord, tableInvoiceItems, writeColumn } from '../src/lib/invoice-transport';
import { toDoPay } from '../src/lib/kola-do-pay';

const rec = (over: Record<string, unknown> = {}) => ({
  id: 'TR1', transportDate: '2026-12-02', eta: '', source: 'MAESOT FREEZONE', customer: '', vessel: '', vesselName: '',
  bl: 'AMP1', blKey: 'AMP1', containersJson: '[]', quantity: 1, port: '', username: '',
  doFee: 0, dem: 0, extraMovement: 0, storage: 0, liftOn: 0, liftOff: 0, overtime: 0, sealFee: 0, prb: 0, prbService: 0,
  detention: 0, repairFee: 0, orderForm: 0, note: '', docSentDate: '', importedFrom: 'kola',
  createdBy: '', createdAt: '', updatedBy: '', updatedAt: '', ...over
}) as any;
const t = '2026-12-01T03:00:00Z';

test('writeColumn: DO / DEM / Detention / repair never written; others mapped', () => {
  for (const l of ['ADV - ค่าแลก DO', 'ADV - ค่าแลก DO (VAT)', 'ADV - ค่าแลก DO ล่าช้า', 'ADV - ค่า DEM', 'ADV - DEM',
    'ADV - ค่า DEMURRAGE IMPORT CHARGE', 'ADV - ค่า DETENTION', 'ADV - ค่าซ่อมตู้', 'ADV - ค่า RELOCATION', 'ADV - ค่า X-RAY']) {
    assert.equal(writeColumn(l), null, l);
  }
  assert.equal(writeColumn('ADV - ค่า LIFT ON'), 'liftOn');
  assert.equal(writeColumn('ADV - ค่า LIFT ON คลังสินค้าอันตราย.'), 'liftOn');
  assert.equal(writeColumn('ADV - ค่า LIFT OFF'), 'liftOff');
  assert.equal(writeColumn('ADV - ค่า EXTRA MOVEMENT'), 'extraMovement');
  assert.equal(writeColumn('ADV - ค่า STORAGE'), 'storage');
  assert.equal(writeColumn('ADV - ค่า ORDER FORM'), 'orderForm');
  assert.equal(writeColumn('ADV - ค่าพรบ.'), 'prb');
  assert.equal(writeColumn('ADV - ค่าล่วงเวลา เดือน ต.ค.69'), 'overtime');
  assert.equal(writeColumn('ADV - ค่าตะกั่ว เดือน ต.ค.69'), 'sealFee');
});

test('invoiceTableValues: V ×1.04 (พรบ ×1.07), NV as is, absent core columns = 0', () => {
  const v = invoiceTableValues([
    { kind: 'V', items: [{ label: 'ADV - ค่า LIFT ON', amount: 1000 }, { label: 'ADV - ค่า LIFT ON คลังสินค้าอันตราย', amount: 500 },
      { label: 'ADV - ค่า EXTRA MOVEMENT', amount: 510 }, { label: 'ADV - ค่าพรบ.', amount: 375 }, { label: 'ADV - ค่าแลก DO (VAT)', amount: 999 }] },
    { kind: 'NV', items: [{ label: 'ADV - ค่าแลก DO', amount: 7103.54 }, { label: 'ADV - ค่า DEM', amount: 3000 }, { label: 'ADV - ค่า ORDER FORM', amount: 200 }] }
  ]);
  assert.deepEqual(v, { liftOn: 1560, liftOff: 0, extraMovement: 530.4, storage: 0, orderForm: 200, prb: 401.25 });
});

test('tableInvoiceItems: table first, settlement when table empty, KOLA for DO/late/DEM/Detention', () => {
  const kola = toDoPay({ found: true, jobNo: 'K1', claimedAt: t, doAmount: 7103.54, charges: [
    { topic: 'ค่าแลก DO ล่าช้า', amount: 2500, claimedAt: t }, { topic: 'ค่า Demurrage', amount: 3000, claimedAt: t },
    { topic: 'ค่า Detention', amount: 800, claimedAt: t }, { topic: 'ค่ามัดจำตู้', amount: 9000, claimedAt: t }] });
  const r = rec({ storage: 1820, prb: 401.25, repairFee: 1500, doFee: 1 });
  const { V, NV } = tableInvoiceItems(r, kola, { lift_on: 1040, storage: 9999, lift_off: 1537.12, order_form: 200 });
  const get = (list: any[], label: string) => list.find((i) => i.label === label);
  assert.deepEqual(get(V, 'ADV - ค่า LIFT ON'), { label: 'ADV - ค่า LIFT ON', code: 'Lo', selected: true, amount: 1000, src: 'settlement' });
  assert.equal(get(V, 'ADV - ค่า STORAGE').amount, 1750);
  assert.equal(get(V, 'ADV - ค่า STORAGE').src, 'table');
  assert.equal(get(V, 'ADV - ค่าพรบ.').amount, 375);
  assert.equal(get(V, 'ADV - ค่า LIFT OFF').amount, 1478);
  assert.equal(get(V, 'ADV - ค่า EXTRA MOVEMENT').selected, false);
  assert.equal(get(NV, 'ADV - ค่าแลก DO').amount, 7103.54);
  assert.equal(get(NV, 'ADV - ค่าแลก DO').src, 'kola');
  assert.equal(get(NV, 'ADV - ค่าแลก DO ล่าช้า').amount, 2500);
  assert.equal(get(NV, 'ADV - ค่า DEM').amount, 3000);
  assert.equal(get(NV, 'ADV - ค่า DETENTION').amount, 800);
  assert.equal(get(NV, 'ADV - ค่าซ่อมตู้').amount, 1500);
  assert.equal(get(NV, 'ADV - ค่า ORDER FORM').amount, 200);
  assert.ok(!NV.some((i) => /มัดจำ/.test(i.label)));
});

test('tableInvoiceItems: KOLA unreachable → stored DO, no record → settlement only', () => {
  const a = tableInvoiceItems(rec({ doFee: 5000, dem: 100 }), null, { do_fee: 1 });
  assert.equal(a.NV[0].amount, 5000);
  assert.equal(a.NV.find((i) => i.label === 'ADV - ค่า DEM')!.src, 'table');
  const b = tableInvoiceItems(null, null, { lift_on: 1040, do_fee: 7000 });
  assert.equal(b.V.find((i) => i.label === 'ADV - ค่า LIFT ON')!.amount, 1000);
  assert.equal(b.NV[0].amount, 7000);
  assert.equal(b.NV.length, 2);
});

test('pickRecord: same date first, else nearest within 30 days', () => {
  const recs = [rec({ id: 'a', transportDate: '2026-12-02' }), rec({ id: 'b', transportDate: '2026-12-10' }), rec({ id: 'c', blKey: 'X', transportDate: '2026-12-05' })];
  assert.equal(pickRecord(recs, 'AMP1', '2026-12-10')!.id, 'b');
  assert.equal(pickRecord(recs, 'AMP1', '2026-12-04')!.id, 'a');
  assert.equal(pickRecord(recs, 'AMP1', '2027-02-01'), null);
});
