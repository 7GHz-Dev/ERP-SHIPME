import test from 'node:test';
import assert from 'node:assert/strict';
import { cancelOnly, cleanOps, emptyResult, kolaPokeUrl, moveReason, noticesOf, removeKey, summaryOf } from '../src/lib/kola-round-rules';

/** รอบการส่งแพลนลากตู้จาก ERP-KOLA ที่รอรับทราบ — ตัวตรวจรายการของรอบ + สรุปผลที่ส่งกลับ KOLA */

const row = { transportDate: '2026-12-08', eta: '2026-11-29', customer: 'AE TRADING', quantity: 2, bl: 'AMP0000001',
  containers: 'CMAU5662684,CMAU6409264', vessel: 'CNC', vesselName: 'CNC SATURN', port: 'C3' };
const op = (over: Record<string, unknown> = {}) => ({
  action: 'add', bl: 'AMP0000001', source: 'MAESOT FREEZONE', transportDate: '2026-12-08', fromDate: '', fields: {},
  customer: 'AE TRADING', boxes: 2, row, ...over
});

test('cleanOps keeps the four actions and the row KOLA sent', () => {
  const ops = cleanOps([op(), op({ action: 'edit', fields: { port: ['C3', 'KERRY'] } }),
    op({ action: 'move', fromDate: '2026-12-07' }), op({ action: 'remove', row: undefined })]);
  assert.deepEqual(ops.map((o) => o.action), ['add', 'edit', 'move', 'remove']);
  assert.deepEqual(ops[0].row, row);
  assert.deepEqual(ops[1].fields, { port: ['C3', 'KERRY'] });
  assert.equal(ops[2].fromDate, '2026-12-07');
  assert.equal(ops[3].row, undefined);
});

test('cleanOps drops what cannot be applied', () => {
  assert.deepEqual(cleanOps('x'), []);
  assert.deepEqual(cleanOps([op({ action: 'drop' }), op({ bl: '  ' }), op({ transportDate: '2026-02-30' }),
    op({ action: 'move', fromDate: '' }), op({ action: 'edit', row: null })]), []);
});

test('cleanOps takes the op date and BL for the row, not what the row claims', () => {
  const [o] = cleanOps([op({ row: { ...row, bl: 'OTHER', transportDate: '2026-12-31' } })]);
  assert.equal(o.row?.bl, 'AMP0000001');
  assert.equal(o.row?.transportDate, '2026-12-08');
});

test('cleanOps keeps prevBl only when the BL really changed', () => {
  assert.equal(cleanOps([op({ action: 'edit', bl: 'AMP0000001A1', prevBl: 'AMP0000001' })])[0].prevBl, 'AMP0000001');
  assert.equal(cleanOps([op({ action: 'edit', prevBl: ' amp0000001 ' })])[0].prevBl, undefined);
});

test('removeKey ignores case and spaces in the BL', () => {
  assert.equal(removeKey(' amp 0000001 ', '2026-12-08'), 'AMP0000001|2026-12-08');
});

test('summaryOf says what was done, kept and failed', () => {
  assert.equal(summaryOf(emptyResult()), 'ไม่มีอะไรต้องปรับ');
  assert.equal(summaryOf({ ...emptyResult(), saved: 3, moved: 1, removed: 2, renamed: 1 }), 'เพิ่ม/แก้ 3 · ย้ายวัน 1 · ลด 2 · เปลี่ยนเลข BL 1');
  assert.equal(summaryOf({ ...emptyResult(), removed: 1, missing: ['A'], kept: ['B', 'C'], errors: ['D: วันที่ไม่ถูกต้อง'] }),
    'ลด 1 · ไม่พบแถวที่จะลด 1 · คงไว้เพราะกรอกค่าใช้จ่ายแล้ว 2 (B, C) · ทำไม่ได้ 1 (D: วันที่ไม่ถูกต้อง)');
});

test('kolaPokeUrl points at the KOLA plan hub on the same site as the other KOLA calls', () => {
  assert.equal(kolaPokeUrl({}), 'https://erp-kola.vercel.app/api/tr/poke');
  assert.equal(kolaPokeUrl({ KOLA_SPECIALS_URL: 'https://kola.example.com/api/shipme/special-charges' }), 'https://kola.example.com/api/tr/poke');
  assert.equal(kolaPokeUrl({ KOLA_SPECIALS_URL: 'not a url' }), 'https://erp-kola.vercel.app/api/tr/poke');
  assert.equal(kolaPokeUrl({ KOLA_SPECIALS_URL: '  ' }), 'https://erp-kola.vercel.app/api/tr/poke');
  assert.equal(kolaPokeUrl({ KOLA_SPECIALS_URL: 'ftp://kola.example.com/x' }), 'https://erp-kola.vercel.app/api/tr/poke');
});

