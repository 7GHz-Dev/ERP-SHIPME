import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '@/db';
import { inArray } from 'drizzle-orm';
import { settlements, transportJobs, transportRecords, users } from '@/db/schema';
import { SERVICE_EXTRA_RULES } from '@/lib/constants';
import {
  RECORD_EXTRA_COLUMNS, buildServiceData, recordRows, recordSource, serviceInvoiceData, type ServiceRecord
} from '@/lib/service-invoices';

const rec = (over: Partial<ServiceRecord>): ServiceRecord => ({
  transportDate: '2026-12-10', bl: 'BL1', vessel: 'ONE', source: 'MAESOT FREEZONE', note: '',
  containers: ['AAAU1111111'], quantity: 1, prbService: 0,
  inspectorFee: 0, transit: 0, er: 0, knock: 0, tire: 0, falseDecl: 0, ...over
});

test('RECORD_EXTRA_COLUMNS: ชื่อรายการตรงกับ SERVICE_EXTRA_RULES (ชื่อเดียวกับใบแจ้งหนี้เดือนก่อน)', () => {
  const labels = SERVICE_EXTRA_RULES.map((r) => r.label);
  for (const [, label] of RECORD_EXTRA_COLUMNS) assert.ok(labels.includes(label), label);
});

test('recordSource: TRANSIT จากการนำเข้า / ช่องผ่านแดนของใบปิดบัญชี / หมายเหตุ — นอกนั้นแม่สอดฟรีโซน', () => {
  assert.equal(recordSource(rec({})), 'MAESOT FREEZONE');
  assert.equal(recordSource(rec({ inspectorFee: 500 })), 'MAESOT FREEZONE');
  assert.equal(recordSource(rec({ source: 'TRANSIT' })), 'TRANSIT');
  assert.equal(recordSource(rec({ transit: 100, inspectorFee: 100 })), 'TRANSIT');
  assert.equal(recordSource(rec({ note: 'งาน transit' })), 'TRANSIT');
});

test('recordRows + buildServiceData: นับตู้ / RORO / TRANSIT / ค่าบริการเพิ่มเติมจากช่องของตาราง', () => {
  const rows = [
    rec({ bl: 'FZ5', containers: ['A1', 'A2', 'A3', 'A4', 'A5'], quantity: 5, inspectorFee: 2500, tire: 1000, falseDecl: 1500, knock: 500 }),
    rec({ bl: 'FZQ', containers: ['B1'], quantity: 3 }),                       // จำนวนตู้มากกว่าเลขตู้ → นับ 3
    rec({ bl: 'RR1', containers: ['RORO'], quantity: 1, vessel: 'TFS', inspectorFee: 500, prbService: 98.75 }),
    rec({ bl: 'MIX', containers: ['C1', 'RORO'], quantity: 2, inspectorFee: 700 }),
    rec({ bl: 'TR1', containers: ['D1'], transit: 100, inspectorFee: 100, er: 100 }),
    rec({ bl: 'TR2', containers: ['E1'], source: 'TRANSIT', inspectorFee: 100, note: 'NO CAR // ค่าน๊อคประตูออกจากท่า 100' }),
    rec({ bl: 'NT1', containers: ['F1'], note: 'สำแดงเท็จ 2000 // ยางเกิน', tire: 700 })
  ];
  const { sources, extras } = buildServiceData(rows.flatMap(recordRows));

  const fz = sources.find((s) => s.file === 'MAESOT FREEZONE')!;
  const tr = sources.find((s) => s.file === 'TRANSIT')!;
  assert.deepEqual(sources.map((s) => s.file), ['MAESOT FREEZONE', 'TRANSIT']);
  assert.equal(fz.containers, 5 + 3 + 1 + 1);   // FZ5 + FZQ + MIX (ตู้ปกติ) + NT1
  assert.equal(fz.roro, 2);                     // RR1 + MIX (RORO)
  assert.deepEqual(fz.rows.map((r) => [r.bl, r.containers, r.roro]),
    [['FZ5', 5, false], ['FZQ', 3, false], ['RR1', 1, true], ['MIX', 1, false], ['MIX', 1, true], ['NT1', 1, false]]);
  // TR2 = NO CAR → ไม่นับตู้ คิดค่านายตรวจข้ามสะพานแทน
  assert.equal(tr.containers, 1);
  assert.equal(tr.roro, 0);

  const got = extras.map((x) => [x.bl, x.label, x.amount, x.source]);
  assert.deepEqual(got, [
    ['FZ5', 'ยางเกิน', 1000, 'MAESOT FREEZONE'],
    ['FZ5', 'สำแดงเท็จ', 1500, 'MAESOT FREEZONE'],
    ['FZ5', 'ค่าน๊อคประตูออกจากท่า', 500, 'MAESOT FREEZONE'],
    ['RR1', 'ค่าบริการนายตรวจ (RORO)', 500, 'MAESOT FREEZONE'],
    ['RR1', 'ค่าบริการ พรบ.', 98.75, 'MAESOT FREEZONE'],
    ['MIX', 'ค่าบริการนายตรวจ (RORO)', 700, 'MAESOT FREEZONE'],
    ['TR1', 'ค่าแลก ER', 100, 'TRANSIT'],
    ['TR2', 'ค่าบริการนายตรวจ (ข้ามสะพาน)', 100, 'TRANSIT'],
    ['TR2', 'ค่าน๊อคประตูออกจากท่า', 100, 'TRANSIT'],
    // ยางเกิน มีช่องยอดแล้ว (700) ไม่อ่านจากหมายเหตุซ้ำ · สำแดงเท็จ ไม่มีช่องยอด → ใช้ยอดในหมายเหตุ
    ['NT1', 'ยางเกิน', 700, 'MAESOT FREEZONE'],
    ['NT1', 'สำแดงเท็จ', 2000, 'MAESOT FREEZONE']
  ]);
});

