import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { inArray } from 'drizzle-orm';
import { db } from '@/db';
import { jobPlanItems, jobPlans, transportDocs, transportRecords } from '@/db/schema';
import { groupPlanSets, headPlate, xrayLoad } from '@/lib/xray-forms';

const AT = '2026-12-09T00:00:00Z';
const item = (id: string, date: string, seq: number, bl: string, containerNo: string, extra: Record<string, string> = {}) =>
  ({ id, inspectDate: date, seq, bl, containerNo, port: 'C1C2', source: 'MAESOT FREEZONE', customer: 'ACME',
    driverName: 'สมชาย', plate: '70-6998 กำแพงเพชร - 70-7001 กำแพงเพชร', phone: '081', createdAt: AT, updatedAt: AT, ...extra } as any);

before(async () => {
  // แถวของเทสต์นี้เท่านั้น (id ขึ้นต้น X / วันที่ ก.พ. 70) — ไฟล์เทสต์อื่นรันพร้อมกันบนฐานเดียวกัน
  await db.delete(jobPlanItems).where(inArray(jobPlanItems.id, ['XP1', 'XP2', 'XP3', 'XP4', 'XP5']));
  await db.delete(jobPlans).where(inArray(jobPlans.inspectDate, ['2027-02-10', '2027-02-11']));
  await db.insert(jobPlans).values(['2027-02-10', '2027-02-11'].map((d) => ({ inspectDate: d, createdAt: AT, updatedAt: AT } as any)));
  await db.insert(jobPlanItems).values([
    item('XP1', '2027-02-11', 1, 'KG1222026-74557(ONEYTYOGM5970300)', 'ONEU6145728'),
    item('XP2', '2027-02-11', 2, 'KG1222026-74557(ONEYTYOGM5970300)', 'oneu6145729', { plate: '69-1302 กรุงเทพมหานคร', driverName: 'สมยศ' }),
    item('XP3', '2027-02-11', 3, 'AMP0573402', 'CMAU3448436', { port: 'KERRY', source: 'TRANSIT' }),
    item('XP4', '2027-02-11', 4, '', 'XXXX0000000'),                       // ไม่มี BL → ไม่นับ
    item('XP5', '2027-02-10', 1, 'AMP0573402', 'OLD0000001', { port: 'KERRY', source: 'TRANSIT' })
  ]);
  await db.delete(transportDocs).where(inArray(transportDocs.id, ['XD1']));
  await db.insert(transportDocs).values([{ id: 'XD1', bl: 'AMP0573402', blKey: 'AMP0573402', kind: 'DECL', fileName: 'a.pdf',
    storageKey: 'k/a.pdf', size: 1, current: true, declarationNo: 'A0230691113415', uploadedAt: AT } as any]);
  await db.delete(transportRecords).where(inArray(transportRecords.id, ['XTR1']));
  await db.insert(transportRecords).values([{ id: 'XTR1', transportDate: '2026-12-01', bl: 'HLCU 9999', blKey: 'HLCU9999',
    port: 'A0', source: 'MAESOT FREEZONE', customer: 'Z', containersJson: '["TGHU1111111","TGHU2222222"]', createdAt: AT, updatedAt: AT } as any]);
});

test('headPlate keeps the truck head plate only', () => {
  assert.equal(headPlate('70-6998 กำแพงเพชร - 70-7001 กำแพงเพชร'), '70-6998 กำแพงเพชร');
  assert.equal(headPlate('71-3794 นนทบุรี'), '71-3794 นนทบุรี');
  assert.equal(headPlate(''), '');
});

test('groupPlanSets groups by date + BL, keeps order, uppercases and dedupes containers', () => {
  const sets = groupPlanSets([
    { inspectDate: 'd', bl: 'A-1', containerNo: 'x1', port: '', source: 'S', customer: 'C', driverName: 'a', plate: 'p1 - t1', phone: '1' },
    { inspectDate: 'd', bl: 'A 1', containerNo: 'X1', port: 'B5', source: 'S', customer: 'C', driverName: 'b', plate: 'p2', phone: '2' },
    { inspectDate: 'd', bl: 'B2', containerNo: '', port: 'A0', source: 'S', customer: 'C', driverName: '', plate: '', phone: '' }
  ]);
  assert.equal(sets.length, 2);
  assert.equal(sets[0].port, 'B5');
  assert.deepEqual(sets[0].containers, [{ containerNo: 'X1', plate: 'p1', driverName: 'a', phone: '1' }]);
  assert.deepEqual(sets[1].containers, []);
});

