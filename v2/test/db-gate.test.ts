import { test } from 'node:test';
import assert from 'node:assert/strict';
import { db, gateClient } from '@/db';
import { sql } from 'drizzle-orm';

/** client ปลอม — นับว่ามีคิวรีค้างอยู่พร้อมกันกี่ตัว (แทน connection ของ postgres-js) */
function fakeClient() {
  const seen = { now: 0, peak: 0, calls: [] as string[] };
  const job = (q: string, out: unknown) => {
    seen.calls.push(q);
    seen.now++; seen.peak = Math.max(seen.peak, seen.now);
    return new Promise((resolve) => setTimeout(() => { seen.now--; resolve(out); }, 5));
  };
  const client = {
    options: { parsers: {} },
    // เหมือน postgres-js: คิวรีเริ่มตอน await หรือ .values() ไม่ใช่ตอนสร้าง
    unsafe: (q: string) => ({
      then: (ok: any, fail: any) => job(q, [{ q }]).then(ok, fail),
      values: () => job(`${q}:values`, [[q]])
    }),
    begin: async (fn: (tx: unknown) => Promise<unknown>) => { seen.now++; seen.peak = Math.max(seen.peak, seen.now); try { return await fn('tx'); } finally { seen.now--; } }
  };
  return { client, seen };
}

test('gateClient: never more queries in flight than connections (no pipelining on a busy connection)', async () => {
  const { client, seen } = fakeClient();
  const gated = gateClient(client, 4);
  const rows = await Promise.all(Array.from({ length: 10 }, (_, i) => gated.unsafe(`q${i}`) as any));
  assert.equal(seen.peak, 4);
  assert.deepEqual(rows[7], [{ q: 'q7' }]);
  const vals = await Promise.all(Array.from({ length: 6 }, (_, i) => (gated.unsafe(`v${i}`) as any).values()));
  assert.equal(seen.peak, 4);
  assert.deepEqual(vals[5], [['v5']]);
  assert.ok(seen.calls.includes('v5:values'), 'values() runs the values query, not the plain one');
  assert.equal(seen.calls.filter((c) => c === 'v5').length, 0);
});

test('gateClient: a transaction holds a slot until it ends; errors release the slot', async () => {
  const { client, seen } = fakeClient();
  const gated = gateClient(client, 2);
  let inside = 0;
  const tx = gated.begin(async () => { inside++; await new Promise((r) => setTimeout(r, 20)); return 'done'; });
  const qs = Promise.all([0, 1, 2].map((i) => gated.unsafe(`q${i}`) as any));
  assert.equal(await tx, 'done');
  await qs;
  assert.equal(inside, 1);
  assert.equal(seen.peak, 2);
  const bad = gateClient({ unsafe: (_q: string) => Promise.reject(new Error('boom')) }, 1);
  await assert.rejects(bad.unsafe('x') as any, /boom/);
  await assert.rejects(bad.unsafe('y') as any, /boom/, 'slot came back after the failure');
});

test('db: many parallel queries and a transaction work through the gate', async () => {
  const rows = await Promise.all(Array.from({ length: 12 }, (_, i) => db.execute(sql`select ${i}::int as n`)));
  assert.deepEqual(rows.map((r: any) => r[0].n), Array.from({ length: 12 }, (_, i) => i));
  const n = await db.transaction(async (tx) => {
    const [a] = await Promise.all([tx.execute(sql`select 1::int as n`), db.execute(sql`select 2::int as n`)]);
    return (a as any)[0].n;
  });
  assert.equal(n, 1);
});