test('cleanOps keeps the Request Cancellation reason on remove only', () => {
  const [rm, add] = cleanOps([op({ action: 'remove', row: undefined, reason: '  ลูกค้า\n  เลื่อนเรือ  ' }), op({ reason: 'ไม่ใช่การยกเลิก' })]);
  assert.equal(rm.reason, 'ลูกค้า เลื่อนเรือ');
  assert.equal(add.reason, undefined);
  assert.equal(cleanOps([op({ action: 'remove', row: undefined, reason: 'ก'.repeat(300) })])[0].reason?.length, 200);
  assert.equal('reason' in cleanOps([op({ action: 'remove', row: undefined, reason: '   ' })])[0], false);
});

/** หัวของแถว kola_plan_rounds แบบที่ drizzle คืนมา (ไม่มี opsJson — รายการดึงแยกเฉพาะรอบที่เบราว์เซอร์ยังไม่มี) */
const dbHead = (over: Record<string, unknown> = {}) => ({
  id: 'TRB-NEW', sentAt: '2026-12-09T03:00:00.000Z', sentBy: 'NAMKANG', receivedAt: '2026-12-09T03:00:05.000Z',
  status: 'pending', ackedAt: null as string | null, ackedBy: '', ...over
});
const item = (over: Record<string, unknown> = {}) => ({
  action: 'add', bl: 'AMP0000001', prevBl: '', customer: 'AE TRADING', date: '2026-12-08', fromDate: '', source: 'MAESOT FREEZONE',
  boxes: 2, fields: {}, ...over
});

test('noticesOf: every change KOLA sent (new · edit · move · cancel), newest first; rounds the browser already has come as heads only', () => {
  const list = noticesOf([
    dbHead({ id: 'TRB-KNOWN', sentAt: '2026-12-09T02:00:00.000Z' }),
    dbHead({ id: 'TRB-OLD', sentAt: '2026-12-08T01:00:00.000Z', receivedAt: '2026-12-08T01:00:02.000Z', status: 'acked',
      ackedAt: '2026-12-08T02:00:00.000Z', ackedBy: 'สมชาย' }),
    dbHead(),
    dbHead({ id: 'TRB-BAD' }),
    dbHead({ id: 'TRB-NOTHING' })
  ], new Map([
    ['TRB-OLD', JSON.stringify([op({ action: 'remove', row: undefined, bl: 'B1', boxes: 2 })])],
    ['TRB-NEW', JSON.stringify([op(), op({ action: 'edit', bl: 'AMP0000002', prevBl: 'AMP0000009', fields: { port: ['C3', 'KERRY'] } }),
      op({ action: 'move', fromDate: '2026-12-07' }),
      op({ action: 'remove', row: undefined, bl: 'B2', customer: 'XYZ CO.', boxes: 1, reason: 'ลูกค้ายกเลิก' })])],
    ['TRB-BAD', 'not json'],
    ['TRB-NOTHING', JSON.stringify([op({ action: 'drop' })])]
  ]));
  assert.deepEqual(list.map((n) => n.id), ['TRB-NEW', 'TRB-KNOWN', 'TRB-OLD']);
  assert.deepEqual(list[0], {
    id: 'TRB-NEW', sentAt: '2026-12-09T03:00:00.000Z', receivedAt: '2026-12-09T03:00:05.000Z', by: 'NAMKANG',
    pending: true, ackedBy: '', ackedAt: null, reason: 'ลูกค้ายกเลิก',
    items: [
      item(),
      item({ action: 'edit', bl: 'AMP0000002', prevBl: 'AMP0000009', fields: { port: ['C3', 'KERRY'] } }),
      item({ action: 'move', fromDate: '2026-12-07' }),
      item({ action: 'remove', bl: 'B2', customer: 'XYZ CO.', boxes: 1 })
    ]
  });
  // เบราว์เซอร์นั้นมีรายการของรอบนี้แล้ว = ส่งแค่สถานะ
  assert.deepEqual(list[1], { id: 'TRB-KNOWN', sentAt: '2026-12-09T02:00:00.000Z', receivedAt: '2026-12-09T03:00:05.000Z', by: 'NAMKANG',
    pending: true, ackedBy: '', ackedAt: null });
  assert.equal(list[2].pending, false);
  assert.equal(list[2].ackedBy, 'สมชาย');
  assert.equal(list[2].ackedAt, '2026-12-08T02:00:00.000Z');
  assert.equal(list[2].reason, '');
});

test('cancelOnly: pages left open from the first bell (cancellations only) keep getting only cancellations', () => {
  const list = noticesOf([dbHead({ id: 'ADD' }), dbHead({ id: 'MIX', sentAt: '2026-12-09T01:00:00.000Z' })], new Map([
    ['ADD', JSON.stringify([op()])],
    ['MIX', JSON.stringify([op(), op({ action: 'remove', row: undefined, bl: 'B2', reason: 'เลื่อนเรือ' })])]
  ]));
  const old = cancelOnly(list);
  assert.deepEqual(old.map((n) => [n.id, n.reason, n.items?.map((i) => `${i.action} ${i.bl}`)]), [['MIX', 'เลื่อนเรือ', ['remove B2']]]);
});