test('xrayLoad by date returns plan sets with declaration numbers', async () => {
  const res: any = await xrayLoad({ date: '2027-02-11' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.sets.map((s: any) => s.bl), ['KG1222026-74557(ONEYTYOGM5970300)', 'AMP0573402']);
  const a = res.sets[0];
  assert.deepEqual(a.containers.map((c: any) => c.containerNo), ['ONEU6145728', 'ONEU6145729']);
  assert.equal(a.containers[0].plate, '70-6998 กำแพงเพชร');
  assert.equal(a.containers[1].driverName, 'สมยศ');
  assert.equal(res.sets[1].source, 'TRANSIT');
  assert.equal(res.sets[1].declarationNo, 'A0230691113415');
});

test('xrayLoad by BL: latest plan date; falls back to transport table; short query rejected', async () => {
  const a: any = await xrayLoad({ q: 'amp0573402' });
  assert.equal(a.sets.length, 1);
  assert.equal(a.sets[0].inspectDate, '2027-02-11');
  assert.deepEqual(a.sets[0].containers.map((c: any) => c.containerNo), ['CMAU3448436']);
  const b: any = await xrayLoad({ q: 'ONEYTYOGM5970300' });
  assert.equal(b.sets[0].blKey, 'KG122202674557ONEYTYOGM5970300');
  const c: any = await xrayLoad({ q: 'hlcu9999' });
  assert.deepEqual(c.sets[0].containers.map((x: any) => x.containerNo), ['TGHU1111111', 'TGHU2222222']);
  assert.equal(c.sets[0].port, 'A0');
  const d: any = await xrayLoad({ q: 'ab' });
  assert.equal(d.error, 'xray_short_query');
});

// ---- ตัวช่วยฝั่งหน้าเว็บ (public/xray-forms.js) ----
function loadForms() {
  const g: any = globalThis;
  g.window = {}; g.location = { origin: 'http://x' };
  g.localStorage = { getItem: () => null, setItem: () => undefined };
  // eslint-disable-next-line no-eval
  (0, eval)(fs.readFileSync(path.join(__dirname, '../public/xray-forms.js'), 'utf8'));
  return g.window.XrayForms;
}

test('document helpers: BL in parentheses, port commas, ref number, BE date, office by port', () => {
  const X = loadForms();
  assert.equal(X._t.showBl('KG1222026-74557(ONEYTYOGM5970300)'), 'ONEYTYOGM5970300');
  assert.equal(X._t.showPort('C1C2'), 'C1,C2');
  assert.equal(X._t.showPort('KERRY'), 'KERRY');
  assert.equal(X._t.refOf('2'), 'กค ๐๕๐๙ (๓.๒) /');
  assert.equal(X._t.dmy('2026-12-11'), '11/12/69');
  assert.equal(X._t.officeOfPort('C1C2'), '2');
  assert.equal(X._t.officeOfPort('A0'), '3');
  assert.equal(X._t.officeOfPort('B5'), '1');
  assert.equal(X._t.officeOfPort('KERRY'), '');
  assert.equal(X._t.officeOfPort('D1D2'), '2');
});

test('documents: freezone vs transit wording, rows, no stray zeros, escaping', () => {
  const X = loadForms();
  const base = {
    kind: 'FZ', office: '2', sub: '1', ref: '', refAuto: true, importer: 'MAESOT FREEZONE', declNo: 'A009', bl: 'ONEY1',
    goods: 'รถยนต์เก่าใช้แล้ว', packages: '3', unit: 'UNITS', weight: '6750', seal: '911', port: 'C1,C2', portRaw: 'C1C2',
    date: '2026-12-11', departTime: '', arriveDate: '2026-12-12', arriveTime: '16:00', dest: 'เขตปลอดอากร แม่สอดฟรีโซน',
    country: 'พม่า', eoffice: '', rows: [{ c: 'KKFU7795669', plate: '70-6592 ตาก', driver: '<b>x</b>', phone: '081' }]
  };
  const fz: string = X.docsHtml(base, 'all', false);
  assert.match(fz, /แจ้งการขนย้ายใบขนสินค้าขาเข้าโดยการมัดลวด/);
  assert.match(fz, /ฝปป\. สคศ\. สทบ\. และ/);
  assert.match(fz, /ของเข้า – ออกคลังสินค้าเขตปลอดอากร/);
  assert.match(fz, /6,750/);
  assert.match(fz, /กค ๐๕๐๙ \(๓\.๒\) \//);
  assert.ok(!fz.includes('<b>x</b>'), 'escaped');
  assert.ok(!/<span>0<\/span>/.test(fz), 'no stray zeros');
  assert.ok(!fz.includes('พ.ศ.'), 'reply line has no พ.ศ. (as in template)');
  assert.match(fz, /Angsana New/);   // ฟอนต์เดียวกับต้นฉบับ (มี Taviraj สำรอง)
  assert.match(fz, /fonts\/Taviraj-Regular\.ttf/);
  assert.equal((fz.match(/class="page /g) || []).length, 3);
  const tr: string = X.docsHtml({ ...base, kind: 'TR', importer: 'KOLA SHIPPING', dest: 'ด่านศุลกากรแม่สอด',
    rows: Array.from({ length: 11 }, (_, i) => ({ c: 'C' + i, plate: '', driver: '', phone: '' })) }, 'memo', false);
  assert.match(tr, /แจ้งการขนย้ายใบขนสินค้าผ่านแดน/);
  assert.match(tr, /เพื่อไปยังประเทศ/);
  assert.match(tr, /พม่า/);
  assert.equal((tr.match(/class="t c rn"/g) || []).length, 12);   // เกิน 10 ตู้ → ตาราง 12 แถว
  assert.equal((X.docsHtml(base, 'memo', false).match(/class="t c rn"/g) || []).length, 10);
  const kTr: string = X.docsHtml({ ...base, kind: 'TR' }, 'khwang', false);
  assert.match(kTr, /คลังสินค้าทัณฑ์บนทั่วไป/);
  assert.ok(kTr.indexOf('class="tick" style="left:41.4mm') > 0, 'transit tick = ช่องสินค้าผ่านแดน');
  assert.ok(fz.indexOf('class="tick" style="left:103mm') > 0, 'freezone tick = ช่องคลังสินค้าเขตปลอดอากร');
  const x12: string = X.docsHtml({ ...base, rows: Array.from({ length: 12 }, (_, i) => ({ c: 'C' + i })) }, 'xray', false);
  assert.match(x12, /๑๒\./);   // เกิน 9 ตู้ → ใบ X-ray 4 คอลัมน์ ครบ 12 ช่อง
});

test('port presets follow template/xray/<port>.jpg (office · sub · seal · goods)', () => {
  const X = loadForms();
  const pick = (p: string) => { const g = X._t.presetOf(p); return g && { office: g.office, sub: g.sub, seal: g.seal, goods: g.goods }; };
  const CAR = 'รถยนต์เก่าใช้แล้ว';
  for (const p of ['A0', 'B1']) assert.deepEqual(pick(p), { office: '3', sub: '1', seal: '911', goods: '' });
  for (const p of ['A2', 'A3']) assert.deepEqual(pick(p), { office: '3', sub: '1', seal: '911', goods: CAR });
  for (const p of ['B2', 'B5', 'C3']) assert.deepEqual(pick(p), { office: '1', sub: '1', seal: '910', goods: CAR });
  for (const p of ['C1C2', 'C1,C2', 'D1D2']) assert.deepEqual(pick(p), { office: '2', sub: '1', seal: '911', goods: CAR });
  assert.equal(X._t.presetOf('KERRY'), null);
  const set = (port: string) => X._t.fromSet({ bl: 'KG1(ONEY1)', blKey: 'X', port, source: 'MAESOT FREEZONE', inspectDate: '2026-12-11', containers: [] });
  const c = set('C1C2');
  assert.equal(c.port, 'C1,C2'); assert.equal(c.office, '2'); assert.equal(c.sub, '1'); assert.equal(c.seal, '911'); assert.equal(c.goods, CAR);
  assert.equal(c.importer, 'MAESOT FREEZONE'); assert.equal(c.unit, 'UNITS'); assert.equal(c.dest, 'เขตปลอดอากร แม่สอดฟรีโซน');
  assert.equal(X._t.refOf(c.office), 'กค ๐๕๐๙ (๓.๒) /');
  const a = set('A0'); assert.equal(a.office, '3'); assert.equal(a.seal, '911'); assert.equal(a.goods, '');
  const b = set('B5'); assert.equal(b.office, '1'); assert.equal(b.seal, '910');
  assert.equal(set('KERRY').office, '');
  // เปลี่ยนท่าในฟอร์ม: ฝ่ายบริการฯ / ตราตะกั่วตามท่า แต่สินค้าที่พิมพ์เองไม่ถูกทับ
  const f = { ...c, port: 'B2', portRaw: 'B2', goods: 'รถกระบะ' };
  X._t.applyPort(f, false);
  assert.equal(f.office, '1'); assert.equal(f.seal, '910'); assert.equal(f.goods, 'รถกระบะ');
});
