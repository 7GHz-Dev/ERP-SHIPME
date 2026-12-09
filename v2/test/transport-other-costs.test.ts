import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanOtherCosts, hasCosts, otherCostsTotal } from '../src/lib/transport-clean';

/** ค่าใช้จ่ายอื่น ๆ ของตารางขนส่ง — หัวข้อ + รายการย่อย */

test('cleanOtherCosts keeps topics with their items and drops empty lines', () => {
  const g = cleanOtherCosts([
    { topic: ' SHOULD BE ', items: [{ label: 'ค่าธรรมเนียม', amount: '1,000' }, { label: 'ค่านายตรวจ', amount: 500 }, { label: '', amount: '' }] },
    { topic: 'ยกเลิกใบขน', items: [{ label: 'ค่าธรรมเนียม', amount: 1000 }, { label: 'ค่านายตรวจ', amount: 500 }] },
    { topic: '', items: [] }
  ]);
  assert.deepEqual(g, [
    { topic: 'SHOULD BE', items: [{ label: 'ค่าธรรมเนียม', amount: 1000 }, { label: 'ค่านายตรวจ', amount: 500 }] },
    { topic: 'ยกเลิกใบขน', items: [{ label: 'ค่าธรรมเนียม', amount: 1000 }, { label: 'ค่านายตรวจ', amount: 500 }] }
  ]);
  assert.equal(otherCostsTotal(g!), 3000);
});

test('cleanOtherCosts rejects negative or non-numeric amounts', () => {
  assert.equal(cleanOtherCosts([{ topic: 'X', items: [{ label: 'a', amount: -1 }] }]), null);
  assert.equal(cleanOtherCosts([{ topic: 'X', items: [{ label: 'a', amount: 'abc' }] }]), null);
  assert.equal(cleanOtherCosts('x'), null);
  assert.deepEqual(cleanOtherCosts([]), []);
});

test('a row with other costs counts as having costs', () => {
  const base = { doFee: 0, dem: 0, extraMovement: 0, storage: 0, liftOn: 0, liftOff: 0, overtime: 0, sealFee: 0, prb: 0, prbService: 0,
    detention: 0, repairFee: 0, note: '', docSentDate: '' };
  assert.equal(hasCosts({ ...base, otherCostsJson: '[]' }), false);
  assert.equal(hasCosts({ ...base, otherCostsJson: '[{"topic":"X","items":[]}]' }), true);
});