test('summaryOf reports plan rows added and removed on acknowledge', () => {
  assert.equal(summaryOf({ ...emptyResult(), saved: 2, removed: 1, planAdded: 3, planRemoved: 2 }), 'เพิ่ม/แก้ 2 · ลด 1 · แพลนงาน เพิ่ม 3 ตู้ ลด 2 ตู้');
  assert.equal(summaryOf({ ...emptyResult(), removed: 1, planRemoved: 1 }), 'ลด 1 · แพลนงาน ลด 1 ตู้');
  // รอบเก่าที่บันทึกก่อนมีช่องแพลน
  assert.equal(summaryOf({ saved: 1, moved: 0, removed: 0, renamed: 0, missing: [], kept: [], errors: [] }), 'เพิ่ม/แก้ 1');
});

test('sameJobBl: BL สะกดต่างของงานเดียวกัน (วันเดียวกัน · ตู้เดียวกัน) = เปลี่ยนเลขแถวเดิม', async () => {
  const { sameJobBl, blVariants } = await import('../src/lib/kola-round-rules');
  const old = { bl: 'KG1062026-76591(JJCHALCMNA6YA17)', containersJson: '["HPCU4868054"]' };
  assert.deepEqual(blVariants(old.bl), ['KG106202676591JJCHALCMNA6YA17', 'KG106202676591', 'JJCHALCMNA6YA17']);
  assert.equal(sameJobBl('KG1062026-76591(JJCHALCMNA6Y17)', 'HPCU4868054', [old]), old.bl, 'เลขในวงเล็บสะกดต่าง');
  assert.equal(sameJobBl('KG1062026-76591', 'hpcu 4868054', [old]), old.bl, 'เลขสั้น');
  assert.equal(sameJobBl(old.bl, 'HPCU4868054', [old]), '', 'เลขตรง = ไม่ต้องเปลี่ยน');
  assert.equal(sameJobBl('KG1062026-76591(JJCHALCMNA6Y17)', 'TGHU0000001', [old]), '', 'คนละตู้ = คนละงาน');
  assert.equal(sameJobBl('AMP0000001', 'HPCU4868054', [old]), '', 'BL ไม่มีส่วนร่วม = ไม่เดา');
  assert.equal(sameJobBl('KG1062026-76591', 'HPCU4868054', [old, { ...old, bl: 'KG1062026-76591(OTHER1)' }]), '', 'พบ 2 แถว = ไม่เดา');
  assert.equal(sameJobBl('KG1062026-76591', '', [old]), '', 'ไม่มีเลขตู้ = ไม่เดา');
});

/** ตู้ตกค้าง: หน้ากลางของ KOLA ย้ายทั้ง BL ไปวันใหม่พร้อมเหตุผล — เหตุผลเก็บกับการเลื่อนวันในแพลนงาน */
const carry = { count: 1, first: '2026-12-07', from: '2026-12-07', reason: 'รถไม่พอ' };

test('cleanOps keeps a well-formed carry on a move only', () => {
  const mv = (c: unknown) => op({ action: 'move', fromDate: '2026-12-07', carry: c });
  assert.deepEqual(cleanOps([mv(carry)])[0].carry, carry);
  assert.deepEqual(cleanOps([mv({ count: 0, first: '', from: '', reason: '' })])[0].carry, { count: 0, first: '', from: '', reason: '' });
  for (const bad of [null, 'x', [], { ...carry, count: -1 }, { ...carry, count: 'a' }, { ...carry, from: '2026-02-30' }]) assert.equal(cleanOps([mv(bad)])[0].carry, undefined);
  assert.equal(cleanOps([op({ action: 'edit', carry })])[0].carry, undefined);
});

test('moveReason names the carry-over; an ordinary move keeps its old text', () => {
  const [mv] = cleanOps([op({ action: 'move', fromDate: '2026-12-07' })]);
  assert.equal(moveReason(mv, 'NAM'), 'แก้จาก ERP-KOLA (NAM)');
  assert.equal(moveReason(mv, ''), 'แก้จาก ERP-KOLA (MAY)');
  assert.equal(moveReason({ ...mv, carry }, 'NAM'), 'ตกค้างจาก 7/12 · รถไม่พอ (ERP-KOLA NAM)');
  assert.equal(moveReason({ ...mv, carry: { ...carry, count: 2, first: '2026-12-05' } }, 'NAM'), 'ตกค้างครั้งที่ 2 จาก 7/12 · รถไม่พอ (ERP-KOLA NAM)');
  assert.equal(moveReason({ ...mv, carry: { count: 0, first: '', from: '', reason: '' } }, 'NAM'), 'ยกเลิกตกค้าง (ERP-KOLA NAM)');
});
