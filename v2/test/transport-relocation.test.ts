import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '@/db';
import { eq, inArray } from 'drizzle-orm';
import { transportRecords } from '@/db/schema';
import { LABEL_RELOCATION, invoiceTableValues, tableInvoiceItems, writeColumn } from '@/lib/invoice-transport';
import { hasCosts } from '@/lib/transport-clean';
import { ACCOUNT_COST_COLUMNS, hideAccountCosts } from '@/lib/transport-table';
import { systemRows, updateTransportRecord } from '@/lib/transport-records';

test('RELOCATION ↔ ใบ ADV: หัวข้อในใบ (ทุกแบบที่เคยพิมพ์) → คอลัมน์ relocation · V ×1.04 · ไม่มีในใบ = ไม่แตะ', () => {
  for (const l of ['ADV - ค่า RELOCATION', 'ADV - ค่า - RELOCATION', 'ADV - ค่า Relocation']) assert.equal(writeColumn(l), 'relocation', l);
  assert.equal(invoiceTableValues([{ kind: 'V', items: [{ label: 'ADV - ค่า - RELOCATION', amount: 510 }] }]).relocation, 530.4);
  assert.equal('relocation' in invoiceTableValues([{ kind: 'V', items: [{ label: 'ADV - ค่า LIFT ON', amount: 1000 }] }]), false);
});

test('tableInvoiceItems: RELOCATION ในตาราง 530.40 → ใบ V บรรทัด ADV - ค่า RELOCATION 510 (ติ๊กไว้)', () => {
  const { V } = tableInvoiceItems({ relocation: 530.4 } as any, null, {});
  assert.deepEqual(V.find((i) => i.label === LABEL_RELOCATION), { label: LABEL_RELOCATION, code: 'Rl', selected: true, amount: 510, src: 'table' });
  assert.equal(tableInvoiceItems({ relocation: 0 } as any, null, {}).V.some((i) => i.label === LABEL_RELOCATION), false);
});

test('RELOCATION = ค่าใช้จ่ายฝ่ายบัญชี (แผนกอื่นเห็น 0) · นับเป็นแถวที่กรอกค่าใช้จ่ายแล้ว', () => {
  assert.ok((ACCOUNT_COST_COLUMNS as readonly string[]).includes('relocation'));
  assert.equal(hideAccountCosts({ relocation: 530.4 }).relocation, 0);
  const zero = { doFee: 0, dem: 0, extraMovement: 0, storage: 0, liftOn: 0, liftOff: 0, overtime: 0, sealFee: 0, prb: 0,
    prbService: 0, detention: 0, repairFee: 0, note: '', docSentDate: '' };
  assert.equal(hasCosts(zero), false);
  assert.equal(hasCosts({ ...zero, relocation: 100 }), true);
});

const AT = '2026-12-14T00:00:00Z';
before(async () => {
  await db.delete(transportRecords).where(inArray(transportRecords.id, ['RLC1']));
  await db.insert(transportRecords).values({ id: 'RLC1', transportDate: '2027-08-05', bl: 'RELOC1', blKey: 'RELOC1',
    containersJson: '["RLCU0000001"]', quantity: 1, tableSavedAt: AT, createdBy: 't', createdAt: AT, updatedBy: 't', updatedAt: AT } as any);
});

test('ADMIN แก้ช่อง RELOCATION ในตารางขนส่งได้ แล้วแถวในตารางแสดงยอด', async () => {
  const res: any = await updateTransportRecord({ id: 'RLC1', field: 'relocation', value: '530.40' } as any, { username: 'admin' });
  assert.equal(res.ok, true, JSON.stringify(res));
  const [saved] = await db.select({ relocation: transportRecords.relocation }).from(transportRecords).where(eq(transportRecords.id, 'RLC1'));
  assert.equal(saved.relocation, 530.4);
  const [row] = await systemRows(eq(transportRecords.id, 'RLC1'));
  assert.equal((row as any).relocation, 530.4);
  const bad: any = await updateTransportRecord({ id: 'RLC1', field: 'relocation', value: 'abc' } as any, { username: 'admin' });
  assert.equal(bad.error, 'bad_number');
});
