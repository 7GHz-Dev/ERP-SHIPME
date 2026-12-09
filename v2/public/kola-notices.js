/**
 * กระดิ่งแจ้งเตือน + pop-up + เสียงเตือน: "ERP KOLA ขอยกเลิกแพลน" (Request Cancellation จากหน้ากลางแพลนลากตู้ของ KOLA)
 * ผู้ใช้กำหนด 9 ธ.ค. 69 — แบบ Facebook: กระดิ่งที่หัวหน้า · ตัวเลขแดง = ยังไม่อ่าน · กดดูรายการ · ชื่อแท็บขึ้น (N)
 *
 * ไฟล์เดียวกันใช้ 2 ระบบ — แก้ที่หนึ่งให้คัดลอกไปอีกที่ด้วย:
 *   ERP-SHIPME public/kola-notices.js (admin.html · kola-rounds.js เรียก mount)
 *   ERP-TTN    public/js/kola-notices.js (shell.js เรียก mount)
 *
 * KolaNotices.mount({ system, user, anchor, load, go, goLabel, hint, every }) → { refresh }
 *   anchor = element ที่จะวางกระดิ่งไว้หน้า · load() → Promise<notice[]> (14 วันล่าสุด ระบบเป็นคนสร้าง)
 *   notice = { id, sentAt, receivedAt, by, reason, pending, ackedBy, ackedAt, items: [{ bl, customer, date, source, boxes, test }] }
 *   go()   = พาไปหน้าที่กดรับทราบ / จัดการได้ (ไม่ส่ง = ไม่มีปุ่ม) · hint = บอกว่าต้องทำอะไรต่อในระบบนั้น
 *
 * กติกา
 *   - ถามใหม่ทุก 30 วินาที และทุกครั้งที่กลับมาที่แท็บ
 *   - ยังไม่อ่าน = คนนี้ยังไม่เคยเห็น และ (ยังรอรับทราบในระบบ หรือมาหลังจากเครื่องนี้เริ่มใช้กระดิ่ง)
 *   - pop-up เด้งเมื่อมีคำขอที่ยังรอรับทราบในระบบและคนนี้ยังไม่เคยเห็น พร้อมเสียง (1 ครั้งต่อคำขอ ทุกแท็บรวมกัน)
 *     คลิกพื้นหลังไม่ปิด ต้องกดปุ่ม · ปิด pop-up / กดรายการ / "อ่านทั้งหมดแล้ว" = เห็นแล้ว
 *   - "เห็นแล้ว" เก็บในเบราว์เซอร์ต่อผู้ใช้ (localStorage) — เครื่องใหม่จะเด้งคำขอที่ยังรออีกครั้ง
 *   - เสียงสร้างด้วย Web Audio (ไม่มีไฟล์เสียง) · เบราว์เซอร์ให้ดังได้หลังคลิกหน้านั้นแล้ว 1 ครั้ง · ปิด / เปิด / ทดสอบเสียงที่กระดิ่ง
 */
