import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '@/db';
import { inArray } from 'drizzle-orm';
import { settlements, users } from '@/db/schema';
import { LABEL_XRAY, tableInvoiceItems, xraySpecial } from '@/lib/invoice-transport';
import { buildItems, invoiceSources } from '@/lib/invoices';

test('xraySpecial: รวมค่าพิเศษที่ชื่อมี X-Ray (ทุกแบบที่เคยพิมพ์) ไม่นับรายการอื่น', () => {
  assert.equal(xraySpecial([
    { specials: [{ label: 'ค่า X-Ray ตู้', amount: 1560 }, { label: 'ค่าน็อคตู้', amount: 200 }] },
    { specials: [{ label: 'ค่า x-ray', amount: '1560' }, { label: 'XRAY', amount: 0 }] },
    { specials: [{ label: 'ค่า Xray', amount: -5 }] },
    { costs: { lift_on: 1040 } }
  ]), 3120);
  assert.equal(xraySpecial([]), 0);
});

test('tableInvoiceItems (งานตั้งแต่ ธ.ค. 69): มีค่า X-Ray ในใบปิดบัญชี → ใบ V มีบรรทัด ADV - ค่า X-Ray 1,500', () => {
  const { V } = tableInvoiceItems(null, null, { lift_on: 1040, xray: 1560 });
  const x = V.find((i) => i.label === LABEL_XRAY)!;
  assert.deepEqual([x.amount, x.selected, x.src], [1500, true, 'settlement']);
  assert.equal(tableInvoiceItems(null, null, { lift_on: 1040 }).V.some((i) => i.label === LABEL_XRAY), false);
});

// ---------- ต่อฐานข้อมูล ----------
const AT = '2026-12-14T00:00:00Z';
const settle = (id: string, date: string, rows: any[]) => ({
  id, createdAt: AT, updatedAt: AT, username: 'zz-xray-test', name: 'xray test', inspectDate: date,
  claimTotal: 0, totalExpense: 0, balance: 0, detail: '', rowsJson: JSON.stringify(rows)
} as any);

before(async () => {
  await db.insert(users).values({ username: 'zz-xray-test', passwordHash: 'x', name: 'xray test', role: 'employee-shipping', createdAt: AT, updatedAt: AT } as any)
    .onConflictDoNothing();
  await db.delete(settlements).where(inArray(settlements.id, ['XRS1', 'XRS2']));
  await db.insert(settlements).values([
    // ก่อน ธ.ค. 69 (ทางเดิม) และหลัง (ตารางขนส่ง) — ช่วงวันที่ที่เทสต์อื่นไม่ใช้
    settle('XRS1', '2026-07-03', [{ bl: 'XRAYOLD1', source: 'TRANSIT', costs: { lift_on: 1040 }, specials: [{ label: 'ค่า X-Ray ตู้', amount: 1560 }] }]),
    settle('XRS2', '2027-07-03', [{ bl: 'XRAYNEW1', source: 'TRANSIT', costs: { lift_on: 1040 }, specials: [{ label: 'ค่า X-Ray ตู้', amount: 1560 }] }])
  ]);
});

test('buildItems: ใบ V ใส่ ADV - ค่า X-Ray ให้เอง · ใบ NV ไม่ใส่', async () => {
  const v: any = await buildItems('V', 'XRS1', 'XRAYOLD1');
  assert.deepEqual(v.items.map((i: any) => [i.no, i.label, i.amount]), [[1, 'ADV - ค่า LIFT ON', 1000], [2, LABEL_XRAY, 1500]]);
  const nv: any = await buildItems('NV', 'XRS1', 'XRAYOLD1');
  assert.equal(nv.items.some((i: any) => i.label === LABEL_XRAY), false);
});

test('invoiceSources: หน้าออกใบติ๊ก ADV - ค่า X-Ray ไว้ให้ ทั้งงานก่อนและหลัง ธ.ค. 69', async () => {
  for (const [date, bl] of [['2026-07-03', 'XRAYOLD1'], ['2027-07-03', 'XRAYNEW1']]) {
    const res: any = await invoiceSources({ from: date, to: date } as any);
    const row = res.rows.find((r: any) => r.bl === bl);
    assert.ok(row, bl);
    const x = row.invoiceItems.V.find((i: any) => i.label === LABEL_XRAY);
    assert.deepEqual([x.amount, x.selected], [1500, true], bl);
    assert.equal(row.invoiceItems.NV.some((i: any) => i.label === LABEL_XRAY), false);
  }
});
