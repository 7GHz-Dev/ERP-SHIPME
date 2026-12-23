import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq, inArray, like } from 'drizzle-orm';
import { db } from '../src/db';
import { jobPlanItems, jobPlans, kolaPlanRounds, transportRecords, transportReschedules } from '../src/db/schema';
import { closeCarries, kolaCarryEvents, kolaCarryStatus, planCarry, planCarryUndo } from '../src/lib/plan-carry';
import { planLoad, planSave } from '../src/lib/plans';

/** ตู้ตกค้างกับฐานข้อมูล — ข้อมูลทดสอบ BL ขึ้นต้น ZZC · วันลากปี 2099 */
const D1 = '2099-03-02', D2 = '2099-03-03', D3 = '2099-03-04', AT = '2026-12-16T00:00:00Z', BL = 'ZZC001';
const ME = { username: 'zzboss', name: 'บอส' };
process.env.KOLA_SYNC_TOKEN = 'zz-test-token';
process.env.KOLA_SPECIALS_URL = 'http://127.0.0.1:9';   // สะกิดไปที่ที่ไม่มีใครฟัง — ห้ามยิงระบบจริง
const auth = { token: 'zz-test-token' };

async function wipe() {
  await db.delete(transportRecords).where(like(transportRecords.bl, 'ZZC%'));
  await db.delete(transportReschedules).where(like(transportReschedules.bl, 'ZZC%'));
  await db.delete(kolaPlanRounds).where(like(kolaPlanRounds.id, 'ZZC%'));
  await db.delete(jobPlans).where(inArray(jobPlans.inspectDate, [D1, D2, D3]));
}
beforeEach(async () => {
  await wipe();
  await db.insert(jobPlans).values([D1, D2].map((d) => ({ inspectDate: d, status: 'confirmed', createdAt: AT, updatedAt: AT })) as any);
  await db.insert(transportRecords).values({
    id: 'ZZCR1', transportDate: D1, bl: BL, blKey: BL, customer: 'YOKO', port: 'C3', source: 'TRANSIT', quantity: 2,
    containersJson: '["TCLU1111111","TCLU2222222"]', importedFrom: 'kola', doFee: 500, createdAt: AT, updatedAt: AT
  } as any);
  await db.insert(jobPlanItems).values(['TCLU1111111', 'TCLU2222222'].map((c, i) => ({
    id: `ZZCI${i}`, inspectDate: D1, seq: i + 1, bl: BL, containerNo: c, port: 'C3', source: 'TRANSIT', username: 'somchai', assignedBy: 'manual',
    driverName: 'ประยูร', plate: '70-1', phone: '0811111111', createdAt: AT, updatedAt: AT
  })) as any);
});
after(async () => { await wipe(); setTimeout(() => process.exit(), 200); });

const press = (date: string, toDate: string, reason = 'ตรวจปล่อยไม่สำเร็จ') => planCarry({ date, bl: BL, toDate, reason } as any, ME) as any;
const itemsOn = (d: string) => db.select().from(jobPlanItems).where(eq(jobPlanItems.inspectDate, d));
const carries = async (d: string) => ((await planLoad({ date: d } as any)) as any).carries;

test('press: whole BL moves with its costs, joins the new plan with the same shipper and no driver, old day keeps a solid row', async () => {
  const res = await press(D1, D2);
  assert.equal(res.ok, true);
  const [rec] = await db.select().from(transportRecords).where(eq(transportRecords.id, 'ZZCR1'));
  assert.deepEqual([rec.transportDate, rec.doFee, rec.quantity], [D2, 500, 2]);
  assert.equal((await itemsOn(D1)).length, 0);
  const now = await itemsOn(D2);
  assert.deepEqual(now.map((i) => [i.containerNo, String(i.username), i.driverName, i.plate, i.phone]).sort(),
    [['TCLU1111111', 'somchai', '', '', ''], ['TCLU2222222', 'somchai', '', '', '']]);
  const old = await carries(D1), next = await carries(D2);
  assert.deepEqual(old.out.map((o: any) => [o.bl, o.toDate, o.reason, o.boxes, o.port, o.by]), [[BL, D2, 'ตรวจปล่อยไม่สำเร็จ', 2, 'C3', 'บอส']]);
  assert.deepEqual(next.in.map((i: any) => [i.blKey, i.text, i.undo, i.dest]), [[BL, 'ตกค้างจาก 2/3 · ตรวจปล่อยไม่สำเร็จ', true, null]]);
  assert.deepEqual([old.in, next.out], [[], []]);
});

