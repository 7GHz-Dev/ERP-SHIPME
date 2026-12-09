import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/kola-notices.js';

/**
 * กระดิ่ง / pop-up / เสียง "ERP KOLA ขอยกเลิกแพลน" — ส่วนที่เป็นฟังก์ชันล้วนของ public/kola-notices.js
 * (ไฟล์เดียวกับ ERP-TTN public/js/kola-notices.js) — ผู้ใช้กำหนด 9 ธ.ค. 69
 */
type Core = Record<string, (...a: any[]) => any>;
const c = (globalThis as unknown as { KolaNotices: { _core: Core } }).KolaNotices._core;
const NOW = Date.parse('2026-12-09T07:00:00.000Z');   // 14:00 น. เวลาไทย
const n = (id: string, over: Record<string, unknown> = {}) => ({
  id, sentAt: '2026-12-09T06:00:00.000Z', receivedAt: '2026-12-09T06:00:05.000Z', by: 'NAMKANG', reason: '', pending: true,
  ackedBy: '', ackedAt: null, items: [{ bl: 'B1', customer: 'ABC', date: '2026-12-10', source: 'MAESOT FREEZONE', boxes: 2 }], ...over
});

test('readState: a browser that never had the bell starts now with nothing seen', () => {
  const fresh = { seen: [], since: '2026-12-09T07:00:00.000Z' };
  assert.deepEqual(c.readState(null, NOW), fresh);
  assert.deepEqual(c.readState('{bad', NOW), fresh);
  assert.deepEqual(c.readState(JSON.stringify({ seen: 'x', since: 'nope' }), NOW), fresh);
  assert.deepEqual(c.readState(JSON.stringify({ seen: ['A', 3, 'B'], since: '2026-12-01T00:00:00.000Z' }), NOW),
    { seen: ['A', 'B'], since: '2026-12-01T00:00:00.000Z' });
});

test('unread = not seen yet, and still waiting or arrived after the bell started', () => {
  const st = { seen: ['SEEN'], since: '2026-12-09T05:00:00.000Z' };
  const list = [
    n('OLD-WAIT', { receivedAt: '2026-12-08T01:00:00.000Z' }),                   // มาก่อนเริ่มใช้กระดิ่ง แต่ยังรอรับทราบ
    n('OLD-DONE', { receivedAt: '2026-12-08T01:00:00.000Z', pending: false }),   // มาก่อนและรับทราบแล้ว = ถือว่าอ่านแล้ว
    n('NEW-DONE', { pending: false }),                                           // มาหลังเริ่มใช้ แม้คนอื่นรับทราบแล้ว
    n('SEEN')
  ];
  assert.deepEqual(c.unreadOf(list, st).map((x: { id: string }) => x.id), ['OLD-WAIT', 'NEW-DONE']);
  // pop-up = ยังรอรับทราบในระบบ และคนนี้ยังไม่เคยเห็น
  assert.deepEqual(c.popupOf(list, st).map((x: { id: string }) => x.id), ['OLD-WAIT']);
});

test('markSeen puts new ids first, no duplicates, keeps the latest 300, leaves the old state alone', () => {
  const st = { seen: ['A', 'B'], since: 'S' };
  assert.deepEqual(c.markSeen(st, ['C', 'A']), { seen: ['C', 'A', 'B'], since: 'S' });
  assert.deepEqual(st.seen, ['A', 'B']);
  const many = c.markSeen({ seen: Array.from({ length: 300 }, (_, i) => `X${i}`), since: 'S' }, ['NEW']);
  assert.equal(many.seen.length, 300);
  assert.equal(many.seen[0], 'NEW');
  assert.equal(many.seen.includes('X299'), false);
});

test('ringOf: ring once per notice across tabs, for pop-up notices only', () => {
  assert.deepEqual(c.ringOf([n('A'), n('B')], ['A']), ['B']);
  assert.deepEqual(c.ringOf([n('A')], ['A']), []);
  assert.deepEqual(c.ringOf([], []), []);
});

test('badge and tab title count like Facebook', () => {
  assert.equal(c.badgeText(0), '');
  assert.equal(c.badgeText(3), '3');
  assert.equal(c.badgeText(10), '9+');
  assert.equal(c.titleWith('แดชบอร์ดผู้ดูแล', 2), '(2) แดชบอร์ดผู้ดูแล');
  assert.equal(c.titleWith('แดชบอร์ดผู้ดูแล', 0), 'แดชบอร์ดผู้ดูแล');
});

test('relTime / whenText in Thai, Bangkok time', () => {
  const ago = (ms: number) => new Date(NOW - ms).toISOString();
  assert.equal(c.relTime(ago(30e3), NOW), 'เมื่อสักครู่');
  assert.equal(c.relTime(ago(-60e3), NOW), 'เมื่อสักครู่');          // นาฬิกาเครื่องช้ากว่าเซิร์ฟเวอร์
  assert.equal(c.relTime(ago(5 * 60e3), NOW), '5 นาทีที่แล้ว');
  assert.equal(c.relTime(ago(3 * 3600e3), NOW), '3 ชั่วโมงที่แล้ว');
  assert.equal(c.relTime(ago(2 * 86400e3), NOW), '2 วันที่แล้ว');
  assert.equal(c.relTime('2026-11-29T07:05:00.000Z', NOW), '29/11 14:05');
  assert.equal(c.relTime('nope', NOW), '');
  assert.equal(c.whenText('2026-12-09T17:05:00.000Z'), '10/12 00:05');
  assert.equal(c.dm('2026-12-10'), '10/12');
  assert.equal(c.dm(''), '–');
});

test('clean: what the server sent is used only as plain data, newest first', () => {
  const list = c.clean([null, { id: '' }, n('A', { sentAt: '2026-12-08T00:00:00.000Z' }),
    { id: 'B', sentAt: '2026-12-09T00:00:00.000Z', items: 'x', pending: 1, reason: 5 }]);
  assert.deepEqual(list.map((x: { id: string }) => x.id), ['B', 'A']);
  assert.deepEqual(list[0].items, []);
  assert.equal(list[0].pending, true);
  assert.equal(list[0].reason, '5');
  assert.equal(list[0].by, '');
  assert.deepEqual(list[1].items, [{ bl: 'B1', customer: 'ABC', date: '2026-12-10', source: 'MAESOT FREEZONE', boxes: 2, test: false }]);
  assert.deepEqual(c.clean('x'), []);
});

test('headline, BL list and source', () => {
  const four = n('A', { items: [{ bl: 'B1' }, { bl: 'B2' }, { bl: 'B3' }, { bl: 'B4' }] });
  assert.equal(c.headline(four), 'ERP KOLA ขอยกเลิก 4 BL');
  assert.equal(c.blList(four, 3), 'B1, B2, B3 +1');
  assert.equal(c.blList(n('A'), 3), 'B1');
  assert.equal(c.srcShort('MAESOT FREEZONE'), 'MSFZ');
  assert.equal(c.srcShort('TRANSIT'), 'TRANSIT');
});
