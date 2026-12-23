import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/kola-notices.js';

/**
 * กระดิ่ง / pop-up / เสียง "การเปลี่ยนแพลนจาก ERP KOLA" — ส่วนที่เป็นฟังก์ชันล้วนของ public/kola-notices.js
 * (ไฟล์เดียวกับ ERP-TTN public/js/kola-notices.js) — ผู้ใช้กำหนด 9 ธ.ค. 69: เริ่มจากคำขอยกเลิก แล้วขยายเป็นทุกการเปลี่ยนแพลน
 * (ส่งแพลนใหม่ · แก้ไข · เลื่อนวันลาก · ขอยกเลิก)
 */
type Core = Record<string, (...a: any[]) => any>;
const c = (globalThis as unknown as { KolaNotices: { _core: Core } }).KolaNotices._core;
const NOW = Date.parse('2026-12-09T07:00:00.000Z');   // 14:00 น. เวลาไทย
const it = (action: string, bl: string, over: Record<string, unknown> = {}) => ({
  action, bl, customer: 'ABC', date: '2026-12-10', source: 'MAESOT FREEZONE', boxes: 2, ...over
});
const n = (id: string, over: Record<string, unknown> = {}) => ({
  id, sentAt: '2026-12-09T06:00:00.000Z', receivedAt: '2026-12-09T06:00:05.000Z', by: 'NAMKANG', reason: '', pending: true,
  ackedBy: '', ackedAt: null, items: [it('remove', 'B1')], ...over
});
const ids = (list: { id: string }[]) => list.map((x) => x.id);

test('readState: a browser that never had the bell starts now with nothing seen', () => {
  const fresh = { seen: [], since: '2026-12-09T07:00:00.000Z' };
  assert.deepEqual(c.readState(null, NOW), fresh);
  assert.deepEqual(c.readState('{bad', NOW), fresh);
  assert.deepEqual(c.readState(JSON.stringify({ seen: 'x', since: 'nope' }), NOW), fresh);
  assert.deepEqual(c.readState(JSON.stringify({ seen: ['A', 3, 'B'], since: '2026-12-01T00:00:00.000Z' }), NOW),
    { seen: ['A', 'B'], since: '2026-12-01T00:00:00.000Z' });
});

