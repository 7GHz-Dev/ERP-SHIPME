import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanOps, emptyResult, kolaPokeUrl, removeKey, summaryOf } from '../src/lib/kola-round-rules';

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
