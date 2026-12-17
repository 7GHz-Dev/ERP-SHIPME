import test from 'node:test';
import assert from 'node:assert/strict';
import { inArray } from 'drizzle-orm';
import { db } from '../src/db';
import { transportDocFlags, transportDocs } from '../src/db/schema';
import { docStatusFor } from '../src/lib/doc-status';
import { blMatchKeys, docKey } from '../src/lib/transport-docs-rules';

// แพลนงาน: BL KG…(JJ…) ต้องเห็นไฟล์ E-Office ที่ KOLA ส่งมาด้วยเลขในวงเล็บ (ผู้ใช้แจ้ง 17 ธ.ค. 69)
const PLAN = 'KG9992026-11111(ZZDOCINNER17)';
const AT = '2026-12-17T00:00:00Z';
const doc = (id: string, bl: string, kind: string, at = AT) =>
  ({ id, bl, blKey: docKey(bl), kind, fileName: `${bl}.pdf`, storageKey: `kola-docs/x/${id}.pdf`, size: 1, current: true, uploadedAt: at });

test('blMatchKeys: full key first, then the BL inside brackets', () => {
  assert.deepEqual(blMatchKeys(PLAN), ['KG999202611111ZZDOCINNER17', 'ZZDOCINNER17']);
  assert.deepEqual(blMatchKeys('ONEY TYO 1'), ['ONEYTYO1']);
  assert.deepEqual(blMatchKeys('(ABC)'), ['ABC']);
  assert.deepEqual(blMatchKeys(''), []);
});

test('docStatusFor: E-Office file named by the inner BL counts for the plan BL; full-BL file wins', async () => {
  const ids = ['DSI1', 'DSI2', 'DSI3'];
  await db.delete(transportDocs).where(inArray(transportDocs.id, ids));
  await db.delete(transportDocFlags).where(inArray(transportDocFlags.blKey, ['ZZDOCINNER17', 'KG999202611111ZZDOCINNER17', 'ZZDOCFULL18', 'KG999202622222ZZDOCFULL18']));
  await db.insert(transportDocs).values([
    doc('DSI1', 'ZZDOCINNER17', 'EOFFICE'),
    doc('DSI2', 'ZZDOCFULL18', 'EOFFICE'),
    doc('DSI3', 'KG9992026-22222(ZZDOCFULL18)', 'EOFFICE')
  ]);
  await db.insert(transportDocFlags).values({ blKey: 'ZZDOCINNER17', bl: 'ZZDOCINNER17', decl: true, updatedBy: 'fern', updatedAt: AT });
  try {
    const res = await docStatusFor([PLAN, 'KG9992026-22222(ZZDOCFULL18)', 'NOFILE999']);
    const a = res[docKey(PLAN)];
    assert.equal(a.eoffice?.id, 'DSI1');
    assert.equal(a.declMark?.by, 'fern', 'tick stored under the inner BL counts too');
    assert.equal(res['KG999202622222ZZDOCFULL18'].eoffice?.id, 'DSI3', 'file sent with the full BL comes first');
    assert.equal(res['NOFILE999'].eoffice, null);
    assert.deepEqual(Object.keys(res).sort(), ['KG999202611111ZZDOCINNER17', 'KG999202622222ZZDOCFULL18', 'NOFILE999'], 'keyed by the full BL only');
  } finally {
    await db.delete(transportDocs).where(inArray(transportDocs.id, ids));
    await db.delete(transportDocFlags).where(inArray(transportDocFlags.blKey, ['ZZDOCINNER17']));
  }
});