// ---------- ต่อฐานข้อมูล: ช่วงคร่อมเดือน พ.ย. (ชีต) → ธ.ค. (ตารางระบบ) ----------
const AT = '2026-12-14T00:00:00Z';
const MY_BLS = ['SVCNOV1', 'SVCDECSHEET', 'SVCDEC1', 'SVCDECRORO', 'SVCDECTR', 'SVCDECHIDDEN'];
const recRow = (id: string, date: string, bl: string, containers: string[], extra: Partial<typeof transportRecords.$inferInsert> = {}) => ({
  id, transportDate: date, bl, blKey: bl, containersJson: JSON.stringify(containers), quantity: containers.length,
  tableSavedAt: AT, createdBy: 't', createdAt: AT, updatedBy: 't', updatedAt: AT, ...extra
} as typeof transportRecords.$inferInsert);

before(async () => {
  await db.insert(users).values({ username: 'zz-svc-test', passwordHash: 'x', name: 'svc test', role: 'employee-shipping', createdAt: AT, updatedAt: AT } as any)
    .onConflictDoNothing();
  await db.delete(settlements).where(inArray(settlements.id, ['SVCS1']));
  await db.insert(settlements).values({
    id: 'SVCS1', createdAt: AT, updatedAt: AT, username: 'zz-svc-test', name: 'svc test', inspectDate: '2026-12-02',
    claimTotal: 0, totalExpense: 0, balance: 0, detail: '',
    rowsJson: JSON.stringify([
      { bl: 'SVCDEC1', costs: { extra_service: 1000 }, specials: [{ label: 'ค่าน็อคตู้', amount: 200 }, { label: 'ยางเกิน', amount: 1000 }] },
      { bl: 'SVCDECRORO', costs: { extra_service: 5000 } },
      { bl: 'SVCDECTR', costs: { extra_service_transit: 100 }, specials: [{ label: 'ค่า X-Ray ตู้', amount: 1560 }] }
    ])
  } as any);
  await db.delete(transportJobs).where(inArray(transportJobs.bl, MY_BLS));
  await db.insert(transportJobs).values([
    { transportDate: '2026-11-30', bl: 'SVCNOV1', containerNo: 'NOVU0000001', sourceFile: 'MAESOT FREEZONE', note: 'ค่าแลก ER', otherFee: 100, importedAt: AT },
    // ชีตเดือน ธ.ค. ที่ยังค้าง — ต้องไม่นับ (ใช้ตารางระบบแทน)
    { transportDate: '2026-12-02', bl: 'SVCDECSHEET', containerNo: 'SHTU0000001', sourceFile: 'MAESOT FREEZONE', importedAt: AT }
  ] as any);
  await db.delete(transportRecords).where(inArray(transportRecords.id, ['SVCR1', 'SVCR2', 'SVCR3', 'SVCR4']));
  await db.insert(transportRecords).values([
    recRow('SVCR1', '2026-12-02', 'SVCDEC1', ['DECU0000001', 'DECU0000002']),
    recRow('SVCR2', '2026-12-02', 'SVCDECRORO', ['RORO'], { vessel: 'SEALS', prbService: 98.75 }),
    recRow('SVCR3', '2026-12-02', 'SVCDECTR', ['TRNU0000001']),
    recRow('SVCR4', '2026-12-02', 'SVCDECHIDDEN', ['HIDU0000001'], { tableSavedAt: '' })   // ยังไม่บันทึกตารางขนส่ง
  ]);
});

test('serviceInvoiceData: พ.ย. จากชีต · ธ.ค. จากตารางขนส่งของระบบ (RORO / TRANSIT / ค่าบริการเพิ่มเติม)', async () => {
  const res: any = await serviceInvoiceData({ from: '2026-11-30', to: '2026-12-02' } as any);
  assert.equal(res.ok, true);
  const mine = (list: any[]) => list.filter((r) => MY_BLS.includes(r.bl));
  const fz = res.sources.find((s: any) => s.file === 'MAESOT FREEZONE');
  const tr = res.sources.find((s: any) => s.file === 'TRANSIT');
  assert.deepEqual(mine(fz.rows).map((r: any) => [r.bl, r.containers, r.roro]),
    [['SVCNOV1', 1, false], ['SVCDEC1', 2, false], ['SVCDECRORO', 1, true]]);
  assert.deepEqual(mine(tr.rows).map((r: any) => [r.bl, r.containers, r.roro]), [['SVCDECTR', 1, false]]);
  assert.deepEqual(mine(res.extras).map((x: any) => [x.bl, x.label, x.amount]), [
    ['SVCNOV1', 'ค่าแลก ER', 100],
    ['SVCDEC1', 'ยางเกิน', 1000],
    ['SVCDEC1', 'ค่าน๊อคประตูออกจากท่า', 200],
    ['SVCDECRORO', 'ค่าบริการนายตรวจ (RORO)', 5000],
    ['SVCDECRORO', 'ค่าบริการ พรบ.', 98.75]
  ]);
});
