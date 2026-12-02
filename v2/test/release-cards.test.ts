import test from 'node:test';
import assert from 'node:assert/strict';
import { boardToken, carousels, readBoardToken, releaseStatus, statusPatch } from '../src/lib/release-cards';

const base = { cardHandedAt: '', cardHandedBy: '', cardAckAt: '', xrayStatus: 'pending', xrayAt: '', xrayNote: '', releasedAt: '', releasedBy: '', eirHandedAt: '', eirHandedBy: '' };

test('releaseStatus: 6 steps from job_steps', () => {
  assert.equal(releaseStatus(undefined), 0);
  assert.equal(releaseStatus(base), 0);
  assert.equal(releaseStatus({ ...base, cardHandedAt: 't' }), 1);
  assert.equal(releaseStatus({ ...base, cardHandedAt: 't', xrayStatus: 'scanned' }), 2);
  assert.equal(releaseStatus({ ...base, xrayStatus: 'hold' }), 2);
  assert.equal(releaseStatus({ ...base, xrayStatus: 'passed' }), 3);
  assert.equal(releaseStatus({ ...base, xrayStatus: 'passed', releasedAt: 't' }), 4);
  assert.equal(releaseStatus({ ...base, eirHandedAt: 't' }), 5);
});

test('statusPatch: every target lands on that status, forward fills, backward clears', () => {
  for (let from = 0; from <= 5; from++) {
    let s: any = { ...base };
    s = { ...s, ...statusPatch(s, from, 'line:A', 'T0') };
    assert.equal(releaseStatus(s), from, `setup ${from}`);
    for (let to = 0; to <= 5; to++) {
      const next = { ...s, ...statusPatch(s, to, 'line:B', 'T1') };
      assert.equal(releaseStatus(next), to, `${from} → ${to}`);
    }
  }
  const p = statusPatch({ ...base, cardHandedAt: 'old', cardHandedBy: 'x' }, 2, 'line:B', 'T1');
  assert.equal(p.cardHandedAt, undefined, 'keeps the earlier card time');
  assert.equal(p.xrayStatus, 'scanned');
  assert.deepEqual(statusPatch({ ...base, xrayStatus: 'hold' }, 2, 'a', 't'), { cardHandedAt: 't', cardHandedBy: 'a' }, 'hold stays as Fast');
});

test('carousels: ≤ 12 bubbles and ≤ 45KB per message, ≤ 5 messages', () => {
  const small = Array.from({ length: 30 }, (_, i) => ({ type: 'bubble', n: i }));
  const a = carousels(small, 'x') as any[];
  assert.deepEqual(a.map((m) => m.contents.contents.length), [12, 12, 6]);
  assert.match(a[0].altText, /\(1\/3\)/);
  const big = Array.from({ length: 6 }, () => ({ type: 'bubble', pad: 'x'.repeat(20000) }));
  assert.deepEqual((carousels(big, 'y') as any[]).map((m) => m.contents.contents.length), [2, 2, 2]);
  assert.equal((carousels(Array.from({ length: 100 }, () => ({ pad: 'x'.repeat(20000) })), 'z') as any[]).length, 5);
});

test('board link: signed, scoped to date + shipper, expires', () => {
  const now = Date.parse('2026-12-04T03:00:00Z');
  const t = boardToken('2026-12-04', 'BEST', now);
  assert.deepEqual(readBoardToken(t, now), { date: '2026-12-04', username: 'best' });
  assert.equal(readBoardToken(t, now + 4 * 864e5), null, 'expired after 3 days');
  const [p, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ d: '2026-12-04', u: 'folk', e: now + 1e9 })).toString('base64url');
  assert.equal(readBoardToken(`${forged}.${sig}`, now), null);
  assert.equal(readBoardToken(`${p}.x${sig.slice(1)}`, now), null);
  assert.equal(readBoardToken('', now), null);
});
