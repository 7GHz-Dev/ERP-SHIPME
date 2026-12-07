import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRecord, indexSheet, sheetDate, sheetRows, type ErpRow } from '../src/lib/sheet-check-rules';

/** หน้าตรวจข้อมูลกับชีต Transport Request (admin) — อ่านชีต + เทียบราย BL · ข้อมูลในไฟล์นี้สมมติทั้งหมด (รูปแบบคอลัมน์เหมือนชีตจริง) */

const MSFZ = [
  ',CUSTOMER,ETA,ประเภท,INV.,SUR,TRANSPORT,AT-MAESOT,OPEN,SHIPPER,CON,BILL OF LADING,CONTAINER NO.,UNIT,WEIGHT,SHIPLINE,VESSEL ,PORT,REF,REMARK,CONSIGNEE,NOTIFY',
  '1,CUST A,6/12/2026,MSFZ - รถยนต์เก่า,Y,SWB,8/12/2026,,,"ALPHA MOTORS CO.,LTD",2,TESTBL0001,"AAAU1000001,AAAU1000002",8,"11,180",LINE A,SHIP ALPHA V.646S,A0,1,x,MSFZ,KOLA',
  '2,CUST B,1/1/2026,MSFZ - รถยนต์เก่า,Y,S,-,8/1/2026,8/1/2026,BETA JAPAN,3,XX0001-00001(INNERBL000001),"BBBU2000001,BBBU2000002,BBBU2000003",12,"40,180",LINE B,SHIP BETA V.522S,B4,2,x,MSFZ,OTHER',
  '3,OLD,11/5/2026,MSFZ,Y,S,18/05/2026,,,GAMMA AUTO,1,RE-003,CCCU3000001,4,"1,000",LINE C,SHIP OLD V.134,C3,3,x,MSFZ,KOLA',
  '4,NEW,25/11/2026,MSFZ,Y,S,29/11/2026,,,DELTA CO,1,RE-003,CCCU3000002,4,"1,000",LINE C,SHIP NEW V.200,C3,4,x,MSFZ,KOLA',
  '5,TIME,5/12/2026,MSFZ,Y,S,17:00,,,TIMED CO,1,TIME0001,DDDU4000001,4,"1,000",LINE D,SHIP V.1,B5,5,x,MSFZ,KOLA',
].join('\n');

const TRANSIT = [
  ' ,CUSTOMER,ส่วนงาน,ETA,TRANSPORT,OPEN,ท่าส่งออก,INV.,SUR,SHIPPER,BILL OF LADING,CONTAINER NO.,DESCRIPTION,TOTAL,UNIT,SIZE,WEIGHT,SHIPLINE,VESSEL ,PORT',
  '1,CUST T,SP,6/4/2026,7/4/2026,8/4/2026,ท่าทดสอบ,Y,S,"\nEPSILON AUTOMOBILES\n",TRANSITBL01,EEEU5000001,USED VEHICLES,3,52,40,"57,250",LINE E,SHIP EPSILON V.001,PORT ONE',
  ',,,,,,,,,,,EEEU5000002,,,,,,,,',
  ',,,,,,,,,,,EEEU5000003,,,,,,,,',
].join('\n');

const erp = (over: Partial<ErpRow> = {}): ErpRow => ({
  bl: 'TESTBL0001', transportDate: '2026-12-08', eta: '2026-12-06', customer: 'ALPHA MOTORS CO.,LTD', quantity: 2,
  containers: ['AAAU1000001', 'AAAU1000002'], vessel: 'LINE A', vesselName: 'SHIP ALPHA V.646S', port: 'A0', ...over
});
const fields = (r: { diffs: { field: string }[] }) => r.diffs.map((d) => d.field);

test('sheetDate reads d/m/yyyy, Buddhist years, ISO and spreadsheet serials', () => {
  assert.equal(sheetDate('8/12/2026'), '2026-12-08');
  assert.equal(sheetDate('08/12/2569'), '2026-12-08');
  assert.equal(sheetDate('2026-12-08'), '2026-12-08');
  assert.equal(sheetDate('46031.00'), '2026-01-09');
  assert.equal(sheetDate('17:00'), '');
  assert.equal(sheetDate('-'), '');
  assert.equal(sheetDate('31/2/2026'), '');
});

test('sheetRows maps columns by header and keeps the sheet row number', () => {
  const rows = sheetRows(MSFZ);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows[0], {
    rowNo: 2, bl: 'TESTBL0001', transportRaw: '8/12/2026', transportDate: '2026-12-08', eta: '2026-12-06',
    customer: 'ALPHA MOTORS CO.,LTD', quantity: 2, containers: ['AAAU1000001', 'AAAU1000002'],
    vessel: 'LINE A', vesselName: 'SHIP ALPHA V.646S', port: 'A0'
  });
  assert.equal(rows[1].transportDate, '');
  assert.equal(rows[1].transportRaw, '-');
});

