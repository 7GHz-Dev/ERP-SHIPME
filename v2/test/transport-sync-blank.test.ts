import { test } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

process.env.TRANSPORT_SYNC_TOKEN = 'test-sync-token';
const FILE = 'TRANSIT', SHEET = 'ZZทดสอบแถวว่าง';
const row = (over: object = {}) => ({ transportDate: '2025-07-24', shipping: 'NON', bl: 'ZZBLANK1', containerNo: '', quantity: 0, port: 'ท่า18', customer: 'JMT', ...over });

test('sync ชีต: แถวว่างท้าย BL ที่มีเลขตู้แล้วไม่เข้าระบบ · แถวที่มีข้อมูลเองหรือ BL ที่รอเลขตู้ยังอยู่ครบ', async () => {
  const { db } = await import('@/db');
  const { transportJobs, transportSyncLogs } = await import('@/db/schema');
  const { syncTransportSheet } = await import('@/lib/transport-sync');
  const scope = and(eq(transportJobs.sourceFile, FILE), eq(transportJobs.sourceSheet, SHEET));
  const clean = async () => {
    await db.delete(transportJobs).where(scope);
    await db.delete(transportSyncLogs).where(eq(transportSyncLogs.sourceSheet, SHEET));
  };
  const send = (rows: object[]) => syncTransportSheet({ token: 'test-sync-token', sourceFile: FILE, sourceSheet: SHEET, sourceName: FILE, rows } as any);
  await clean();
  try {
    const rows = [
      row({ containerNo: 'TCKU6709479', inspectorFee: 100 }),
      ...Array.from({ length: 82 }, () => row({ settled: false, doFee: 0, note: '  ' })),
      row({ note: 'รอเลขตู้' }), row({ doFee: 500 }), row({ driver: 'สมชาย' }),       // มีข้อมูลของตัวเอง
      row({ transportDate: '2025-07-25' }),                                            // BL เดิมคนละวัน ยังไม่มีเลขตู้
      row({ bl: 'ZZWAIT' }), row({ bl: 'ZZWAIT' }),                                    // งานรอเลขตู้ 2 ใบ
      row({ bl: 'ZZRORO', containerNo: 'RORO' })
    ];
    const r: any = await send(rows);
    assert.equal(r.ok, true);
    assert.equal(r.received, 90);
    assert.equal(r.saved, 8);
    const saved = await db.select().from(transportJobs).where(scope);
    const count = (bl: string) => saved.filter((x) => x.bl === bl).length;
    assert.deepEqual([count('ZZBLANK1'), count('ZZWAIT'), count('ZZRORO')], [5, 2, 1]);
    // แถวว่างที่ค้างอยู่ในระบบจากรอบก่อนหายไปเองในรอบถัดไป แม้ชีตยังส่งมาเหมือนเดิม
    await db.insert(transportJobs).values(Array.from({ length: 3 }, () => ({ transportDate: '2025-07-24', bl: 'ZZBLANK1', sourceFile: FILE, sourceSheet: SHEET, importedAt: 'x' })));
    await send(rows);
    assert.equal((await db.select().from(transportJobs).where(scope)).length, 8);
  } finally { await clean(); }
});
