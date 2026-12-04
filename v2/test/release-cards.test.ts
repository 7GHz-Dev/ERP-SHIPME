import test from 'node:test';
import assert from 'node:assert/strict';
import { boardToken, boxChanges, cardMark, carousels, groupAdvance, notesFrom, readBoardToken, releaseStatus, roundPlan, statusPatch } from '../src/lib/release-cards';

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

test('roundPlan: normal round = only changes · full = every complete BL again (send many times)', () => {
  const job = (key: string, signature: string, complete = true) => ({ key, bl: key, signature, complete, boxes: [], port: '' }) as any;
  const card = (blKey: string, signature: string, state = 'sent', sentAt = 't1') => ({ id: blKey, blKey, bl: blKey, signature, state, sentAt }) as any;
  const jobs = [job('A', 's1'), job('B', 's2'), job('C', 's3', false)];
  const rows = [card('A', 's1'), card('B', 'old'), card('Z', 'sz')];

  const normal = roundPlan(jobs, rows, false);
  assert.deepEqual(normal.added.map((j) => j.key), []);
  assert.deepEqual(normal.changed.map((j) => j.key), ['B']);
  assert.deepEqual(normal.removed.map((r) => r.blKey), ['Z']);
  assert.equal(normal.full, false);

  const full = roundPlan(jobs, rows, true);
  assert.deepEqual(full.added.map((j) => j.key), ['A', 'B'], 'full = every BL with complete driver data, changed or not');
  assert.deepEqual(full.changed, []);
  assert.deepEqual(full.removed.map((r) => r.blKey), ['Z'], 'removed BLs still announced');
  assert.equal(full.full, true);
  assert.equal(full.rounds, 1);

  const same = roundPlan([job('A', 's1')], [card('A', 's1')], false);
  assert.equal(same.added.length + same.changed.length + same.removed.length, 0, 'nothing changed = nothing in a normal round');
  assert.equal(roundPlan([job('A', 's1')], [card('A', 's1')], true).added.length, 1, 'nothing changed + full = resend');
});

test('boxChanges: what changed per container since the last round (shown on the first card)', () => {
  const s = (c: string, d: string, p: string, t = '0811111111') => ({ c, d, p, t });
  assert.deepEqual(boxChanges([s('CAAU8436520', 'สมชาย', '70-1234')], [s('CAAU8436520', 'สมศักดิ์', '70-5678')]),
    ['CAAU8436520 - เปลี่ยน คนขับ,ทะเบียน']);
  assert.deepEqual(boxChanges([s('CAAU8436520', 'A', 'P1')], [s('CAAU8436520', 'A', 'P1', '0899999999')]),
    ['CAAU8436520 - เปลี่ยน เบอร์']);
  assert.deepEqual(boxChanges([s('AAAU1111111', 'A', 'P1'), s('BBBU2222222', 'B', 'P2')], [s('BBBU2222222', 'B', 'P2'), s('CCCU3333333', 'A', 'P1')]),
    ['CCCU3333333 - เปลี่ยน เลขตู้ (เดิม AAAU1111111)'], 'container number swapped, same driver = one line');
  assert.deepEqual(boxChanges([s('AAAU1111111', 'A', 'P1')], [s('AAAU1111111', 'A', 'P1'), s('DDDU4444444', 'D', 'P4')]),
    ['DDDU4444444 - เพิ่มตู้']);
  assert.deepEqual(boxChanges([s('AAAU1111111', 'A', 'P1'), s('EEEU5555555', 'E', 'P5')], [s('AAAU1111111', 'A', 'P1')]),
    ['EEEU5555555 - เอาออก']);
  assert.deepEqual(boxChanges(null, [s('AAAU1111111', 'A', 'P1')]), [], 'no snapshot from older rounds = no detail');
});

test('groupAdvance: BL-set button moves boxes forward only, never back', () => {
  const boxes = [{ id: 'a', status: 0 }, { id: 'b', status: 3 }, { id: 'c', status: 5 }, { id: 'd', status: 2 }];
  assert.deepEqual(groupAdvance(boxes, 3), [{ id: 'a', from: 0 }, { id: 'd', from: 2 }]);
  assert.deepEqual(groupAdvance(boxes, 4), [{ id: 'a', from: 0 }, { id: 'b', from: 3 }, { id: 'd', from: 2 }]);
});

test('notesFrom: notes per container in order, deleted ones dropped', () => {
  const r = (id: string, itemId: string, event: string, meta: object, at: string) => ({ id, itemId, event, metaJson: JSON.stringify(meta), createdAt: at });
  const out = notesFrom([
    r('je_1', 'a', 'RELEASE_NOTE', { text: 'ตู้บุบ รอถ่ายรูป', by: 'ฝน' }, 'T1'),
    r('je_2', 'a', 'RELEASE_NOTE', { text: 'พิมพ์ผิด', by: '' }, 'T2'),
    r('je_3', 'b', 'RELEASE_NOTE', { text: 'คนขับมาช้า', by: 'ต้น' }, 'T3'),
    r('je_4', 'a', 'RELEASE_NOTE_DEL', { ref: 'je_2' }, 'T4')
  ]);
  assert.deepEqual(out, {
    a: [{ id: 'je_1', text: 'ตู้บุบ รอถ่ายรูป', by: 'ฝน', at: 'T1' }],
    b: [{ id: 'je_3', text: 'คนขับมาช้า', by: 'ต้น', at: 'T3' }]
  });
});

test('cardMark: full resend marks only edited BLs as เปลี่ยนแล้ว (+ per-box lines) · never-sent = ใหม่ · same = no mark', () => {
  const box = (c: string, d: string) => ({ item: { containerNo: c, driverName: d, plate: '70-1234', phone: '0812345678' } });
  const job = (key: string, signature: string, boxes: any[]) => ({ key, signature, boxes }) as any;
  const snap = (c: string, d: string) => ({ c, d, p: '70-1234', t: '0812345678' });
  const live = new Map([
    ['A', { signature: 's1', snapshot: JSON.stringify([snap('ECMU4773182', 'สมชาย')]) }],
    ['B', { signature: 's2', snapshot: JSON.stringify([snap('CMAU3699806', 'สมศักดิ์')]) }],
  ]);
  assert.deepEqual(cardMark(job('A', 's1x', [box('ECMU4773182', 'สมหมาย')]), live, 1), { note: '✏️ เปลี่ยนแล้ว', lines: ['ECMU4773182 - เปลี่ยน คนขับ'] });
  assert.deepEqual(cardMark(job('B', 's2', [box('CMAU3699806', 'สมศักดิ์')]), live, 1), { note: '', lines: [] });
  assert.deepEqual(cardMark(job('C', 's3', [box('TGHU1', 'x')]), live, 1), { note: '➕ ใหม่', lines: [] });
  assert.deepEqual(cardMark(job('A', 's1x', []), live, 0), { note: '', lines: [] }, 'first round = no marks');
});