test('sheetRows joins container-only rows to the BL above (TRANSIT tab) and uses PORT, not ท่าส่งออก', () => {
  const rows = sheetRows(TRANSIT);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].containers, ['EEEU5000001', 'EEEU5000002', 'EEEU5000003']);
  assert.equal(rows[0].customer, 'EPSILON AUTOMOBILES');
  assert.equal(rows[0].quantity, 3);
  assert.equal(rows[0].port, 'PORT ONE');
  assert.equal(rows[0].rowNo, 2);
});

test('sheetRows returns nothing when the header row is missing', () => {
  assert.deepEqual(sheetRows('<html>Sign in</html>'), []);
  assert.deepEqual(sheetRows(''), []);
});

test('a record equal to its sheet row matches — spacing and letter case do not count', () => {
  const index = indexSheet(sheetRows(MSFZ));
  const r = checkRecord(erp({ customer: 'alpha motors co., ltd', vesselName: 'SHIP  ALPHA V.646S' }), index);
  assert.equal(r.status, 'match');
  assert.deepEqual(r.diffs, []);
  assert.equal(r.sheetRow, 2);
});

test('a missing container is reported with what each side lacks', () => {
  const index = indexSheet(sheetRows(MSFZ));
  const r = checkRecord(erp({ containers: ['AAAU1000001'] }), index);
  assert.equal(r.status, 'diff');
  assert.deepEqual(fields(r), ['containers', 'count']);
  assert.equal(r.diffs[0].erp, 'AAAU1000001');
  assert.equal(r.diffs[0].sheet, 'AAAU1000001, AAAU1000002');
  assert.equal(r.diffs[0].detail, 'ระบบไม่มี AAAU1000002');
  assert.equal(r.diffs[1].erp, '2 ตู้ · เลขตู้ 1');
});

test('every compared field shows up when it differs — O and 0 in a voyage are different', () => {
  const index = indexSheet(sheetRows(MSFZ));
  const r = checkRecord(erp({
    transportDate: '2026-12-09', eta: '', customer: 'OTHER', quantity: 3, vessel: 'LINE Z', vesselName: 'SHIP ALPHA V.6O6S', port: 'B1'
  }), index);
  assert.deepEqual(fields(r), ['transportDate', 'eta', 'customer', 'quantity', 'vessel', 'vesselName', 'port', 'count']);
  assert.deepEqual(r.diffs[0], { field: 'transportDate', erp: '2026-12-09', sheet: '2026-12-08' });
  assert.deepEqual(r.diffs[1], { field: 'eta', erp: '', sheet: '2026-12-06' });
});

test('a sheet TRANSPORT cell that is not a date is reported as written', () => {
  const index = indexSheet(sheetRows(MSFZ));
  const r = checkRecord(erp({ bl: 'TIME0001', transportDate: '2026-12-06', eta: '2026-12-05', customer: 'TIMED CO', quantity: 1,
    containers: ['DDDU4000001'], vessel: 'LINE D', vesselName: 'SHIP V.1', port: 'B5' }), index);
  assert.deepEqual(r.diffs, [{ field: 'transportDate', erp: '2026-12-06', sheet: '17:00' }]);
});

test('BL written as X(Y) in the sheet is found by either part, and the different text is reported', () => {
  const index = indexSheet(sheetRows(MSFZ));
  const r = checkRecord(erp({ bl: 'INNERBL000001', transportDate: '2026-01-08', eta: '2026-01-01', customer: 'BETA JAPAN', quantity: 3,
    containers: ['BBBU2000001', 'BBBU2000002', 'BBBU2000003'], vessel: 'LINE B', vesselName: 'SHIP BETA V.522S', port: 'B4' }), index);
  assert.equal(r.sheetRow, 3);
  assert.deepEqual(fields(r), ['bl', 'transportDate']);
  assert.equal(r.diffs[0].sheet, 'XX0001-00001(INNERBL000001)');
});

test('a BL number reused in the sheet is compared with the row of the same TRANSPORT date', () => {
  const index = indexSheet(sheetRows(MSFZ));
  const r = checkRecord(erp({ bl: 'RE-003', transportDate: '2026-11-29', eta: '2026-11-25', customer: 'DELTA CO', quantity: 1,
    containers: ['CCCU3000002'], vessel: 'LINE C', vesselName: 'SHIP NEW V.200', port: 'C3' }), index);
  assert.equal(r.status, 'match');
  assert.equal(r.sheetRow, 5);
  assert.equal(r.sheetRows, 2);
});

test('with no row on the same date, the row sharing the most containers is used', () => {
  const index = indexSheet(sheetRows(MSFZ));
  const r = checkRecord(erp({ bl: 'RE-003', transportDate: '2026-12-01', eta: '2026-11-25', customer: 'DELTA CO', quantity: 1,
    containers: ['CCCU3000002'], vessel: 'LINE C', vesselName: 'SHIP NEW V.200', port: 'C3' }), index);
  assert.equal(r.sheetRow, 5);
  assert.deepEqual(fields(r), ['transportDate']);
});

test('a BL that is not in the sheet is missing', () => {
  const r = checkRecord(erp({ bl: 'NOTINSHEET01' }), indexSheet(sheetRows(MSFZ)));
  assert.deepEqual(r, { status: 'missing', diffs: [], sheetRow: null, sheetRows: 0 });
});