(function (root) {
  'use strict';
  var KEEP = 300;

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
  function popupOf(list, st) {
    var seen = setOf(st.seen);
    return list.filter(function (n) { return n.pending && !seen[n.id]; });
  }
  function markSeen(st, ids) {
    var out = [], s = {};
    ids.concat(st.seen).forEach(function (id) { if (id && !s[id]) { s[id] = true; out.push(id); } });
    return { seen: out.slice(0, KEEP), since: st.since };
  }
  /** คำขอที่ยังไม่เคยมีเสียงเตือน (rang = ที่ดังไปแล้วจากทุกแท็บของเบราว์เซอร์นี้) */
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
  /** ข้อมูลจากเซิร์ฟเวอร์ใช้เป็นข้อความล้วน · ใหม่ก่อน */
  function clean(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(function (n) { return n && typeof n === 'object' && n.id; }).map(function (n) {
      return {
        id: str(n.id, 80), sentAt: str(n.sentAt, 40), receivedAt: str(n.receivedAt || n.sentAt, 40), by: str(n.by, 80),
        reason: str(n.reason, 200), pending: Boolean(n.pending), ackedBy: str(n.ackedBy, 80), ackedAt: n.ackedAt ? str(n.ackedAt, 40) : null,
        items: (Array.isArray(n.items) ? n.items : []).filter(function (i) { return i && i.bl; }).slice(0, 200).map(function (i) {
          return {
            bl: str(i.bl, 120), customer: str(i.customer, 200), date: str(i.date, 10), source: str(i.source, 40),
            boxes: Math.max(0, Math.round(Number(i.boxes) || 0)), test: Boolean(i.test)
          };
        })
      };
    }).sort(function (a, b) { return (Date.parse(b.sentAt) || 0) - (Date.parse(a.sentAt) || 0); });
  }
  function headline(n) { return 'ERP KOLA ขอยกเลิก ' + n.items.length + ' BL'; }
  function blList(n, max) {
    var bls = n.items.map(function (i) { return i.bl; });
    return bls.slice(0, max).join(', ') + (bls.length > max ? ' +' + (bls.length - max) : '');
  }
  function srcShort(s) { return s === 'MAESOT FREEZONE' ? 'MSFZ' : s; }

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
    '.kn-ico{flex:none;display:flex;align-items:center;justify-content:center;width:46px;height:46px;border-radius:50%;background:#fde8e8;font-size:22px}',
    '.kn-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}',
    '.kn-text{overflow-wrap:anywhere}',
    '.kn-reason{color:#b91c1c;font-size:13px;overflow-wrap:anywhere}',
    '.kn-meta{color:#65676b;font-size:12px}',
    '.kn-unread .kn-when{color:#0866ff;font-weight:700}',
    '.kn-dot{flex:none;width:12px;height:12px;margin-top:18px;border-radius:50%;background:#0866ff}',
    '.kn-chip{display:inline-block;margin-left:4px;padding:0 7px;border-radius:9px;background:#e5e7eb;color:#374151;font-size:11px;font-weight:700;line-height:18px;white-space:nowrap}',
    '.kn-chip-wait{background:#fef3c7;color:#92400e}',
    '.kn-chip-ok{background:#dcfce7;color:#166534}',
    '.kn-empty{padding:24px 8px;text-align:center;color:#65676b}',
    '.kn-pf{display:flex;justify-content:space-between;margin-top:6px;padding:6px 4px 0;border-top:1px solid #e4e6eb}',
    '.kn-overlay{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(15,23,42,.55)}',
    '.kn-modal{width:100%;max-width:600px;max-height:calc(100vh - 32px);overflow:auto;box-sizing:border-box;background:#fff;color:#111827;border-radius:14px;box-shadow:0 24px 48px rgba(0,0,0,.35);font-size:14px;line-height:1.45;text-align:left;font-weight:400;animation:kn-pop .18s ease-out}',
    '.kn-modal:focus{outline:none}',
    '.kn-mh{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:12px;padding:14px 16px;background:#dc2626;color:#fff;border-radius:14px 14px 0 0}',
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
    '.kn-tbl{width:100%;border-collapse:collapse;font-size:13px;background:none}',
    '.kn-tbl th{padding:4px 6px;border:0;border-bottom:1px solid #e5e7eb;background:none;color:#6b7280;font-weight:600;text-align:left}',
    '.kn-tbl td{padding:5px 6px;border:0;border-bottom:1px solid #f3f4f6;background:none;color:#111827;text-align:left;vertical-align:top}',
    '.kn-bl{font-family:ui-monospace,Menlo,Consolas,monospace;font-weight:700;white-space:nowrap}',
    '.kn-mf{position:sticky;bottom:0;padding:12px 16px;background:#fff;border-top:1px solid #e5e7eb;border-radius:0 0 14px 14px}',
    '.kn-hint{margin:0 0 8px;color:#4b5563;font-size:13px}',
    '.kn-note{margin:0 0 8px;color:#92400e;font-size:13px}',
    '.kn-btns{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}',
    '.kn-btn{margin:0;border:1px solid #d1d5db;background:#fff;color:#111827;border-radius:8px;padding:9px 16px;font:inherit;font-weight:600;cursor:pointer;box-shadow:none}',
    '.kn-btn:hover{background:#f9fafb}',
    '.kn-primary{background:#dc2626;border-color:#dc2626;color:#fff}',
    '.kn-primary:hover{background:#b91c1c}',
    '.kn-bell:focus-visible,.kn-btn:focus-visible,.kn-item:focus-visible,.kn-link:focus-visible,.kn-x:focus-visible,.kn-tabs button:focus-visible{outline:3px solid #0866ff;outline-offset:2px}',
    '@keyframes kn-pop{from{transform:scale(.94);opacity:0}to{transform:none;opacity:1}}',
    '@keyframes kn-ring{0%,100%{transform:rotate(0)}15%{transform:rotate(16deg)}30%{transform:rotate(-14deg)}45%{transform:rotate(10deg)}60%{transform:rotate(-8deg)}75%{transform:rotate(4deg)}}',
    '@media (max-width:520px){.kn-btns .kn-btn{flex:1}.kn-bell{width:36px;height:36px}}',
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
    var st = readState(store.get(key), Date.now());
    store.set(key, JSON.stringify(st));
    var list = [], loaded = false, busy = false, lastLoad = 0, view = 'all', panelOpen = false, modal = null;
    var inst = {
      refresh: function () { return load(true); },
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

    function paint() {
      var unread = unreadOf(list, st), wait = waiting();
      var badge = bell.querySelector('.kn-badge');
      badge.textContent = badgeText(unread.length);
      badge.hidden = !unread.length;
      bell.classList.toggle('kn-wait', wait > 0);
      bell.setAttribute('aria-label', 'การแจ้งเตือนจาก ERP KOLA' + (unread.length ? ' — ยังไม่อ่าน ' + unread.length : ''));
      bell.title = wait ? 'ERP KOLA ขอยกเลิก — รอรับทราบในระบบ ' + wait + ' รายการ' : 'การแจ้งเตือนจาก ERP KOLA';
      doc.title = titleWith(doc.title.replace(/^\(\d+\+?\) /, ''), unread.length);
      if (panelOpen) paintPanel(unread, wait);
    }

    function itemHtml(n, unread, now) {
      var status = n.pending ? '<span class="kn-chip kn-chip-wait">รอรับทราบ</span>'
        : '<span class="kn-chip kn-chip-ok">รับทราบแล้ว' + (n.ackedBy ? ' · ' + esc(n.ackedBy) : '') + '</span>';
      return '<button type="button" class="kn-item' + (unread ? ' kn-unread' : '') + '" data-kn="open" data-id="' + esc(n.id) + '">'
        + '<span class="kn-ico" aria-hidden="true">🚫</span>'
        + '<span class="kn-body"><span class="kn-text"><b>' + esc(headline(n)) + '</b> ' + esc(blList(n, 3)) + '</span>'
        + (n.reason ? '<span class="kn-reason">เหตุผล: ' + esc(n.reason) + '</span>' : '')
        + '<span class="kn-meta"><span class="kn-when">' + esc(relTime(n.sentAt, now)) + '</span>' + (n.by ? ' · โดย ' + esc(n.by) : '') + ' ' + status + '</span></span>'
        + (unread ? '<span class="kn-dot" title="ยังไม่อ่าน"></span>' : '') + '</button>';
    }

    function paintPanel(unread, wait) {
      var u = setOf(unread.map(function (n) { return n.id; }));
      var shown = view === 'unread' ? unread : list, now = Date.now();
      panel.innerHTML = '<div class="kn-ph"><b>การแจ้งเตือน</b><button type="button" class="kn-link" data-kn="all-read"' + (unread.length ? '' : ' disabled') + '>อ่านทั้งหมดแล้ว</button></div>'
        + '<div class="kn-tabs" role="tablist"><button type="button" role="tab" data-kn="view-all" aria-selected="' + (view === 'all') + '">ทั้งหมด</button>'
        + '<button type="button" role="tab" data-kn="view-unread" aria-selected="' + (view === 'unread') + '">ยังไม่อ่าน' + (unread.length ? ' (' + unread.length + ')' : '') + '</button></div>'
        + (wait ? '<div class="kn-wait-row">⏳ ERP KOLA ขอยกเลิก — ยังรอรับทราบในระบบ ' + wait + ' รายการ'
          + (opts.go ? ' <button type="button" class="kn-link" data-kn="go">' + esc(opts.goLabel || 'ไปหน้ารับทราบ') + ' →</button>' : '') + '</div>' : '')
        + (shown.length ? shown.slice(0, 30).map(function (n) { return itemHtml(n, u[n.id], now); }).join('')
          : '<div class="kn-empty">' + (!loaded ? 'กำลังโหลด…' : view === 'unread' ? 'อ่านครบแล้ว' : 'ยังไม่มีคำขอยกเลิกจาก ERP KOLA ใน 14 วันที่ผ่านมา') + '</div>')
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

    function noticeHtml(n) {
      return '<section class="kn-n"><div class="kn-nh"><b>ขอยกเลิก ' + n.items.length + ' BL</b>'
        + '<span>' + esc(whenText(n.sentAt)) + (n.by ? ' · โดย ' + esc(n.by) : '') + '</span>'
        + (n.pending ? '<span class="kn-chip kn-chip-wait">รอรับทราบในระบบ</span>'
          : '<span class="kn-chip kn-chip-ok">รับทราบแล้ว' + (n.ackedBy ? ' · ' + esc(n.ackedBy) : '') + (n.ackedAt ? ' ' + esc(whenText(n.ackedAt)) : '') + '</span>')
        + '</div><div class="kn-why' + (n.reason ? '' : ' kn-none') + '">' + (n.reason ? 'เหตุผล: ' + esc(n.reason) : 'ไม่ได้ระบุเหตุผล') + '</div>'
        + '<table class="kn-tbl"><thead><tr><th>BL</th><th>ชิปเปอร์</th><th>วันลากเดิม</th><th>ตู้</th></tr></thead><tbody>'
        + n.items.map(function (i) {
          return '<tr><td class="kn-bl">' + esc(i.bl) + (i.test ? ' <span class="kn-chip">ทดสอบ</span>' : '') + '</td><td>' + esc(i.customer || '–') + '</td>'
            + '<td>' + esc(dm(i.date)) + (i.source ? ' · ' + esc(srcShort(i.source)) : '') + '</td><td>' + (i.boxes || '–') + '</td></tr>';
        }).join('') + '</tbody></table></section>';
    }
    function paintModal() {
      var shown = modal.ids.map(byId).filter(Boolean);
      if (!shown.length) { closeModal(); return; }
      var wait = shown.some(function (n) { return n.pending; });
      var bls = shown.reduce(function (k, n) { return k + n.items.length; }, 0);
      modal.el.firstChild.innerHTML = '<div class="kn-mh"><span class="kn-mi" aria-hidden="true">⚠️</span><div><h2 id="kn-mt">ERP KOLA ขอยกเลิกแพลน</h2>'
        + '<small>' + (shown.length > 1 ? shown.length + ' คำขอ · ' : '') + bls + ' BL</small></div>'
        + '<button type="button" class="kn-x" data-kn="ok" aria-label="ปิด">✕</button></div>'
        + '<div class="kn-mb" id="kn-mb">' + shown.map(noticeHtml).join('') + '</div>'
        + '<div class="kn-mf">' + (opts.hint && wait ? '<p class="kn-hint">' + esc(opts.hint) + '</p>' : '')
        + (modal.note ? '<p class="kn-note">' + esc(modal.note) + '</p>' : '')
        + '<div class="kn-btns">' + (opts.go && wait ? '<button type="button" class="kn-btn kn-primary" data-kn="go">' + esc(opts.goLabel || 'ไปหน้ารับทราบ') + '</button>' : '')
        + '<button type="button" class="kn-btn" data-kn="ok">' + (wait ? 'เห็นแล้ว ปิดหน้าต่าง' : 'ปิด') + '</button></div></div>';
    }
    function openModal(ids) {
      if (!modal) {
        var wrap = doc.createElement('div');
        wrap.className = 'kn-overlay';
        wrap.innerHTML = '<div class="kn-modal" role="alertdialog" aria-modal="true" aria-labelledby="kn-mt" aria-describedby="kn-mb" tabindex="-1"></div>';
        doc.body.appendChild(wrap);
        modal = { ids: [], el: wrap, back: doc.activeElement, note: '' };
        // คลิกพื้นหลังไม่ปิด — คำขอยกเลิกต้องไม่พลาด ต้องกดปุ่ม
        wrap.addEventListener('click', function (e) {
          var b = e.target.closest ? e.target.closest('[data-kn]') : null;
          if (!b) return;
          var what = b.getAttribute('data-kn');
          if (what === 'ok') closeModal();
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
      var first = modal.el.querySelector('[data-kn="go"]') || modal.el.querySelector('.kn-btn');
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
      return Promise.resolve().then(opts.load).then(function (raw) {
        busy = false;
        loaded = true;
        list = clean(raw);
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
      if (modal) closeModal();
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
      titleWith: titleWith, relTime: relTime, whenText: whenText, dm: dm, clean: clean, headline: headline, blList: blList, srcShort: srcShort
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
