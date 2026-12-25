import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** ตัวอ่านข้อความคนขับรถในแพลนงาน (public/job-plan.js) — ข้อมูลในเทสต์เป็นข้อมูลสมมติ */
type Rec = Record<string, string>;
const src = readFileSync('public/job-plan.js', 'utf8');
const part = src.slice(src.indexOf('var PL_FIELDS = {'), src.indexOf('function plReadDriverFile('));
const parse = new Function(`${part}; return plTextToRecords;`)() as (text: string) => Rec[];

const box = (n: number, c: string) => `${n}.\nเลขตู้ : ${c}\nชื่อ พขร : คนขับ ${c}\nทะเบียน : 70-000${n} ตาก - 70-100${n} ตาก\nโทรศัพท์ : 081-000-000${n}\n`;
const head = (n: number, bl: string, port: string) => `ชุด ${n} ตู้\nBL : ${bl}\nPORT : ${port}\nปลายทาง : แม่สอดฟรีโซน\n`;
const brief = (r: Rec[]) => r.map((x) => [x.bl, x.port, x.destination, x.container]);

test('a set writes BL / PORT / destination once: every container gets them', () => {
  const r = parse(`${head(4, '111', 'A0')}\n${['AAAU1', 'AAAU2', 'AAAU3', 'AAAU4'].map((c, i) => box(i + 1, c)).join('\n')}`);
  assert.deepEqual(brief(r), ['AAAU1', 'AAAU2', 'AAAU3', 'AAAU4'].map((c) => ['111', 'A0', 'แม่สอดฟรีโซน', c]));
  assert.deepEqual([r[2].driver, r[2].plate, r[2].phone], ['คนขับ AAAU3', '70-0003 ตาก - 70-1003 ตาก', '081-000-0003']);
});

test('several sets in one paste do not leak into each other', () => {
  const r = parse(`${head(2, '111', 'A0')}${box(1, 'AAAU1')}${box(2, 'AAAU2')}\nชุด 1 ตู้ :\nBL : 222\n1. เลขตู้ : BBBU1\r\nชื่อ พขร : ก\n${head(1, '333', 'C3')}${box(1, 'CCCU1')}`);
  assert.deepEqual(brief(r), [
    ['111', 'A0', 'แม่สอดฟรีโซน', 'AAAU1'], ['111', 'A0', 'แม่สอดฟรีโซน', 'AAAU2'],
    ['222', undefined, undefined, 'BBBU1'], ['333', 'C3', 'แม่สอดฟรีโซน', 'CCCU1']]);
});

test('a container keeps its own port, and a blank container number still belongs to the set', () => {
  const r = parse(`${head(2, '111', 'A0')}1.\nเลขตู้ : AAAU1\nPORT : B1\nชื่อ พขร : ก\n2.\nเลขตู้ :\nชื่อ พขร : ข`);
  assert.deepEqual(r.map((x) => [x.bl, x.port, x.container, x.driver]), [['111', 'B1', 'AAAU1', 'ก'], ['111', 'A0', '', 'ข']]);
});

test('sets without driver details yet keep the right BL', () => {
  const want = [['111', 'A0', 'AAAU1'], ['111', 'A0', 'AAAU2'], ['222', 'B1', 'BBBU1']];
  const text = (sep: string) => `BL : 111\nPORT : A0\n1.\nเลขตู้ : AAAU1\n2.\nเลขตู้ : AAAU2\n${sep}BL : 222\nPORT : B1\n1.\nเลขตู้ : BBBU1`;
  for (const sep of ['', 'ชุด 1 ตู้\n']) assert.deepEqual(parse(text(sep)).map((x) => [x.bl, x.port, x.container]), want);
  assert.deepEqual(parse('ชุด 1 ตู้\nPORT : B1\nBL : 222\nเลขตู้ : BBBU1').map((x) => [x.bl, x.container]), [['222', 'BBBU1']]);
});

test('the old one-container format and pasted tables still read the same', () => {
  const one = (bl: string, c: string) => `BL : ${bl}\nเลขตู้ : ${c}\nPORT : KERRY\nปลายทาง : MSFZ\nชื่อ พขร : ก\nโทรศัพท์ : 081-000-0001\n`;
  assert.deepEqual(brief(parse(one('111', 'AAAU1') + one('222', 'BBBU1'))), [['111', 'KERRY', 'MSFZ', 'AAAU1'], ['222', 'KERRY', 'MSFZ', 'BBBU1']]);
  assert.deepEqual(brief(parse('BL\tจำนวนตู้\tเลขตู้\tPORT\tชื่อ พขร\n111\t2\tAAAU1\tA0\tก')), [['111', 'A0', undefined, 'AAAU1']]);
});
