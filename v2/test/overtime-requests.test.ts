import test from 'node:test';
import assert from 'node:assert/strict';
import { OT_SLIPS_PER_SET, OT_SLIP_PRICE, cleanRule, datesFor, itemDate, otGroup, otSort } from '../src/lib/overtime-requests';

/** เวรขอล่วงเวลา (ไม่รวมปิดบัญชี) — กลุ่มในรูป + ราคา 1 ชุด */

test('one set is 2 slips at 200 baht', () => {
  assert.equal(OT_SLIPS_PER_SET * OT_SLIP_PRICE, 400);
});

test('otGroup names the plan source the way the picture shows it', () => {
  assert.equal(otGroup('MAESOT FREEZONE'), 'แม่สอดฟรีโซน');
  assert.equal(otGroup('TRANSIT'), 'ผ่านแดน');
  assert.equal(otGroup('DRIVER FILE'), 'อื่น ๆ');
});

test('otSort puts Mae Sot free zone first, then transit, keeping order inside a group', () => {
  const it = (bl: string, source: string) => ({ bl, source, group: otGroup(source), slips: 2, amount: 400 });
  const out = otSort([it('T1', 'TRANSIT'), it('F1', 'MAESOT FREEZONE'), it('X1', ''), it('F2', 'MAESOT FREEZONE')]);
  assert.deepEqual(out.map((x) => x.bl), ['F1', 'F2', 'T1', 'X1']);
});

test('cleanRule keeps inspection days after the request day, sorted and unique', () => {
  assert.deepEqual(cleanRule({ request: '2026-12-04', dates: ['2026-12-07', '2026-12-05', '2026-12-05', '2026-12-04', 'x', '2026-12-30'] }),
    { request: '2026-12-04', dates: ['2026-12-05', '2026-12-07'] });
  assert.equal(cleanRule({ request: '2026-12-04', dates: [] }), null);
  assert.equal(cleanRule({ request: 'bad', dates: ['2026-12-05'] }), null);
});

test('datesFor falls back to the next day when the request day is not set', () => {
  const rules = [{ request: '2026-12-04', dates: ['2026-12-05', '2026-12-07'] }];
  assert.deepEqual(datesFor(rules, '2026-12-04'), { dates: ['2026-12-05', '2026-12-07'], custom: true, username: '' });
  assert.deepEqual(datesFor(rules, '2026-12-31'), { dates: ['2027-01-01'], custom: false, username: '' });
});

test('otSort orders by inspection day first, then group', () => {
  const it = (bl: string, source: string, date: string) => ({ bl, date, source, group: otGroup(source), slips: 2, amount: 400 });
  const out = otSort([it('B', 'MAESOT FREEZONE', '2026-12-13'), it('T', 'TRANSIT', '2026-12-10'), it('A', 'MAESOT FREEZONE', '2026-12-10')]);
  assert.deepEqual(out.map((x) => x.bl), ['A', 'T', 'B']);
});

test('itemDate uses the item day, older items fall back to the list day', () => {
  assert.equal(itemDate({ date: '2026-12-13' }, '2026-12-09'), '2026-12-13');
  assert.equal(itemDate({}, '2026-12-10'), '2026-12-10');
});

test('a rule can carry the shipper who goes to ask; shipper alone means the next day', () => {
  assert.deepEqual(cleanRule({ request: '2026-12-04', dates: ['2026-12-05', '2026-12-07'], username: ' best ' }),
    { request: '2026-12-04', dates: ['2026-12-05', '2026-12-07'], username: 'best' });
  assert.deepEqual(cleanRule({ request: '2026-12-04', dates: [], username: 'best' }), { request: '2026-12-04', dates: ['2026-12-05'], username: 'best' });
  assert.equal(datesFor([{ request: '2026-12-04', dates: ['2026-12-05'], username: 'best' }], '2026-12-04').username, 'best');
});
