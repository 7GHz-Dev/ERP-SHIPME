/**
 * กระดิ่งแจ้งเตือน + pop-up + เสียงเตือน: การเปลี่ยนแพลนลากตู้จาก ERP KOLA (หน้ากลางแพลนลากตู้ของ KOLA)
 * ผู้ใช้กำหนด 9 ธ.ค. 69 — เริ่มจากคำขอยกเลิก (Request Cancellation) แล้วขยายเป็นทุกการเปลี่ยนแพลน:
 *   ส่งแพลนใหม่ · แก้ไข · เลื่อนวันลาก (Confirm) · ขอยกเลิก (Request Cancellation)
 * แบบ Facebook: กระดิ่งที่หัวหน้า · ตัวเลขแดง = ยังไม่อ่าน · กดดูรายการ · ชื่อแท็บขึ้น (N)
 *
 * ไฟล์เดียวกันใช้ 2 ระบบ — แก้ที่หนึ่งให้คัดลอกไปอีกที่ด้วย:
 *   ERP-SHIPME public/kola-notices.js (admin.html · kola-rounds.js เรียก mount)
 *   ERP-TTN    public/js/kola-notices.js (shell.js เรียก mount)
 *
 * KolaNotices.mount({ system, user, anchor, load, go, goLabel, hint, ack, ackHint, every }) → { refresh, seen }
 *   anchor = element ที่จะวางกระดิ่งไว้หน้า · load(known) → Promise<notice[]> (14 วันล่าสุด ระบบเป็นคนสร้าง)
 *   notice = { id, sentAt, receivedAt, by, reason, pending, ackedBy, ackedAt, items }
 *     items = [{ action: add|edit|move|remove, bl, prevBl, customer, date, fromDate, source, boxes, test, fields: { ช่อง: [เดิม, ใหม่] } }]
 *     known = id ของรอบที่เบราว์เซอร์นี้จำรายการไว้แล้ว — ระบบส่งรอบนั้นมาไม่มี items ได้ (รายการของรอบไม่เปลี่ยนหลัง KOLA ส่ง)
 *   go()   = พาไปหน้าที่กดรับทราบ / จัดการได้ (ไม่ส่ง = ไม่มีปุ่ม) · hint = บอกว่าต้องทำอะไรต่อในระบบนั้น
 *   ack(ids) → Promise<ข้อความผล> = "✅ รับทราบและปรับแพลน" ใน pop-up / กระดิ่งได้เลย ไม่ต้องไปกดซ้ำที่หน้า Sale / แพลนงาน (ผู้ใช้กำหนด 13 ธ.ค. 69)
 *     ส่งเฉพาะผู้ที่มีสิทธิ์รับทราบในระบบนั้น (ไม่ส่ง = ปุ่มไปหน้ารับทราบแบบเดิม) · ids = ทุกรอบที่ยังรอรับทราบ (ระบบปรับตามลำดับเวลาที่ KOLA ส่ง)
 *     reject(Error) = ปรับไม่สำเร็จ แสดงข้อความใน pop-up กดใหม่ได้ · ackHint = ข้อความแทน hint สำหรับผู้ที่กดได้
 *   seen(ids) = คนนี้เห็นรอบเหล่านี้แล้ว (เช่น เพิ่งกดรับทราบที่หน้าระบบ) — ไม่เด้ง pop-up ซ้ำ
 *
 * กติกา
 *   - ถามใหม่ทุก 30 วินาที และทุกครั้งที่กลับมาที่แท็บ
 *   - ยังไม่อ่าน = คนนี้ยังไม่เคยเห็น และ (ยังรอรับทราบในระบบ หรือมาหลังจากเครื่องนี้เริ่มใช้กระดิ่ง)
 *   - pop-up เด้งทุกการเปลี่ยนที่ยังไม่อ่าน พร้อมเสียง (1 ครั้งต่อรอบ ทุกแท็บรวมกัน) — รอบที่คนอื่นรับทราบไปแล้วก็เด้ง (ยังไม่เห็น)
 *     คลิกพื้นหลังไม่ปิด ต้องกดปุ่ม · ปิด pop-up / กดรายการ / "อ่านทั้งหมดแล้ว" = เห็นแล้ว
 *   - "เห็นแล้ว" + รายการของรอบ เก็บในเบราว์เซอร์ (localStorage) — เครื่องใหม่จะเด้งรอบที่ยังรอรับทราบอีกครั้ง
 *   - เสียงสร้างด้วย Web Audio (ไม่มีไฟล์เสียง) · เบราว์เซอร์ให้ดังได้หลังคลิกหน้านั้นแล้ว 1 ครั้ง · ปิด / เปิด / ทดสอบเสียงที่กระดิ่ง
 */
