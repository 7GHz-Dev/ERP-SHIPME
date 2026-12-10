import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '@/db';
import { transportDocs, transportRecords } from '@/db/schema';
import { eofficeFiles, eofficeQuery } from '@/lib/eoffice-files';

const doc = (id: string, bl: string, fileName: string, at: string, extra: Partial<typeof transportDocs.$inferInsert> = {}) => ({
  id, bl, blKey: bl.toUpperCase().replace(/[^A-Z0-9]/g, ''), kind: 'EOFFICE', fileName,
  storageKey: `kola-docs/x/${id}.pdf`, size: 1000, current: true, uploadedAt: at, ...extra
});

before(async () => {
  await db.delete(transportDocs);
  await db.insert(transportDocs).values([
    doc('EO1', 'ONEY TYO 1111', 'ONEYTYO1111.pdf', '2026-12-09T01:00:00Z'),
    doc('EO2', 'MEDU-2222', 'e-office 2222.pdf', '2026-12-09T03:00:00Z'),
    doc('EO3', 'MEDU-2222', 'old.pdf', '2026-12-08T03:00:00Z', { current: false }),
    doc('EO4', 'COSU3333', '9988776655.pdf', '2026-12-09T02:00:00Z'),
    doc('DC1', 'COSU3333', 'COSU3333.pdf', '2026-12-09T04:00:00Z', { kind: 'DECL' })
  ]);
  await db.delete(transportRecords);
  await db.insert(transportRecords).values([
    { id: 'TR1', transportDate: '2026-12-10', customer: 'ACME', bl: 'MEDU-2222', blKey: 'MEDU-2222', createdAt: '2026-12-09T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z' } as any,
    { id: 'TR2', transportDate: '2026-12-12', customer: 'ACME2', bl: 'MEDU-2222', blKey: 'MEDU-2222', createdAt: '2026-12-09T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z' } as any
  ]);
});

test('eofficeQuery strips to A-Z0-9 (no LIKE wildcards)', () => {
  assert.equal(eofficeQuery(' oney-tyo %_1 '), 'ONEYTYO1');
  assert.equal(eofficeQuery(''), '');
});

test('lists current E-Office files only, newest first, with transport info', async () => {
  const res: any = await eofficeFiles({});
  assert.equal(res.ok, true);
  assert.deepEqual(res.rows.map((r: any) => r.id), ['EO2', 'EO4', 'EO1']);
  const r2 = res.rows[0];
  assert.equal(r2.transportDate, '2026-12-12');
  assert.equal(r2.customer, 'ACME2');
  assert.equal(res.more, false);
});

test('search by BL ignores spaces/dashes; also matches file name', async () => {
  const a: any = await eofficeFiles({ q: 'oneytyo 1111' });
  assert.deepEqual(a.rows.map((r: any) => r.id), ['EO1']);
  const b: any = await eofficeFiles({ q: 'MEDU2222' });
  assert.deepEqual(b.rows.map((r: any) => r.id), ['EO2']);
  const c: any = await eofficeFiles({ q: '998877' });   // ชื่อไฟล์เป็นเลข ไม่ตรง BL
  assert.deepEqual(c.rows.map((r: any) => r.id), ['EO4']);
  const d: any = await eofficeFiles({ q: 'NOPE' });
  assert.equal(d.rows.length, 0);
});
