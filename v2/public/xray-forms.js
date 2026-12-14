/**
 * ใบขวาง / ใบบันทึก / ใบขอ X-ray (ผู้ใช้กำหนด 11 ธ.ค. 69) — แทนไฟล์ Excel template/xray
 * กรอกแบบ "หน้าหลัก" ครั้งเดียว → ได้ 3 ใบพร้อมพิมพ์ (A4 · ใบขวางเป็นแนวนอน)
 * ข้อมูลตั้งต้นจากแพลนงาน (API xrayLoad): เลขตู้ · ทะเบียนหัว · คนขับ · เบอร์ · ท่า · ประเภท (เขตปลอดอากร / ผ่านแดน)
 * ร่างของแต่ละ BL + ค่าที่ใช้บ่อย (ตราตะกั่ว / สินค้า / ฝ่ายบริการฯ ของแต่ละท่า) เก็บในเบราว์เซอร์นี้ (localStorage)
 *
 * ใช้: XrayForms.mount(rootEl, { api: fn(payload) → Promise<json>, token })
 */
(function(){
  var MAX_ROWS = 12;
  var KIND = {
    FZ: { name:'เขตปลอดอากร (MAESOT FREEZONE)', importer:'MAESOT FREEZONE', dest:'เขตปลอดอากร แม่สอดฟรีโซน' },
    TR: { name:'ผ่านแดน (TRANSIT)', importer:'KOLA SHIPPING', dest:'ด่านศุลกากรแม่สอด' }
  };
  var DESTS = ['เขตปลอดอากร แม่สอดฟรีโซน', 'ด่านศุลกากรแม่สอด', 'ด่านแม่สอด'];
  // ค่าตั้งต้นตามท่า (ผู้ใช้กำหนด 11 ธ.ค. 69 ตามรูป template/xray/<ท่า>.jpg): ฝ่ายบริการศุลกากรที่ · สบศ. · ตราตะกั่ว กศก. · สินค้า
  // ใช้ทั้งเขตปลอดอากรและผ่านแดน (ไฟล์ผ่านแดน ท่า B2-B5,C3 ก็ใช้ตราตะกั่ว 910) · ท่าอื่นเลือกฝ่ายบริการฯ เองครั้งแรกแล้วระบบจำไว้
  var CAR = 'รถยนต์เก่าใช้แล้ว';
  var PORT_GROUPS = [
    { ports:['A0', 'B1'],                   office:'3', sub:'1', seal:'911', goods:'' },   // ตราตะกั่ว 911 (ผู้ใช้สั่งเพิ่ม 14 ธ.ค. 69)
    { ports:['A2', 'A3'],                   office:'3', sub:'1', seal:'911', goods:CAR },
    { ports:['B2', 'B3', 'B4', 'B5', 'C3'], office:'1', sub:'1', seal:'910', goods:CAR },
    { ports:['C1', 'C2', 'D1', 'D2'],       office:'2', sub:'1', seal:'911', goods:CAR }
  ];
  var ERR = { forbidden:'ไม่มีสิทธิ์ใช้เมนูนี้', invalid_token:'หมดเวลาเข้าสู่ระบบ — เข้าสู่ระบบใหม่', session_expired:'หมดเวลาเข้าสู่ระบบ — เข้าสู่ระบบใหม่',
    xray_short_query:'พิมพ์เลข BL อย่างน้อย 4 ตัว' };

  // ---------------- ตัวช่วย ----------------
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]; }); }
  function thaiNum(s){ return String(s == null ? '' : s).replace(/[0-9]/g, function(d){ return '๐๑๒๓๔๕๖๗๘๙'.charAt(+d); }); }
  function blKey(s){ return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  /** KG…(ONEY…) → ONEY… (เลข BL จริงในวงเล็บ) */
  function showBl(bl){ var m = String(bl || '').match(/\(([^()]+)\)\s*$/); return m ? m[1].trim() : String(bl || '').trim(); }
  /** C1C2 → C1,C2 (แบบในเอกสารเดิม) */
  function showPort(p){ p = String(p || '').trim(); return /^([A-D]\d)+$/i.test(p) ? p.toUpperCase().match(/[A-D]\d/g).join(',') : p; }
  /** ค่าตั้งต้นของท่า (C1C2 / C1,C2 → กลุ่มของ C1) · ไม่รู้จัก → null */
  function presetOf(p){
    var t = String(p || '').toUpperCase().match(/[A-D]\d/g) || [];
    for(var i = 0; i < t.length; i++) for(var j = 0; j < PORT_GROUPS.length; j++) if(PORT_GROUPS[j].ports.indexOf(t[i]) >= 0) return PORT_GROUPS[j];
    return null;
  }
  function officeOfPort(p){
    var g = presetOf(p); if(g) return g.office;
    var prefs = loadPrefs(), k = String(p || '').trim().toUpperCase();
    return k && prefs.officeByPort && prefs.officeByPort[k] || '';
  }
  /** ใส่ค่าตามท่าลงฟอร์ม · fresh = ชุดงานใหม่จากแพลน (ตามรูปทุกช่อง) · ไม่ fresh = เปลี่ยนท่าในฟอร์ม (สินค้าที่พิมพ์เองไม่ทับ) */
  function applyPort(f, fresh){
    var port = f.portRaw || f.port, g = presetOf(port);
    if(!g){ f.office = officeOfPort(port) || (fresh ? '' : f.office); return false; }
    f.office = g.office; f.sub = g.sub; f.seal = g.seal;
    if(!f.unit) f.unit = 'UNITS';
    if(fresh || !f.goods || f.goods === CAR) f.goods = g.goods;
    return true;
  }
  function refOf(office){ return 'กค ๐๕๐๙ (๓.' + thaiNum(office || '') + ') /'; }
  function pad(n){ return (n < 10 ? '0' : '') + n; }
  /** yyyy-mm-dd → dd/mm/yy (พ.ศ. 2 หลัก แบบในเอกสารเดิม) */
  function dmy(ymd){ var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || ''); return m ? m[3] + '/' + m[2] + '/' + pad((+m[1] + 543) % 100) : ''; }
  function addDay(ymd, n){ var t = Date.parse(ymd + 'T00:00:00Z'); if(isNaN(t)) return ''; return new Date(t + n * 86400000).toISOString().slice(0, 10); }
  function todayYmd(){ var t = new Date(Date.now() + 7 * 3600000); return t.toISOString().slice(0, 10); }
  function num(s){ var n = Number(String(s || '').replace(/,/g, '')); return isFinite(n) && String(s).trim() !== '' ? n : null; }
  function money(s){ var n = num(s); return n == null ? String(s || '') : n.toLocaleString('en-US', { maximumFractionDigits: 3 }); }
  function hm(t){ return String(t || '').trim(); }

  // ---------------- ที่เก็บในเบราว์เซอร์ ----------------
  function loadJson(k, d){ try { return JSON.parse(localStorage.getItem(k) || 'null') || d; } catch(e){ return d; } }
  function saveJson(k, v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} }
  function loadPrefs(){ return loadJson('xrayPrefs', {}); }
  function savePrefs(f){
    var p = loadPrefs();
    var port = String(f.portRaw || f.port || '').trim().toUpperCase(), known = !!presetOf(port);
    if(!known){   // ท่าที่มีค่าตั้งต้นแล้วไม่ต้องจำ (ค่าตามรูปของท่านั้นชนะเสมอ)
      if(f.seal) p.seal = f.seal;
      if(f.goods) p.goods = f.goods;
      if(f.sub) p.sub = f.sub;
      if(port && f.office){ p.officeByPort = p.officeByPort || {}; p.officeByPort[port] = f.office; }
    }
    if(f.unit) p.unit = f.unit;
    if(f.country) p.country = f.country;
    saveJson('xrayPrefs', p);
  }
  function drafts(){ return loadJson('xrayDrafts', {}); }
  function saveDraft(f){
    var k = blKey(f.bl); if(!k) return;
    var d = drafts(); d[k] = { f: f, at: Date.now() };
    var keys = Object.keys(d).sort(function(a, b){ return d[b].at - d[a].at; });
    keys.slice(30).forEach(function(x){ delete d[x]; });
    saveJson('xrayDrafts', d);
  }

  // ---------------- ข้อมูลฟอร์ม ----------------
  function emptyRows(){ var r = []; for(var i = 0; i < 4; i++) r.push({ c:'', plate:'', driver:'', phone:'' }); return r; }
  function blankForm(){
    var p = loadPrefs(), d = todayYmd();
    return {
      kind:'FZ', office:'', sub:p.sub || '1', ref:'', refAuto:true,
      importer:KIND.FZ.importer, declNo:'', bl:'', goods:p.goods || 'รถยนต์เก่าใช้แล้ว', packages:'', unit:p.unit || 'UNITS',
      weight:'', seal:p.seal || '', port:'', portRaw:'',
      date:d, departTime:'', arriveDate:addDay(d, 1), arriveTime:'16:00', dest:KIND.FZ.dest, country:p.country || 'พม่า',
      eoffice:'', rows:emptyRows()
    };
  }
  function fromSet(s){
    var f = blankForm();
    f.kind = /TRANSIT/i.test(s.source || '') ? 'TR' : 'FZ';
    f.importer = KIND[f.kind].importer; f.dest = KIND[f.kind].dest;
    f.bl = showBl(s.bl); f.declNo = s.declarationNo || '';
    f.portRaw = s.port || ''; f.port = showPort(s.port);
    applyPort(f, true);
    if(/^\d{4}-\d{2}-\d{2}$/.test(s.inspectDate || '')){ f.date = s.inspectDate; f.arriveDate = addDay(s.inspectDate, 1); }
    f.rows = (s.containers || []).slice(0, MAX_ROWS).map(function(c){ return { c:c.containerNo || '', plate:c.plate || '', driver:c.driverName || '', phone:c.phone || '' }; });
    if(!f.rows.length) f.rows = emptyRows();
    f.src = { bl:s.bl, date:s.inspectDate, customer:s.customer || '' };
    return f;
  }
  function filledRows(f){ return f.rows.filter(function(r){ return r.c || r.plate || r.driver || r.phone; }); }
  function boxCount(f){ var n = f.rows.filter(function(r){ return String(r.c || '').trim(); }).length; return n || filledRows(f).length; }
  function refText(f){ return f.refAuto ? refOf(f.office) : f.ref; }

  // ---------------- เอกสาร (HTML สำหรับพิมพ์) ----------------
  // จัดหน้าตามไฟล์ต้นฉบับ template_ใบขวาง.pdf / template_ใบบันทึก.pdf / template_xray.pdf (Excel · ฟอนต์ Angsana New)
  // ทุกตำแหน่งเป็น mm จากมุมซ้ายบนของกระดาษ (วัดจาก PDF ต้นฉบับ) · y = เส้นบรรทัด (เส้นประใต้ช่อง) — ตัวอักษรวางเหนือเส้นเท่าต้นฉบับ
  function n2(v){ return Math.round(v * 100) / 100; }
  function sheet(o){   // o = ระยะจากเส้นบรรทัดถึงขอบล่างกล่องตัวอักษร (mm) ของเอกสารนั้น
    var h = '', A = {
      // ข้อความคงที่ (HTML) ชิดซ้ายที่ x
      t: function(x, y, s){ h += '<div class="t" style="left:' + n2(x) + 'mm;top:' + n2(y - o) + 'mm">' + s + '</div>'; return A; },
      // ค่าที่กรอก ในช่อง x1–x2 · al: c (กลาง) | l (ชิดซ้ายที่ x1) | r (ชิดขวาที่ x2) — ยาวเกินช่องจะย่อเอง (สคริปต์ fit)
      v: function(x1, x2, y, val, al, cls){
        if(val === '' || val == null) return A;
        h += '<div class="t ' + (al || 'c') + (cls ? ' ' + cls : '') + '" style="left:' + n2(x1) + 'mm;width:' + n2(x2 - x1) + 'mm;top:' + n2(y - o) + 'mm"><span>' + esc(val) + '</span></div>';
        return A;
      },
      d: function(x1, x2, y){ h += '<i class="d" style="left:' + n2(x1) + 'mm;width:' + n2(x2 - x1) + 'mm;top:' + n2(y) + 'mm"></i>'; return A; },
      f: function(x1, x2, y, val, al, cls){ return A.d(x1, x2, y).v(x1, x2, y, val, al, cls); },
      hl: function(x1, x2, y){ h += '<i class="hl" style="left:' + n2(x1) + 'mm;width:' + n2(x2 - x1) + 'mm;top:' + n2(y) + 'mm"></i>'; return A; },
      vl: function(x, y1, y2){ h += '<i class="vl" style="left:' + n2(x) + 'mm;top:' + n2(y1) + 'mm;height:' + n2(y2 - y1) + 'mm"></i>'; return A; },
      raw: function(s){ h += s; return A; },
      out: function(){ return h; }
    };
    return A;
  }

  function docKhwang(f){
    var S = sheet(1.02), rows = filledRows(f), n = rows.length > 10 ? MAX_ROWS : 10, tr = f.kind === 'TR';
    var X = [10.8, 47.1, 85.2, 126.8, 146.1, 165.5, 190.2, 217.6, 240.4, 258.5, 284.2];
    S.t(79.4, 19.8, 'หน่วยงาน (ต้นทาง)ฝ่ายบริการศุลกากรที่').d(101.9, 240.6, 19.8).v(127.5, 133.4, 19.8, f.office)
     .t(134.6, 19.8, 'ส่วนบริการศุลกากร').v(158.7, 164.5, 19.8, f.sub).t(166.4, 19.8, 'สทบ. โทรสาร')
     .t(191.2, 30.6, 'วันที่').f(197.8, 240.4, 30.6, dmy(f.date))
     .t(13.1, 41.4, 'เรื่อง').t(22.2, 41.4, 'แจ้งการขนย้าย').t(48.0, 41.4, 'สินค้าผ่านแดน').t(72.8, 41.4, 'ของเข้านิคมอุตสาหกรรม')
     .t(111.0, 41.4, tr ? 'ของเข้า - ออก คลังสินค้าทัณฑ์บนทั่วไป' : 'ของเข้า – ออกคลังสินค้าเขตปลอดอากร');
    [41.4, 66.1, 103.0].forEach(function(x, i){
      S.raw('<i class="cb" style="left:' + x + 'mm;top:35.6mm"></i>');
      if(i === (tr ? 0 : 2)) S.raw('<i class="tick" style="left:' + x + 'mm;top:40.6mm"></i>');   // ✓ แบบต้นฉบับ = เส้นเฉียงจากมุมล่างซ้ายของช่อง
    });
    S.t(13.1, 48.0, 'เรียน').t(22.2, 48.0, 'หน่วยงาน (ปลายทาง) =').f(51.8, 116.4, 48.0, f.dest).t(117.2, 48.0, 'โทรสาร').d(126.7, 165.3, 48.0)
     .t(13.1, 54.7, 'หน่วยงานต้นทาง ขอแจ้งการ/ขนย้ายสินค้า ตามรายละเอียดดังนี้ (กรณีเนื้อที่ไม่พอลงรายการให้จัดทำใบแนบโดยมีรายละเอียดตามตาราง)');
    // ตาราง: หัว 2 บรรทัด + 10 แถว (เกิน 10 ตู้ → 12 แถวในความสูงเท่าเดิม)
    var top = 57.2, mid = 63.9, hb = 70.6, end = 134.1, rh = (end - hb) / n;
    S.hl(X[0], X[10], top).hl(X[3], X[5], mid);
    for(var i = 0; i <= n; i++) S.hl(X[0], X[10], hb + rh * i);
    X.forEach(function(x, c){ S.vl(x, c === 4 ? mid : top, end); });
    function hd(c, a, b){ S.v(X[c], X[c + 1], mid, a).v(X[c], X[c + 1], hb, b); }
    hd(0, 'ผู้นำเข้า/ผู้ส่งออก', 'หรือผู้มอบอำนาจ'); hd(1, 'เลขที่ใบขน', 'และอื่นๆ');
    S.v(X[2], X[3], 67.3, 'รายการสินค้า').v(X[3], X[5], mid, 'ปริมาณ').v(X[3], X[4], hb, 'หีบห่อ').v(X[4], X[5], hb, 'น้ำหนักรวม');
    hd(5, 'เลขทะเบียน', 'ยานพาหนะ'); hd(6, 'เลขหมาย', 'ตู้คอนเทนเนอร์'); hd(7, 'เลขหมาย กศก.', 'แถบเหล็ก RTC'); hd(8, 'จำนวน', 'ดวงตะกั่ว'); hd(9, 'วัน/เวลา', 'ที่ตรวจปล่อย');
    var y1 = hb + rh, y2 = hb + rh * 2;
    S.v(X[0], X[1], y1, f.importer).v(X[1], X[2], y1, f.declNo).v(X[2], X[3], y1, f.goods).v(X[3], X[4], y1, f.packages).v(X[4], X[5], y1, money(f.weight))
     .v(X[7], X[8], y1, f.seal).v(X[8], X[9], y1, boxCount(f) || '')
     .v(X[3], X[4], y2, f.unit).v(X[4], X[5], y2, 'KGM').v(X[8], X[9], y2, 'ดวง');
    rows.slice(0, n).forEach(function(r, j){ var y = hb + rh * (j + 1); S.v(X[5], X[6], y, r.plate).v(X[6], X[7], y, r.c); });
    S.t(36.5, 141.7, 'จึงแจ้งมาเพื่อ โปรดทราบ และเมื่อได้ตรวจสอบรับสินค้าไว้แล้ว โปรดแจ้งกลับหน่วยงานต้นทางทราบทันทีด้วย');
    sigK(S, 147.7, 154.3, 208.7);
    S.t(13.1, 161.1, 'เรียน').t(20.7, 161.1, 'หน่วยงาน ( ต้นทาง )').d(47.0, 126.9, 161.1)
     .t(48.1, 161.1, 'ฝ่ายบริการศุลกากรที่').v(73.2, 77.3, 161.1, f.office).t(78.8, 161.1, 'ส่วนบริการศุลกากร').v(103.4, 107.5, 161.1, f.sub).t(109.6, 161.1, 'สทบ.')
     .t(22.2, 167.8, 'หน่วยงาน ( ปลายทาง )').f(51.8, 108.7, 167.8, f.dest)
     .t(109.6, 167.8, 'ได้ทำการตรวจรับสินค้า ตามรายละเอียดแนบ เรียบร้อยแล้ว เมื่อวันที่').d(190.5, 197.9, 167.8).t(198.8, 167.8, 'เดือน').d(205.8, 240.4, 167.8)
     .t(13.0, 174.3, 'จึงแจ้งกลับมาเพื่อ โปรดทราบ')
     .t(13.1, 181.0, 'หมายเหตุ&nbsp; =&nbsp; กรณีที่หน่วยงานต้นทางได้ส่งโทรสารแล้วไม่ได้รับแจ้งกลับ ภายใน 3 วัน ให้หน่วยต้นทางติดตามทันที');
    sigK(S, 181.1, 187.8, 212.2);
    return '<section class="page ls k"><div class="rot">' + S.out() + '</div></section>';
  }
  function sigK(S, y1, y2, xl){ S.d(213.9, 258.7, y1).t(xl, y2, '(').d(213.9, 258.7, y2).t(259.3, y2, ')'); }

  function docMemo(f, base){
    var S = sheet(1.37), rows = filledRows(f), n = rows.length > 10 ? MAX_ROWS : 10, tr = f.kind === 'TR', cnt = boxCount(f) || '';
    S.raw('<img class="garuda" src="' + base + '/brand/garuda.jpg" alt="">')
     .t(81.5, 44.35, '<b>บันทึกข้อความ</b>').t(140.8, 44.35, '<b>E-OFFICE' + (f.eoffice ? '' : '............................') + '</b>');
    if(f.eoffice) S.d(156.0, 190.0, 44.35).v(156.5, 190.0, 44.35, f.eoffice, 'l', 'b');
    S.t(21.8, 65.1, '<b>ส่วนราชการ</b>').d(41.2, 191.6, 65.1).t(42.3, 65.1, 'ฝ่ายบริการศุลกากรที่').v(74.5, 80.7, 65.1, f.office)
     .t(83.5, 65.1, 'ส่วนบริการศุลกากร').v(112.9, 119.0, 65.1, f.sub).t(122.0, 65.1, 'สทบ.').t(133.1, 65.1, 'โทร.')
     .t(18.5, 72.2, 'ที่').d(22.7, 91.7, 72.2).v(23.6, 91.7, 72.2, refText(f), 'l').t(92.5, 72.2, 'วันที่').f(100.6, 129.2, 72.2, dmy(f.date))
     .t(18.5, 79.2, 'เรื่อง').d(25.8, 129.2, 79.2).v(26.8, 129.2, 79.2, tr ? 'แจ้งการขนย้ายใบขนสินค้าผ่านแดน' : 'แจ้งการขนย้ายใบขนสินค้าขาเข้าโดยการมัดลวด', 'l')
     .t(18.5, 86.2, 'เรียน ' + (tr ? 'สคศ. สทบ. และ' : 'ฝปป. สคศ. สทบ. และ')).d(60.3, 129.2, 86.2).v(61.3, 129.2, 86.2, f.dest, 'l')
     .t(42.2, 98.2, '๑.ด้วยบริษัท').f(60.3, 174.5, 98.2, f.importer)
     .t(18.5, 105.3, 'ได้นำสินค้า').f(35.4, 123.9, 105.3, f.goods).t(124.8, 105.3, 'ผ่านมาทางท่าเรือแหลมฉบัง');
    if(tr) S.t(18.5, 112.3, 'เพื่อไปยังประเทศ').f(42.5, 91.7, 112.3, f.country);
    else S.t(18.5, 112.3, 'เพื่อไปยัง').f(32.2, 91.7, 112.3, f.dest);
    S.t(92.5, 112.3, 'ตามใบขนสินค้าขาเข้าเลขที่').f(132.1, 174.5, 112.3, f.declNo)
     .t(18.6, 119.4, 'จำนวน').d(29.8, 82.5, 119.4).v(29.8, 59.6, 119.4, f.packages, 'r').v(61.2, 82.5, 119.4, f.unit, 'l')
     .t(83.5, 119.4, 'บรรจุในตู้คอนเทนเนอร์').t(119.8, 119.4, 'จำนวน').f(129.0, 139.8, 119.4, cnt).t(140.8, 119.4, 'ตู้')
     .t(42.3, 126.4, '๒. สินค้าดังกล่าวได้ตรวจปล่อยจาก').t(93.3, 126.4, 'ฝบศ.').v(101.2, 107.2, 126.4, f.office).t(108.7, 126.4, 'สบศ.').v(117.0, 123.0, 126.4, f.sub)
     .t(124.8, 126.4, 'ท่า').t(130.4, 126.4, '(').f(132.1, 161.8, 126.4, f.port).t(162.9, 126.4, ')')
     .t(18.5, 133.5, 'ไปยังด่าน/สำนัก').f(41.2, 91.7, 133.5, f.dest).t(92.5, 133.5, 'โดยประทับตราดวงตะกั่ว').t(131.5, 133.5, 'กศก.').v(138.0, 150.5, 133.5, f.seal)
     .t(151.2, 133.5, 'จำนวน').f(162.2, 174.5, 133.5, cnt).t(175.3, 133.5, 'ดวง')
     .t(18.5, 140.5, 'เมื่อวันที่').f(29.8, 82.5, 140.5, dmy(f.date)).t(83.5, 140.5, 'เวลา').f(91.5, 116.2, 140.5, hm(f.departTime)).t(117.0, 140.5, 'น.')
     .t(122.0, 140.5, 'และคาดว่าจะเดินทางถึงที่ทำการศุลกากร')
     .t(18.5, 147.6, 'ปลายทางวันที่').f(41.2, 82.5, 147.6, dmy(f.arriveDate)).f(91.5, 116.2, 147.6, hm(f.arriveTime)).t(117.0, 147.6, 'น.')
     .t(42.2, 154.6, '๓. รายละเอียดการขนย้ายตู้คอนเทนเนอร์');
    var X = [17.5, 32.2, 91.6, 132.2, 162.0, 191.4], top = 155.9, hb = 163.0, end = 233.3, rh = (end - hb) / n;
    S.hl(X[0], X[5], top);
    for(var i = 0; i <= n; i++) S.hl(X[0], X[5], hb + rh * i);
    X.forEach(function(x){ S.vl(x, top, end); });
    ['ลำดับที่', 'หมายเลขตู้คอนเทนเนอร์', 'ทะเบียนรถ', 'ชื่อผู้ขับขี่', 'หมายเหตุ'].forEach(function(s, c){ S.v(X[c], X[c + 1], hb, s); });
    for(var j = 0; j < n; j++){
      var r = rows[j] || {}, y = hb + rh * (j + 1);
      S.v(X[0], X[1], y, String(j + 1), 'c', 'rn').v(X[1], X[2], y, r.c).v(X[2], X[3], y, r.plate).v(X[3], X[4], y, r.driver).v(X[4], X[5], y, r.phone);
    }
    S.v(30.0, 191.5, 242.05, 'จึงเรียนมาเพื่อ โปรดทราบ และพิจารณาดำเนินการในส่วนที่เกี่ยวข้องต่อไป')
     .d(116.2, 161.8, 263.2).t(114.3, 270.2, '(').d(116.2, 161.8, 270.2).t(162.9, 270.2, ')');
    return '<section class="page pt memo">' + S.out() + '</section>';
  }

  function docXray(f){
    var S = sheet(0.85), list = filledRows(f).map(function(r){ return r.c || ''; }), cnt = boxCount(f) || '';
    var L = { a:11.7, p:19.4, l1:21.2, l2:62.7, b:63.6 }, R = { a:90.0, p:97.8, l1:99.5, l2:141.8, b:142.6 };
    function sg(P, y, label, note){
      S.t(P.a, y, '(ลงชื่อ)').d(P.l1, P.l2, y).t(P.b, y, label)
       .t(P.p, y + 6.35, '(').d(P.l1, P.l2, y + 6.35).t(P.b, y + 6.35, ')' + (note ? ' ระบุชื่อ/ตำแหน่ง/วัน เดือน ปี' : ''));
    }
    S.v(6.5, 200.8, 14.1, 'ใบขอนำตู้คอนเทนเนอร์ไปตรวจสอบด้วยเครื่องเอกซเรย์')
     .raw('<i class="bx" style="left:6.5mm;top:16mm;width:194.3mm;height:262.4mm"></i>')
     .t(137.3, 22.3, 'ฝ่ายบริการศุลกากรที่').v(166.6, 169.8, 22.3, f.office).t(172.2, 22.3, 'สบศ.').v(181.2, 184.3, 22.3, f.sub).t(187.8, 22.3, 'สทบ.')
     .t(11.7, 28.6, '<b>(๑) เจ้าหน้าที่ศุลกากร</b>')
     .t(11.7, 35.0, 'เรียนผู้จัดการท่า').v(33.8, 90.0, 35.0, f.port, 'l')
     .t(46.7, 41.3, 'ฝ่ายบริการศุลกากรที่').v(74.3, 77.3, 41.3, f.office).t(79.4, 41.3, 'สบศ.').v(88.8, 91.9, 41.3, f.sub)
     .t(94.6, 41.3, 'ขอให้จัดส่งสินค้าคอนเทนเนอร์หมายเลขดังต่อไปนี้');
    // เลขตู้ 3 คอลัมน์ × 3 แถว (เกิน 9 ตู้ → 4 คอลัมน์ × 3 แถว = 12)
    var g4 = list.length > 9, cols = g4 ? 4 : 3, slots = g4 ? MAX_ROWS : 9;
    var C = g4 ? [[11.7, 16.7, 56.0], [58.0, 63.0, 102.3], [104.3, 109.3, 148.6], [150.6, 155.6, 196.5]]
               : [[12.4, 16.2, 73.2], [74.2, 78.6, 136.3], [137.8, 141.7, 196.5]];
    for(var i = 0; i < slots; i++){
      var c = C[i % cols], y = 49.8 + 6.4 * Math.floor(i / cols);
      S.t(c[0], y, thaiNum(i + 1) + '.').d(c[1], c[2], y).v(c[1] + 1, c[2], y, list[i], 'l');
    }
    S.t(11.8, 71.0, 'ผู้นำของเข้า').d(32.6, 105.0, 71.0).v(33.5, 105.0, 71.0, f.importer, 'l')
     .t(105.9, 71.0, 'ตามใบขนเลขที่').d(129.8, 196.5, 71.0).v(130.8, 196.5, 71.0, f.declNo, 'l')
     .t(10.9, 77.3, 'B/L').f(16.2, 78.6, 77.3, f.bl).t(79.5, 77.3, 'จำนวน').f(89.9, 99.5, 77.3, cnt).t(101.2, 77.3, 'ตู้')
     .t(105.9, 77.3, 'เพื่อให้ศุลกากรตรวจสอบด้วยเครื่องเอกซเรย์ ณ ศูนย์เอกซเรย์')
     .t(11.7, 83.6, '<b>ขอภาพถ่าย X – RAY เพื่อใช้ในการประกอบพิจารณา</b>');
    sg(L, 95.3, 'เจ้าหน้าที่ศุลกากร', false);
    sg(R, 108.1, 'เจ้าหน้าที่ศุลกากร', true);
    S.t(11.7, 123.6, '<b>นอกจากนี้ให้ดำเนินการติดตั้งกุญแจอิเล็กทรอนิกส์ (e-lock) หมายเลขตู้ลำดับที่</b>').d(122.8, 190.8, 123.6);
    sg(L, 133.1, 'เจ้าหน้าที่ศุลกากร', true);
    S.d(10.6, 196.8, 145.8)
     .t(11.7, 155.25, '<b>(๒) เจ้าหน้าที่ของท่า</b>').v(46.5, 90.0, 155.25, f.port, 'l')
     .t(11.7, 161.6, 'เรียนฝ่ายบริการศุลกากรที่').v(47.7, 60.0, 161.6, f.office, 'l')
     .t(22.3, 168.4, 'ได้จัดส่งตู้คอนเทนเนอร์หมายเลขดังกล่าวจำนวน').f(99.5, 105.0, 168.4, cnt).t(109.4, 168.4, 'ตู้')
     .t(116.5, 168.4, 'เพื่อนำออกไปตรวจสอบที่ศูนย์เอกซเรย์และได้')
     .t(11.7, 174.8, 'นำออกไปเมื่อวันที่').d(38.2, 78.6, 174.8).t(79.8, 174.8, 'เวลา').d(86.8, 126.5, 174.8).t(127.4, 174.8, 'น.');
    sg(R, 187.4, 'ผู้จัดการหรือตัวแทน', true);
    S.d(10.6, 196.5, 200.1).t(11.7, 206.5, '<b>(๓) เจ้าหน้าที่ตรวจสอบศุลกากร</b>').t(28.0, 212.85, 'ผลการตรวจสอบศุลกากร')
     .t(27.9, 219.2, '(').t(36.4, 219.2, ')').t(39.2, 219.2, 'ปกติ').t(52.2, 219.2, '(').t(60.8, 219.2, ')').t(63.6, 219.2, 'มีเหตุอันควรสงสัย');
    sg(R, 225.5, 'เจ้าหน้าที่ตรวจสอบศุลกากร', true);
    S.d(10.6, 196.5, 238.2).t(11.7, 244.6, '<b>(๔) เจ้าหน้าที่ศุลกากร</b>').t(11.7, 250.9, 'เรียนผู้จัดการท่า')
     .t(11.8, 257.2, 'ได้เอกซเรย์ตู้คอนเทนเนอร์ หมายเลข').d(62.4, 157.2, 257.2).t(158.2, 257.2, 'จำนวน').d(167.9, 185.8, 257.2).t(186.7, 257.2, 'ตู้')
     .t(11.7, 263.6, 'และมีความจำเป็นที่จะต้องนำไปตรวจสอบโดยละเอียดอีกครั้ง โปรดจัดเตรียมพื้นที่ให้ดำเนินการต่อไปด้วยจักขอบคุณยิ่ง');
    sg(R, 270.0, 'เจ้าหน้าที่ตรวจสอบศุลกากร', true);
    return '<section class="page pt xr">' + S.out() + '</section>';
  }

  // ฟอนต์: Angsana New ในเครื่อง (Windows / Office) = ตรงต้นฉบับ · ไม่มี → Taviraj (OFL, ไฟล์ในเว็บ) ย่อขนาดให้กว้างเท่า Angsana
  // ตั้ง ascent/descent ให้เท่ากันทั้ง 2 ฟอนต์ → เส้นบรรทัดตรงตำแหน่งเดียวกันไม่ว่าเครื่องไหน
  var FM = 'ascent-override:92%;descent-override:24%;line-gap-override:0%';
  var FT = 'size-adjust:66%;ascent-override:139.4%;descent-override:36.4%;line-gap-override:0%';
  var DOC_CSS =
    '@font-face{font-family:XAng;font-weight:400;src:local("AngsanaNew"),local("Angsana New"),local("AngsanaUPC");' + FM + '}' +
    '@font-face{font-family:XAng;font-weight:700;src:local("AngsanaNew-Bold"),local("Angsana New Bold"),local("AngsanaUPC-Bold"),local("AngsanaUPC Bold");' + FM + '}' +
    '@font-face{font-family:XTav;font-weight:400;src:url("BASE/fonts/Taviraj-Regular.ttf") format("truetype");' + FT + '}' +
    '@font-face{font-family:XTav;font-weight:700;src:url("BASE/fonts/Taviraj-Bold.ttf") format("truetype");' + FT + '}' +
    '@font-face{font-family:XSarabun;font-weight:600;src:url("BASE/fonts/Sarabun-SemiBold.ttf") format("truetype")}' +
    '*{box-sizing:border-box}html,body{margin:0}body{background:#cbd5e1;color:#000;padding:12px 0;font-family:XAng,"Angsana New",XTav,serif}' +
    '.page{background:#fff;margin:0 auto 14px;position:relative;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.25)}' +
    '.pt{width:210mm;height:297mm}.ls{width:297mm;height:210mm}.ls .rot{position:relative;width:297mm;height:210mm;contain:strict}' +   // contain: กัน Chrome ย่อทั้งงานพิมพ์ตอนหมุนใบขวาง
    '.k{font-size:12.6pt}.memo{font-size:13.3pt}.xr{font-size:14.2pt}.xr .t b{font-size:95.5%}' +
    '.t{position:absolute;line-height:1;white-space:nowrap;transform:translateY(-100%)}.t.c{text-align:center}.t.r{text-align:right}.t.b{font-weight:700}' +
    '.d,.hl,.vl,.bx,.cb,.tick{position:absolute;display:block}.d{height:0;border-top:1px dotted #000}' +
    '.hl{height:0;border-top:1px solid #000}.vl{width:0;border-left:1px solid #000}.bx{border:1px solid #000}' +
    '.cb{width:4.5mm;height:5mm;border:1px solid #000}.tick{width:11.1mm;height:0;border-top:1px solid #000;transform-origin:0 0;transform:rotate(-44.5deg)}' +
    '.garuda{position:absolute;left:18.7mm;top:8.2mm;width:25.2mm;height:23.5mm}' +
    '@page{size:A4 portrait;margin:0}@media screen{body{zoom:var(--z,1)}}' +   // ย่อพอดีจอเฉพาะหน้าจอ — ตอนพิมพ์เต็ม A4 เสมอ
    '@media print{body{background:#fff;padding:0}.page{margin:0;box-shadow:none;break-after:page}.page:last-of-type{break-after:auto}.bar{display:none!important}' +
      // ใบขวางพิมพ์บนหน้า A4 ตั้ง แล้วหมุนเนื้อหา 90° = เหมือนพิมพ์แนวนอน (พิมพ์รวม 3 ใบในงานเดียวได้ทุกเบราว์เซอร์)
      '.ls{width:210mm;height:297mm}.ls .rot{transform:translateY(297mm) rotate(-90deg);transform-origin:top left}}' +
    '.bar{position:sticky;top:0;z-index:9;display:flex;gap:8px;justify-content:center;padding:8px;background:#1f3a5f;margin:-12px 0 12px}' +
    '.bar button{font:600 15px XSarabun,sans-serif;border:0;border-radius:10px;padding:10px 18px;background:#fff;color:#1f3a5f;cursor:pointer}';

  /** which: all | khwang | memo | xray · toolbar = หน้าต่างใหม่ (มีปุ่มพิมพ์) */
  function docsHtml(f, which, toolbar){
    var base = location.origin, pages = '';
    if(which === 'all' || which === 'khwang') pages += docKhwang(f);
    if(which === 'all' || which === 'memo') pages += docMemo(f, base);
    if(which === 'all' || which === 'xray') pages += docXray(f);
    var fit = '<script>(function(){function z(){var r=document.documentElement;r.style.setProperty("--z","1");var w=r.clientWidth-16,max=0;' +
      'Array.prototype.forEach.call(document.querySelectorAll(".page"),function(p){max=Math.max(max,p.offsetWidth);});' +
      'document.documentElement.style.setProperty("--z",max&&w>0&&w<max?String(w/max):"1");}' +
      // ค่าที่ยาวเกินช่อง → ย่อตัวอักษรให้พอดีช่อง (ต่ำสุด 45%) · ทำซ้ำเมื่อฟอนต์โหลดเสร็จ
      'function fit(){Array.prototype.forEach.call(document.querySelectorAll(".t>span"),function(s){s.style.fontSize="";' +
      'var w=s.parentNode.clientWidth,k=w/s.offsetWidth;if(w&&k<1)s.style.fontSize=Math.max(k*.98,.45)*100+"%";});}' +
      'fit();if(document.fonts&&document.fonts.ready)document.fonts.ready.then(fit);' +
      'addEventListener("resize",z);addEventListener("load",function(){fit();z();});z();})();<\/script>';
    return '<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + esc((f.bl ? f.bl + ' — ' : '') + 'ใบขวาง / ใบบันทึก / X-ray') + '</title>' +
      '<style>' + DOC_CSS.replace(/BASE/g, base) + '</style></head><body>' +
      (toolbar ? '<div class="bar"><button onclick="print()">🖨 พิมพ์</button><button onclick="close()">ปิด</button></div>' : '') +
      pages + fit + '</body></html>';
  }

  // ---------------- หน้ากรอก ----------------
  var UI_CSS =
    '.xr-wrap{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;align-items:start}' +
    '@media (max-width:1100px){.xr-wrap{grid-template-columns:minmax(0,1fr)}}' +
    '.xr-card{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:14px;min-width:0}' +
    '@media (max-width:600px){.xr-card{padding:10px}.xr-form{padding:10px}}' +
    '.xr-tbw{overflow-x:auto;-webkit-overflow-scrolling:touch;margin-top:4px}.xr-tbw .xr-tb{min-width:620px;margin-top:0}' +
    '.xr-pick{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px}' +
    '.xr-pick input{font-size:15px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:10px}' +
    '.xr-sets{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 4px}' +
    '.xr-set{display:flex;align-items:center;gap:8px;border:1px solid #cbd5e1;background:#fff;border-radius:12px;padding:6px 10px 6px 6px;cursor:pointer;font:inherit;text-align:left;min-height:44px}' +
    '.xr-set:hover{border-color:#1d4ed8}.xr-set.on{border-color:#1d4ed8;background:#eff6ff;box-shadow:0 0 0 2px #bfdbfe}' +
    '.xr-port{min-width:42px;padding:4px 6px;border-radius:8px;background:#1d4ed8;color:#fff;font-weight:800;text-align:center;font-size:13px}' +
    '.xr-port.none{background:#e2e8f0;color:#64748b}.xr-set b{display:block;font-size:14px}.xr-set small{color:#64748b;font-size:12px}' +
    '.xr-tag{font-size:11px;font-weight:700;padding:1px 6px;border-radius:999px;background:#fef3c7;color:#92400e;margin-left:4px}' +
    '.xr-form{background:#c5e0b4;border-radius:12px;padding:12px}' +
    '.xr-row{display:flex;flex-wrap:wrap;gap:8px 10px;margin-bottom:8px;align-items:flex-end}' +
    '.xr-fld{display:flex;flex-direction:column;gap:3px;font-size:13px;font-weight:600;color:#1e293b;flex:1 1 140px;min-width:0}' +
    '.xr-fld.s{flex:0 1 92px}.xr-fld.m{flex:1 1 120px}.xr-fld.l{flex:2 1 220px}' +
    '.xr-fld input,.xr-fld select{font:inherit;font-weight:400;font-size:15px;padding:8px 9px;border:1px solid #475569;border-radius:6px;background:#fff;min-height:40px;width:100%;box-sizing:border-box}' +
    '.xr-fld input[readonly]{background:#f1f5f9}.xr-hint{font-weight:400;color:#475569;font-size:12px}' +
    '.xr-seg{display:flex;gap:6px;flex-wrap:wrap}.xr-seg button{font:inherit;font-weight:600;border:1px solid #475569;background:#fff;border-radius:8px;padding:8px 12px;cursor:pointer;min-height:40px}' +
    '.xr-seg button.on{background:#1f3a5f;color:#fff;border-color:#1f3a5f}' +
    '.xr-tb{width:100%;border-collapse:collapse;background:#fff;margin-top:4px}.xr-tb th{background:#ffff00;font-size:13px;padding:6px 4px;border:1px solid #000}' +
    '.xr-tb td{border:1px solid #000;padding:0}.xr-tb td:first-child{text-align:center;width:34px;font-size:13px}.xr-tb td:last-child{width:34px;text-align:center}' +
    '.xr-tb input{width:100%;border:0;font:inherit;font-size:14px;padding:8px 6px;box-sizing:border-box;background:transparent;min-height:38px}' +
    '.xr-tb input:focus{outline:2px solid #3b82f6;outline-offset:-2px}.xr-x{border:0;background:none;color:#b91c1c;font-size:18px;cursor:pointer;width:100%;min-height:38px}' +
    '.xr-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.xr-note{font-size:13px;color:#475569;margin:6px 0 0}' +
    '.xr-msg{padding:8px 12px;border-radius:10px;background:#fef3c7;color:#92400e;font-size:13px;margin:6px 0;display:flex;gap:8px;align-items:center;flex-wrap:wrap}' +
    '.xr-pv-tabs{display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap}.xr-pv-tabs button{font:inherit;font-weight:600;border:1px solid #cbd5e1;background:#fff;border-radius:999px;padding:6px 14px;cursor:pointer;min-height:36px}' +
    '.xr-pv-tabs button.on{background:#1f3a5f;color:#fff;border-color:#1f3a5f}' +
    '.xr-pv{width:100%;height:78vh;border:1px solid #cbd5e1;border-radius:10px;background:#cbd5e1}';

  function mount(root, opts){
    if(!document.getElementById('xr-css')){ var st = document.createElement('style'); st.id = 'xr-css'; st.textContent = UI_CSS; document.head.appendChild(st); }
    var S = { date: todayYmd(), sets: [], q: '', pickedKey: '', f: blankForm(), pv: 'khwang', loading: false, err: '', note: '' };

    root.innerHTML =
      '<div class="xr-card" style="margin-bottom:14px">' +
        '<div class="xr-pick">' +
          '<label style="display:flex;align-items:center;gap:8px;font-weight:600">วันตรวจปล่อย <input type="date" data-x="date"></label>' +
          '<button class="btn btn-ghost btn-sm" data-act="today" type="button">วันนี้</button>' +
          '<button class="btn btn-ghost btn-sm" data-act="tmr" type="button">พรุ่งนี้</button>' +
          '<span style="flex:1"></span>' +
          '<input type="search" data-x="q" placeholder="ค้นเลข BL (ไม่อยู่ในแพลนวันนี้)" style="min-width:220px" autocomplete="off">' +
          '<button class="btn btn-primary btn-sm" data-act="find" type="button">ค้นหา</button>' +
        '</div>' +
        '<div class="xr-sets" data-x="sets"></div>' +
        '<div class="xr-note">เลือกชุดงานจากแพลน → ข้อมูลตู้ / ทะเบียนรถ / คนขับ / เบอร์ / ท่า ขึ้นให้ → กรอกส่วนที่เหลือ (ใบขน · สินค้า · หีบห่อ · น้ำหนัก · ตราตะกั่ว) → พิมพ์ · ' +
          'ร่างของแต่ละ BL เก็บไว้ในเครื่องนี้ กลับมาเลือก BL เดิมได้ข้อมูลที่กรอกไว้</div>' +
      '</div>' +
      '<div class="xr-wrap">' +
        '<div class="xr-card"><div data-x="msg"></div><div class="xr-form" data-x="form"></div>' +
          '<div class="xr-acts">' +
            '<button class="btn btn-primary" data-print="all" type="button">🖨 พิมพ์ทั้ง 3 ใบ</button>' +
            '<button class="btn btn-ghost" data-print="khwang" type="button">พิมพ์ใบขวาง</button>' +
            '<button class="btn btn-ghost" data-print="memo" type="button">พิมพ์ใบบันทึก</button>' +
            '<button class="btn btn-ghost" data-print="xray" type="button">พิมพ์ X-ray</button>' +
            '<button class="btn btn-ghost" data-act="open" type="button">↗ เปิดหน้าใหม่</button>' +
            '<button class="btn btn-ghost" data-act="clear" type="button" style="margin-left:auto">ล้างฟอร์ม</button>' +
          '</div>' +
          '<div class="xr-note">ใบขวางพิมพ์เป็น A4 แนวนอน (ระบบหมุนให้เอง ไม่ต้องตั้งค่าเครื่องพิมพ์) · ตั้งขอบกระดาษเป็น "ไม่มี / None" และปิด "หัวกระดาษและท้ายกระดาษ" ถ้ามีวันที่ / URL ติดมา</div>' +
        '</div>' +
        '<div class="xr-card"><div class="xr-pv-tabs" data-x="pvtabs">' +
            '<button type="button" data-pv="khwang">ใบขวาง</button><button type="button" data-pv="memo">ใบบันทึก</button><button type="button" data-pv="xray">X-ray</button>' +
          '</div><iframe class="xr-pv" data-x="pv" title="ตัวอย่างเอกสาร"></iframe></div>' +
      '</div>';
    function q(sel){ return root.querySelector(sel); }
    var dateEl = q('[data-x="date"]'), qEl = q('[data-x="q"]');
    dateEl.value = S.date;

    function load(params){
      S.loading = true; S.err = ''; renderSets();
      var p = { action:'xrayLoad', token: opts.token }; for(var k in params) p[k] = params[k];
      return Promise.resolve(opts.api(p)).then(function(res){
        S.loading = false;
        if(!res || !res.ok){ S.err = ERR[res && res.error] || 'โหลดไม่สำเร็จ ลองใหม่อีกครั้ง'; S.sets = []; renderSets(); return; }
        S.sets = res.sets || []; renderSets();
        if(params.q && S.sets.length === 1) pick(0);
      }).catch(function(){ S.loading = false; S.err = 'เชื่อมต่อไม่ได้ ลองใหม่อีกครั้ง'; renderSets(); });
    }
    function setKey(s){ return s.inspectDate + '|' + s.blKey; }
    function renderSets(){
      var el = q('[data-x="sets"]'), h = '';
      if(S.loading) h = '<span class="muted">กำลังโหลด…</span>';
      else if(S.err) h = '<span style="color:#b91c1c">' + esc(S.err) + '</span>';
      else if(!S.sets.length) h = '<span class="muted">' + (S.q ? 'ไม่พบ BL "' + esc(S.q) + '" ในแพลน / ตารางขนส่ง — กรอกเองในฟอร์มได้เลย' : 'ไม่มีชุดงานในแพลนวันนี้ — เลือกวันอื่น ค้นเลข BL หรือกรอกเองในฟอร์ม') + '</span>';
      else S.sets.forEach(function(s, i){
        var tr = /TRANSIT/i.test(s.source || ''), has = drafts()[blKey(showBl(s.bl))];
        h += '<button type="button" class="xr-set' + (setKey(s) === S.pickedKey ? ' on' : '') + '" data-set="' + i + '">' +
          '<span class="xr-port' + (s.port ? '' : ' none') + '">' + esc(showPort(s.port) || '–') + '</span>' +
          '<span><b>' + esc(showBl(s.bl)) + (tr ? '<span class="xr-tag">ผ่านแดน</span>' : '') + (has ? '<span class="xr-tag" style="background:#dcfce7;color:#166534">มีร่าง</span>' : '') + '</b>' +
          '<small>' + (s.containers || []).length + ' ตู้' + (s.customer ? ' · ' + esc(s.customer) : '') + (S.q ? ' · แพลน ' + esc(dmy(s.inspectDate)) : '') + '</small></span></button>';
      });
      el.innerHTML = h;
    }
    function pick(i){
      var s = S.sets[i]; if(!s) return;
      S.pickedKey = setKey(s);
      var d = drafts()[blKey(showBl(s.bl))];
      if(d && d.f){ S.f = d.f; S.note = 'draft'; S.draftSet = s; }
      else { S.f = fromSet(s); S.note = ''; }
      renderSets(); renderForm(); preview();
    }

    // ---- ฟอร์ม ----
    function fld(label, key, cls, attrs, hint){
      var v = S.f[key] == null ? '' : S.f[key];
      return '<label class="xr-fld' + (cls ? ' ' + cls : '') + '">' + label + (hint ? ' <span class="xr-hint">' + hint + '</span>' : '') +
        '<input data-f="' + key + '" value="' + esc(v) + '"' + (attrs || '') + '></label>';
    }
    function renderMsg(){
      var f = S.f;
      q('[data-x="msg"]').innerHTML = S.note === 'draft'
        ? '<div class="xr-msg">โหลดร่างที่กรอกไว้ของ BL นี้แล้ว <button type="button" class="btn btn-ghost btn-sm" data-act="fresh">ใช้ข้อมูลจากแพลนใหม่</button></div>'
        : (f.office ? '' : (f.port || f.portRaw ? '<div class="xr-msg">ท่า ' + esc(f.port || f.portRaw) + ' ยังไม่รู้ว่าเป็นฝ่ายบริการศุลกากรที่เท่าไร — เลือกครั้งเดียว ระบบจำไว้ให้ท่านี้</div>' : ''));
    }
    /** อัปเดตช่องที่ค่าตามท่าเปลี่ยน โดยไม่วาดฟอร์มใหม่ (ไม่ให้เคอร์เซอร์หลุดจากช่องท่า) */
    function syncPortFields(){
      ['sub', 'seal', 'goods', 'unit'].forEach(function(k){ var el = q('[data-f="' + k + '"]'); if(el) el.value = S.f[k] || ''; });
      var o = q('select[data-f="office"]'); if(o) o.value = S.f.office || '';
      var r = q('[data-f="ref"]'); if(r && S.f.refAuto) r.value = refText(S.f);
      renderMsg();
    }
    function renderForm(){
      var f = S.f, tr = f.kind === 'TR';
      renderMsg();
      var rows = '';
      f.rows.forEach(function(r, i){
        rows += '<tr><td>' + (i + 1) + '</td>' +
          '<td><input data-r="' + i + '" data-k="c" value="' + esc(r.c) + '" autocapitalize="characters" aria-label="เบอร์ตู้ ' + (i + 1) + '"></td>' +
          '<td><input data-r="' + i + '" data-k="plate" value="' + esc(r.plate) + '" aria-label="ทะเบียนรถ ' + (i + 1) + '"></td>' +
          '<td><input data-r="' + i + '" data-k="driver" value="' + esc(r.driver) + '" aria-label="คนขับ ' + (i + 1) + '"></td>' +
          '<td><input data-r="' + i + '" data-k="phone" value="' + esc(r.phone) + '" inputmode="tel" aria-label="เบอร์โทร ' + (i + 1) + '"></td>' +
          '<td><button type="button" class="xr-x" data-del="' + i + '" aria-label="ลบแถว ' + (i + 1) + '">×</button></td></tr>';
      });
      q('[data-x="form"]').innerHTML =
        '<div class="xr-row"><div class="xr-fld" style="flex:1 1 100%">ประเภท<div class="xr-seg">' +
          '<button type="button" data-kind="FZ" class="' + (tr ? '' : 'on') + '">' + KIND.FZ.name + '</button>' +
          '<button type="button" data-kind="TR" class="' + (tr ? 'on' : '') + '">' + KIND.TR.name + '</button></div></div></div>' +
        '<div class="xr-row">' +
          '<label class="xr-fld s">ฝ่ายบริการศุลกากรที่<select data-f="office"><option value=""></option>' +
            ['1', '2', '3', '4', '5'].map(function(o){ return '<option' + (f.office === o ? ' selected' : '') + '>' + o + '</option>'; }).join('') + '</select></label>' +
          fld('สบศ.', 'sub', 's') +
          '<label class="xr-fld l">ที่ <span class="xr-hint">' + (f.refAuto ? 'ตามฝ่ายบริการฯ' : '<a href="#" data-act="refauto">กลับเป็นอัตโนมัติ</a>') + '</span>' +
            '<input data-f="ref" value="' + esc(refText(f)) + '"></label>' +
        '</div>' +
        '<div class="xr-row">' + fld('ผู้นำเข้า', 'importer', 'l') + '</div>' +
        '<div class="xr-row">' + fld('ใบขนเลขที่', 'declNo', 'l', ' autocapitalize="characters"') + fld('B/L NO.', 'bl', 'l', ' autocapitalize="characters"') + '</div>' +
        '<div class="xr-row">' + fld('สินค้า', 'goods', 'l') +
          '<label class="xr-fld s">จำนวนตู้<input value="' + (boxCount(f) || '') + '" readonly tabindex="-1"></label>' +
          fld('น้ำหนักสุทธิ (กก.)', 'weight', 'm', ' inputmode="decimal"') + '</div>' +
        '<div class="xr-row">' + fld('หีบห่อ', 'packages', 's', ' inputmode="numeric"') + fld('หน่วย', 'unit', 's') +
          fld('ตราตะกั่ว กศก.', 'seal', 's', ' inputmode="numeric" placeholder="เช่น 911"') + fld('ท่า', 'port', 'm') + '</div>' +
        '<div class="xr-row">' + fld('วันที่', 'date', 'm', ' type="date"') + fld('เวลาออก', 'departTime', 's', ' placeholder="ไม่บังคับ"') +
          fld('วันที่ถึงปลายทาง', 'arriveDate', 'm', ' type="date"') + fld('เวลาถึง', 'arriveTime', 's') + '</div>' +
        '<div class="xr-row">' + fld('ปลายทาง', 'dest', 'l', ' list="xr-dests"') + (tr ? fld('ไปยังประเทศ', 'country', 'm') : '') +
          fld('เลข E-Office', 'eoffice', 'm', ' placeholder="ไม่บังคับ"') + '</div>' +
        '<datalist id="xr-dests">' + DESTS.map(function(d){ return '<option value="' + esc(d) + '">'; }).join('') + '</datalist>' +
        '<div class="xr-tbw"><table class="xr-tb"><thead><tr><th>ลำดับที่</th><th>เบอร์ตู้</th><th>ทะเบียนรถ</th><th>คนขับ</th><th>เบอร์โทรศัพท์</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        (f.rows.length < MAX_ROWS ? '<button type="button" class="btn btn-ghost btn-sm" data-act="addrow" style="margin-top:8px">＋ เพิ่มตู้</button>' : '<div class="xr-note">ครบ ' + MAX_ROWS + ' ตู้แล้ว (เต็มฟอร์ม)</div>');
    }

    var saveT = 0, pvT = 0;
    function changed(rerender){
      if(rerender) renderForm();
      clearTimeout(saveT); saveT = setTimeout(function(){ saveDraft(S.f); savePrefs(S.f); }, 400);
      clearTimeout(pvT); pvT = setTimeout(preview, 250);
    }
    function preview(){
      var fr = q('[data-x="pv"]');
      Array.prototype.forEach.call(root.querySelectorAll('[data-pv]'), function(b){ b.classList.toggle('on', b.getAttribute('data-pv') === S.pv); });
      fr.srcdoc = docsHtml(S.f, S.pv, false);
    }
    var isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    function openWin(which, autoPrint){
      var html = docsHtml(S.f, which, true);
      if(autoPrint) html = html.replace('</body>', '<script>addEventListener("load",function(){setTimeout(function(){print();},350);});<\/script></body>');
      var url = URL.createObjectURL(new Blob([html], { type:'text/html' }));
      var w = window.open(url, '_blank');
      if(!w) alert('เบราว์เซอร์บล็อกหน้าต่างใหม่ — อนุญาต pop-up ของเว็บนี้ก่อน');
      setTimeout(function(){ URL.revokeObjectURL(url); }, 60000);
    }
    function doPrint(which){
      saveDraft(S.f); savePrefs(S.f);
      if(isIOS){ openWin(which, false); return; }   // iPhone / iPad: เปิดหน้าใหม่ แล้วกดพิมพ์ / แชร์จากหน้านั้น
      var fr = document.createElement('iframe');
      fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
      document.body.appendChild(fr);
      fr.onload = function(){
        var w = fr.contentWindow;
        var go = function(){ try { w.focus(); w.print(); } catch(e){ openWin(which, true); } setTimeout(function(){ fr.remove(); }, 2000); };
        if(w.document.fonts && w.document.fonts.ready) w.document.fonts.ready.then(function(){ setTimeout(go, 150); }); else setTimeout(go, 500);
      };
      fr.srcdoc = docsHtml(S.f, which, false);
    }

    root.addEventListener('input', function(e){
      var t = e.target, k = t.getAttribute('data-f'), r = t.getAttribute('data-r');
      if(k){
        var prevPreset = presetOf(S.f.portRaw || S.f.port);
        if(k === 'ref'){ S.f.ref = t.value; S.f.refAuto = false; }
        else S.f[k] = t.value;
        if(k === 'port'){
          S.f.portRaw = t.value;
          var np = presetOf(t.value);
          if(np && np !== prevPreset){ applyPort(S.f, false); syncPortFields(); }   // พิมพ์ท่าที่รู้จัก → ฝ่ายบริการฯ / สบศ. / ตราตะกั่ว ตามรูปของท่านั้น
          else if(!np) renderMsg();
        }
        if(k === 'date' && t.value){ S.f.arriveDate = addDay(t.value, 1); var a = q('[data-f="arriveDate"]'); if(a) a.value = S.f.arriveDate; }
        changed(false);
      } else if(r != null){
        S.f.rows[+r][t.getAttribute('data-k')] = t.getAttribute('data-k') === 'c' ? t.value.toUpperCase() : t.value;
        var cnt = q('.xr-fld input[readonly]'); if(cnt) cnt.value = boxCount(S.f) || '';
        changed(false);
      }
    });
    root.addEventListener('change', function(e){
      var t = e.target;
      if(t.getAttribute('data-f') === 'office'){ S.f.office = t.value; changed(true); }
      if(t === dateEl && t.value){ S.date = t.value; S.q = ''; qEl.value = ''; load({ date: S.date }); }
    });
    qEl.addEventListener('keydown', function(e){ if(e.key === 'Enter'){ e.preventDefault(); find(); } });
    function find(){ var v = qEl.value.trim(); if(!v){ S.q = ''; load({ date: S.date }); return; } S.q = v; load({ q: v }); }
    root.addEventListener('click', function(e){
      var t = e.target.closest('button, a'); if(!t || !root.contains(t)) return;
      var act = t.getAttribute('data-act');
      if(t.hasAttribute('data-set')){ pick(+t.getAttribute('data-set')); return; }
      if(t.hasAttribute('data-kind')){
        var nk = t.getAttribute('data-kind'), ok = S.f.kind;
        if(nk !== ok){
          if(!S.f.importer || S.f.importer === KIND[ok].importer) S.f.importer = KIND[nk].importer;
          if(!S.f.dest || S.f.dest === KIND[ok].dest) S.f.dest = KIND[nk].dest;
          S.f.kind = nk; changed(true);
        }
        return;
      }
      if(t.hasAttribute('data-print')){ doPrint(t.getAttribute('data-print')); return; }
      if(t.hasAttribute('data-pv')){ S.pv = t.getAttribute('data-pv'); preview(); return; }
      if(t.hasAttribute('data-del')){
        S.f.rows.splice(+t.getAttribute('data-del'), 1);
        if(!S.f.rows.length) S.f.rows.push({ c:'', plate:'', driver:'', phone:'' });
        changed(true); return;
      }
      if(act === 'addrow'){ if(S.f.rows.length < MAX_ROWS) S.f.rows.push({ c:'', plate:'', driver:'', phone:'' }); changed(true); return; }
      if(act === 'refauto'){ e.preventDefault(); S.f.refAuto = true; changed(true); return; }
      if(act === 'fresh'){ if(S.draftSet){ S.f = fromSet(S.draftSet); S.note = ''; changed(true); } return; }
      if(act === 'clear'){ if(confirm('ล้างข้อมูลในฟอร์ม?')){ S.f = blankForm(); S.pickedKey = ''; S.note = ''; renderSets(); changed(true); } return; }
      if(act === 'open'){ saveDraft(S.f); openWin('all', false); return; }
      if(act === 'today'){ S.date = todayYmd(); dateEl.value = S.date; S.q = ''; qEl.value = ''; load({ date: S.date }); return; }
      if(act === 'tmr'){ S.date = addDay(todayYmd(), 1); dateEl.value = S.date; S.q = ''; qEl.value = ''; load({ date: S.date }); return; }
      if(act === 'find'){ find(); return; }
    });

    renderForm(); preview();
    load({ date: S.date });
    return { reload: function(){ load(S.q ? { q: S.q } : { date: S.date }); } };
  }

  window.XrayForms = { mount: mount, docsHtml: docsHtml, _t: { showBl: showBl, showPort: showPort, refOf: refOf, dmy: dmy, thaiNum: thaiNum, officeOfPort: officeOfPort, presetOf: presetOf, fromSet: fromSet, applyPort: applyPort } };
})();
