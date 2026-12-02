import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanImport } from '../src/lib/transport-clean';

/** ตัวตรวจแถว Transport Request — ใช้ร่วมกันทั้งปุ่มนำเข้าเดิมและที่ ERP-KOLA ส่งมา */

test('cleanImport keeps TRANSPORT date and flags CON mismatch', () => {
  const [row] = cleanImport([{ transportDate: '2026-11-27', bl: 'AMP0572751A', containers: 'SEKU6323323,TLLU7829812', quantity: 3 }]);
  assert.equal(row.error, undefined);
  assert.equal(row.transportDate, '2026-11-27');
  assert.equal(row.warning, 'CON 3 แต่มีเลขตู้ 2 ตู้');
  assert.equal(row.containers.length, 2);
});

test('cleanImport rejects bad date', () => {
  const [row] = cleanImport([{ transportDate: '2026-02-30', bl: 'AMP0572751A', containers: '' }]);
  assert.equal(row.error, 'วันที่ TRANSPORT ไม่ถูกต้อง');
});

import { docKey, validDocInput } from '../src/lib/transport-docs-rules';

test('docKey strips everything but A-Z0-9', () => {
  assert.equal(docKey(' kg1042026-74915(amp0574862) '), 'KG104202674915AMP0574862');
});

test('validDocInput rejects non-pdf, >20MB, bad kind', () => {
  const ok = { bl: 'X1', kind: 'DECL', fileName: 'a.pdf', size: 1000 };
  assert.equal(validDocInput({ ...ok, size: 20 * 1024 * 1024 + 1 }), 'file_too_large');
  assert.equal(validDocInput({ ...ok, kind: 'OTHER' }), 'bad_kind');
  assert.equal(validDocInput({ ...ok, fileName: 'a.jpg' }), 'pdf_only');
  assert.equal(validDocInput({ ...ok, bl: '' }), 'bad_bl');
  assert.equal(validDocInput(ok), null);
  assert.equal(validDocInput({ ...ok, kind: 'EOFFICE', fileName: 'AMP0572751A E-744810.PDF' }), null);
});

import { fetchKolaDo, kolaDocStatusUrl } from '../src/lib/doc-status-kola';

const cfg = { key: 'k', url: 'https://kola.example/api/shipme/special-charges' };

test('kolaDocStatusUrl uses the KOLA origin of KOLA_SPECIALS_URL', () => {
  assert.equal(kolaDocStatusUrl(cfg.url, ['A1', 'B 2']), 'https://kola.example/api/shipme/doc-status?bl=A1&bl=B+2');
});

test('fetchKolaDo returns null on network error', async () => {
  const r = await fetchKolaDo(['A1'], cfg, async () => { throw new Error('down'); });
  assert.equal(r, null);
});

test('fetchKolaDo returns null on 401', async () => {
  const r = await fetchKolaDo(['A1'], cfg, async () => new Response('{"ok":false}', { status: 401 }));
  assert.equal(r, null);
});

test('fetchKolaDo returns null without a key', async () => {
  let called = false;
  const r = await fetchKolaDo(['A1'], { key: '', url: cfg.url }, async () => { called = true; return new Response('{}'); });
  assert.equal(r, null);
  assert.equal(called, false);
});

test('fetchKolaDo: ✓ DO = DO Complete (สายเรืออนุมัติแล้ว) — ส่งแลกแล้วแต่ยังไม่อนุมัติ = no', async () => {
  const body = { ok: true, items: {
    A1: { found: true, doExchangedAt: '2026-11-20T00:00:00Z', doCompleteAt: '2026-11-21T00:00:00Z' },
    B2: { found: true, doExchangedAt: null, doCompleteAt: null },
    C3: { found: false },
    D4: { found: true, doExchangedAt: '2026-11-20T00:00:00Z', doCompleteAt: null },
  } };
  const r = await fetchKolaDo(['A1', 'B2', 'C3', 'D4'], cfg, async () => new Response(JSON.stringify(body)));
  assert.equal(r?.get('A1'), 'yes');
  assert.equal(r?.get('B2'), 'no');
  assert.equal(r?.get('C3'), 'notfound');
  assert.equal(r?.get('D4'), 'no');
});

