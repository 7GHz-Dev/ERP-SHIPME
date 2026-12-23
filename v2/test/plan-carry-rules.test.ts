import test from 'node:test';
import assert from 'node:assert/strict';
import { blockedBy, carryLine, carryOf, checkCarry } from '../src/lib/plan-carry-rules';

const A = { fromDate: '2026-12-23', toDate: '2026-12-24', reason: 'ตรวจปล่อยไม่สำเร็จ' };
const B = { fromDate: '2026-12-24', toDate: '2026-12-26', reason: 'เอกสารไม่พร้อม' };

test('carryOf: label state after the event keeps every old day pointing at its next day', () => {
  assert.deepEqual(carryOf([]), { count: 0, first: '', from: '', reason: '', log: [] });
  assert.deepEqual(carryOf([A, B]), {
    count: 2, first: '2026-12-23', from: '2026-12-24', reason: 'เอกสารไม่พร้อม',
    log: [{ from: '2026-12-23', to: '2026-12-24', reason: 'ตรวจปล่อยไม่สำเร็จ' }, { from: '2026-12-24', to: '2026-12-26', reason: 'เอกสารไม่พร้อม' }]
  });
});

test('carryLine: the label on the new day', () => {
  assert.equal(carryLine(carryOf([A])), 'ตกค้างจาก 23/12 · ตรวจปล่อยไม่สำเร็จ');
  assert.equal(carryLine(carryOf([A, B])), 'ตกค้างครั้งที่ 2 · ตั้งแต่ 23/12 · เอกสารไม่พร้อม');
  assert.equal(carryLine(carryOf([])), '');
});

test('checkCarry: new date after the old one, not in the past, reason required', () => {
  const ok = { date: '2026-12-23', toDate: '2026-12-24', bl: 'AMP1', reason: 'x' };
  assert.equal(checkCarry(ok, '2026-12-23'), '');
  assert.equal(checkCarry({ ...ok, date: '2026-12-32' }, '2026-12-23'), 'bad_date');
  assert.equal(checkCarry({ ...ok, bl: ' ' }, '2026-12-23'), 'bl_required');
  assert.equal(checkCarry({ ...ok, reason: '' }, '2026-12-23'), 'reason_required');
  assert.equal(checkCarry({ ...ok, toDate: '2026-12-23' }, '2026-12-23'), 'carry_after');
  assert.equal(checkCarry(ok, '2026-12-25'), 'carry_past');
});

test('blockedBy: a KOLA round still waiting for this BL blocks the button (old or new number)', () => {
  const rounds = [JSON.stringify([{ action: 'edit', bl: 'AMP 1' }]), JSON.stringify([{ action: 'edit', bl: 'NEW2', prevBl: 'OLD2' }]), 'broken'];
  assert.equal(blockedBy(rounds, 'amp1'), true);
  assert.equal(blockedBy(rounds, 'OLD2'), true);
  assert.equal(blockedBy(rounds, 'AMP3'), false);
});
