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
  // ฝ่ายบริการศุลกากรที่ ตามท่า (จากไฟล์ Excel เดิม) — ท่าอื่นเลือกเองครั้งแรกแล้วระบบจำไว้
  var OFFICE_BY_TOKEN = { A0:'3', A2:'3', A3:'3', B1:'3', B2:'1', B3:'1', B4:'1', B5:'1', C3:'1', C1:'2', C2:'2', D1:'2' };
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
  function officeOfPort(p){
    var prefs = loadPrefs(), k = String(p || '').trim().toUpperCase();
    if(k && prefs.officeByPort && prefs.officeByPort[k]) return prefs.officeByPort[k];
    var t = k.match(/[A-D]\d/);
    return t && OFFICE_BY_TOKEN[t[0]] || '';
  }
  function refOf(office){ return 'กค ๐๕๐๙ (๓.' + thaiNum(office || '') + ') /'; }
  function pad(n){ return (n < 10 ? '0' : '') + n; }
  /** yyyy-mm-dd → dd/mm/yy (พ.ศ. 2 หลัก แบบในเอกสารเดิม) */
  function dmy(ymd){ var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || ''); return m ? m[3] + '/' + m[2] + '/' + pad((+m[1] + 543) % 100) : ''; }
  function beYear(ymd){ var m = /^(\d{4})/.exec(ymd || ''); return m ? String(+m[1] + 543) : String(new Date().getFullYear() + 543); }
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
    if(f.seal) p.seal = f.seal;
    if(f.goods) p.goods = f.goods;
    if(f.unit) p.unit = f.unit;
    if(f.sub) p.sub = f.sub;
    if(f.country) p.country = f.country;
    var port = String(f.portRaw || f.port || '').trim().toUpperCase();
    if(port && f.office){ p.officeByPort = p.officeByPort || {}; p.officeByPort[port] = f.office; }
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
    f.office = officeOfPort(s.port);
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
  function F(v, w, cls){ return '<span class="f' + (cls ? ' ' + cls : '') + '"' + (w ? ' style="' + (w === 'grow' ? 'flex:1' : 'min-width:' + w) + '"' : '') + '>' + (v === '' || v == null ? '&nbsp;' : esc(v)) + '</span>'; }
  function L(s){ return '<span class="l">' + s + '</span>'; }
  function ln(parts, cls){ return '<div class="ln' + (cls ? ' ' + cls : '') + '">' + parts.join('') + '</div>'; }
  function sig(label){ return '<div class="sig"><div class="sl">' + (label || '') + '</div><div>(<span class="sb"></span>)</div></div>'; }
  function officeLine(f){ return 'ฝ่ายบริการศุลกากรที่ ' + F(f.office, '9mm') + ' ส่วนบริการศุลกากร ' + F(f.sub, '9mm') + ' สทบ.'; }

  function docKhwang(f){
    var rows = filledRows(f), n = rows.length > 10 ? MAX_ROWS : 10, tr = f.kind === 'TR', body = '';
    for(var i = 0; i < n; i++){
      var r = rows[i] || {}, first = i === 0, second = i === 1;
      body += '<tr>' +
        '<td>' + (first ? esc(f.importer) : '') + '</td>' +
        '<td>' + (first ? esc(f.declNo) : '') + '</td>' +
        '<td>' + (first ? esc(f.goods) : '') + '</td>' +
        '<td>' + (first ? esc(f.packages) : second && f.packages ? esc(f.unit) : '') + '</td>' +
        '<td>' + (first ? esc(money(f.weight)) : second && f.weight ? 'KGM' : '') + '</td>' +
        '<td' + (String(r.plate || '').length > 15 ? ' class="sm"' : '') + '>' + esc(r.plate || '') + '</td>' +
        '<td>' + esc(r.c || '') + '</td>' +
        '<td>' + (first ? esc(f.seal) : '') + '</td>' +
        '<td>' + (first ? esc(boxCount(f) || '') : second && f.seal ? 'ดวง' : '') + '</td>' +
        '<td></td></tr>';
    }
    function box(on){ return '<span class="cb' + (on ? ' on' : '') + '"></span>'; }
    return '<section class="page ls"><div class="rot">' +
      '<div class="ln right">' + L('หน่วยงาน (ต้นทาง)') + '<span class="u">' + officeLine(f) + '</span>' + L('โทรสาร') + F('', '38mm') + '</div>' +
      '<div class="ln right">' + L('วันที่') + F(dmy(f.date), '40mm') + '</div>' +
      '<div class="ln subj">' + L('<b>เรื่อง</b>') + L('แจ้งการขนย้าย') +
        box(tr) + L('สินค้าผ่านแดน') + box(false) + L('ของเข้านิคมอุตสาหกรรม') +
        box(!tr) + L(tr ? 'ของเข้า - ออก คลังสินค้าทัณฑ์บนทั่วไป' : 'ของเข้า – ออกคลังสินค้าเขตปลอดอากร') + '</div>' +
      ln([L('<b>เรียน</b>'), L('หน่วยงาน (ปลายทาง) ='), F(f.dest, '72mm'), L('โทรสาร'), F('', '50mm')]) +
      '<div class="ln">หน่วยงานต้นทาง ขอแจ้งการ/ขนย้ายสินค้า ตามรายละเอียดดังนี้ (กรณีเนื้อที่ไม่พอลงรายการให้จัดทำใบแนบโดยมีรายละเอียดตามตาราง)</div>' +
      '<table class="kt' + (n > 10 ? ' r12' : '') + '"><colgroup>' +
        '<col style="width:13%"><col style="width:13%"><col style="width:14%"><col style="width:6.5%"><col style="width:7.5%">' +
        '<col style="width:11%"><col style="width:11%"><col style="width:8%"><col style="width:6%"><col style="width:10%"></colgroup>' +
      '<thead><tr><th rowspan="2">ผู้นำเข้า/ผู้ส่งออก<br>หรือผู้มอบอำนาจ</th><th rowspan="2">เลขที่ใบขน<br>และอื่นๆ</th><th rowspan="2">รายการสินค้า</th>' +
        '<th colspan="2">ปริมาณ</th><th rowspan="2">เลขทะเบียน<br>ยานพาหนะ</th><th rowspan="2">เลขหมาย<br>ตู้คอนเทนเนอร์</th>' +
        '<th rowspan="2">เลขหมาย กศก.<br>แถบเหล็ก RTC</th><th rowspan="2">จำนวน<br>ดวงตะกั่ว</th><th rowspan="2">วัน/เวลา<br>ที่ตรวจปล่อย</th></tr>' +
        '<tr><th>หีบห่อ</th><th>น้ำหนักรวม</th></tr></thead><tbody>' + body + '</tbody></table>' +
      '<div class="ln ind">จึงแจ้งมาเพื่อโปรดทราบ และเมื่อได้ตรวจสอบรับสินค้าไว้แล้ว โปรดแจ้งกลับหน่วยงานต้นทางทราบทันทีด้วย</div>' +
      sig() +
      '<div class="ln">' + L('<b>เรียน</b>') + L('หน่วยงาน ( ต้นทาง )') + '<span class="u">' + officeLine(f) + '</span></div>' +
      ln([L('&emsp;&emsp;หน่วยงาน ( ปลายทาง )'), F(f.dest, '62mm'), L('ได้ทำการตรวจรับสินค้า ตามรายละเอียดแนบ เรียบร้อยแล้ว เมื่อวันที่'), F('', '14mm'), L('เดือน'), F('', '32mm'), L('พ.ศ. ' + beYear(f.date))]) +
      '<div class="ln">จึงแจ้งกลับมาเพื่อโปรดทราบ</div>' +
      '<div class="ln">หมายเหตุ&nbsp; = &nbsp;กรณีที่หน่วยงานต้นทางได้ส่งโทรสารแล้วไม่ได้รับแจ้งกลับ ภายใน 3 วัน ให้หน่วยต้นทางติดตามทันที</div>' +
      sig() +
      '</div></section>';
  }

  function docMemo(f, base){
    var rows = filledRows(f), n = rows.length > 10 ? MAX_ROWS : 10, tr = f.kind === 'TR', body = '';
    for(var i = 0; i < n; i++){
      var r = rows[i] || {};
      body += '<tr><td>' + (i + 1) + '</td><td>' + esc(r.c || '') + '</td><td>' + esc(r.plate || '') + '</td><td>' + esc(r.driver || '') + '</td><td>' + esc(r.phone || '') + '</td></tr>';
    }
    var cnt = boxCount(f) || '';
    return '<section class="page pt memo">' +
      '<div class="mh"><img src="' + base + '/brand/garuda.jpg" alt=""><div class="mt">บันทึกข้อความ</div>' +
        '<div class="eo">E-OFFICE' + (f.eoffice ? ' <span class="f" style="min-width:30mm">' + esc(f.eoffice) + '</span>' : '................................') + '</div></div>' +
      ln([L('<b class="big">ส่วนราชการ</b>'), L('ฝ่ายบริการศุลกากรที่'), F(f.office, '9mm'), L('ส่วนบริการศุลกากร'), F(f.sub, '9mm'), L('สทบ.'), L('โทร.'), F('', 'grow')]) +
      ln([L('<b>ที่</b>'), F(refText(f), 'grow', 'left'), L('<b>วันที่</b>'), F(dmy(f.date), '42mm')]) +
      ln([L('<b>เรื่อง</b>'), F(tr ? 'แจ้งการขนย้ายใบขนสินค้าผ่านแดน' : 'แจ้งการขนย้ายใบขนสินค้าขาเข้าโดยการมัดลวด', 'grow', 'left')]) +
      ln([L('<b>เรียน</b>'), L(tr ? 'สคศ. สทบ. และ' : 'ฝปป. สคศ. สทบ. และ'), F(f.dest, 'grow', 'left')]) +
      '<div class="gap"></div>' +
      ln([L('<span class="ind1">๑.ด้วยบริษัท</span>'), F(f.importer, 'grow')]) +
      ln([L('ได้นำสินค้า'), F(f.goods, 'grow'), L('ผ่านมาทางท่าเรือแหลมฉบัง')]) +
      ln(tr ? [L('เพื่อไปยังประเทศ'), F(f.country, '46mm'), L('ตามใบขนสินค้าขาเข้าเลขที่'), F(f.declNo, 'grow')]
            : [L('เพื่อไปยัง'), F(f.dest, '56mm'), L('ตามใบขนสินค้าขาเข้าเลขที่'), F(f.declNo, 'grow')]) +
      ln([L('จำนวน'), F([f.packages, f.packages ? f.unit : ''].join(' ').trim(), '42mm'), L('บรรจุในตู้คอนเทนเนอร์'), L('จำนวน'), F(cnt, '16mm'), L('ตู้')]) +
      ln([L('<span class="ind1">๒. สินค้าดังกล่าวได้ตรวจปล่อยจาก</span>'), L('ฝบศ.'), F(f.office, '9mm'), L('สบศ.'), F(f.sub, '9mm'), L('ท่า'), L('('), F(f.port, '34mm'), L(')')]) +
      ln([L('ไปยังด่าน/สำนัก'), F(f.dest, '56mm'), L('โดยประทับตราดวงตะกั่ว'), L('กศก.'), F(f.seal, '16mm'), L('จำนวน'), F(cnt, '12mm'), L('ดวง')]) +
      ln([L('เมื่อวันที่'), F(dmy(f.date), '44mm'), L('เวลา'), F(hm(f.departTime), '26mm'), L('น.'), L('และคาดว่าจะเดินทางถึงที่ทำการศุลกากร')]) +
      ln([L('ปลายทางวันที่'), F(dmy(f.arriveDate), '44mm'), L('เวลา'), F(hm(f.arriveTime), '26mm'), L('น.')]) +
      ln([L('<span class="ind1">๓. รายละเอียดการขนย้ายตู้คอนเทนเนอร์</span>')]) +
      '<table class="mtb' + (n > 10 ? ' r12' : '') + '"><colgroup><col style="width:9%"><col style="width:28%"><col style="width:26%"><col style="width:20%"><col style="width:17%"></colgroup>' +
        '<thead><tr><th>ลำดับที่</th><th>หมายเลขตู้คอนเทนเนอร์</th><th>ทะเบียนรถ</th><th>ชื่อผู้ขับขี่</th><th>หมายเหตุ</th></tr></thead><tbody>' + body + '</tbody></table>' +
      '<div class="end">จึงเรียนมาเพื่อโปรดทราบ และพิจารณาดำเนินการในส่วนที่เกี่ยวข้องต่อไป</div>' +
      sig() +
      '</section>';
  }

  function docXray(f){
    var list = filledRows(f).map(function(r){ return r.c || ''; }), slots = list.length > 9 ? MAX_ROWS : 9, grid = '';
    for(var i = 0; i < slots; i++) grid += '<div class="xc"><span class="xn">' + thaiNum(i + 1) + '.</span>' + F(list[i] || '', 'grow') + '</div>';
    var cnt = boxCount(f) || '';
    function s2(label){ return '<div class="sig2"><div>(ลงชื่อ) <span class="sb"></span> ' + label + '</div><div class="sp">(<span class="sb"></span>) ระบุชื่อ/ตำแหน่ง/วัน เดือน ปี</div></div>'; }
    return '<section class="page pt xr">' +
      '<div class="xt">ใบขอนำตู้คอนเทนเนอร์ไปตรวจสอบด้วยเครื่องเอกซเรย์</div>' +
      '<div class="xb">' +
        '<div class="ln right">ฝ่ายบริการศุลกากรที่ ' + F(f.office, '8mm') + ' สบศ. ' + F(f.sub, '8mm') + ' สทบ.</div>' +
        '<div class="xs">(๑) เจ้าหน้าที่ศุลกากร</div>' +
        ln([L('เรียนผู้จัดการท่า'), F(f.port, '40mm', 'left')]) +
        ln([L('<span class="ind2">ฝ่ายบริการศุลกากรที่</span>'), F(f.office, '8mm'), L('สบศ.'), F(f.sub, '8mm'), L('ขอให้จัดส่งสินค้าคอนเทนเนอร์หมายเลขดังต่อไปนี้')]) +
        '<div class="xg">' + grid + '</div>' +
        ln([L('ผู้นำของเข้า'), F(f.importer, 'grow'), L('ตามใบขนเลขที่'), F(f.declNo, '46mm')]) +
        ln([L('B/L'), F(f.bl, '40mm'), L('จำนวน'), F(cnt, '10mm'), L('ตู้'), L('เพื่อให้ศุลกากรตรวจสอบด้วยเครื่องเอกซเรย์ ณ ศูนย์เอกซเรย์')]) +
        '<div class="ln"><b>ขอภาพถ่าย X – RAY เพื่อใช้ในการประกอบพิจารณา</b></div>' +
        '<div class="sig3"><div>(ลงชื่อ) <span class="sb"></span> เจ้าหน้าที่ศุลกากร</div><div class="sp">(<span class="sb"></span>)</div></div>' +
        s2('เจ้าหน้าที่ศุลกากร') +
        '<div class="ln"><b>นอกจากนี้ให้ดำเนินการติดตั้งกุญแจอิเล็กทรอนิกส์ (e-lock) หมายเลขตู้ลำดับที่</b>' + F('', 'grow') + '</div>' +
        '<div class="sig3"><div>(ลงชื่อ) <span class="sb"></span> เจ้าหน้าที่ศุลกากร</div><div class="sp">(<span class="sb"></span>) ระบุชื่อ/ตำแหน่ง/วัน เดือน ปี</div></div>' +
        '<div class="xs">(๒) เจ้าหน้าที่ของท่า&emsp;' + F(f.port, '34mm', 'left') + '</div>' +
        ln([L('เรียนฝ่ายบริการศุลกากรที่'), F(f.office, '10mm')]) +
        ln([L('<span class="ind2">ได้จัดส่งตู้คอนเทนเนอร์หมายเลขดังกล่าวจำนวน</span>'), F(cnt, '10mm'), L('ตู้'), L('เพื่อนำออกไปตรวจสอบที่ศูนย์เอกซเรย์และได้')]) +
        ln([L('นำออกไปเมื่อวันที่'), F('', '48mm'), L('เวลา'), F('', '40mm'), L('น.')]) +
        s2('ผู้จัดการหรือตัวแทน') +
        '<div class="xs">(๓) เจ้าหน้าที่ตรวจสอบศุลกากร</div>' +
        '<div class="ln ind2">ผลการตรวจสอบศุลกากร</div>' +
        '<div class="ln ind2">(&emsp;&ensp;) ปกติ&emsp;&emsp;(&emsp;&ensp;) มีเหตุอันควรสงสัย</div>' +
        s2('เจ้าหน้าที่ตรวจสอบศุลกากร') +
        '<div class="xs">(๔) เจ้าหน้าที่ศุลกากร</div>' +
        '<div class="ln">เรียนผู้จัดการท่า</div>' +
        ln([L('ได้เอกซเรย์ตู้คอนเทนเนอร์ หมายเลข'), F('', 'grow'), L('จำนวน'), F('', '16mm'), L('ตู้')]) +
        '<div class="ln wrap">และมีความจำเป็นที่จะต้องนำไปตรวจสอบโดยละเอียดอีกครั้ง โปรดจัดเตรียมพื้นที่ให้ดำเนินการต่อไปด้วยจักขอบคุณยิ่ง</div>' +
        s2('เจ้าหน้าที่ตรวจสอบศุลกากร') +
      '</div></section>';
  }

  var DOC_CSS =
    '@font-face{font-family:XSarabun;font-weight:400;src:url("BASE/fonts/Sarabun-Regular.ttf") format("truetype")}' +
    '@font-face{font-family:XSarabun;font-weight:700;src:url("BASE/fonts/Sarabun-Bold.ttf") format("truetype")}' +
    '*{box-sizing:border-box}html,body{margin:0}body{background:#cbd5e1;font-family:XSarabun,"TH Sarabun New",Tahoma,sans-serif;color:#000;padding:12px 0}' +
    '.page{background:#fff;margin:0 auto 14px;position:relative;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.25)}' +
    '.pt{width:210mm;height:297mm;padding:10mm 11mm 8mm 18mm;font-size:12pt;line-height:1.3}' +
    '.ls{width:297mm;height:210mm;font-size:10pt;line-height:1.3}.ls .rot{width:297mm;height:210mm;padding:9mm 10mm 6mm 12mm}' +
    '.ln{display:flex;align-items:flex-end;gap:5px;min-height:7.6mm;white-space:nowrap}.ln.right{justify-content:flex-end}' +
    '.ls .ln{min-height:6.6mm}.l{flex:none}.u{border-bottom:1px dotted #000;padding:0 6px}' +
    '.f{display:inline-block;border-bottom:1px dotted #000;text-align:center;padding:0 4px;min-height:1.3em;overflow:hidden;flex:none}.f.left{text-align:left}' +
    '.sig{display:flex;flex-direction:column;align-items:flex-end;margin:5mm 4mm 3mm 0}.sig .sl{width:62mm;border-bottom:1px dotted #000;height:7mm}' +
    '.sig>div:last-child{margin-top:2mm}.sb{display:inline-block;width:58mm;border-bottom:1px dotted #000;height:1em;vertical-align:baseline}' +
    // ใบขวาง
    '.subj{gap:8px}.cb{display:inline-block;width:5mm;height:5mm;border:1.2px solid #000;position:relative;margin-left:10px;flex:none;align-self:center}' +
    '.cb.on:after{content:"";position:absolute;left:-1mm;top:2.2mm;width:8mm;border-top:1.4px solid #000;transform:rotate(-50deg)}' +
    '.kt{width:100%;border-collapse:collapse;margin:3mm 0 3mm;table-layout:fixed}.kt th,.kt td{border:1px solid #000;text-align:center;padding:0 2px;height:7.2mm;overflow:hidden;white-space:nowrap;font-size:9.5pt}' +
    '.kt td.sm{font-size:7.8pt;letter-spacing:-.1px}.kt th{font-weight:400;height:6.5mm;line-height:1.15}.kt.r12 td{height:6.1mm}.ind{padding-left:22mm}' +
    // ใบบันทึก
    '.mh{display:flex;align-items:flex-end;height:26mm;margin-bottom:2mm}.mh img{height:24mm;width:auto}' +
    '.mt{flex:1;text-align:center;font-size:20pt;font-weight:700;margin-left:-20mm}.eo{font-weight:700;font-size:11pt;padding-bottom:2mm}' +
    '.big{font-size:13pt}.gap{height:4mm}.ind1{padding-left:24mm;display:inline-block}' +
    '.mtb{width:100%;border-collapse:collapse;margin:3mm 0 5mm;table-layout:fixed}.mtb th,.mtb td{border:1px solid #000;text-align:center;height:7.6mm;padding:0 3px;overflow:hidden;white-space:nowrap;font-size:11pt}' +
    '.mtb th{font-weight:400}.mtb.r12 td{height:6.8mm}.end{text-align:center;margin-top:4mm}.memo .sig{margin-top:14mm}' +
    // X-ray
    '.xr{padding:9mm 9mm 7mm 14mm}.xt{text-align:center;font-size:13pt;margin-bottom:2mm}.xb{border:1px solid #000;padding:2.5mm 5mm 2mm;height:272mm;font-size:10.5pt;line-height:1.25}' +
    '.xb .ln{min-height:6.3mm}.ln.wrap{white-space:normal;display:block;padding-top:1.5mm}.xs{font-weight:700;margin-top:4mm;display:flex;align-items:flex-end;gap:6px}.ind2{padding-left:12mm}' +
    '.xg{display:grid;grid-template-columns:repeat(3,1fr);gap:.5mm 6mm;margin:2mm 0 2mm}.xc{display:flex;align-items:flex-end;gap:4px;min-height:6.3mm}.xn{width:7mm}' +
    '.sig2{margin:4.5mm 0 .5mm 50mm;white-space:nowrap}.sig2 .sb,.sig3 .sb{width:46mm}.sig2 .sp,.sig3 .sp{padding-left:12mm;margin-top:1.5mm}.sig3{margin:4.5mm 0 .5mm;white-space:nowrap}' +
    '@page{size:A4 portrait;margin:0}' +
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
    var fit = '<script>(function(){function z(){var w=document.documentElement.clientWidth-16,max=0;' +
      'Array.prototype.forEach.call(document.querySelectorAll(".page"),function(p){max=Math.max(max,p.offsetWidth);});' +
      'document.body.style.zoom=max&&w<max?(w/max):"";}addEventListener("resize",z);addEventListener("load",z);z();' +
      'addEventListener("beforeprint",function(){document.body.style.zoom="";});addEventListener("afterprint",z);})();<\/script>';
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
    function renderForm(){
      var f = S.f, tr = f.kind === 'TR', msg = q('[data-x="msg"]');
      msg.innerHTML = S.note === 'draft'
        ? '<div class="xr-msg">โหลดร่างที่กรอกไว้ของ BL นี้แล้ว <button type="button" class="btn btn-ghost btn-sm" data-act="fresh">ใช้ข้อมูลจากแพลนใหม่</button></div>'
        : (f.office ? '' : (f.port || f.portRaw ? '<div class="xr-msg">ท่า ' + esc(f.port || f.portRaw) + ' ยังไม่รู้ว่าเป็นฝ่ายบริการศุลกากรที่เท่าไร — เลือกครั้งเดียว ระบบจำไว้ให้ท่านี้</div>' : ''));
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
        if(k === 'ref'){ S.f.ref = t.value; S.f.refAuto = false; }
        else S.f[k] = t.value;
        if(k === 'port') S.f.portRaw = t.value;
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

  window.XrayForms = { mount: mount, docsHtml: docsHtml, _t: { showBl: showBl, showPort: showPort, refOf: refOf, dmy: dmy, thaiNum: thaiNum, officeOfPort: officeOfPort } };
})();
