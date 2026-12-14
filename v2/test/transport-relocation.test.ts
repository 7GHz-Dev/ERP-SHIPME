import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '@/db';
import { eq, inArray } from 'drizzle-orm';
import { invoices, settlements, transportRecords, users } from '@/db/schema';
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
  const tr = (id: string, date: string, bl: string) => ({ id, transportDate: date, bl, blKey: bl.toUpperCase().replace(/\s+/g, ''),
    containersJson: '["RLCU0000001"]', quantity: 1, tableSavedAt: AT, createdBy: 't', createdAt: AT, updatedBy: 't', updatedAt: AT } as any);
  await db.delete(transportRecords).where(inArray(transportRecords.id, ['RLC1', 'RLC2', 'RLC3']));
  await db.insert(transportRecords).values([
    tr('RLC1', '2027-08-05', 'RELOC1'),
    tr('RLC2', '2027-08-09', 'KG9-75147-1(RLC0571960)'),   // มีใบ V ที่มี RELOCATION (แบบ V20261263)
    tr('RLC3', '2027-08-20', 'KG9-75147-1(RLC0571960)')    // BL เดียวกันอีกวัน — ใบอ้างใบปิดบัญชีวันที่ 9 ไม่ใช่แถวนี้
  ]);
  await db.insert(users).values({ username: 'zz-reloc-test', passwordHash: 'x', name: 'reloc', role: 'employee-shipping', createdAt: AT, updatedAt: AT } as any)
    .onConflictDoNothing();
  await db.delete(settlements).where(inArray(settlements.id, ['RLS1']));
  await db.insert(settlements).values({ id: 'RLS1', createdAt: AT, updatedAt: AT, username: 'zz-reloc-test', name: 'reloc', inspectDate: '2027-08-09',
    claimTotal: 0, totalExpense: 0, balance: 0, detail: '', rowsJson: '[]' } as any);
  await db.delete(invoices).where(inArray(invoices.number, ['V20270899', 'V20270898']));
  await db.insert(invoices).values([
    { number: 'V20270899', kind: 'V', period: '202708', seq: 99, issueDate: '2027-08-14', bl: 'KG9-75147-1(RLC0571960)', settlementId: 'RLS1', createdBy: 'zz-reloc-test', createdAt: AT, updatedAt: AT,
      itemsJson: JSON.stringify([{ label: 'ADV - ค่า LIFT ON', amount: 1000 }, { label: 'ADV - ค่าRELOCATION', amount: 1020 }]) },
    // ใบที่ยกเลิกแล้วไม่นับ
    { number: 'V20270898', kind: 'V', period: '202708', seq: 98, issueDate: '2027-08-14', bl: 'KG9-75147-1(RLC0571960)', settlementId: 'RLS1', createdBy: 'zz-reloc-test', createdAt: AT, updatedAt: AT,
      status: 'cancelled', itemsJson: JSON.stringify([{ label: 'ADV - ค่า RELOCATION', amount: 510 }]) }
  ] as any);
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

test('RELOCATION ในตารางขนส่ง = ยอดจากใบแจ้งหนี้ ADV (ใบ V × 1.04) ของงานวันนั้น · ใบยกเลิกไม่นับ', async () => {
  const rows: any[] = await systemRows(inArray(transportRecords.id, ['RLC2', 'RLC3']));
  const byId = new Map(rows.map((r) => [r.id, r.relocation]));
  assert.equal(byId.get('RLC2'), 1060.8);   // 1,020 × 1.04
  assert.equal(byId.get('RLC3'), 0);
});