test('fetchKolaDo chunks at 300 keys', async () => {
  let calls = 0;
  const keys = Array.from({ length: 301 }, (_, i) => `K${i}`);
  await fetchKolaDo(keys, cfg, async () => { calls++; return new Response('{"ok":true,"items":{}}'); });
  assert.equal(calls, 2);
});

import fs from 'node:fs';
import vm from 'node:vm';

test('docBadges: ? DO when KOLA unknown, E-Office links file, ใบขน only from the manual tick', () => {
  const ctx: Record<string, any> = {};
  vm.runInNewContext(fs.readFileSync(new URL('../public/doc-badges.js', import.meta.url), 'utf8'), ctx);
  const docs = {
    AMP0572751A: { do: 'unknown', decl: { id: '1', url: 'https://x/a.pdf', fileName: 'A031.pdf' }, eoffice: { id: '2', url: 'https://x/e.pdf', fileName: 'E.pdf' }, declMark: null },
    AMP1: { do: 'yes', decl: null, eoffice: null, declMark: { by: 'mgr', at: '2026-12-02T03:00:00Z' } }
  };
  const html: string = ctx.docBadges(docs, 'amp 0572751a');
  assert.match(html, /\? DO/);
  assert.match(html, /href="https:\/\/x\/e\.pdf"[^>]*>✓ E-Office/);
  assert.doesNotMatch(html, /ใบขน/, 'ไฟล์ใบขนจาก KOLA ไม่นับแล้ว');
  assert.match(ctx.docBadges(docs, 'AMP1'), /✓ ใบขน/);
  assert.match(ctx.docBadges(docs, 'amp 0572751a', { toggle: true }), /data-act="decl"[^>]*data-on="0"[^>]*>\+ ใบขน/);
  assert.match(ctx.docBadges(docs, 'AMP1', { toggle: true }), /data-on="1"[^>]*>✓ ใบขน/);
  assert.equal(ctx.docBadges(docs, 'NOPE'), '');
});

test('cleanImport keeps a valid ETA and blanks a bad one without failing the row', () => {
  const [ok, bad] = cleanImport([
    { transportDate: '2026-12-03', eta: '2026-11-22', bl: 'AMP0571774', containers: 'CMAU5662684' },
    { transportDate: '2026-12-03', eta: '22/11/2026', bl: 'AMP0574966', containers: 'CMAU7295485' }
  ]);
  assert.equal(ok.eta, '2026-11-22');
  assert.equal(bad.eta, '');
  assert.equal(bad.error, undefined);
});

import { hasCosts } from '../src/lib/transport-clean';

/** ERP-KOLA ลบ BL ออกจากตารางขนส่ง — แถวที่ SHIPME กรอกค่าใช้จ่าย / หมายเหตุ / วันส่งเอกสารแล้ว ต้องยืนยันก่อน (force) */
test('hasCosts: zero row is safe to remove, any cost/note/doc date is not', () => {
  const zero = { doFee: 0, dem: 0, extraMovement: 0, storage: 0, liftOn: 0, liftOff: 0, overtime: 0, sealFee: 0,
    prb: 0, prbService: 0, detention: 0, repairFee: 0, note: '', docSentDate: '' };
  assert.equal(hasCosts(zero), false);
  assert.equal(hasCosts({ ...zero, storage: 500 }), true);
  assert.equal(hasCosts({ ...zero, note: 'x' }), true);
  assert.equal(hasCosts({ ...zero, docSentDate: '2026-12-01' }), true);
  assert.equal(hasCosts({ ...zero, note: '   ' }), false);
});