test('unread and pop-up = every change this person has not seen: still waiting, or arrived after the bell started', () => {
  const st = { seen: ['SEEN'], since: '2026-12-09T05:00:00.000Z' };
  const list = [
    n('OLD-WAIT', { receivedAt: '2026-12-08T01:00:00.000Z' }),                   // มาก่อนเริ่มใช้กระดิ่ง แต่ยังรอรับทราบ
    n('OLD-DONE', { receivedAt: '2026-12-08T01:00:00.000Z', pending: false }),   // มาก่อนและรับทราบแล้ว = ถือว่าอ่านแล้ว
    n('NEW-DONE', { pending: false }),                                           // มาหลังเริ่มใช้ แม้คนอื่นรับทราบแล้ว — คนนี้ยังไม่เห็น
    n('SEEN')
  ];
  assert.deepEqual(ids(c.unreadOf(list, st)), ['OLD-WAIT', 'NEW-DONE']);
  // pop-up ทุกการเปลี่ยนที่คนนี้ยังไม่เห็น — รวมรอบที่คนอื่นกดรับทราบไปก่อนแล้ว (Fleet / ผู้จัดการอีกคนต้องเห็นด้วย)
  assert.deepEqual(ids(c.popupOf(list, st)), ['OLD-WAIT', 'NEW-DONE']);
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

test('clean: what the server sent is used only as plain data, newest first, with the kind of each change', () => {
  const list = c.clean([null, { id: '' }, n('A', { sentAt: '2026-12-08T00:00:00.000Z' }),
    { id: 'B', sentAt: '2026-12-09T00:00:00.000Z', items: 'x', pending: 1, reason: 5 },
    n('C', { sentAt: '2026-12-07T00:00:00.000Z', items: [
      { bl: 'OLD' },                                                     // ไม่มีชนิด = แบบก่อนขยาย (มีแต่คำขอยกเลิก)
      it('move', 'M1', { fromDate: '2026-12-09', prevBl: 'M0', fields: { port: ['C3', 'KERRY'], bad: 'x', eta: [1, null] } }),
      it('drop', 'X1'),                                                  // ชนิดที่ไม่รู้จัก = ทิ้ง
      it('add', '  ')                                                    // ไม่มี BL = ทิ้ง
    ] })]);
  assert.deepEqual(ids(list), ['B', 'A', 'C']);
  assert.equal(list[0].items, null);          // ไม่ได้ส่งรายการมา = เบราว์เซอร์นี้จำไว้แล้ว (fillBodies)
  assert.equal(list[0].pending, true);
  assert.equal(list[0].reason, '5');
  assert.equal(list[0].by, '');
  assert.deepEqual(list[1].items, [{ action: 'remove', bl: 'B1', prevBl: '', customer: 'ABC', date: '2026-12-10', fromDate: '',
    source: 'MAESOT FREEZONE', boxes: 2, test: false, fields: {} }]);
  assert.deepEqual(list[2].items.map((i: { action: string }) => i.action), ['remove', 'move']);
  assert.deepEqual(list[2].items[1], { action: 'move', bl: 'M1', prevBl: 'M0', customer: 'ABC', date: '2026-12-10', fromDate: '2026-12-09',
    source: 'MAESOT FREEZONE', boxes: 2, test: false, fields: { port: ['C3', 'KERRY'], eta: ['1', ''] } });
  assert.deepEqual(c.clean('x'), []);
});

test('fillBodies: rounds this browser already has come without their list; new ones are remembered, gone ones forgotten', () => {
  const cache = { K: { reason: 'เก่า', items: [it('add', 'K1')] }, GONE: { reason: '', items: [it('add', 'G1')] } };
  const { list, cache: next } = c.fillBodies(c.clean([
    { id: 'K', sentAt: '2026-12-09T05:00:00.000Z', pending: false },     // เบราว์เซอร์นี้มีรายการแล้ว
    n('NEW', { items: [it('edit', 'E1')] }),                              // รอบใหม่
    { id: 'LOST', sentAt: '2026-12-09T04:00:00.000Z', pending: true }     // เซิร์ฟเวอร์คิดว่ามี แต่เบราว์เซอร์นี้ไม่มีแล้ว
  ]), cache);
  assert.deepEqual(ids(list), ['NEW', 'K', 'LOST']);
  assert.deepEqual(list[1].items.map((i: { bl: string }) => i.bl), ['K1']);
  assert.equal(list[1].reason, 'เก่า');
  assert.deepEqual(list[2].items, []);
  // เก็บเฉพาะรอบที่ยังอยู่ในรายการ · LOST ไม่อยู่ในที่จำ = รอบหน้าขอรายการใหม่
  assert.deepEqual(Object.keys(next).sort(), ['K', 'NEW']);
  assert.deepEqual(next.NEW.items.map((i: { bl: string }) => i.bl), ['E1']);
});

test('readBodies: what this browser remembered is checked like server data', () => {
  assert.deepEqual(c.readBodies(null), {});
  assert.deepEqual(c.readBodies('{bad'), {});
  assert.deepEqual(c.readBodies('[1]'), {});
  const got = c.readBodies(JSON.stringify({ A: { reason: 'r', items: [it('add', 'A1'), { bl: '' }] }, B: { items: 'x' }, C: null }));
  assert.deepEqual(Object.keys(got), ['A']);
  assert.equal(got.A.reason, 'r');
  assert.deepEqual(got.A.items.map((i: { bl: string }) => i.bl), ['A1']);
});

test('headline says what changed: cancellations first, then date moves, edits, new plans — BLs counted once', () => {
  const four = n('A', { items: [it('remove', 'B1'), it('remove', 'B2'), it('remove', 'B3'), it('remove', 'B4')] });
  assert.equal(c.headline(four), 'ERP KOLA ขอยกเลิก 4 BL');
  const mixed = n('M', { items: [it('add', 'A1'), it('add', 'A2'), it('add', 'a 2', { date: '2026-12-11' }), it('edit', 'E1'), it('remove', 'R1')] });
  assert.equal(c.headline(mixed), 'ERP KOLA ขอยกเลิก 1 BL · แก้ไขแพลน 1 BL · ส่งแพลนใหม่ 2 BL');   // A2 แบ่งลาก 2 วัน = 1 BL
  assert.equal(c.headline(n('X', { items: [it('move', 'M1')] })), 'ERP KOLA เลื่อนวันลาก 1 BL');
  assert.equal(c.headline(n('Y', { items: [] })), 'ERP KOLA เปลี่ยนแพลน');
  assert.equal(c.kindsText([it('add', 'A1'), it('remove', 'R1')]), 'ขอยกเลิก 1 BL · ส่งแพลนใหม่ 1 BL');
  assert.equal(c.topKind(mixed), 'remove');
  assert.equal(c.topKind(n('Z', { items: [it('add', 'A1'), it('move', 'M1')] })), 'move');
  assert.equal(c.topKind(n('Y', { items: [] })), '');
  assert.equal(c.blList(four, 3), 'B1, B2, B3 +1');
  assert.equal(c.blList(n('A'), 3), 'B1');
  assert.equal(c.srcShort('MAESOT FREEZONE'), 'MSFZ');
  assert.equal(c.srcShort('TRANSIT'), 'TRANSIT');
});

test('modalTitle names the change when there is one kind, otherwise "เปลี่ยนแพลน"', () => {
  assert.equal(c.modalTitle([n('A')]), 'ERP KOLA ขอยกเลิกแพลน');
  assert.equal(c.modalTitle([n('A', { items: [it('add', 'A1')] }), n('B', { items: [it('add', 'B1')] })]), 'ERP KOLA ส่งแพลนใหม่');
  assert.equal(c.modalTitle([n('A', { items: [it('edit', 'E1')] })]), 'ERP KOLA แก้ไขแพลน');
  assert.equal(c.modalTitle([n('A', { items: [it('move', 'M1')] })]), 'ERP KOLA เลื่อนวันลาก');
  assert.equal(c.modalTitle([n('A', { items: [it('add', 'A1')] }), n('B')]), 'ERP KOLA เปลี่ยนแพลน');
  assert.equal(c.modalTitle([]), 'ERP KOLA เปลี่ยนแพลน');
});

test('changeText: what KOLA changed in a BL, in words', () => {
  assert.equal(c.changeText(it('edit', 'E1', { prevBl: 'E0', fields: {
    bl: ['E0', 'E1'], port: ['C3', 'KERRY'], containers: ['A, B', 'A, B, C'], quantity: ['2', '3'], eta: ['2026-11-29', '2026-12-01'],
    weightKg: ['12000', '13500'], transportDate: ['2026-12-10', '2026-12-11'], unknownField: ['x', 'y']
  } })), 'เลข BL เดิม E0 · ท่า C3 → KERRY · ตู้ 2 → 3 · ETA 29/11 → 1/12 · น้ำหนัก 12,000 → 13,500');
  assert.equal(c.changeText(it('edit', 'E1', { fields: { containers: ['A, B', 'A,C'], customer: ['', 'XYZ'] } })), 'เปลี่ยนเลขตู้ · ชิปเปอร์ – → XYZ');
  assert.equal(c.changeText(it('edit', 'E1', { fields: { quantity: ['2', '3'], sheetCustomer: ['PIC A', 'PIC B'] } })), 'จำนวนตู้ 2 → 3 · PIC PIC A → PIC B');
  assert.equal(c.changeText(it('move', 'M1', { fromDate: '2026-12-09', fields: { transportDate: ['2026-12-09', '2026-12-10'] } })), '');
  assert.equal(c.changeText(it('add', 'A1', { fields: {} })), '');
});

test('a carry-over says so first in the change text; its undo too', () => {
  const move = (carry: [string, string]) => ({ action: 'move', bl: 'A1', fields: { port: ['C3', 'B1'], carry } });
  assert.equal(c.changeText(move(['', 'ตกค้างครั้งที่ 1 · รถไม่พอ'])), 'ตกค้างครั้งที่ 1 · รถไม่พอ · ท่า C3 → B1');
  assert.equal(c.changeText(move(['ตกค้างครั้งที่ 1 · รถไม่พอ', ''])), 'ยกเลิกตกค้าง · ท่า C3 → B1');
});
