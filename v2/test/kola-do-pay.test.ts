import test from 'node:test';
import assert from 'node:assert/strict';
import { chargeColumn, fetchKolaDoPay, toDoPay } from '../src/lib/kola-do-pay';

const t = '2026-12-01T03:00:00Z';

test('KOLA DO payment → columns: DO + late = แลก DO, Demurrage = DEM, Detention, deposit excluded', () => {
  assert.equal(chargeColumn('ค่ามัดจำตู้'), null);
  assert.equal(chargeColumn('ค่าแลก DO ล่าช้า'), 'doFee');
  assert.equal(chargeColumn('ค่า Demurrage'), 'dem');
  assert.equal(chargeColumn('ค่า Detention'), 'detention');
  assert.equal(chargeColumn('ค่าอื่นๆ'), 'otherFee');
  const p = toDoPay({ found: true, jobNo: 'K1', claimedAt: t, doAmount: 18400, charges: [
    { topic: 'ค่าแลก DO ล่าช้า', amount: 500, claimedAt: t }, { topic: 'ค่า Demurrage', amount: 1500, claimedAt: t },
    { topic: 'ค่ามัดจำตู้', amount: 20000, claimedAt: t }, { topic: 'ค่า Detention', amount: 800, claimedAt: '' }
  ] })!;
  assert.deepEqual(p.totals, { doFee: 18900, dem: 1500 });
  assert.deepEqual(p.lines.map((l) => l.label), ['ค่า DO', 'ค่าแลก DO ล่าช้า', 'ค่า Demurrage']);
  assert.equal(toDoPay({ found: true, jobNo: 'K2', claimedAt: null, doAmount: null, charges: [] }), null);
  assert.equal(toDoPay({ found: false }), null);
});

test('fetchKolaDoPay: no key / HTTP error = null (table falls back to stored amounts)', async () => {
  assert.equal(await fetchKolaDoPay(['A1234'], { key: '', url: 'https://k.example/api/x' }), null);
  const bad = (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch;
  assert.equal(await fetchKolaDoPay(['A1234'], { key: 'k', url: 'https://k.example/api/x' }, bad), null);
  let url = '';
  const ok = (async (u: string) => { url = u; return Response.json({ ok: true, items: { KG1AMP0571953B: { found: true, jobNo: 'K', claimedAt: t, doAmount: 100, charges: [] } } }); }) as unknown as typeof fetch;
  const m = await fetchKolaDoPay(['KG1(AMP0571953B)'], { key: 'k', url: 'https://k.example/api/x' }, ok);
  assert.match(url, /^https:\/\/k\.example\/api\/shipme\/do-payment\?bl=KG1%28AMP0571953B%29$/);
  assert.equal(m?.get('KG1AMP0571953B')?.totals.doFee, 100);
});