test('two people press at the same moment: one event only', async () => {
  const both = await Promise.all([press(D1, D2), press(D1, D2)]);
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true]);
  assert.equal((await db.select().from(transportReschedules).where(eq(transportReschedules.blKey, BL))).length, 1);
  assert.equal((await itemsOn(D2)).length, 2);
});

test('refused: KOLA round waiting for this BL · BL already on the new day', async () => {
  await db.insert(kolaPlanRounds).values({ id: 'ZZCROUND', sentAt: AT, receivedAt: AT, status: 'pending', opsJson: JSON.stringify([{ action: 'edit', bl: BL }]) } as any);
  assert.equal((await press(D1, D2)).error, 'kola_pending');
  await db.delete(kolaPlanRounds).where(eq(kolaPlanRounds.id, 'ZZCROUND'));
  await db.insert(transportRecords).values({ id: 'ZZCR2', transportDate: D2, bl: BL, blKey: BL, createdAt: AT, updatedAt: AT } as any);
  assert.equal((await press(D1, D2)).error, 'carry_target');
  assert.equal((await itemsOn(D1)).length, 2);
});

test('an old-day page left open cannot bring the BL back when it is saved', async () => {
  const stale = (await itemsOn(D1)).map((i) => ({ ...i }));
  await press(D1, D2);
  const res: any = await planSave({ date: D1, mode: 'draft', items: [...stale, { bl: 'ZZC777', containerNo: 'ABCU7777777' }] } as any, ME);
  assert.equal(res.ok, true);
  assert.deepEqual((await itemsOn(D1)).map((i) => i.bl), ['ZZC777']);
});

test('late twice: every old day points at its own next day · undo steps back once and restores the drivers', async () => {
  const one = await press(D1, D2), two = await press(D2, D3, 'เอกสารไม่พร้อม');
  assert.equal(two.ok, true);
  assert.deepEqual([(await carries(D1)).out[0].toDate, (await carries(D2)).out[0].toDate], [D2, D3]);
  assert.equal((await carries(D3)).in[0].text, 'ตกค้างครั้งที่ 2 · ตั้งแต่ 2/3 · เอกสารไม่พร้อม');
  assert.equal(((await planCarryUndo({ id: one.id } as any, ME)) as any).error, 'carry_gone', 'only the latest');
  assert.equal(((await planCarryUndo({ id: two.id } as any, ME)) as any).ok, true);
  assert.equal((await carries(D2)).in[0].text, 'ตกค้างจาก 2/3 · ตรวจปล่อยไม่สำเร็จ');
  assert.equal((await carries(D2)).out.length, 0);
  assert.equal(((await planCarryUndo({ id: one.id } as any, ME)) as any).ok, true);
  assert.deepEqual((await itemsOn(D1)).map((i) => [i.containerNo, i.driverName]).sort(), [['TCLU1111111', 'ประยูร'], ['TCLU2222222', 'ประยูร']]);
  assert.deepEqual([(await itemsOn(D2)).length, (await carries(D1)).out.length, (await carries(D1)).undone.length], [0, 0, 1]);
});

test('KOLA: needs the key, reads events oldest first until it reports back', async () => {
  const one = await press(D1, D2);
  await planCarryUndo({ id: one.id } as any, ME);
  assert.equal(((await kolaCarryEvents({ token: 'no' } as any)) as any).ok, false);
  const mine = async () => ((await kolaCarryEvents(auth as any)) as any).events.filter((e: any) => e.bl === BL);
  const ev = await mine();
  assert.deepEqual(ev.map((e: any) => [e.kind, e.refId, e.fromDate, e.toDate, e.boxes, e.by, e.carry.count]),
    [['carry', '', D1, D2, 2, 'บอส', 1], ['undo', one.id, D2, D1, 2, 'บอส', 0]]);
  const ack = { state: 'acked', by: 'NAM', at: AT, detail: '' }, wait = { state: 'pending', by: '', at: '', detail: '' };
  assert.equal(((await kolaCarryStatus({ ...auth, items: [{ id: ev[0].id, kola: ack, ttn: wait }, { id: ev[1].id, kola: { state: 'bad' } }] } as any)) as any).saved, 1);
  assert.deepEqual((await mine()).map((e: any) => e.kind), ['undo']);
});

test('BL cancelled by KOLA: counting ends, the solid row stays', async () => {
  await press(D1, D2);
  await closeCarries(BL);
  const [row] = await db.select().from(transportReschedules).where(and(eq(transportReschedules.blKey, BL), eq(transportReschedules.kind, 'carry')));
  assert.equal(row.state, 'closed');
  assert.deepEqual([(await carries(D2)).in.length, (await carries(D1)).out.length], [0, 1]);
});
