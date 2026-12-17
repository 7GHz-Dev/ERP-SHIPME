import test from 'node:test';
import assert from 'node:assert/strict';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../src/db';
import { jobPlanItems, jobPlans, releaseCards, transportDocFlags, transportRecords } from '../src/db/schema';
import { renameBl } from '../src/lib/kola-transport';

// กรณีจริง 17 ธ.ค. 69: BL พิมพ์ผิดใน Transport Request (AY6Y17) — ไฟล์ E-Office มาเป็น A6YA17 จึงจับคู่ไม่ได้
const BAD = 'KG9992026-76591(JJZZTESTNAY6Y17)', GOOD = 'KG9992026-76591(JJZZTESTNA6YA17)';
const DATE = '2026-12-27', AT = '2026-12-16T00:00:00Z';
const alnum = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');

test('renameBl: transport row, plan item, release card and the customs-declaration tick all follow the new BL', async () => {
  await db.delete(transportRecords).where(inArray(transportRecords.id, ['RN1']));
  await db.delete(jobPlanItems).where(inArray(jobPlanItems.id, ['RNP1']));
  await db.delete(releaseCards).where(inArray(releaseCards.id, ['RNC1']));
  await db.delete(transportDocFlags).where(inArray(transportDocFlags.blKey, [alnum(BAD), alnum(GOOD)]));
  await db.insert(jobPlans).values({ inspectDate: DATE, createdAt: AT, updatedAt: AT } as any).onConflictDoNothing();
  await db.insert(transportRecords).values({ id: 'RN1', transportDate: DATE, bl: BAD, blKey: BAD, customer: 'KASHIF', createdAt: AT, updatedAt: AT } as any);
  await db.insert(jobPlanItems).values({ id: 'RNP1', inspectDate: DATE, bl: BAD, port: 'B5', createdAt: AT, updatedAt: AT } as any);
  await db.insert(releaseCards).values({ id: 'RNC1', inspectDate: DATE, username: 'folk', blKey: alnum(BAD), bl: BAD, sentAt: AT, state: 'sent' });
  await db.insert(transportDocFlags).values({ blKey: alnum(BAD), bl: BAD, decl: true, updatedBy: 'fern', updatedAt: AT });
  try {
    const res: any = await renameBl(BAD, GOOD, 'test');
    assert.equal(res.ok, true);
    assert.deepEqual([res.records, res.planItems, res.cards, res.flags], [1, 1, 1, 1]);

    const [rec] = await db.select().from(transportRecords).where(eq(transportRecords.id, 'RN1'));
    assert.equal(rec.bl, GOOD); assert.equal(rec.blKey, GOOD);
    const [item] = await db.select().from(jobPlanItems).where(eq(jobPlanItems.id, 'RNP1'));
    assert.equal(item.bl, GOOD);
    const [card] = await db.select().from(releaseCards).where(eq(releaseCards.id, 'RNC1'));
    assert.equal(card.blKey, alnum(GOOD));
    const flags = await db.select().from(transportDocFlags).where(inArray(transportDocFlags.blKey, [alnum(BAD), alnum(GOOD)]));
    assert.deepEqual(flags.map((f) => [f.blKey, f.bl, f.decl, f.updatedBy]), [[alnum(GOOD), GOOD, true, 'fern']], 'tick moves, old key gone');
  } finally {
    await db.delete(transportRecords).where(inArray(transportRecords.id, ['RN1']));
    await db.delete(jobPlanItems).where(inArray(jobPlanItems.id, ['RNP1']));
    await db.delete(releaseCards).where(inArray(releaseCards.id, ['RNC1']));
    await db.delete(transportDocFlags).where(inArray(transportDocFlags.blKey, [alnum(BAD), alnum(GOOD)]));
  }
});

test('renameBl: new BL already ticked = keep one row, ticked if either was', async () => {
  const A = 'ZZRENAME-A1', B = 'ZZRENAME-B1';
  await db.delete(transportDocFlags).where(inArray(transportDocFlags.blKey, [alnum(A), alnum(B)]));
  await db.insert(transportDocFlags).values([
    { blKey: alnum(A), bl: A, decl: true, updatedBy: 'x', updatedAt: AT },
    { blKey: alnum(B), bl: B, decl: false, updatedBy: 'y', updatedAt: AT }
  ]);
  try {
    await renameBl(A, B, 'test');
    const flags = await db.select().from(transportDocFlags).where(inArray(transportDocFlags.blKey, [alnum(A), alnum(B)]));
    assert.deepEqual(flags.map((f) => [f.blKey, f.decl]), [[alnum(B), true]]);
  } finally {
    await db.delete(transportDocFlags).where(inArray(transportDocFlags.blKey, [alnum(A), alnum(B)]));
  }
});