(function (root) {
  'use strict';
  var KEEP = 300;
  /** ลำดับความสำคัญ (หัวข้อ / ไอคอน / ลำดับในตาราง): ยกเลิก → เลื่อนวัน → แก้ไข → ใหม่ */
  var ACTIONS = ['remove', 'move', 'edit', 'add'];
  var KIND = {
    remove: { label: 'ขอยกเลิก', title: 'ERP KOLA ขอยกเลิกแพลน', chip: 'ยกเลิก', ico: '🚫' },
    move: { label: 'เลื่อนวันลาก', title: 'ERP KOLA เลื่อนวันลาก', chip: 'เลื่อนวัน', ico: '📅' },
    edit: { label: 'แก้ไขแพลน', title: 'ERP KOLA แก้ไขแพลน', chip: 'แก้ไข', ico: '✏️' },
    add: { label: 'ส่งแพลนใหม่', title: 'ERP KOLA ส่งแพลนใหม่', chip: 'ใหม่', ico: '🆕' }
  };
  /** ช่องที่ KOLA แก้ (SHIPME + TTN) — bl / transportDate แสดงที่อื่นแล้ว (เลข BL เดิม · วันลาก) */
  var FIELD = {
    source: 'ไฟล์งาน', containers: 'ตู้', quantity: 'จำนวนตู้', eta: 'ETA', port: 'ท่า', customer: 'ชิปเปอร์', vessel: 'สายเรือ',
    vesselName: 'เรือ', sheetCustomer: 'PIC', weightKg: 'น้ำหนัก', destination: 'ปลายทาง'
  };

  // ---------- ฟังก์ชันล้วน (ERP-SHIPME test/kola-notices.test.ts · ERP-TTN tests/unit/kolaNotices.test.js) ----------
  function readState(raw, now) {
    try {
      var v = JSON.parse(raw);
      if (v && Array.isArray(v.seen) && typeof v.since === 'string' && !isNaN(Date.parse(v.since))) {
        return { seen: v.seen.filter(function (x) { return typeof x === 'string' && x; }).slice(0, KEEP), since: v.since };
      }
    } catch (e) { /* ค่าเสีย = เริ่มใหม่ */ }
    return { seen: [], since: new Date(now).toISOString() };
  }
  function setOf(ids) { var s = {}; ids.forEach(function (id) { s[id] = true; }); return s; }
  function unreadOf(list, st) {
    var seen = setOf(st.seen), since = Date.parse(st.since);
    return list.filter(function (n) { return !seen[n.id] && (n.pending || Date.parse(n.receivedAt) >= since); });
  }
  /** pop-up = ทุกการเปลี่ยนที่คนนี้ยังไม่อ่าน (รวมรอบที่คนอื่นรับทราบไปแล้ว — Fleet / ผู้จัดการอีกคนต้องเห็นด้วย) */
  function popupOf(list, st) { return unreadOf(list, st); }
  function markSeen(st, ids) {
    var out = [], s = {};
    ids.concat(st.seen).forEach(function (id) { if (id && !s[id]) { s[id] = true; out.push(id); } });
    return { seen: out.slice(0, KEEP), since: st.since };
  }
  /** รอบที่ยังไม่เคยมีเสียงเตือน (rang = ที่ดังไปแล้วจากทุกแท็บของเบราว์เซอร์นี้) */
  function ringOf(pop, rang) {
    var r = setOf(rang);
    return pop.map(function (n) { return n.id; }).filter(function (id) { return !r[id]; });
  }
  function badgeText(k) { return k > 9 ? '9+' : k > 0 ? String(k) : ''; }
  function titleWith(base, k) { return k > 0 ? '(' + k + ') ' + base : base; }
  function pad(x) { return (x < 10 ? '0' : '') + x; }
  /** d/m HH:MM เวลาไทย (ไทยไม่มีเวลาออมแสง = UTC+7 เสมอ) */
  function whenText(iso) {
    var ms = Date.parse(iso);
    if (isNaN(ms)) return '';
    var t = new Date(ms + 7 * 3600000);
    return t.getUTCDate() + '/' + (t.getUTCMonth() + 1) + ' ' + pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes());
  }
  function relTime(iso, now) {
    var ms = Date.parse(iso);
    if (isNaN(ms)) return '';
    var s = (now - ms) / 1000;
    if (s < 60) return 'เมื่อสักครู่';
    if (s < 3600) return Math.floor(s / 60) + ' นาทีที่แล้ว';
    if (s < 86400) return Math.floor(s / 3600) + ' ชั่วโมงที่แล้ว';
    if (s < 7 * 86400) return Math.floor(s / 86400) + ' วันที่แล้ว';
    return whenText(iso);
  }
  function dm(d) { return /^\d{4}-\d{2}-\d{2}/.test(d || '') ? Number(d.slice(8, 10)) + '/' + Number(d.slice(5, 7)) : '–'; }
  function str(v, max) { return String(v == null ? '' : v).slice(0, max); }
  function cleanItem(i) {
    if (!i || typeof i !== 'object' || !str(i.bl, 120).trim()) return null;
    var action = i.action == null || i.action === '' ? 'remove' : i.action;   // ไม่มีชนิด = แบบก่อนขยาย (มีแต่คำขอยกเลิก)
    if (ACTIONS.indexOf(action) < 0) return null;
    var fields = {};
    if (i.fields && typeof i.fields === 'object' && !Array.isArray(i.fields)) {
      Object.keys(i.fields).slice(0, 20).forEach(function (k) {
        var v = i.fields[k];
        if (Array.isArray(v)) fields[str(k, 40)] = [str(v[0], 120), str(v[1], 120)];
      });
    }
    return {
      action: action, bl: str(i.bl, 120), prevBl: str(i.prevBl, 120), customer: str(i.customer, 200), date: str(i.date, 10),
      fromDate: str(i.fromDate, 10), source: str(i.source, 40), boxes: Math.max(0, Math.round(Number(i.boxes) || 0)), test: Boolean(i.test),
      fields: fields
    };
  }
  function cleanItems(items) { return items.slice(0, 200).map(cleanItem).filter(Boolean); }
  /** ข้อมูลจากเซิร์ฟเวอร์ใช้เป็นข้อความล้วน · ใหม่ก่อน · items = null เมื่อไม่ได้ส่งมา (เบราว์เซอร์นี้จำไว้แล้ว — fillBodies) */
  function clean(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(function (n) { return n && typeof n === 'object' && n.id; }).map(function (n) {
      return {
        id: str(n.id, 80), sentAt: str(n.sentAt, 40), receivedAt: str(n.receivedAt || n.sentAt, 40), by: str(n.by, 80),
        reason: str(n.reason, 200), pending: Boolean(n.pending), ackedBy: str(n.ackedBy, 80), ackedAt: n.ackedAt ? str(n.ackedAt, 40) : null,
        items: Array.isArray(n.items) ? cleanItems(n.items) : null
      };
    }).sort(function (a, b) { return (Date.parse(b.sentAt) || 0) - (Date.parse(a.sentAt) || 0); });
  }
  /** รายการของรอบที่เบราว์เซอร์นี้จำไว้ { id: { reason, items } } — ตรวจแบบเดียวกับข้อมูลจากเซิร์ฟเวอร์ */
  function readBodies(raw) {
    var out = {};
    try {
      var v = JSON.parse(raw);
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        Object.keys(v).slice(0, 100).forEach(function (id) {
          var b = v[id];
          if (b && typeof b === 'object' && Array.isArray(b.items)) out[str(id, 80)] = { reason: str(b.reason, 200), items: cleanItems(b.items) };
        });
      }
    } catch (e) { /* ค่าเสีย = ขอรายการใหม่ทั้งหมด */ }
    return out;
  }
  /** เติมรายการของรอบที่ไม่ได้ส่งมาจากที่จำไว้ · จำรอบที่ส่งมา · ลืมรอบที่ไม่อยู่ในรายการแล้ว → { list, cache } */
  function fillBodies(list, cache) {
    var next = {};
    var out = list.map(function (n) {
      if (n.items) { next[n.id] = { reason: n.reason, items: n.items }; return n; }
      var c = cache[n.id];
      if (!c) return Object.assign({}, n, { items: [] });   // ไม่อยู่ในที่จำ = ไม่บอกว่ามี รอบหน้าขอใหม่
      next[n.id] = c;
      return Object.assign({}, n, { items: c.items, reason: n.reason || c.reason });
    });
    return { list: out, cache: next };
  }
  function blKey(bl) { return String(bl).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  /** ชนิดการเปลี่ยนที่มี เรียงตามความสำคัญ + จำนวน BL (BL เดียวกันหลายวันลาก = 1) */
  function kindsOf(items) {
    var by = {};
    (items || []).forEach(function (i) { (by[i.action] = by[i.action] || {})[blKey(i.bl)] = true; });
    return ACTIONS.filter(function (a) { return by[a]; }).map(function (a) { return { action: a, bls: Object.keys(by[a]).length }; });
  }
  function kindsText(items) { return kindsOf(items).map(function (k) { return KIND[k.action].label + ' ' + k.bls + ' BL'; }).join(' · '); }
  function headline(n) { return 'ERP KOLA ' + (kindsText(n.items) || 'เปลี่ยนแพลน'); }
  function topKind(n) { var k = kindsOf(n.items); return k.length ? k[0].action : ''; }
  function allItems(list) { return list.reduce(function (all, n) { return all.concat(n.items || []); }, []); }
  function modalTitle(list) {
    var k = kindsOf(allItems(list));
    return k.length === 1 ? KIND[k[0].action].title : 'ERP KOLA เปลี่ยนแพลน';
  }
  function count(s) { return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean).length; }
  function num(s) { var t = String(s).replace(/,/g, '').trim(); return /^\d+(\.\d+)?$/.test(t) ? Number(t).toLocaleString('en-US') : s; }
  /** สิ่งที่ KOLA เปลี่ยนใน BL นั้น เป็นคำ — "เลข BL เดิม … · ท่า C3 → KERRY · ตู้ 2 → 3" */
  function changeText(i) {
    var f = i.fields || {}, out = [];
    if (f.carry) out.push(f.carry[1] || 'ยกเลิกตกค้าง');   // ตู้ตกค้าง: ลากไม่ทันวันแพลน KOLA ย้ายทั้ง BL ไปวันใหม่
    if (i.prevBl) out.push('เลข BL เดิม ' + i.prevBl);
    Object.keys(f).forEach(function (k) {
      var a = f[k][0], b = f[k][1];
      if (k === 'containers') {
        var na = count(a), nb = count(b);
        out.push(na === nb ? 'เปลี่ยนเลขตู้' : 'ตู้ ' + na + ' → ' + nb);
      } else if (k === 'quantity' && f.containers) {
        /* จำนวนตู้บอกในตู้แล้ว */
      } else if (k === 'eta') out.push('ETA ' + dm(a) + ' → ' + dm(b));
      else if (k === 'weightKg') out.push('น้ำหนัก ' + (a ? num(a) : '–') + ' → ' + (b ? num(b) : '–'));
      else if (FIELD[k]) out.push(FIELD[k] + ' ' + (a || '–') + ' → ' + (b || '–'));
    });
    return out.join(' · ');
  }
  function blList(n, max) {
    var seen = {}, bls = [];
    (n.items || []).forEach(function (i) { if (!seen[blKey(i.bl)]) { seen[blKey(i.bl)] = true; bls.push(i.bl); } });
    return bls.slice(0, max).join(', ') + (bls.length > max ? ' +' + (bls.length - max) : '');
  }
  function srcShort(s) { return s === 'MAESOT FREEZONE' ? 'MSFZ' : s; }
  /** เรียงรายการในตารางตามความสำคัญ (คงลำดับเดิมในชนิดเดียวกัน) */
  function byKind(items) {
    return items.map(function (i, k) { return [ACTIONS.indexOf(i.action), k, i]; })
      .sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; }).map(function (x) { return x[2]; });
  }

  // ---------- เสียงเตือน (Web Audio — ไม่มีไฟล์เสียง) ----------
  var audio = { ctx: null };
  function ctxOf() {
    if (!audio.ctx) {
      var AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      try { audio.ctx = new AC(); } catch (e) { return null; }
    }
    return audio.ctx;
  }
  /** เบราว์เซอร์ให้เสียงดังได้หลังผู้ใช้แตะหน้านั้นแล้ว — ปลดล็อกทุกครั้งที่คลิก / แตะ / กดแป้น */
  function unlock() {
    var c = ctxOf();
    if (c && c.state === 'suspended') c.resume().catch(function () { /* ยังไม่ให้ */ });
  }
  function tone(c, at, freq, dur) {
    var o = c.createOscillator(), g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, at);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.32, at + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g);
    g.connect(c.destination);
    o.start(at);
    o.stop(at + dur + 0.05);
  }
  /** "ติ๊ง-ต่อง ติ๊ง-ต่อง" ราว 1 วินาที → Promise<boolean> ดังหรือไม่ (ไม่ดัง = เบราว์เซอร์ยังไม่ให้ / ไม่มี Web Audio) */
  function chime() {
    var c = ctxOf();
    if (!c) return Promise.resolve(false);
    var asked = Date.now();
    var ready = c.state === 'running' ? Promise.resolve() : c.resume();
    return Promise.race([ready, new Promise(function (r) { setTimeout(r, 600); })]).then(function () {
      // resume ที่รอจนผู้ใช้คลิกทีหลังไม่เล่นย้อนหลัง (เสียงจะดังตอนกดปิด pop-up ซึ่งแปลก)
      if (c.state !== 'running' || Date.now() - asked > 1500) return false;
      var t = c.currentTime + 0.03;
      [[880, 0], [1318.5, 0.17], [880, 0.5], [1318.5, 0.67]].forEach(function (p) { tone(c, t + p[1], p[0], 0.3); });
      return true;
    }).catch(function () { return false; });
  }

  // ---------- หน้าจอ ----------
  var MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return MAP[ch]; }); }
  var BELL = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path fill="currentColor" '
    + 'd="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6v-5a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z"/></svg>';
  var CSS = [
    '.kn-bell{position:relative;display:inline-flex;align-items:center;justify-content:center;flex:none;width:40px;height:40px;margin:0;padding:0;border:0;border-radius:50%;background:#e4e6eb;color:#1c1e21;cursor:pointer;vertical-align:middle;box-shadow:none}',
    '.kn-bell:hover{background:#d8dadf}',
    '.kn-bell[aria-expanded="true"]{background:#dbe7f2;color:#0866ff}',
    '.kn-bell.kn-wait{color:#dc2626}',
    '.kn-bell.kn-ring svg{animation:kn-ring .8s ease-in-out 3;transform-origin:50% 3px}',
    '.kn-badge{position:absolute;top:-5px;right:-7px;min-width:20px;height:20px;padding:0 6px;box-sizing:border-box;border-radius:10px;background:#e41e3f;color:#fff;font:700 12px/20px system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px #fff}',
    '.kn-badge[hidden],.kn-panel[hidden]{display:none}',
    '.kn-panel{position:fixed;z-index:9990;width:380px;max-width:calc(100vw - 16px);max-height:min(600px,calc(100vh - 80px));overflow:auto;box-sizing:border-box;padding:8px;background:#fff;color:#050505;border-radius:10px;box-shadow:0 12px 28px rgba(0,0,0,.22),0 2px 4px rgba(0,0,0,.1);font-size:14px;line-height:1.35;text-align:left;font-weight:400}',
    '.kn-ph{display:flex;align-items:center;justify-content:space-between;padding:4px 8px}',
    '.kn-ph b{font-size:22px}',
    '.kn-link{margin:0;border:0;background:none;color:#0866ff;font:inherit;font-size:13px;cursor:pointer;padding:4px 6px;border-radius:6px;box-shadow:none}',
    '.kn-link:hover{background:#f2f2f2}',
    '.kn-link:disabled{color:#bcc0c4;cursor:default;background:none}',
    '.kn-tabs{display:flex;gap:6px;padding:4px 8px 8px}',
    '.kn-tabs button{margin:0;border:0;border-radius:18px;padding:6px 12px;background:none;color:#050505;font:inherit;font-weight:600;cursor:pointer;box-shadow:none}',
    '.kn-tabs button[aria-selected="true"]{background:#ebf5ff;color:#0866ff}',
    '.kn-wait-row{margin:0 4px 6px;padding:8px 10px;border-radius:8px;background:#fff7ed;color:#9a3412;font-size:13px}',
    '.kn-item{display:flex;gap:10px;align-items:flex-start;width:100%;box-sizing:border-box;margin:0;padding:8px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;box-shadow:none}',
    '.kn-item:hover{background:#f2f2f2}',
    '.kn-item.kn-unread{background:#eef5ff}',
    '.kn-item.kn-unread:hover{background:#e3eefc}',
    '.kn-ico{flex:none;display:flex;align-items:center;justify-content:center;width:46px;height:46px;border-radius:50%;background:#e4e6eb;font-size:22px}',
    '.kn-k-remove{background:#fde8e8;color:#991b1b}',
    '.kn-k-move{background:#dbeafe;color:#1e40af}',
    '.kn-k-edit{background:#fef3c7;color:#92400e}',
    '.kn-k-add{background:#dcfce7;color:#166534}',
    '.kn-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}',
    '.kn-text{overflow-wrap:anywhere}',
    '.kn-reason{color:#b91c1c;font-size:13px;overflow-wrap:anywhere}',
    '.kn-meta{color:#65676b;font-size:12px}',
    '.kn-unread .kn-when{color:#0866ff;font-weight:700}',
    '.kn-dot{flex:none;width:12px;height:12px;margin-top:18px;border-radius:50%;background:#0866ff}',
    '.kn-chip{display:inline-block;margin-left:4px;padding:0 7px;border-radius:9px;background:#e5e7eb;color:#374151;font-size:11px;font-weight:700;line-height:18px;white-space:nowrap}',
    '.kn-chip-wait{background:#fef3c7;color:#92400e}',
    '.kn-chip-ok{background:#dcfce7;color:#166534}',
    '.kn-kind{display:inline-block;margin-right:4px;padding:0 6px;border-radius:6px;font-size:11px;font-weight:700;line-height:18px;white-space:nowrap}',
    '.kn-empty{padding:24px 8px;text-align:center;color:#65676b}',
    '.kn-pf{display:flex;justify-content:space-between;margin-top:6px;padding:6px 4px 0;border-top:1px solid #e4e6eb}',
    '.kn-overlay{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(15,23,42,.55)}',
    '.kn-modal{width:100%;max-width:640px;max-height:calc(100vh - 32px);overflow:auto;box-sizing:border-box;background:#fff;color:#111827;border-radius:14px;box-shadow:0 24px 48px rgba(0,0,0,.35);font-size:14px;line-height:1.45;text-align:left;font-weight:400;animation:kn-pop .18s ease-out}',
    '.kn-modal:focus{outline:none}',
    '.kn-mh{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:12px;padding:14px 16px;background:#dc2626;color:#fff;border-radius:14px 14px 0 0}',
    '.kn-mh.kn-info{background:#1d4ed8}',
    '.kn-mh h2{margin:0;font-size:19px;line-height:1.25;color:#fff}',
    '.kn-mh small{opacity:.92}',
    '.kn-mi{font-size:26px;line-height:1}',
    '.kn-x{flex:none;margin:0 0 0 auto;width:34px;height:34px;padding:0;border:0;border-radius:50%;background:rgba(255,255,255,.2);color:#fff;font-size:16px;cursor:pointer;box-shadow:none}',
    '.kn-x:hover{background:rgba(255,255,255,.32)}',
    '.kn-mb{padding:6px 16px}',
    '.kn-n{padding:10px 0;border-bottom:1px solid #e5e7eb}',
    '.kn-n:last-child{border-bottom:0}',
    '.kn-nh{display:flex;flex-wrap:wrap;align-items:center;gap:6px}',
    '.kn-nh span{color:#4b5563}',
    '.kn-why{margin:6px 0;padding:8px 10px;border-radius:8px;background:#fef2f2;color:#991b1b;font-weight:600;overflow-wrap:anywhere}',
    '.kn-why.kn-none{background:#f3f4f6;color:#6b7280;font-weight:400}',
    '.kn-tbl{width:100%;margin-top:4px;border-collapse:collapse;font-size:13px;background:none}',
    '.kn-tbl th{padding:4px 6px;border:0;border-bottom:1px solid #e5e7eb;background:none;color:#6b7280;font-weight:600;text-align:left}',
    '.kn-tbl td{padding:5px 6px;border:0;border-bottom:1px solid #f3f4f6;background:none;color:#111827;text-align:left;vertical-align:top}',
    '.kn-tbl tr.kn-has-sub td{border-bottom:0}',
    '.kn-tbl tr.kn-sub td{padding-top:0;color:#4b5563;font-size:12px;overflow-wrap:anywhere}',
    '.kn-bl{font-family:ui-monospace,Menlo,Consolas,monospace;font-weight:700;white-space:nowrap}',
    '.kn-mf{position:sticky;bottom:0;padding:12px 16px;background:#fff;border-top:1px solid #e5e7eb;border-radius:0 0 14px 14px}',
    '.kn-hint{margin:0 0 8px;color:#4b5563;font-size:13px}',
    '.kn-note{margin:0 0 8px;color:#92400e;font-size:13px}',
    '.kn-btns{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}',
    '.kn-btn{margin:0;border:1px solid #d1d5db;background:#fff;color:#111827;border-radius:8px;padding:9px 16px;font:inherit;font-weight:600;cursor:pointer;box-shadow:none}',
    '.kn-btn:hover{background:#f9fafb}',
    '.kn-btn:disabled,.kn-link:disabled{opacity:.6;cursor:wait}',
    '.kn-done-row{background:#ecfdf5;color:#065f46;white-space:pre-line}',
    '.kn-note{white-space:pre-line}',
    '.kn-primary{background:#dc2626;border-color:#dc2626;color:#fff}',
    '.kn-primary:hover{background:#b91c1c}',
    '.kn-primary.kn-info{background:#1d4ed8;border-color:#1d4ed8}',
    '.kn-primary.kn-info:hover{background:#1e40af}',
    '.kn-bell:focus-visible,.kn-btn:focus-visible,.kn-item:focus-visible,.kn-link:focus-visible,.kn-x:focus-visible,.kn-tabs button:focus-visible{outline:3px solid #0866ff;outline-offset:2px}',
    '@keyframes kn-pop{from{transform:scale(.94);opacity:0}to{transform:none;opacity:1}}',
    '@keyframes kn-ring{0%,100%{transform:rotate(0)}15%{transform:rotate(16deg)}30%{transform:rotate(-14deg)}45%{transform:rotate(10deg)}60%{transform:rotate(-8deg)}75%{transform:rotate(4deg)}}',
    '@media (max-width:520px){.kn-btns .kn-btn{flex:1}.kn-bell{width:36px;height:36px}.kn-mb{padding:6px 10px}.kn-tbl th,.kn-tbl td{padding:4px 3px}}',
    '@media (prefers-reduced-motion:reduce){.kn-modal,.kn-bell.kn-ring svg{animation:none}}'
  ].join('\n');

  function safeStorage() {
    var ls = null;
    try { ls = root.localStorage; } catch (e) { ls = null; }
    return {
      get: function (k) { try { return ls ? ls.getItem(k) : null; } catch (e) { return null; } },
      set: function (k, v) { try { if (ls) ls.setItem(k, v); } catch (e) { /* เต็ม / ปิดไว้ */ } }
    };
  }

  function mount(opts) {
    var doc = root.document;
    if (!doc || !opts || !opts.anchor || !opts.anchor.parentNode || typeof opts.load !== 'function') return null;
    var store = safeStorage();
    var key = 'kola-notices:' + (opts.system || 'erp') + ':' + (opts.user || 'user');
    var rangKey = key + ':rang', soundKey = 'kola-notices:sound';
    var bodyKey = 'kola-notices:' + (opts.system || 'erp') + ':bodies';   // รายการของรอบ — เหมือนกันทุกผู้ใช้ของระบบนั้น
    var st = readState(store.get(key), Date.now());
    store.set(key, JSON.stringify(st));
    var list = [], loaded = false, busy = false, lastLoad = 0, view = 'all', panelOpen = false, modal = null;
    /** กำลังรับทราบและปรับแพลน · panelNote = ผลการกดจากกระดิ่ง */
    var acking = false, panelNote = '';
    var inst = {
      refresh: function () { return load(true); },
      seen: function (ids) {
        if (Array.isArray(ids) && ids.length) save(markSeen(st, ids.filter(function (id) { return typeof id === 'string'; })));
        return inst;
      },
      /** สำหรับทดสอบ: rings = ครั้งที่เตือน · rang = ครั้งที่เสียงดังจริง */
      rings: 0, rang: 0,
      debug: function () { return { seen: st.seen.slice(), list: list.length, modal: modal ? modal.ids.slice() : null, panel: panelOpen }; }
    };

    if (!doc.getElementById('kn-css')) {
      var css = doc.createElement('style');
      css.id = 'kn-css';
      css.textContent = CSS;
      doc.head.appendChild(css);
    }
    var bell = doc.createElement('button');
    bell.type = 'button';
    bell.className = 'kn-bell';
    bell.setAttribute('aria-haspopup', 'dialog');
    bell.setAttribute('aria-expanded', 'false');
    bell.innerHTML = BELL + '<span class="kn-badge" hidden></span>';
    opts.anchor.parentNode.insertBefore(bell, opts.anchor);
    var panel = doc.createElement('div');
    panel.className = 'kn-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'การแจ้งเตือนจาก ERP KOLA');
    doc.body.appendChild(panel);

    function byId(id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }
    function soundOn() { return store.get(soundKey) !== 'off'; }
    function save(next) { st = next; store.set(key, JSON.stringify(st)); paint(); }
    function waiting() { return list.filter(function (n) { return n.pending; }).length; }
    function pendingIds() { return list.filter(function (n) { return n.pending; }).map(function (n) { return n.id; }); }
    function ackLabel() {
      var n = waiting();
      return acking ? 'กำลังปรับแพลน…' : '✅ รับทราบและปรับแพลน' + (n > 1 ? ' (' + n + ' รอบ)' : '');
    }
    /** รับทราบทุกรอบที่ยังรอ แล้วปรับแพลนในระบบนี้ทันที — ผลขึ้นใน pop-up (ถ้าเปิดอยู่) และในกระดิ่ง */
    function doAck() {
      var ids = pendingIds();
      if (!opts.ack || acking || !ids.length) return;
      acking = true;
      panelNote = '';
      paint();
      if (modal) paintModal();
      Promise.resolve().then(function () { return opts.ack(ids); }).then(function (text) {
        acking = false;
        var note = '✅ ' + (text || 'รับทราบและปรับแพลนแล้ว');
        list.forEach(function (n) { if (ids.indexOf(n.id) >= 0) n.pending = false; });   // ไม่ต้องรอถามใหม่ ปุ่มหายทันที
        panelNote = note;
        if (modal) modal.note = note;
        save(markSeen(st, ids));
        if (modal) paintModal();
        load(true);
      }, function (err) {
        acking = false;
        var note = '❗ ปรับแพลนไม่สำเร็จ: ' + ((err && err.message) || 'ลองใหม่อีกครั้ง') + ' — กดใหม่ได้';
        panelNote = note;
        if (modal) modal.note = note;
        paint();
        if (modal) paintModal();
      });
    }

    function paint() {
      var unread = unreadOf(list, st), wait = waiting();
      var badge = bell.querySelector('.kn-badge');
      badge.textContent = badgeText(unread.length);
      badge.hidden = !unread.length;
      bell.classList.toggle('kn-wait', wait > 0);
      bell.setAttribute('aria-label', 'การแจ้งเตือนจาก ERP KOLA' + (unread.length ? ' — ยังไม่อ่าน ' + unread.length : ''));
      bell.title = wait ? 'แพลนจาก ERP KOLA รอรับทราบในระบบ ' + wait + ' รอบ' : 'การแจ้งเตือนจาก ERP KOLA';
      doc.title = titleWith(doc.title.replace(/^\(\d+\+?\) /, ''), unread.length);
      if (panelOpen) paintPanel(unread, wait);
    }

    function itemHtml(n, unread, now) {
      var top = topKind(n);
      var status = n.pending ? '<span class="kn-chip kn-chip-wait">รอรับทราบ</span>'
        : '<span class="kn-chip kn-chip-ok">รับทราบแล้ว' + (n.ackedBy ? ' · ' + esc(n.ackedBy) : '') + '</span>';
      return '<button type="button" class="kn-item' + (unread ? ' kn-unread' : '') + '" data-kn="open" data-id="' + esc(n.id) + '">'
        + '<span class="kn-ico' + (top ? ' kn-k-' + top : '') + '" aria-hidden="true">' + (top ? KIND[top].ico : '🔔') + '</span>'
        + '<span class="kn-body"><span class="kn-text"><b>' + esc(headline(n)) + '</b> ' + esc(blList(n, 3)) + '</span>'
        + (n.reason ? '<span class="kn-reason">เหตุผลที่ขอยกเลิก: ' + esc(n.reason) + '</span>' : '')
        + '<span class="kn-meta"><span class="kn-when">' + esc(relTime(n.sentAt, now)) + '</span>' + (n.by ? ' · โดย ' + esc(n.by) : '') + ' ' + status + '</span></span>'
        + (unread ? '<span class="kn-dot" title="ยังไม่อ่าน"></span>' : '') + '</button>';
    }

    function paintPanel(unread, wait) {
      var u = setOf(unread.map(function (n) { return n.id; }));
      var shown = view === 'unread' ? unread : list, now = Date.now();
      panel.innerHTML = '<div class="kn-ph"><b>การแจ้งเตือน</b><button type="button" class="kn-link" data-kn="all-read"' + (unread.length ? '' : ' disabled') + '>อ่านทั้งหมดแล้ว</button></div>'
        + '<div class="kn-tabs" role="tablist"><button type="button" role="tab" data-kn="view-all" aria-selected="' + (view === 'all') + '">ทั้งหมด</button>'
        + '<button type="button" role="tab" data-kn="view-unread" aria-selected="' + (view === 'unread') + '">ยังไม่อ่าน' + (unread.length ? ' (' + unread.length + ')' : '') + '</button></div>'
        + (wait ? '<div class="kn-wait-row">⏳ แพลนจาก ERP KOLA รอรับทราบในระบบ ' + wait + ' รอบ'
          + (opts.ack ? ' <button type="button" class="kn-link" data-kn="ack"' + (acking ? ' disabled' : '') + '>' + esc(ackLabel()) + '</button>'
            : opts.go ? ' <button type="button" class="kn-link" data-kn="go">' + esc(opts.goLabel || 'ไปหน้ารับทราบ') + ' →</button>' : '') + '</div>' : '')
        + (panelNote ? '<div class="kn-wait-row kn-done-row">' + esc(panelNote) + '</div>' : '')
        + (shown.length ? shown.slice(0, 30).map(function (n) { return itemHtml(n, u[n.id], now); }).join('')
          : '<div class="kn-empty">' + (!loaded ? 'กำลังโหลด…' : view === 'unread' ? 'อ่านครบแล้ว' : 'ยังไม่มีการเปลี่ยนแพลนจาก ERP KOLA ใน 14 วันที่ผ่านมา') + '</div>')
        + '<div class="kn-pf"><button type="button" class="kn-link" data-kn="sound">' + (soundOn() ? '🔊 เสียงเตือน: เปิด' : '🔇 เสียงเตือน: ปิด') + '</button>'
        + '<button type="button" class="kn-link" data-kn="test-sound">▶ ทดสอบเสียง</button></div>';
    }

    function place() {
      var r = bell.getBoundingClientRect(), w = root.innerWidth;
      panel.style.top = Math.round(r.bottom + 8) + 'px';
      if (w < 520) { panel.style.left = '8px'; panel.style.right = '8px'; panel.style.width = 'auto'; }
      else { panel.style.left = 'auto'; panel.style.right = Math.max(8, Math.round(w - r.right - 4)) + 'px'; panel.style.width = ''; }
    }
    function openPanel() {
      panelOpen = true;
      panel.hidden = false;
      bell.setAttribute('aria-expanded', 'true');
      place();
      paint();
      load(false);
    }
    function closePanel() {
      panelOpen = false;
      panel.hidden = true;
      bell.setAttribute('aria-expanded', 'false');
    }

    function rowHtml(i) {
      var date = i.action === 'move' && i.fromDate ? dm(i.fromDate) + ' → ' + dm(i.date) : dm(i.date);
      var more = changeText(i);
      return '<tr' + (more ? ' class="kn-has-sub"' : '') + '><td><span class="kn-kind kn-k-' + i.action + '">' + esc(KIND[i.action].chip) + '</span>'
        + '<span class="kn-bl">' + esc(i.bl) + '</span>' + (i.test ? ' <span class="kn-chip">ทดสอบ</span>' : '') + '</td>'
        + '<td>' + esc(i.customer || '–') + '</td><td>' + esc(date) + (i.source ? ' · ' + esc(srcShort(i.source)) : '') + '</td><td>' + (i.boxes || '–') + '</td></tr>'
        + (more ? '<tr class="kn-sub"><td colspan="4">' + esc(more) + '</td></tr>' : '');
    }
    function noticeHtml(n) {
      var cancels = n.items.some(function (i) { return i.action === 'remove'; });
      return '<section class="kn-n"><div class="kn-nh"><b>' + esc(kindsText(n.items) || 'เปลี่ยนแพลน') + '</b>'
        + '<span>' + esc(whenText(n.sentAt)) + (n.by ? ' · โดย ' + esc(n.by) : '') + '</span>'
        + (n.pending ? '<span class="kn-chip kn-chip-wait">รอรับทราบในระบบ</span>'
          : '<span class="kn-chip kn-chip-ok">รับทราบแล้ว' + (n.ackedBy ? ' · ' + esc(n.ackedBy) : '') + (n.ackedAt ? ' ' + esc(whenText(n.ackedAt)) : '') + '</span>')
        + '</div>'
        + (cancels ? '<div class="kn-why' + (n.reason ? '' : ' kn-none') + '">' + (n.reason ? 'เหตุผลที่ขอยกเลิก: ' + esc(n.reason) : 'ไม่ได้ระบุเหตุผลที่ขอยกเลิก') + '</div>' : '')
        + (n.items.length ? '<table class="kn-tbl"><thead><tr><th>BL</th><th>ชิปเปอร์</th><th>วันลาก</th><th>ตู้</th></tr></thead><tbody>'
          + byKind(n.items).map(rowHtml).join('') + '</tbody></table>' : '')
        + '</section>';
    }
    function paintModal() {
      var shown = modal.ids.map(byId).filter(Boolean);
      if (!shown.length) { closeModal(); return; }
      var wait = shown.some(function (n) { return n.pending; });
      var items = allItems(shown);
      var info = !items.some(function (i) { return i.action === 'remove'; }) ? ' kn-info' : '';   // มีขอยกเลิก = แดง · นอกนั้น = น้ำเงิน
      var sum = kindsText(items);
      modal.el.firstChild.innerHTML = '<div class="kn-mh' + info + '"><span class="kn-mi" aria-hidden="true">' + (info ? '🔔' : '⚠️') + '</span>'
        + '<div><h2 id="kn-mt">' + esc(modalTitle(shown)) + '</h2>'
        + '<small>' + (shown.length > 1 ? shown.length + ' รอบ' + (sum ? ' · ' : '') : '') + esc(sum) + '</small></div>'
        + '<button type="button" class="kn-x" data-kn="ok" aria-label="ปิด">✕</button></div>'
        + '<div class="kn-mb" id="kn-mb">' + shown.map(noticeHtml).join('') + '</div>'
        + '<div class="kn-mf">' + ((opts.ack ? opts.ackHint || opts.hint : opts.hint) && wait ? '<p class="kn-hint">' + esc(opts.ack ? opts.ackHint || opts.hint : opts.hint) + '</p>' : '')
        + (modal.note ? '<p class="kn-note">' + esc(modal.note) + '</p>' : '')
        + '<div class="kn-btns">'
        + (opts.ack && wait ? '<button type="button" class="kn-btn kn-primary' + info + '" data-kn="ack"' + (acking ? ' disabled' : '') + '>' + esc(ackLabel()) + '</button>' : '')
        + (opts.go && wait && !opts.ack ? '<button type="button" class="kn-btn kn-primary' + info + '" data-kn="go">' + esc(opts.goLabel || 'ไปหน้ารับทราบ') + '</button>' : '')
        + '<button type="button" class="kn-btn" data-kn="ok"' + (acking ? ' disabled' : '') + '>' + (wait ? 'เห็นแล้ว ปิดหน้าต่าง' : 'ปิด') + '</button></div></div>';
    }
    function openModal(ids) {
      if (!modal) {
        var wrap = doc.createElement('div');
        wrap.className = 'kn-overlay';
        wrap.innerHTML = '<div class="kn-modal" role="alertdialog" aria-modal="true" aria-labelledby="kn-mt" aria-describedby="kn-mb" tabindex="-1"></div>';
        doc.body.appendChild(wrap);
        modal = { ids: [], el: wrap, back: doc.activeElement, note: '' };
        // คลิกพื้นหลังไม่ปิด — การเปลี่ยนแพลนต้องไม่พลาด ต้องกดปุ่ม
        wrap.addEventListener('click', function (e) {
          var b = e.target.closest ? e.target.closest('[data-kn]') : null;
          if (!b) return;
          var what = b.getAttribute('data-kn');
          if (what === 'ok') closeModal();
          else if (what === 'ack') doAck();
          else if (what === 'go') { closeModal(); opts.go(); }
        });
        wrap.addEventListener('keydown', function (e) {
          if (e.key !== 'Tab') return;
          var f = [].slice.call(wrap.querySelectorAll('button'));
          if (!f.length) return;
          var i = f.indexOf(doc.activeElement);
          if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
        });
      }
      ids.forEach(function (id) { if (modal.ids.indexOf(id) < 0) modal.ids.push(id); });
      paintModal();
      if (!modal) return;
      var first = modal.el.querySelector('[data-kn="ack"]') || modal.el.querySelector('[data-kn="go"]') || modal.el.querySelector('.kn-btn');
      if (first) first.focus();
    }
    function closeModal() {
      if (!modal) return;
      var ids = modal.ids, back = modal.back;
      modal.el.remove();
      modal = null;
      save(markSeen(st, ids));
      if (back && back.focus && doc.contains(back)) back.focus();
    }

    function rangList() {
      try { var v = JSON.parse(store.get(rangKey)); return Array.isArray(v) ? v.filter(function (x) { return typeof x === 'string'; }) : []; }
      catch (e) { return []; }
    }
    function alertNew() {
      var pop = popupOf(list, st);
      if (!pop.length) return;
      var ids = pop.map(function (n) { return n.id; });
      if (!modal || ids.some(function (id) { return modal.ids.indexOf(id) < 0; })) openModal(ids);
      var rang = rangList(), ring = ringOf(pop, rang);
      if (!ring.length) return;   // แท็บอื่นของเบราว์เซอร์นี้เตือนไปแล้ว
      store.set(rangKey, JSON.stringify(ring.concat(rang).slice(0, KEEP)));
      inst.rings += 1;
      bell.classList.remove('kn-ring');
      void bell.offsetWidth;
      bell.classList.add('kn-ring');
      if (!soundOn()) return;
      chime().then(function (ok) {
        if (ok) { inst.rang += 1; return; }
        if (modal) {
          modal.note = '🔇 เสียงเตือนยังดังไม่ได้ — เบราว์เซอร์ให้เล่นเสียงหลังคลิกที่หน้านี้ 1 ครั้ง (เปิดหน้าค้างไว้ แล้วคลิกที่ใดก็ได้ครั้งหนึ่ง ครั้งต่อไปจะมีเสียง)';
          paintModal();
        }
      });
    }

    function load(force) {
      if (busy || (!force && Date.now() - lastLoad < 5000)) return Promise.resolve(inst);
      busy = true;
      lastLoad = Date.now();
      var bodies = readBodies(store.get(bodyKey));   // อ่านใหม่ทุกครั้ง — แท็บอื่นอาจเพิ่งจำรอบใหม่ไว้
      return Promise.resolve().then(function () { return opts.load(Object.keys(bodies)); }).then(function (raw) {
        busy = false;
        loaded = true;
        var got = fillBodies(clean(raw), bodies);
        list = got.list;
        var json = JSON.stringify(got.cache);
        if (json !== store.get(bodyKey)) store.set(bodyKey, json);
        paint();
        if (modal) paintModal();
        alertNew();
        return inst;
      }, function () { busy = false; return inst; });   // ถามไม่ได้ (เน็ตหลุด / หมดเวลา) = คงรายการเดิม ลองรอบหน้า
    }

    bell.addEventListener('click', function () { if (panelOpen) closePanel(); else openPanel(); });
    panel.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-kn]') : null;
      if (!b) return;
      var what = b.getAttribute('data-kn');
      if (what === 'all-read') save(markSeen(st, list.map(function (n) { return n.id; })));
      else if (what === 'view-all' || what === 'view-unread') { view = what.slice(5); paint(); }
      else if (what === 'go') { closePanel(); opts.go(); }
      else if (what === 'ack') doAck();
      else if (what === 'sound') { store.set(soundKey, soundOn() ? 'off' : 'on'); paint(); }
      else if (what === 'test-sound') {
        unlock();
        chime().then(function (ok) { if (!ok && b.isConnected) b.textContent = 'เบราว์เซอร์นี้เล่นเสียงไม่ได้'; });
      } else if (what === 'open') {
        var n = byId(b.getAttribute('data-id'));
        if (!n) return;
        closePanel();
        save(markSeen(st, [n.id]));
        openModal([n.id]);
      }
    });
    doc.addEventListener('click', function (e) {
      if (panelOpen && !panel.contains(e.target) && !bell.contains(e.target)) closePanel();
    }, true);
    doc.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (modal) { if (!acking) closeModal(); }
      else if (panelOpen) { closePanel(); bell.focus(); }
    });
    ['pointerdown', 'keydown', 'touchstart'].forEach(function (t) { doc.addEventListener(t, unlock, { capture: true, passive: true }); });
    root.addEventListener('resize', function () { if (panelOpen) place(); });
    // อีกแท็บกด "เห็นแล้ว" — แท็บนี้ตามด้วย (ปิด pop-up ที่เห็นครบแล้ว)
    root.addEventListener('storage', function (e) {
      if (e.key !== key) return;
      st = readState(e.newValue, Date.now());
      if (modal) {
        var seen = setOf(st.seen);
        if (modal.ids.every(function (id) { return seen[id]; })) { modal.el.remove(); modal = null; }
      }
      paint();
    });
    doc.addEventListener('visibilitychange', function () { if (!doc.hidden) load(false); });
    root.setInterval(function () { load(true); }, Math.max(10000, Number(opts.every) || 30000));
    paint();
    load(true);
    return inst;
  }

  root.KolaNotices = {
    mount: mount,
    _core: {
      readState: readState, unreadOf: unreadOf, popupOf: popupOf, markSeen: markSeen, ringOf: ringOf, badgeText: badgeText,
      titleWith: titleWith, relTime: relTime, whenText: whenText, dm: dm, clean: clean, readBodies: readBodies, fillBodies: fillBodies,
      kindsText: kindsText, headline: headline, topKind: topKind, modalTitle: modalTitle, changeText: changeText, blList: blList, srcShort: srcShort
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
