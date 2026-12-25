/**
 * แพลนงานตรวจปล่อย (ผู้จัดการ / admin) + ตั้งค่าชิปปิ้งประจำท่า + รูปแผนที่นัดหมาย
 *
 * ขั้นตอน: เลือกวันที่ตรวจปล่อย → ระบบดึงงานของวันนั้น (1 แถว = 1 ตู้)
 *          ตั้งแต่ ธ.ค. 69: งานจาก ERP KOLA (Transport Request) เท่านั้น ไม่ดึงชีต MAESOT FREEZONE + TRANSIT แล้ว
 *          ก่อนหน้านั้น: ตาราง MAESOT FREEZONE + TRANSIT
 *        → อัปไฟล์ข้อมูลคนขับรถ (Excel / วางข้อความ) จับคู่ด้วยเลขตู้
 *        → ชิปปิ้งถูกเลือกให้ตาม "ชิปปิ้งประจำท่า" ของเดือนนั้น (ไม่เจอ = ชื่อชิปปิ้งในชีต) แก้เองได้
 *        → Confirm Plan → ชิปปิ้งแต่ละคนเห็นงานของตัวเองในเมนู "งานปล่อย" ของหน้าพนักงาน
 *          + (ตั้งแต่ ธ.ค. 69) กรอกลงตารางขนส่งของระบบ (plan-to-transport.ts)
 *
 * ใช้ $, api, state, esc, toast, guard, errTH, XLSX จากสคริปต์หลักของ admin.html (เรียกตอนเปิดแท็บ)
 */
var plan = { ready:false, date:'', data:null, rows:[], newJobs:[], assign:{}, shippers:[], dirty:false, driverFile:'', loading:false,
             open:{}, rowOpt:{} };   // open = BL ที่กดขยายไว้ · rowOpt = ตำแหน่งแถวในกลุ่ม BL (ตอนวาดตาราง)

var PL_ERR = {
  same_date:'วันใหม่ต้องไม่ใช่วันเดิม', reason_required:'กรุณาใส่เหตุผลที่เลื่อนวัน', bl_required:'ต้องมีเลข BL',
  not_found:'ไม่พบ BL นี้ในแพลน/ตารางขนส่งของวันนี้ — กดโหลดใหม่',
  carry_after:'วันลากใหม่ต้องหลังวันเดิม', carry_past:'วันลากใหม่อยู่ก่อนวันนี้',
  carry_target:'วันที่เลือกมี BL นี้อยู่แล้ว — เลือกวันอื่น', carry_moved:'BL นี้ถูกย้ายไปวันอื่นแล้ว — กดโหลดใหม่', carry_gone:'รายการนี้ถูกยกเลิกไปแล้ว — กดโหลดใหม่',
  kola_pending:'BL นี้มีแพลนจาก ERP KOLA รอรับทราบอยู่ — กด “รับทราบและปรับแพลน” ก่อน แล้วค่อยกดตกค้าง',
  bad_date:'วันที่ไม่ถูกต้อง', plan_empty:'ยังไม่มีงานในแพลน', too_many_items:'งานในแพลนเกิน 400 แถว',
  plan_unassigned:'ยังมีแถวที่ไม่ได้เลือกชิปปิ้ง', plan_not_saved:'ยังไม่ได้บันทึกแพลน — กด 💾 บันทึกแพลนงาน ก่อน', sheet_month:'งานก่อน ธ.ค. 69 ใช้ชีตงานขนส่ง ไม่ต้องลงตาราง', unknown_shipper:'ชิปปิ้งที่เลือกไม่มีในระบบหรือถูกปิดบัญชี',
  group_not_found:'ไม่พบกลุ่ม LINE นี้ (OA อาจออกจากกลุ่มแล้ว) — กดโหลดใหม่',
  bad_period:'เดือนไม่ถูกต้อง', missing_name:'กรุณาตั้งชื่อรูป', bad_key:'ไฟล์ไม่ถูกต้อง', upload_missing:'อัปโหลดรูปไม่สำเร็จ ลองใหม่อีกครั้ง',
  not_found:'ไม่พบข้อมูล'
};
function plErr(code, detail){
  var msg = PL_ERR[code] || (typeof errTH==='function' ? errTH(code) : code);
  return detail ? msg+' ('+detail+')' : msg;
}

/** ชื่อท่าแบบเทียบได้ — ตรงกับ portKey ฝั่งเซิร์ฟเวอร์ (KERRY / kerry / D1-D2 = เดียวกัน) */
function plPortKey(v){ return String(v==null?'':v).toUpperCase().replace(/[^A-Z0-9ก-๙]/g,''); }
function plCntKey(v){ return String(v==null?'':v).toUpperCase().replace(/[^A-Z0-9]/g,''); }
function plBlKey(v){ return String(v==null?'':v).toUpperCase().replace(/[^A-Z0-9]/g,''); }
/** เบอร์มือถือที่ส่ง SMS ได้ — ตรงกับ smsPhone ฝั่งเซิร์ฟเวอร์ */
function plSmsPhone(raw){
  var compact = String(raw==null?'':raw).replace(/[\s\-().]/g,'');
  var m = compact.match(/(?:\+?66|0)\d{8,9}/g) || [];
  for(var i=0;i<m.length;i++){
    var d = m[i].replace(/\D/g,'');
    if(d.indexOf('66')===0 && d.length===11) d='0'+d.slice(2);
    if(/^0[689]\d{8}$/.test(d)) return d;
  }
  return '';
}
function plYmd(d){ return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function plDmy(ymd){ if(!ymd) return '—'; var p=String(ymd).split('-'); return p[2]+'/'+p[1]+'/'+p[0]; }
function plHm(iso){ if(!iso) return ''; var d=new Date(iso); return isNaN(d) ? '' : String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'); }
function plDT(iso){ if(!iso) return ''; var d=new Date(iso); return isNaN(d) ? '' : d.toLocaleString('th-TH-u-ca-gregory',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}); }
function plShipperName(u){
  if(!u) return '';
  for(var i=0;i<plan.shippers.length;i++) if(plan.shippers[i].username.toLowerCase()===String(u).toLowerCase()) return plan.shippers[i].name || u;
  return u;
}
var PL_SOURCE = { 'MAESOT FREEZONE':'MSFZ', 'TRANSIT':'TRANSIT', 'DRIVER FILE':'ไฟล์คนขับ', 'MANUAL':'เพิ่มเอง' };
var PL_WHY = { port:'ตามท่า', sheet:'ตามชีต', manual:'แก้เอง' };

// ======================= แท็บแพลนงาน =======================

function initPlanTab(){
  if(plan.ready) return;
  plan.ready = true;
  $('tab-plan').innerHTML =
    '<h3 class="sec">แพลนงานตรวจปล่อย</h3>'+
    '<div class="toolbar">'+
      '<label class="muted" style="display:flex;align-items:center;gap:8px;font-weight:600">วันที่ตรวจปล่อย <input type="date" id="pl-date" value="'+plYmd(new Date())+'"></label>'+
      '<button id="pl-load" class="btn btn-primary">ดึงงาน</button>'+
      '<button id="pl-today" class="btn btn-ghost btn-sm">วันนี้</button>'+
      '<button id="pl-tomorrow" class="btn btn-ghost btn-sm">พรุ่งนี้</button>'+
    '</div>'+
    '<div id="pl-recent" class="pl-recent"></div>'+
    '<div id="pl-body"><div class="center-load muted">เลือกวันที่ตรวจปล่อย แล้วกด “ดึงงาน”</div></div>'+
    '<input type="file" id="pl-file" accept=".xlsx,.xls,.csv" hidden>';

  $('pl-load').addEventListener('click', function(){ plOpen($('pl-date').value); });
  $('pl-today').addEventListener('click', function(){ $('pl-date').value=plYmd(new Date()); plOpen($('pl-date').value); });
  $('pl-tomorrow').addEventListener('click', function(){ var d=new Date(); d.setDate(d.getDate()+1); $('pl-date').value=plYmd(d); plOpen($('pl-date').value); });
  $('pl-file').addEventListener('change', function(){
    var f=this.files && this.files[0]; this.value='';
    if(f) plReadDriverFile(f);
  });
  $('pl-recent').addEventListener('click', function(e){
    var b=e.target.closest('[data-date]'); if(!b) return;
    $('pl-date').value=b.getAttribute('data-date'); plOpen(b.getAttribute('data-date'));
  });
  var body=$('pl-body');
  body.addEventListener('click', plOnClick);
  body.addEventListener('change', plOnChange);
  body.addEventListener('input', plOnInput);
  window.addEventListener('beforeunload', function(e){ if(plan.dirty){ e.preventDefault(); e.returnValue=''; } });
  plOpen($('pl-date').value);
}

function plOpen(date){
  if(!date){ toast('กรุณาเลือกวันที่ตรวจปล่อย'); return; }
  if(plan.dirty && plan.date && plan.date!==date && !confirm('แพลนวันที่ '+plDmy(plan.date)+' ยังไม่ได้บันทึก — เปลี่ยนวันที่และทิ้งการแก้ไข?')){
    $('pl-date').value=plan.date; return;
  }
  plan.loading=true;
  $('pl-body').innerHTML='<div class="center-load"><span class="spinner"></span> กำลังดึงงาน…</div>';
  api({action:'planLoad', token:state.token, date:date}).then(function(res){
    plan.loading=false;
    if(!guard(res)) return;
    if(!res.ok){ $('pl-body').innerHTML='<div class="err">'+esc(plErr(res.error))+'</div>'; return; }
    if(plan.date!==res.date) plan.open={};
    plan.date=res.date; plan.data=res; plan.dirty=false; plan.driverFile=(res.plan&&res.plan.driverFile)||'';
    plan.shippers=res.shippers||[];
    plan.assign={};
    (res.assignments||[]).forEach(function(a){ plan.assign[a.portKey]=a.username; });
    plBuildRows(res);
    plRender();
  }).catch(function(){ plan.loading=false; $('pl-body').innerHTML='<div class="err">เชื่อมต่อเซิร์ฟเวอร์ไม่ได้</div>'; });
}

function plJobToRow(job){
  return { id:null, bl:job.bl||'', containerNo:job.containerNo||'', port:job.port||'', destination:'', customer:job.customer||'', eta:job.eta||'',
           source:job.source||'', sheetShipping:job.sheetShipping||'', sheetUser:job.sheetUser||'',
           driverName:job.sheetDriver||'', plate:'', phone:'', username:'', assignedBy:'' };
}

function plBuildRows(res){
  var jobs=res.jobs||[];
  var byCnt={};
  jobs.forEach(function(j){ var k=plCntKey(j.containerNo); if(k && !byCnt[k]) byCnt[k]=j; });
  plan.newJobs=[];
  if(res.items && res.items.length){
    var seen={};
    plan.rows=res.items.map(function(it){
      var job=byCnt[plCntKey(it.containerNo)];
      seen[plCntKey(it.containerNo)||('#'+it.id)]=1;
      // ETA ไม่ได้เก็บในแพลน — เอาจากงานในตารางขนส่งของตู้เดียวกัน
      return { id:it.id, bl:it.bl, containerNo:it.containerNo, port:it.port, destination:it.destination, customer:it.customer, eta:job?job.eta||'':'',
               source:it.source, sheetShipping:it.sheetShipping, sheetUser:job?job.sheetUser:'',
               driverName:it.driverName, plate:it.plate, phone:it.phone, username:it.username, assignedBy:it.assignedBy };
    });
    // งานที่เพิ่งเข้ามาในตารางหลังบันทึกแพลน — ไม่เติมเอง ให้ผู้จัดการกดเพิ่ม
    plan.newJobs=jobs.filter(function(j){ var k=plCntKey(j.containerNo); return k ? !seen[k] : false; });
  } else {
    plan.rows=jobs.map(plJobToRow);
    plan.rows.forEach(plAuto);
  }
}

/** เลือกชิปปิ้งให้อัตโนมัติ: ชิปปิ้งประจำท่า (ของเดือนนั้น) → ชื่อชิปปิ้งในชีต → ว่าง — แถวที่แก้เองไม่แตะ */
function plAuto(row){
  if(row.assignedBy==='manual') return;
  var byPort=plan.assign[plPortKey(row.port)];
  if(row.port && byPort){ row.username=byPort; row.assignedBy='port'; return; }
  if(row.sheetUser){ row.username=row.sheetUser; row.assignedBy='sheet'; return; }
  row.username=''; row.assignedBy='';
}

function plSmsFor(row){
  if(!row.id || !plan.data) return null;
  var list=plan.data.sms||[];
  for(var i=0;i<list.length;i++){ if((list[i].itemIds||[]).indexOf(row.id)>=0) return list[i]; }
  return null;
}

function plSmsCell(row){
  var s=plSmsFor(row);
  if(!s) return '<span class="muted">—</span>';
  var out=[];
  if(s.status==='failed') out.push('<span class="pl-tag bad" title="'+esc(s.error)+'">ส่งไม่สำเร็จ</span>');
  else if(s.status==='queued') out.push('<span class="pl-tag">กำลังส่ง</span>');
  else out.push('<span class="pl-tag">ส่ง '+plHm(s.sentAt||s.createdAt)+'</span>');
  if(s.openedAt) out.push('<span class="pl-tag ok">เปิดอ่าน '+plHm(s.openedAt)+(s.openCount>1?' ('+s.openCount+')':'')+'</span>');
  else if(s.code && s.status!=='failed') out.push('<span class="pl-tag wait">'+(s.previewAt?'ถึงเครื่องแล้ว':'ยังไม่เปิด')+'</span>');
  if(s.locationStatus==='shared' && s.latitude!=null){
    out.push('<a class="pl-tag ok" target="_blank" rel="noopener" href="https://www.google.com/maps?q='+s.latitude+','+s.longitude+'">📍 '+plHm(s.locationAt)+'</a>');
  } else if(s.locationStatus==='denied') out.push('<span class="pl-tag bad">ไม่ให้ตำแหน่ง</span>');
  return out.join(' ');
}

function plShipperOptions(sel){
  var html='<option value="">— เลือกชิปปิ้ง —</option>';
  plan.shippers.forEach(function(s){
    html+='<option value="'+esc(s.username)+'"'+(String(sel).toLowerCase()===s.username.toLowerCase()?' selected':'')+'>'+esc(s.name||s.username)+'</option>';
  });
  return html;
}

function plRowHtml(row, i, opt){
  opt = opt || plan.rowOpt[i] || {};
  var phoneOk = !!plSmsPhone(row.phone);
  var src = PL_SOURCE[row.source] || row.source || '—';
  var extra = row.source==='DRIVER FILE' || row.source==='MANUAL';
  var inp = function(f, cls, ph){ return '<input class="pl-in '+(cls||'')+'" data-f="'+f+'" value="'+esc(row[f])+'"'+(ph?' placeholder="'+esc(ph)+'"':'')+'>'; };
  return '<tr data-i="'+i+'"'+(opt.g?' data-pg="'+esc(opt.g)+'"':'')+' class="'+(extra?'pl-extra':'')+(row.username?'':' pl-unassigned')+
      (opt.g?' pl-child'+(plan.open[opt.g]?'':' hidden'):'')+'">'+
    '<td class="no">'+(opt.no!=null?opt.no:(i+1))+'</td>'+
    '<td><span class="pl-src'+(extra?' extra':'')+'" title="'+esc(row.source)+'">'+esc(src)+'</span></td>'+
    '<td class="pl-eta">'+(row.eta?esc(plDmy(row.eta)):'<span class="muted">—</span>')+'</td>'+
    '<td>'+(opt.g?inp('bl','mono','BL'):plBlInput(row))+'</td>'+
    '<td class="pl-st">'+(opt.g?'':docBadges(plan.data && plan.data.docs, row.bl, {toggle:!!plBlKey(row.bl)}))+'</td>'+
    '<td>'+inp('containerNo','mono','เลขตู้')+'</td>'+
    '<td>'+inp('port','short','PORT')+'</td>'+
    '<td>'+inp('destination','short','ปลายทาง')+'</td>'+
    '<td>'+inp('driverName','','ชื่อ พขร')+'</td>'+
    '<td>'+inp('plate','wide','ทะเบียน')+'</td>'+
    '<td>'+inp('phone','mid'+(row.phone && !phoneOk?' bad':''),'โทรศัพท์')+(row.phone && !phoneOk?'<div class="pl-sub bad">ส่ง SMS ไม่ได้</div>':'')+'</td>'+
    '<td><select class="pl-in" data-f="username">'+plShipperOptions(row.username)+'</select>'+
      (row.username && PL_WHY[row.assignedBy]?'<div class="pl-sub">'+PL_WHY[row.assignedBy]+'</div>':'')+
      (!row.username?'<div class="pl-sub bad">ยังไม่กำหนด</div>':'')+'</td>'+
    '<td><button class="btn btn-ghost btn-sm" data-act="del" title="ลบแถวนี้ออกจากแพลน">✕</button></td>'+
  '</tr>';
}

/* ---------- BL หลายตู้ = แถวเดียว (กดขยายดูรายตู้) ---------- */
/** กลุ่มตาม BL ตามลำดับที่เจอ — แถวที่ไม่มี BL เป็นกลุ่มของตัวเอง */
function plGroups(){
  var out=[], at={};
  plan.rows.forEach(function(r, i){
    var k=plBlKey(r.bl) || ('#'+i);
    if(at[k]==null){ at[k]=out.length; out.push({ key:k, idx:[] }); }
    out[at[k]].idx.push(i);
  });
  return out;
}
function plUniq(list){ var o=[]; list.forEach(function(v){ v=String(v||'').trim(); if(v && o.indexOf(v)<0) o.push(v); }); return o; }
function plCount(n, all){ return '<span class="'+(n<all?'pl-cnt bad':'pl-cnt ok')+'">'+n+'/'+all+'</span>'; }

/** แถวสรุปของ BL — ชิปปิ้งเลือกทีเดียวทั้ง BL ได้ (แต่ละตู้ยังแก้แยกได้ตอนขยาย) */
function plGroupHeadHtml(g, no){
  var rows=g.idx.map(function(i){ return plan.rows[i]; }), first=rows[0], n=rows.length, open=!!plan.open[g.key];
  var src=PL_SOURCE[first.source] || first.source || '—';
  var users=plUniq(rows.map(function(r){ return String(r.username||'').toLowerCase(); }));
  var common=users.length===1 && rows.every(function(r){ return r.username; }) ? users[0] : '';
  var drivers=rows.filter(function(r){ return String(r.driverName||'').trim(); }).length;
  var plates=rows.filter(function(r){ return String(r.plate||'').trim(); }).length;
  var phones=rows.filter(function(r){ return plSmsPhone(r.phone); }).length;
  var cnts=rows.map(function(r){ return r.containerNo; }).filter(Boolean);
  var mv=plMovedIn(first.bl), ca=plCarriedIn(first.bl);
  return '<tr class="pl-grp'+(users.length?'':' pl-unassigned')+(ca?' pl-carried':'')+'" data-g="'+esc(g.key)+'">'+
    '<td class="no">'+no+'</td>'+
    '<td><span class="pl-src">'+esc(src)+'</span></td>'+
    '<td class="pl-eta">'+(plUniq(rows.map(function(r){ return r.eta; })).map(plDmy).join(', ')||'<span class="muted">—</span>')+'</td>'+
    '<td><b class="mono'+(mv?' pl-bl-moved':'')+'"'+(mv?' title="'+esc(plMovedText(mv))+'" tabindex="0"':'')+'>'+esc(first.bl)+(mv?' ↪':'')+'</b>'+plCarryTag(first.bl, ca)+'</td>'+
    '<td class="pl-st">'+docBadges(plan.data && plan.data.docs, first.bl, {toggle:true})+'</td>'+
    '<td><button class="pl-toggle" data-act="grp" data-g="'+esc(g.key)+'" aria-expanded="'+open+'">'+(open?'▾':'▸')+' '+n+' ตู้</button>'+
      '<div class="pl-sub mono" title="'+esc(cnts.join(', '))+'">'+esc(cnts.slice(0,2).join(', '))+(cnts.length>2?' …':'')+'</div></td>'+
    '<td>'+esc(plUniq(rows.map(function(r){ return r.port; })).join(', ')||'—')+'</td>'+
    '<td>'+esc(plUniq(rows.map(function(r){ return r.destination; })).join(', '))+'</td>'+
    '<td>คนขับ '+plCount(drivers, n)+'</td>'+
    '<td>ทะเบียน '+plCount(plates, n)+'</td>'+
    '<td>เบอร์ '+plCount(phones, n)+'</td>'+
    '<td><select class="pl-gin" data-g="'+esc(g.key)+'" aria-label="ชิปปิ้งของทั้ง BL">'+
      (common?'':'<option value="" selected>'+(users.length>1?'— หลายคน —':'— เลือกชิปปิ้ง —')+'</option>')+
      plShipperOptions(common).replace('<option value="">— เลือกชิปปิ้ง —</option>', common?'<option value="">— เลือกชิปปิ้ง —</option>':'')+'</select>'+
      (!users.length?'<div class="pl-sub bad">ยังไม่กำหนด</div>':(users.length>1?'<div class="pl-sub">แยกตามตู้ (กด ▸)</div>':''))+'</td>'+
    '<td class="pl-acts"><button class="btn btn-ghost btn-sm pl-carry-btn" data-act="carry" data-g="'+esc(g.key)+'" title="ตรวจปล่อย / ลากไม่สำเร็จ — ย้ายทั้ง BL ไปลากวันใหม่ แล้วแจ้ง ERP KOLA และ ERP TTN">🟠 ตกค้าง</button></td>'+
  '</tr>';
}

/**
 * BL ที่เลื่อนวัน TRANSPORT มาวันนี้ — เลข BL สีแดง เอาเมาส์วาง = ข้อความการย้าย (ผู้ใช้กำหนด 2 ธ.ค. 69)
 * ประวัติจาก planLoad.reschedules (plan-reschedule.ts)
 */
function plMovedIn(bl){
  var k=plBlKey(bl); if(!k) return null;
  return ((plan.data && plan.data.reschedules)||[]).filter(function(x){ return x.toDate===plan.date && plBlKey(x.bl)===k; })[0] || null;
}
function plMovedText(r){
  return 'เลื่อน TRANSPORT มาจาก '+plDmy(r.fromDate)+' → '+plDmy(r.toDate)+'\nเหตุผล: '+r.reason+'\nโดย '+r.by+(r.at?' • '+plDT(r.at):'');
}
function plBlInput(row){
  var mv=plMovedIn(row.bl);
  return '<input class="pl-in mono'+(mv?' pl-bl-moved':'')+'" data-f="bl" value="'+esc(row.bl)+'" placeholder="BL"'+(mv?' title="'+esc(plMovedText(mv))+'"':'')+'>';
}

/** รายการเลื่อนวันที่เกี่ยวกับวันนี้ (เลื่อนออก / เลื่อนเข้า) */
function plReschedHtml(){
  var list=(plan.data && plan.data.reschedules)||[];
  if(!list.length) return '';
  return '<details class="pl-resched"'+(list.some(function(r){ return r.fromDate===plan.date; })?' open':'')+'><summary>📅 เลื่อนวัน TRANSPORT ('+list.length+')</summary><ul>'+
    list.map(function(r){
      var out=r.fromDate===plan.date;
      return '<li><b class="mono">'+esc(r.bl)+'</b> ('+r.containers+' ตู้) '+(out ? '→ เลื่อนไป <b>'+esc(plDmy(r.toDate))+'</b>' : '← เลื่อนมาจาก <b>'+esc(plDmy(r.fromDate))+'</b>')+
        ' — '+esc(r.reason)+' <span class="muted">• '+esc(r.by)+' '+esc(plDT(r.at))+'</span></li>';
    }).join('')+'</ul></details>';
}

/**
 * วันที่ยังไม่มีแพลน (ยังไม่เคยบันทึก หรือกดลบแพลนแล้ว) — รายการในตารางคืองานที่ส่งมารอจัดแพลน ไม่ใช่แพลน
 * ลบแพลนไม่ได้ลบงานที่ ERP KOLA ส่งมา งานจึงยังขึ้นให้จัดใหม่ได้
 */
function plNoPlanHtml(){
  if(!plan.data || plan.data.plan || !plan.rows.length) return '';
  var kola=plan.date>='2026-12-01';
  return '<div class="pl-noplan"><b>ยังไม่มีแพลนของวันที่ '+esc(plDmy(plan.date))+'</b> — รายการด้านล่างคือ'+
    (kola ? 'งานที่ <b>ERP KOLA</b> ส่งมา' : 'งานจากตาราง MAESOT FREEZONE / TRANSIT')+
    ' (<b>'+plGroups().length+'</b> BL · <b>'+plan.rows.length+'</b> ตู้) รอจัดแพลน ชิปปิ้งยังไม่เห็นงาน'+
    '<div class="pl-noplan-how">จัดแล้วกด <b>💾 บันทึกแพลนงาน</b> หรือ <b>✅ Confirm ส่งให้ชิปปิ้ง</b> • ไม่ได้ทำวันนี้: กด <b>🟠 ตกค้าง</b> ที่แถว BL'+
    (kola ? ' • ไม่ทำแล้ว: ลบงานที่ <a href="#" data-act="gotr">📥 รับ Transport Request</a>' : '')+
    ' • ลบแพลนไม่ได้ลบงานที่ส่งมา งานจึงยังขึ้นอยู่ที่นี่</div></div>';
}

function plAddDays(ymd, n){
  var d=new Date(ymd+'T00:00:00Z'); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10);
}

/* ---------- ตู้ตกค้าง (ผู้ใช้กำหนด 23 ธ.ค. 69: SHIPME เป็นคนกด · KOLA / TTN รับทราบและปรับตาม) — API plan-carry.ts ---------- */
function plCarriedIn(bl){
  var k=plBlKey(bl), list=(plan.data && plan.data.carries && plan.data.carries.in)||[];
  return k ? list.filter(function(c){ return plBlKey(c.blKey)===k; })[0] || null : null;
}
/** การรับทราบของอีกสองระบบ — dest = null: ERP KOLA ยังไม่ได้รับเรื่อง */
function plDestHtml(dest){
  if(!dest) return '<span class="pl-tag wait">กำลังแจ้ง KOLA · TTN</span>';
  var one=function(name, d){
    if(d.state==='acked') return '<span class="pl-tag ok" title="'+esc((d.by?'โดย '+d.by:'')+(d.at?' '+plDT(d.at):'')+(d.detail?'\n'+d.detail:''))+'">'+name+' ✓ รับทราบ</span>';
    if(d.state==='none') return '<span class="pl-tag" title="'+esc(d.detail)+'">'+name+' — '+esc(d.detail||'ไม่มี BL นี้')+'</span>';
    if(d.state==='failed') return '<span class="pl-tag bad" title="'+esc(d.detail)+'">'+name+' ส่งไม่ถึง</span>';
    return '<span class="pl-tag wait">'+name+' รอรับทราบ</span>';
  };
  return one('KOLA', dest.kola)+' '+one('TTN', dest.ttn);
}
function plCarryTag(bl, c){
  if(c) return '<div class="pl-carry">🟠 '+esc(c.text)+'</div><div>'+plDestHtml(c.dest)+'</div>'+
    (c.undo?'<button class="btn btn-ghost btn-sm pl-carry-btn" data-act="carryundo" data-id="'+esc(c.id)+'" data-bl="'+esc(bl)+'">ยกเลิกตกค้าง</button>':'');
  var k=plBlKey(bl), un=((plan.data && plan.data.carries && plan.data.carries.undone)||[]).filter(function(x){ return plBlKey(x.blKey)===k; }).pop();
  return un ? '<div class="pl-carry">↩ ยกเลิกตกค้างแล้ว</div><div>'+plDestHtml(un.dest)+'</div>' : '';
}
/** แถวทึบของวันเดิม — ไม่นับยอด แก้ไม่ได้ ไม่ไปกับการบันทึก */
function plOutRowsHtml(){
  return ((plan.data && plan.data.carries && plan.data.carries.out)||[]).map(function(o){
    var who=String(o.username||'').split(', ').filter(Boolean).map(plShipperName).join(', ');
    return '<tr class="pl-out"><td class="no">—</td><td><span class="pl-src">'+esc(PL_SOURCE[o.source]||o.source||'—')+'</span></td>'+
      '<td class="pl-eta">'+(o.eta?esc(plDmy(o.eta)):'—')+'</td><td><b class="mono">'+esc(o.bl)+'</b></td>'+
      '<td colspan="1"></td><td title="'+esc((o.containers||[]).join(', '))+'">'+o.boxes+' ตู้</td><td>'+esc(o.port||'—')+'</td><td>'+esc(o.destination||'')+'</td>'+
      '<td colspan="5"><b>ตกค้าง → ลากอีกที '+esc(plDmy(o.toDate))+'</b> · '+esc(o.reason)+
        '<div class="pl-out-by">ไม่นับในยอดของวันนี้'+(who?' · ชิปปิ้ง '+esc(who):'')+' · โดย '+esc(o.by)+' '+esc(plDT(o.at))+'</div></td></tr>';
  }).join('');
}
/** วันลากใหม่ตั้งต้น: วันถัดจากวันแพลน ไม่ก่อนวันนี้ · ตรงวันอาทิตย์ = วันจันทร์ */
function plCarryDate(from, today){
  var d=plAddDays(from,1); if(d<today) d=today;
  return new Date(d+'T00:00:00Z').getUTCDay()===0 ? plAddDays(d,1) : d;
}
var PL_CARRY_WHY=['ตรวจปล่อยไม่สำเร็จ','เอกสารไม่พร้อม','ตู้ยังไม่ปล่อย','คิวท่าเรือ','รถไม่พอ'];
function plCarryDialog(gk){
  var grp=plGroups().filter(function(g){ return g.key===gk; })[0];
  if(!grp) return;
  if(plan.dirty){ toast('มีการแก้ไขแพลนที่ยังไม่บันทึก — กด 💾 บันทึกแพลนงาน ก่อน แล้วค่อยกดตกค้าง', 4500); return; }
  var first=plan.rows[grp.idx[0]], n=grp.idx.length, today=plYmd(new Date()), min=plAddDays(plan.date,1);
  if(min<today) min=today;
  var bg=document.createElement('div');
  bg.className='modal-bg';
  bg.innerHTML='<div class="modal" role="dialog" aria-modal="true" aria-labelledby="pl-ca-t" style="max-width:480px"><h3 id="pl-ca-t">🟠 ตกค้าง</h3>'+
    '<p class="muted" style="margin:-6px 0 12px">BL <b class="mono">'+esc(first.bl)+'</b> ('+n+' ตู้) แพลนวันที่ <b>'+esc(plDmy(plan.date))+'</b> — '+
    'ย้ายทั้ง BL ไปแพลนวันใหม่ทันที แล้วแจ้ง ERP KOLA และ ERP TTN ให้กดรับทราบ</p>'+
    '<label for="pl-ca-date" style="display:block;font-weight:600;margin-bottom:4px">ลากอีกทีวันที่</label><input type="date" id="pl-ca-date" min="'+min+'" value="'+plCarryDate(plan.date, today)+'" style="width:100%">'+
    '<label for="pl-ca-why" style="display:block;font-weight:600;margin:10px 0 4px">เหตุผล <span style="color:#b91c1c">*</span></label>'+
    '<div class="pl-rs-quick">'+PL_CARRY_WHY.map(function(w){ return '<button type="button" class="btn btn-ghost btn-sm" data-q="'+w+'">'+w+'</button>'; }).join('')+'</div>'+
    '<textarea id="pl-ca-why" rows="2" maxlength="200" style="width:100%" placeholder="กดเลือกด้านบน หรือพิมพ์เอง"></textarea>'+
    '<div class="actions" style="margin-top:12px"><button class="btn btn-ghost btn-sm" data-x>ปิด</button><button class="btn btn-primary btn-sm" data-ok>ย้ายไปลากวันใหม่</button></div></div>';
  document.body.appendChild(bg);
  var close=function(){ bg.remove(); };
  bg.querySelector('[data-x]').onclick=close;
  bg.addEventListener('click', function(e){
    if(e.target===bg) return close();
    var q=e.target.closest && e.target.closest('[data-q]');
    if(q){ $('pl-ca-why').value=q.getAttribute('data-q'); $('pl-ca-why').focus(); }
  });
  var ok=bg.querySelector('[data-ok]');
  ok.onclick=function(){
    var to=$('pl-ca-date').value, reason=$('pl-ca-why').value.trim();
    if(!to){ toast('กรุณาเลือกวันลากใหม่'); return; }
    if(!reason){ toast('กรุณาเลือกหรือพิมพ์เหตุผลที่ตกค้าง'); $('pl-ca-why').focus(); return; }
    ok.disabled=true;
    api({action:'planCarry', token:state.token, date:plan.date, bl:first.bl, toDate:to, reason:reason}).then(function(res){
      ok.disabled=false;
      if(!guard(res)) return;
      if(!res.ok){ toast(plErr(res.error), 5000); return; }
      close();
      toast('🟠 ตกค้าง — BL '+res.bl+' ย้ายไปแพลนวันที่ '+plDmy(res.to)+' แล้ว · แจ้ง ERP KOLA และ ERP TTN', 5000);
      plOpen(plan.date);
    }).catch(function(){ ok.disabled=false; toast('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'); });
  };
}
function plCarryUndo(b){
  if(plan.dirty){ toast('มีการแก้ไขแพลนที่ยังไม่บันทึก — กด 💾 บันทึกแพลนงาน ก่อน', 4500); return; }
  if(!confirm('ยกเลิกตกค้าง BL '+b.getAttribute('data-bl')+'?\nย้ายกลับไปวันเดิม แล้วแจ้ง ERP KOLA และ ERP TTN ให้ปรับตาม')) return;
  b.disabled=true;
  api({action:'planCarryUndo', token:state.token, id:b.getAttribute('data-id')}).then(function(res){
    b.disabled=false;
    if(!guard(res)) return;
    if(!res.ok){ toast(plErr(res.error), 5000); return; }
    toast('↩ ยกเลิกตกค้างแล้ว — BL '+res.bl+' กลับไปวันที่ '+plDmy(res.to), 4500);
    plOpen(plan.date);
  }).catch(function(){ b.disabled=false; toast('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'); });
}

function plTbodyHtml(){
  plan.rowOpt={};
  return plGroups().map(function(g, n){
    // ทุก BL หุบเป็นแถวเดียว (รวม BL ตู้เดียว) — แถวที่ยังไม่มี BL (เพิ่มเอง) แสดงตรง ๆ ให้กรอกได้
    if(g.key.charAt(0)==='#'){ plan.rowOpt[g.idx[0]]={ no:n+1 }; return plRowHtml(plan.rows[g.idx[0]], g.idx[0]); }
    return plGroupHeadHtml(g, n+1)+g.idx.map(function(i, k){
      plan.rowOpt[i]={ no:(n+1)+'.'+(k+1), g:g.key };
      return plRowHtml(plan.rows[i], i);
    }).join('');
  }).join('');
}

/** วาดแถวสรุปของ BL ใหม่หลังแก้ข้อมูลในแถวรายตู้ (ไม่วาดทั้งตาราง — ช่องที่กำลังพิมพ์ไม่หลุด) */
function plRefreshGroupHead(key){
  var tr=document.querySelector('#pl-body tr.pl-grp[data-g="'+(window.CSS&&CSS.escape?CSS.escape(key):key)+'"]'); if(!tr) return;
  var gs=plGroups(), at=-1;
  gs.forEach(function(g, n){ if(g.key===key) at=n; });
  if(at<0) return;
  var tmp=document.createElement('tbody'); tmp.innerHTML=plGroupHeadHtml(gs[at], at+1);
  tr.parentNode.replaceChild(tmp.firstChild, tr);
}

/** ยอดตกค้างต่อท้ายสรุปของวัน */
function plCarrySum(){
  var c=(plan.data && plan.data.carries)||{}, out=c.out||[], into=(c.in||[]).length;
  return (into?' <span class="pl-chip carry">🟠 ตกค้างมา <b>'+into+'</b> BL</span>':'')+
    (out.length?' <span class="pl-chip out">ตกค้างไปวันอื่น <b>'+out.length+'</b> BL · <b>'+out.reduce(function(n,o){ return n+(o.boxes||0); },0)+'</b> ตู้</span>':'');
}

function plSummaryHtml(){
  var per={}, unassigned=0, noPhone=0, noDriver=0;
  plan.rows.forEach(function(r){
    if(r.username) per[r.username]=(per[r.username]||0)+1; else unassigned++;
    if(!plSmsPhone(r.phone)) noPhone++;
    if(!r.driverName) noDriver++;
  });
  var chips=Object.keys(per).sort().map(function(u){ return '<span class="pl-chip">'+esc(plShipperName(u))+' <b>'+per[u]+'</b> ตู้</span>'; });
  if(unassigned) chips.push('<span class="pl-chip bad">ยังไม่กำหนดชิปปิ้ง <b>'+unassigned+'</b></span>');
  if(noPhone) chips.push('<span class="pl-chip warn">ไม่มีเบอร์มือถือ <b>'+noPhone+'</b></span>');
  return '<div class="pl-summary"><span class="muted">ทั้งหมด <b>'+plGroups().length+'</b> BL · <b>'+plan.rows.length+'</b> ตู้ •</span> '+chips.join(' ')+plCarrySum()+'</div>';
}

/**
 * สถานะแพลนของวัน — confirmed · cancelled (เคย Confirm แล้วกดยกเลิก = ร่างที่ confirmCount > 0) · draft · none (ไม่มีแพลน/ลบแล้ว)
 */
function plState(p){
  if(!p) return 'none';
  if(p.status==='confirmed') return 'confirmed';
  return Number(p.confirmCount)>0 || p.confirmedAt ? 'cancelled' : 'draft';
}
var PL_STATE = {
  confirmed:{ icon:'✅', label:'Confirm แล้ว', short:'Confirm' },
  cancelled:{ icon:'⛔', label:'ยกเลิก Confirm แล้ว', short:'ยกเลิก' },
  draft:{ icon:'📝', label:'ร่าง (ยังไม่ Confirm)', short:'ร่าง' },
  none:{ icon:'○', label:'ยังไม่มีแพลน', short:'' }
};
function plStatusHtml(){
  var p=plan.data && plan.data.plan, st=plState(p), s=PL_STATE[st], sub='';
  if(st==='confirmed') sub='ชิปปิ้งเห็นงานแล้ว'+(p.confirmCount?' • ครั้งที่ '+p.confirmCount:'')+(p.confirmedAt?' • '+esc(plDT(p.confirmedAt))+' โดย '+esc(p.confirmedBy):'');
  else if(st==='cancelled') sub='ชิปปิ้งไม่เห็นงานของวันนี้ • เปลี่ยนเป็นร่าง/บันทึกล่าสุด '+esc(plDT(p.updatedAt))+' โดย '+esc(p.updatedBy)+
    (p.confirmedAt?' • Confirm ล่าสุด '+esc(plDT(p.confirmedAt))+' โดย '+esc(p.confirmedBy):'')+' — กด Confirm อีกครั้งเพื่อส่งให้ชิปปิ้ง';
  else if(st==='draft') sub='ชิปปิ้งยังไม่เห็นงาน • บันทึกล่าสุด '+esc(plDT(p.updatedAt))+(p.updatedBy?' โดย '+esc(p.updatedBy):'');
  else sub='งานรอจัดแพลน '+((plan.data&&plan.data.jobs)||[]).length+' ตู้ — ชิปปิ้งยังไม่เห็นงาน';
  return '<div class="pl-state '+st+'" role="status"><span class="pl-state-ic" aria-hidden="true">'+s.icon+'</span>'+
    '<div><div class="pl-state-t">'+esc(s.label)+' <span class="pl-state-d">แพลนวันที่ '+esc(plDmy(plan.date))+'</span></div><div class="pl-state-s">'+sub+'</div></div></div>';
}

function plRender(){
  var d=plan.data; if(!d) return;
  // แถบวันที่ที่มีแพลนช่วงใกล้ ๆ
  // สถานะงาน 4 วัน: 2 วันก่อน · เมื่อวาน · วันนี้ · พรุ่งนี้ (ผู้ใช้กำหนด 3 ธ.ค. 69)
  var today=plYmd(new Date());
  $('pl-recent').innerHTML=[[-2,'2 วันก่อน'],[-1,'เมื่อวาน'],[0,'วันนี้'],[1,'พรุ่งนี้']].map(function(x){
    var date=plAddDays(today, x[0]), r=(d.recent||[]).filter(function(y){ return y.date===date; })[0];
    var st=plState(r), s=PL_STATE[st];
    return '<button class="pl-day '+st+(date===plan.date?' on':'')+'" data-date="'+date+'" title="'+esc(s.label)+(r?' • '+r.items+' ตู้':'')+'"><b>'+x[1]+'</b> '+plDmy(date).slice(0,5)+
      ' <span>'+s.icon+' '+esc(s.short||'ยังไม่มีแพลน')+(r?' · '+r.items:'')+'</span></button>';
  }).join('')+'<span class="pl-legend">✅ Confirm แล้ว · ⛔ ยกเลิก Confirm · 📝 ร่าง · ○ ยังไม่มีแพลน</span>';

  var confirmed = d.plan && d.plan.status==='confirmed';
  var html='<div class="pl-head">'+plStatusHtml()+(plan.dirty?' <span class="pill rejected">มีการแก้ไขที่ยังไม่บันทึก</span>':'')+'</div>';

  html+='<div class="pl-drv">'+
    '<div><b>ข้อมูลคนขับรถ</b> <span class="muted">'+(plan.driverFile?'ไฟล์ล่าสุด: '+esc(plan.driverFile):'ยังไม่ได้อัปไฟล์')+'</span></div>'+
    '<div class="pl-drv-acts">'+
      '<button class="btn btn-primary btn-sm" data-act="file">📥 อัปไฟล์ Excel / CSV</button>'+
      '<button class="btn btn-ghost btn-sm" data-act="paste">📋 วางข้อความ</button>'+
      '<button class="btn btn-ghost btn-sm" data-act="template">⬇ แบบฟอร์มไฟล์คนขับรถ</button>'+
    '</div>'+
    '<div id="pl-drv-msg"></div>'+
    '<details class="pl-map-help"><summary>ตาราง mapping ข้อมูลคนขับรถ (หัวคอลัมน์ที่ระบบอ่านได้)</summary>'+plMappingHelp()+'</details>'+
  '</div>';

  if(plan.newJobs.length){
    html+='<div class="pl-new">มีงานใหม่ในตาราง <b>'+plan.newJobs.length+'</b> ตู้ที่ยังไม่อยู่ในแพลน ('+
      esc(plan.newJobs.slice(0,4).map(function(j){return j.containerNo;}).join(', '))+(plan.newJobs.length>4?' …':'')+') '+
      '<button class="btn btn-primary btn-sm" data-act="addnew">＋ เพิ่มเข้าแพลน</button></div>';
  }

  html+=plReschedHtml();
  html+=plNoPlanHtml();
  html+='<div id="pl-summary-wrap">'+plSummaryHtml()+'</div>';
  if(plGroups().some(function(g){ return g.key.charAt(0)!=='#'; })){
    html+='<div class="pl-grp-acts"><span class="muted">BL ละแถว กด ▸ เพื่อดูรายตู้ (เลขตู้ · คนขับ · ทะเบียน · เบอร์)</span>'+
      '<button class="btn btn-ghost btn-sm" data-act="expandall">ขยายทั้งหมด</button>'+
      '<button class="btn btn-ghost btn-sm" data-act="collapseall">หุบทั้งหมด</button>'+
      // 📋 บันทึกตารางขนส่ง — ขวาบนของตาราง เด่น ๆ (ผู้ใช้กำหนด 3 ธ.ค. 69)
      (plan.date>='2026-12-01' && d.plan ? '<span style="margin-left:auto;display:inline-flex;align-items:center;gap:10px;flex-wrap:wrap">'+plTableStateHtml()+
        '<button class="btn btn-ok" data-act="tsave" style="font-size:15px;padding:10px 18px" title="เอาแพลนที่บันทึกไว้ไปลงตารางขนส่ง">📋 บันทึกตารางขนส่ง</button></span>' : '')+
      '</div>';
  }

  var outRows=plOutRowsHtml();
  if(!plan.rows.length && !outRows){
    html+='<div class="center-load muted">ไม่มีงาน'+(plan.date>='2026-12-01' ? 'ที่ ERP KOLA ส่งมา' : 'ในตาราง MAESOT FREEZONE / TRANSIT')+' ของวันที่ '+plDmy(plan.date)+
      ' — อัปไฟล์คนขับรถเพื่อเพิ่มงานจากไฟล์</div>';
  } else {
    html+='<div class="tablewrap pl-wrap"><table class="inv-tbl pl-tbl"><thead><tr>'+
      '<th>#</th><th>ที่มา</th><th>ETA</th><th>BL</th><th>สถานะ</th><th>เลขตู้</th><th>PORT</th><th>ปลายทาง</th><th>ชื่อ พขร</th><th>ทะเบียน</th><th>โทรศัพท์</th><th>ชิปปิ้ง</th>'+
      '<th></th>'+
      '</tr></thead><tbody>'+plTbodyHtml()+outRows+'</tbody></table></div>';
  }

  html+='<div class="pl-actions">'+
    (plan.rows.length?'<button class="btn btn-primary btn-sm" data-act="notifyimg" title="สร้างรูปสรุปงานของวันนี้ ไว้ส่งไลน์ให้ชิปปิ้ง">📣 แจ้งชิปปิ้ง</button>'+
      '<button class="btn btn-ghost btn-sm" data-act="eoprint" title="รวมไฟล์ E-Office หลาย BL แล้วปริ้นทีเดียว">🖨 ปริ้น E-Office</button>':'')+
    (confirmed?'<button class="btn btn-ghost btn-sm" data-act="rcsend" title="ส่งการ์ดงานปล่อยตู้ (ทะเบียน · เบอร์ · ปุ่มสถานะ) เข้ากลุ่ม LINE ของชิปปิ้งแต่ละคน">📲 ส่งการ์ดเข้ากลุ่ม LINE</button>':'')+
    '<button class="btn btn-ghost btn-sm" data-act="reauto" title="เลือกชิปปิ้งใหม่ตามท่า/ชีต (ยกเว้นแถวที่แก้เอง)">↺ เลือกชิปปิ้งตามท่าอีกครั้ง</button>'+
    '<span class="grow"></span>'+
    // ปุ่ม 3 อย่างแยกกัน (ผู้ใช้กำหนด 3 ธ.ค. 69): บันทึกแพลน · Confirm ส่งให้ชิปปิ้ง · ลงตารางขนส่ง
    '<button class="btn btn-primary" data-act="save" title="บันทึกข้อมูลในหน้านี้ สถานะแพลนไม่เปลี่ยน ยังไม่ลงตารางขนส่ง">💾 บันทึกแพลนงาน</button>'+
    (confirmed
      ? '<button class="btn btn-ghost" data-act="unconfirm">ยกเลิก Confirm (ซ่อนจากชิปปิ้ง)</button>'
      : '<button class="btn btn-ok" data-act="confirm" title="บันทึก + ชิปปิ้งเห็นงาน (ยังไม่ลงตารางขนส่ง)">✅ Confirm ส่งให้ชิปปิ้ง</button>')+

  '</div>';
  $('pl-body').innerHTML=html;
}

/**
 * แจ้งชิปปิ้ง — รูปสรุปงานของวัน (ส่งไลน์) แยก ฟรีโซน / ผ่านแดน · BL ละแถว เรียงตามชื่อชิปปิ้ง แล้วตามท่า (ผู้ใช้กำหนด 24 ธ.ค. 69) · ยังไม่กำหนดชิปปิ้ง = ท้ายสุด
 * คอลัมน์: # · BL · ตู้ · ท่า · ชิปปิ้ง · DO · E-Office (สถานะจาก ERP-KOLA / ไฟล์ที่ส่งมา)
 * BL ที่เลื่อนวันมา = ตัวแดง + หมายเหตุท้ายรูป · ใช้ข้อมูลบนหน้าจอตอนนี้ (รวมที่ยังไม่บันทึก)
 */
function plNotifyImage(btn){
  if(!window.TableImage){ toast('โหลดตัวสร้างรูปไม่สำเร็จ — รีเฟรชหน้า'); return; }
  var docs=(plan.data && plan.data.docs)||{};
  var portCmp=function(a,b){ return String(a).localeCompare(String(b),'en',{numeric:true}); };
  var bls=plGroups().map(function(g){
    var rows=g.idx.map(function(i){ return plan.rows[i]; }), first=rows[0];
    var users=plUniq(rows.map(function(r){ return plShipperName(r.username); }));
    var d=docs[docBadgeKey(first.bl)];
    return { bl:first.bl||'(ไม่มี BL)', n:rows.length, port:plUniq(rows.map(function(r){ return r.port; })).join(', '),
      ship:users.join(', ')||'ยังไม่กำหนด', noShip:!users.length,
      transit:/TRANSIT/i.test(String(first.source||'')), mv:plMovedIn(first.bl),
      doMark:!d ? 'unk' : (d.do==='yes' ? 'ok' : (d.do==='no' ? 'no' : 'unk')), eoMark:!d ? 'unk' : (d.eoffice ? 'ok' : 'no') };
  });
  bls.sort(function(a,b){ return (a.noShip-b.noShip) || a.ship.localeCompare(b.ship) || portCmp(a.port,b.port) || portCmp(a.bl,b.bl); });
  var sections=[['ฟรีโซน',false,'amber'],['ผ่านแดน',true,'blue']].map(function(s){
    var list=bls.filter(function(x){ return x.transit===s[1]; });
    if(!list.length) return null;
    var boxes=list.reduce(function(a,x){ return a+x.n; },0), band=false, prev=null;
    return { title:s[0], tone:s[2], meta:list.length+' BL · '+boxes+' ตู้',
      columns:[{h:'#',align:'center',min:44},{h:'BL',align:'left',min:220},{h:'ตู้',align:'center',min:56},{h:'ท่า',align:'center',min:90},
        {h:'ชิปปิ้ง',align:'center',min:110},{h:'DO',align:'center',min:64},{h:'E-Office',align:'center',min:92}],
      rows:list.map(function(x,i){
        var sep=prev!==null && prev!==x.ship; if(sep) band=!band; prev=x.ship;
        return { band:band, sep:sep, cells:[String(i+1), { t:x.bl+(x.mv?'  ↪':''), bold:true, color:x.mv?'#dc2626':'' }, { t:String(x.n), bold:true },
          { t:x.port||'—', bold:true }, { t:x.ship, color:x.noShip?'#dc2626':'' }, { mark:x.doMark }, { mark:x.eoMark }] };
      }) };
  }).filter(Boolean);
  var total=bls.reduce(function(a,x){ return a+x.n; },0), per={};
  bls.forEach(function(x){ per[x.ship]=(per[x.ship]||0)+x.n; });
  var notes=bls.filter(function(x){ return x.mv; }).map(function(x){
    return { color:'#dc2626', text:'↪ '+x.bl+' เลื่อน TRANSPORT มาจาก '+plDmy(x.mv.fromDate)+' — '+x.mv.reason };
  });
  if(bls.some(function(x){ return x.doMark==='unk' || x.eoMark==='unk'; })) notes.push({ text:'— = ยังตรวจสถานะกับ ERP-KOLA ไม่ได้' });
  if(plan.dirty) notes.push({ color:'#b45309', text:'⚠ แพลนมีการแก้ไขที่ยังไม่บันทึก' });
  var p=String(plan.date).split('-'), th=Number(p[2])+'/'+Number(p[1])+'/'+String(Number(p[0])+543).slice(2);
  var st=plState(plan.data && plan.data.plan);
  if(btn) btn.disabled=true;
  TableImage.draw({
    title:'แผนปล่อยตู้ '+th, subtitle:(st==='confirmed'?'✓ Confirm แล้ว':PL_STATE[st].label)+' • '+bls.length+' BL',
    badge:total+' ตู้', chips:Object.keys(per).sort().map(function(k){ return k+' '+per[k]+' ตู้'; }),
    sections:sections, notes:notes, footer:'ERP SHIPME • สร้าง '+new Date().toLocaleString('th-TH',{day:'numeric',month:'short',year:'2-digit',hour:'2-digit',minute:'2-digit'})
  }).then(function(cv){ TableImage.show(cv, 'plan-'+plan.date+'.png'); })
    .catch(function(){ toast('สร้างรูปไม่สำเร็จ'); })
    .then(function(){ if(btn) btn.disabled=false; });
}

/**
 * ปริ้นชุด E-Office หลาย BL ทีเดียว (ผู้ใช้กำหนด 2 ธ.ค. 69) — รวมเป็น PDF ไฟล์เดียวในเบราว์เซอร์ (pdf-lib) แล้วเปิดให้กดปริ้น
 * 1 ชุด = ทุกหน้าในไฟล์ E-Office ต่อด้วย หน้าที่ 2 × (3 แผ่น × จำนวนตู้ + 3) แผ่น (ผู้ใช้แก้ 2 ธ.ค. 69) · ไฟล์มีหน้าเดียว = ใช้หน้าที่ 1 แทน
 * เรียงชุดตามท่า แล้วตามชิปปิ้ง · จำนวนตู้ = ตู้ของ BL ในแพลนบนหน้าจอ
 */
var PL_PDFLIB='https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js';
var PL_EO_PER_BOX=3, PL_EO_EXTRA=3;
/** จำนวนแผ่นหน้าที่ 2 ของ 1 ชุด = 3 × จำนวนตู้ + 3 */
function plEoCopies(n){ return PL_EO_PER_BOX*n+PL_EO_EXTRA; }
function plLoadPdfLib(){
  if(window.PDFLib) return Promise.resolve(window.PDFLib);
  if(plLoadPdfLib.p) return plLoadPdfLib.p;
  plLoadPdfLib.p=new Promise(function(ok, bad){
    var s=document.createElement('script'); s.src=PL_PDFLIB;
    s.onload=function(){ window.PDFLib ? ok(window.PDFLib) : bad(new Error('pdf-lib')); };
    s.onerror=function(){ plLoadPdfLib.p=null; bad(new Error('pdf-lib')); };
    document.head.appendChild(s);
  });
  return plLoadPdfLib.p;
}
/** ติ๊ก / เอาติ๊ก "มีใบขน" ของ BL (เก็บราย BL ใน transport_doc_flags — ไม่ต้องกดบันทึกแพลน) */
function plToggleDecl(b){
  var bl=b.getAttribute('data-bl'), on=b.getAttribute('data-on')==='1';
  if(on && !confirm('เอาติ๊ก "มีใบขน" ของ BL '+bl+' ออก?')) return;
  b.disabled=true;
  api({action:'setDeclFlag', token:state.token, bl:bl, value:!on}).then(function(res){
    b.disabled=false;
    if(!guard(res)) return;
    if(!res.ok){ toast(plErr(res.error)); return; }
    var docs=plan.data.docs=plan.data.docs||{};
    docs[res.key]=docs[res.key]||{ do:'unknown', decl:null, eoffice:null, declMark:null };
    docs[res.key].declMark=res.declMark;
    plRender();
    toast(res.declMark ? '✓ มีใบขน — '+bl : 'เอาติ๊กใบขนออกแล้ว — '+bl);
  }).catch(function(){ b.disabled=false; toast('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'); });
}
/**
 * ส่งการ์ดงานปล่อยตู้เข้ากลุ่ม LINE ของชิปปิ้ง (release-cards.ts) — แยกกลุ่มรายชิปปิ้ง
 * ส่งเฉพาะ BL ที่ข้อมูลรถ (คนขับ · ทะเบียน · เบอร์) ครบทุกตู้และยังไม่เคยส่ง (BL ละครั้งเดียว) · ผูกกลุ่มกับชิปปิ้งในหน้าต่างนี้
 */
var RC_STATE={ sent:'✅ ส่งแล้ว', nothing:'ไม่มีอะไรเปลี่ยน — ไม่ได้ส่ง (กด 🔁 ส่งซ้ำทั้งชุด ถ้าต้องการส่งอีกครั้ง)', demo:'🧪 DEMO (ยังไม่ได้ตั้งค่า LINE — ไม่ได้ส่งจริง)', failed:'⚠️ ส่งไม่สำเร็จ', duplicate:'✅ ส่งแล้ว', no_group:'ยังไม่ได้เลือกกลุ่ม' };
function plRcDialog(){
  if(plan.dirty){ toast('มีการแก้ไขแพลนที่ยังไม่บันทึก — กดบันทึกก่อน แล้วค่อยส่งการ์ด', 4500); return; }
  var bg=document.createElement('div'); bg.className='modal-bg';
  bg.innerHTML='<div class="modal" style="max-width:720px"><h3>📲 ส่งการ์ดเข้ากลุ่ม LINE ของชิปปิ้ง</h3><div id="pl-rc-body"><div class="center-load"><span class="spinner"></span> กำลังโหลด…</div></div></div>';
  document.body.appendChild(bg);
  var close=function(){ bg.remove(); };
  bg.addEventListener('click', function(e){ if(e.target===bg) close(); });
  var info=null, results=null;
  function load(){
    api({action:'releaseCardsInfo', token:state.token, date:plan.date}).then(function(res){
      if(!guard(res)) return close();
      if(!res.ok){ bg.querySelector('#pl-rc-body').innerHTML='<div class="err">'+esc(plErr(res.error))+'</div>'; return; }
      info=res; draw();
    }).catch(function(){ bg.querySelector('#pl-rc-body').innerHTML='<div class="err">เชื่อมต่อเซิร์ฟเวอร์ไม่ได้</div>'; });
  }
  function draw(){
    var g=info.groups||[];
    var opts=function(sel){ return '<option value="">— เลือกกลุ่ม LINE —</option>'+g.map(function(x){ return '<option value="'+esc(x.id)+'"'+(x.id===sel?' selected':'')+'>'+esc(x.name)+'</option>'; }).join(''); };
    var rows=info.shippers.map(function(s){
      var r=results && results.filter(function(x){ return x.username===s.username; })[0];
      var todo=(s.added||[]).length+(s.changed||[]).length+(s.removed||[]).length, can=s.groupId && (todo || s.sendable);
      var list=function(a){ return esc((a||[]).join('\n')); };
      return '<tr><td><input type="checkbox" class="pl-rc-pick" data-u="'+esc(s.username)+'"'+(!can?' disabled':todo?' checked':'')+' aria-label="ส่ง '+esc(s.name)+'" style="width:auto"></td>'+
        '<td><b>'+esc(s.name)+'</b><div class="pl-sub">'+s.boxes+' ตู้ • '+s.bls+' BL</div></td>'+
        '<td><select class="pl-in pl-rc-grp" data-u="'+esc(s.username)+'" aria-label="กลุ่ม LINE ของ '+esc(s.name)+'">'+opts(s.groupId)+'</select></td>'+
        '<td style="font-size:13px">'+(s.rounds?'<div class="muted">ส่งแล้ว <b>'+s.rounds+'</b> รอบ</div>':'<div class="muted">ยังไม่เคยส่ง</div>')+
          ((s.added||[]).length?'<div style="color:#047857" title="'+list(s.added)+'">'+(s.rounds?'➕ BL ใหม่ ':'พร้อมส่ง ')+'<b>'+s.added.length+'</b> BL</div>':'')+
          ((s.changed||[]).length?'<div style="color:#b45309" title="'+list(s.changed)+'">✏️ เปลี่ยนรถ / คนขับ / ตู้ <b>'+s.changed.length+'</b> BL</div>':'')+
          ((s.removed||[]).length?'<div style="color:#b91c1c" title="'+list(s.removed)+'">➖ เอาออกจากแพลน <b>'+s.removed.length+'</b> BL</div>':'')+
          (s.rounds && !todo?'<div class="muted">ไม่มีอะไรเปลี่ยนจากรอบก่อน</div>':'')+
          (s.rounds>=2 && todo?'<div style="color:#b91c1c">⚠ ส่งไปแล้ว '+s.rounds+' รอบ — ส่งอีกจะเป็นรอบที่ '+(s.rounds+1)+'</div>':'')+
          (s.incomplete.length?'<div style="color:#b45309" title="'+esc(s.incomplete.map(function(x){ return x.bl+' (ขาด '+x.missing+' ตู้)'; }).join('\n'))+'">ข้อมูลรถยังไม่ครบ '+s.incomplete.length+' BL</div>':'')+
          (r?'<div><b>'+esc(RC_STATE[r.state]||r.state)+(r.round?' รอบที่ '+r.round:'')+(r.count?' • '+r.count+' BL':'')+'</b>'+(r.error?' — '+esc(r.error):'')+'</div>':'')+'</td></tr>';
    }).join('');
    bg.querySelector('#pl-rc-body').innerHTML=
      (info.mode!=='live'?'<div class="pill pending" style="display:inline-block;margin-bottom:8px">🧪 LINE ยังไม่พร้อม (DEMO) — ระบบบันทึกการ์ดไว้แต่ไม่ส่งจริง</div>':'')+
      '<p class="muted" style="margin:0 0 10px">ส่งเป็นรอบ ให้กลุ่มไม่รก (แนะนำวันละ 1–2 รอบ) — <b>รอบแรก</b> ส่งการ์ดทุก BL • <b>รอบต่อไป</b> ส่งเฉพาะที่เปลี่ยนจากรอบก่อน (BL ใหม่ · เปลี่ยนรถ/คนขับ/ตู้ · เอาออก) ในข้อความเดียว • ส่งเฉพาะ BL ที่ใส่ชื่อคนขับ ทะเบียน และเบอร์ครบทุกตู้ • แก้แพลนหลายครั้งแล้วค่อยกดส่งทีเดียวได้ — ชิปปิ้งเห็นข้อมูลล่าสุดในหน้าสถานะเสมอ • ต้องการส่งอีกครั้งแม้ไม่มีอะไรเปลี่ยน ติ๊กชิปปิ้งแล้วกด <b>🔁 ส่งซ้ำทั้งชุด</b> (ส่งการ์ดทุก BL ใหม่ ส่งได้หลายครั้ง)</p>'+
      (g.length?'':'<div class="pl-noplan" style="margin-bottom:10px">ยังไม่มีกลุ่ม LINE ให้เลือก — เชิญ LINE OA ของ SHIPME เข้ากลุ่มของชิปปิ้ง แล้วพิมพ์ข้อความอะไรก็ได้ 1 ครั้งในกลุ่ม จากนั้นกดโหลดใหม่</div>')+
      (info.shippers.length?'<div class="tablewrap"><table class="inv-tbl"><thead><tr><th></th><th>ชิปปิ้ง</th><th>กลุ่ม LINE</th><th>BL</th></tr></thead><tbody>'+rows+'</tbody></table></div>'
        :'<div class="muted">ยังไม่มีงานที่กำหนดชิปปิ้งในแพลนนี้</div>')+
      '<div class="actions" style="margin-top:10px"><button class="btn btn-ghost btn-sm" data-x>ปิด</button><button class="btn btn-ghost btn-sm" data-reload>โหลดใหม่</button>'+
      '<button class="btn btn-ghost btn-sm" data-full>🔁 ส่งซ้ำทั้งชุด</button><button class="btn btn-primary btn-sm" data-send>📲 ส่งการ์ด</button></div>';
    bg.querySelector('[data-x]').onclick=close;
    bg.querySelector('[data-reload]').onclick=function(){ results=null; load(); };
    [].forEach.call(bg.querySelectorAll('.pl-rc-grp'), function(sel){ sel.onchange=function(){
      sel.disabled=true;
      api({action:'releaseGroupSet', token:state.token, username:sel.getAttribute('data-u'), groupId:sel.value}).then(function(res){
        if(!guard(res)) return;
        if(!res.ok){ sel.disabled=false; toast(plErr(res.error)); return; }
        toast('ผูกกลุ่ม LINE แล้ว'); load();
      }).catch(function(){ sel.disabled=false; toast('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'); });
    }; });
    var send=bg.querySelector('[data-send]'), full=bg.querySelector('[data-full]');
    /** full = ส่งซ้ำทั้งชุด (ทุก BL ที่ข้อมูลรถครบ แม้ไม่ได้เปลี่ยน) */
    var doSend=function(isFull){
      var us=[].filter.call(bg.querySelectorAll('.pl-rc-pick'), function(c){ return c.checked && !c.disabled; }).map(function(c){ return c.getAttribute('data-u'); });
      if(!us.length){ toast(isFull?'ติ๊กเลือกชิปปิ้งที่จะส่งซ้ำก่อน':'ยังไม่ได้เลือกชิปปิ้งที่จะส่ง'); return; }
      if(isFull && !confirm('ส่งการ์ดทุก BL ซ้ำทั้งชุดเข้ากลุ่มของชิปปิ้ง '+us.length+' คน?\n(รวม BL ที่ไม่ได้เปลี่ยนจากรอบก่อน)')) return;
      var btn=isFull?full:send, label=btn.textContent;
      send.disabled=true; full.disabled=true; btn.textContent='กำลังส่ง…';
      var reset=function(){ send.disabled=false; full.disabled=false; btn.textContent=label; };
      api({action:'releaseCardsSend', token:state.token, date:plan.date, usernames:us, full:isFull}).then(function(res){
        if(!guard(res)) return;
        if(!res.ok){ reset(); toast(plErr(res.error)); return; }
        results=res.results||[];
        var ok=results.filter(function(r){ return r.state==='sent'||r.state==='duplicate'||r.state==='demo'; }).reduce(function(n,r){ return n+r.count; },0);
        toast((res.mode==='live'?(isFull?'ส่งซ้ำทั้งชุดแล้ว ':'ส่งการ์ดแล้ว '):'บันทึกการ์ด (DEMO) ')+ok+' BL', 4000);
        load();
      }).catch(function(){ reset(); toast('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'); });
    };
    send.onclick=function(){ doSend(false); };
    full.onclick=function(){ doSend(true); };
  }
  load();
}
function plEofficeSets(){
  var docs=(plan.data && plan.data.docs)||{};
  var cmp=function(a,b){ return String(a).localeCompare(String(b),'en',{numeric:true}); };
  return plGroups().filter(function(g){ return g.key.charAt(0)!=='#'; }).map(function(g){
    var rows=g.idx.map(function(i){ return plan.rows[i]; }), first=rows[0], d=docs[docBadgeKey(first.bl)];
    return { bl:first.bl, n:rows.length, port:plUniq(rows.map(function(r){ return r.port; })).join(', '),
      ship:plUniq(rows.map(function(r){ return plShipperName(r.username); })).join(', '),
      file:d && d.eoffice && d.eoffice.url ? d.eoffice : null };
  }).sort(function(a,b){ return cmp(a.port,b.port) || a.ship.localeCompare(b.ship) || cmp(a.bl,b.bl); });
}
/** รวมชุด E-Office → bytes ของ PDF (onStep รายงานความคืบหน้า) · ชุดที่โหลดไม่ได้ข้ามแล้วคืนใน failed */
function plEofficeBuild(sets, onStep){
  return plLoadPdfLib().then(function(L){
    return L.PDFDocument.create().then(function(out){
      var failed=[], pages=0, i=0;
      function next(){
        if(i>=sets.length) return (pages ? out.save() : Promise.resolve(null)).then(function(bytes){ return { bytes:bytes, failed:failed, pages:pages }; });
        var set=sets[i++];
        if(onStep) onStep(i, sets.length, set);
        return fetch(set.file.url, { cache:'no-store' }).then(function(r){
          if(!r.ok) throw new Error('HTTP '+r.status);
          return r.arrayBuffer();
        }).then(function(buf){
          return L.PDFDocument.load(buf, { ignoreEncryption:true });
        }).then(function(src){
          var count=src.getPageCount(), all=[];
          for(var p=0;p<count;p++) all.push(p);
          var rep=count>=2 ? 1 : 0, extra=[];
          for(var k=0;k<plEoCopies(set.n);k++) extra.push(rep);
          return out.copyPages(src, all.concat(extra)).then(function(copied){
            copied.forEach(function(pg){ out.addPage(pg); });
            pages+=copied.length; set.pages=count; set.total=copied.length;
          });
        }).catch(function(err){ failed.push({ bl:set.bl, error:String(err && err.message || err) }); }).then(next);
      }
      return next();
    });
  });
}
function plEofficeDialog(){
  var sets=plEofficeSets();
  if(!sets.length){ toast('ยังไม่มี BL ในแพลน'); return; }
  var have=sets.filter(function(s){ return s.file; }).length;
  var bg=document.createElement('div');
  bg.className='modal-bg';
  bg.innerHTML='<div class="modal" style="max-width:640px"><h3>🖨 ปริ้นชุด E-Office</h3>'+
    '<p class="muted" style="margin:-6px 0 10px">1 ชุด = <b>ทุกหน้าในไฟล์</b> ต่อด้วย <b>หน้าที่ 2 × ('+PL_EO_PER_BOX+' แผ่น × จำนวนตู้ + '+PL_EO_EXTRA+')</b> แผ่น • เรียงตามท่า แล้วตามชิปปิ้ง • มีไฟล์ '+have+' จาก '+sets.length+' BL</p>'+
    '<label style="display:inline-flex;gap:8px;align-items:center;justify-content:flex-start;margin-bottom:6px;font-weight:600;width:auto"><input type="checkbox" id="pl-eo-all" style="width:auto;padding:0;margin:0"'+(have?' checked':'')+'> เลือกทั้งหมดที่มีไฟล์</label>'+
    '<div class="tablewrap" style="max-height:46vh"><table class="inv-tbl"><thead><tr><th></th><th>BL</th><th>ท่า</th><th>ชิปปิ้ง</th><th>ตู้</th><th>หน้าที่ 2 ซ้ำ</th></tr></thead><tbody>'+
    sets.map(function(s, i){
      return '<tr'+(s.file?'':' style="color:#94a3b8"')+'><td><input type="checkbox" class="pl-eo-pick" data-i="'+i+'"'+(s.file?' checked':' disabled')+' aria-label="เลือก '+esc(s.bl)+'"></td>'+
        '<td class="mono">'+esc(s.bl)+(s.file?'':'<div class="pl-sub bad">ยังไม่มีไฟล์ E-Office</div>')+'</td><td>'+esc(s.port||'—')+'</td><td>'+esc(s.ship||'—')+'</td>'+
        '<td style="text-align:center">'+s.n+'</td><td style="text-align:center">'+plEoCopies(s.n)+' แผ่น</td></tr>';
    }).join('')+'</tbody></table></div>'+
    '<div id="pl-eo-msg" class="muted" style="margin-top:8px;min-height:20px" aria-live="polite"></div>'+
    '<div class="actions" style="margin-top:8px"><button class="btn btn-ghost btn-sm" data-x>ปิด</button>'+
      '<button class="btn btn-primary btn-sm" data-ok>🖨 รวมไฟล์แล้วปริ้น</button></div></div>';
  document.body.appendChild(bg);
  var close=function(){ bg.remove(); };
  var picks=bg.querySelectorAll('.pl-eo-pick'), msg=bg.querySelector('#pl-eo-msg'), ok=bg.querySelector('[data-ok]');
  var chosen=function(){ return [].filter.call(picks, function(c){ return c.checked; }).map(function(c){ return sets[+c.getAttribute('data-i')]; }); };
  var sum=function(){
    var list=chosen(), extra=list.reduce(function(a,s){ return a+plEoCopies(s.n); },0);
    msg.style.color=''; msg.textContent='เลือก '+list.length+' ชุด • หน้าที่ 2 ซ้ำรวม '+extra+' แผ่น (+ ทุกหน้าในไฟล์)';
    ok.disabled=!list.length;
  };
  bg.querySelector('[data-x]').onclick=close;
  bg.addEventListener('click', function(e){ if(e.target===bg) close(); });
  bg.querySelector('#pl-eo-all').addEventListener('change', function(){ var on=this.checked; [].forEach.call(picks, function(c){ if(!c.disabled) c.checked=on; }); sum(); });
  [].forEach.call(picks, function(c){ c.addEventListener('change', sum); });
  sum();
  ok.onclick=function(){
    var list=chosen(); if(!list.length) return;
    // เปิดหน้าต่างไว้ก่อนตอนกด (กันเบราว์เซอร์บล็อกป๊อปอัป) แล้วค่อยใส่ไฟล์ที่รวมเสร็จ
    var win=window.open('', '_blank');
    if(win) win.document.body.textContent='กำลังรวมไฟล์ E-Office…';
    ok.disabled=true;
    plEofficeBuild(list, function(i, n, s){ msg.textContent='กำลังโหลด '+i+'/'+n+' — '+s.bl; }).then(function(res){
      ok.disabled=false;
      if(!res.bytes){
        if(win) win.close();
        msg.style.color='#b91c1c'; msg.textContent='โหลดไฟล์ไม่ได้เลย — ลิงก์ไฟล์อาจหมดอายุ ให้กด "ดึงงาน" ใหม่แล้วลองอีกครั้ง';
        return;
      }
      var url=URL.createObjectURL(new Blob([res.bytes], { type:'application/pdf' }));
      if(win) win.location.href=url;
      else { var a=document.createElement('a'); a.href=url; a.download='E-Office-'+plan.date+'.pdf'; document.body.appendChild(a); a.click(); a.remove(); }
      msg.style.color=res.failed.length?'#b45309':'#047857';
      msg.textContent='รวมแล้ว '+(list.length-res.failed.length)+' ชุด • '+res.pages+' หน้า — กดปริ้นในหน้าต่างที่เปิดขึ้น'+
        (res.failed.length?' • โหลดไม่ได้: '+res.failed.map(function(f){ return f.bl; }).join(', ')+' (ลิงก์อาจหมดอายุ — กด "ดึงงาน" ใหม่)':'');
    }).catch(function(){
      ok.disabled=false; if(win) win.close();
      msg.style.color='#b91c1c'; msg.textContent='โหลดตัวรวมไฟล์ PDF ไม่ได้ — ตรวจอินเทอร์เน็ตแล้วลองใหม่';
    });
  };
}

function plMappingHelp(){
  var rows=[
    ['BL','BL, B/L, BL NO, เลข BL','เลข BL — ใช้จับคู่เมื่อแถวนั้นไม่มีเลขตู้','AMP0564621'],
    ['เลขตู้','เลขตู้, ตู้, CONTAINER, CNTR','<b>ตัวจับคู่หลัก</b> กับงานในตาราง (ไม่สนช่องว่าง/ขีด)','SELU4613043'],
    ['PORT','PORT, ท่า, ท่าเรือ','ท่ารับตู้ — ใช้เลือกชิปปิ้งประจำท่าให้อัตโนมัติ','KERRY'],
    ['ปลายทาง','ปลายทาง, DESTINATION','ปลายทางของตู้','MSFZ'],
    ['ชื่อ พขร','ชื่อ พขร, คนขับ, DRIVER','ชื่อคนขับรถ — SMS ใช้ชื่อต้นแทน {ชื่อ}','บุญฤทธิ์ ศรีบุญเรือง'],
    ['ทะเบียน','ทะเบียน, ทะเบียนรถ, PLATE','ทะเบียนหัว - หาง','71-1270 ฉะเชิงเทรา - 71-1271 ฉะเชิงเทรา'],
    ['โทรศัพท์','โทรศัพท์, เบอร์โทร, เบอร์, TEL','เบอร์มือถือที่ส่ง SMS (หลายเบอร์ในช่องเดียวได้ ใช้เบอร์แรก)','093-143-8926']
  ];
  return '<table class="inv-tbl" style="margin-top:8px"><thead><tr><th>หัวคอลัมน์มาตรฐาน</th><th>ชื่อหัวคอลัมน์ที่อ่านได้</th><th>ใช้ทำอะไร</th><th>ตัวอย่าง</th></tr></thead><tbody>'+
    rows.map(function(r){ return '<tr><td><b>'+r[0]+'</b></td><td>'+esc(r[1])+'</td><td>'+r[2]+'</td><td class="mono">'+esc(r[3])+'</td></tr>'; }).join('')+
    '</tbody></table>'+
    '<div class="muted" style="margin-top:8px;line-height:1.6">รับได้ 2 แบบ: <b>(1) ตาราง</b> 1 แถว = 1 ตู้ หัวคอลัมน์ตามด้านบน (ลำดับคอลัมน์สลับได้) • '+
    '<b>(2) ข้อความแบบ “หัวข้อ : ค่า”</b> เรียงลงมาทีละตู้ (เช่นข้อความที่ส่งต่อมาจาก LINE) — แต่ละตู้เริ่มที่บรรทัด BL หรือเลขตู้ • ชุดหลายตู้เขียน BL / PORT / ปลายทาง ครั้งเดียวที่หัวชุดได้ ระบบใส่ให้ทุกตู้ในชุด<br>'+
    'ตู้ที่ไม่มีในตารางงานวันนั้นจะถูกเพิ่มเป็นแถว “ไฟล์คนขับ” (สีส้ม) ให้ตรวจก่อน Confirm</div>';
}

function plMarkDirty(){
  if(!plan.dirty){ plan.dirty=true; var h=document.querySelector('#pl-body .pl-head'); if(h) h.innerHTML=plStatusHtml()+' <span class="pill rejected">มีการแก้ไขที่ยังไม่บันทึก</span>'; }
  var s=$('pl-summary-wrap'); if(s) s.innerHTML=plSummaryHtml();
}

function plOnInput(e){
  var el=e.target; if(!el.classList || !el.classList.contains('pl-in') || el.tagName==='SELECT') return;
  var tr=el.closest('tr[data-i]'); if(!tr) return;
  var row=plan.rows[+tr.getAttribute('data-i')]; if(!row) return;
  row[el.getAttribute('data-f')]=el.value;
  plMarkDirty();
}

function plOnChange(e){
  var el=e.target;
  if(el.classList && el.classList.contains('pl-gin')){
    // ชิปปิ้งของทั้ง BL — ทุกตู้ในกลุ่ม
    var key=el.getAttribute('data-g');
    plGroups().forEach(function(g){ if(g.key!==key) return;
      g.idx.forEach(function(i){ plan.rows[i].username=el.value; plan.rows[i].assignedBy=el.value?'manual':''; }); });
    plMarkDirty(); plRender(); return;
  }
  if(!el.classList || !el.classList.contains('pl-in')) return;
  var tr=el.closest('tr[data-i]'); if(!tr) return;
  var i=+tr.getAttribute('data-i'), row=plan.rows[i]; if(!row) return;
  var f=el.getAttribute('data-f');
  row[f]=el.value;
  if(f==='username') row.assignedBy = el.value ? 'manual' : '';
  if(f==='port') plAuto(row);
  if(f==='username' || f==='port' || f==='phone'){
    var tmp=document.createElement('tbody'); tmp.innerHTML=plRowHtml(row,i);
    tr.parentNode.replaceChild(tmp.firstChild, tr);
  }
  if(plan.rowOpt[i] && plan.rowOpt[i].g) plRefreshGroupHead(plan.rowOpt[i].g);
  plMarkDirty();
}

function plOnClick(e){
  var b=e.target.closest('[data-act]'); if(!b) return;
  var act=b.getAttribute('data-act');
  if(act==='file') return $('pl-file').click();
  if(act==='paste') return plPasteDialog();
  if(act==='template') return plDownloadTemplate();
  if(act==='track') return plRefreshTracking(b);
  if(act==='notifyimg') return plNotifyImage(b);
  if(act==='eoprint') return plEofficeDialog();
  if(act==='decl') return plToggleDecl(b);
  if(act==='rcsend') return plRcDialog();
  if(act==='addrow'){
    plan.rows.push({ id:null, bl:'', containerNo:'', port:'', destination:'', customer:'', source:'MANUAL', sheetShipping:'', sheetUser:'',
                     driverName:'', plate:'', phone:'', username:'', assignedBy:'' });
    plan.dirty=true; plRender();
    var ins=document.querySelectorAll('#pl-body tr[data-i] input[data-f="bl"]'); if(ins.length) ins[ins.length-1].focus();
    return;
  }
  if(act==='addnew'){
    plan.newJobs.forEach(function(j){ var r=plJobToRow(j); plAuto(r); plan.rows.push(r); });
    plan.newJobs=[]; plan.dirty=true; plRender(); return;
  }
  if(act==='reauto'){
    plan.rows.forEach(function(r){ if(r.assignedBy!=='manual') plAuto(r); });
    plan.dirty=true; plRender(); toast('เลือกชิปปิ้งตามท่าอีกครั้งแล้ว (แถวที่แก้เองไม่เปลี่ยน)'); return;
  }
  if(act==='grp'){
    var key=b.getAttribute('data-g'), open=!plan.open[key];
    if(open) plan.open[key]=1; else delete plan.open[key];
    document.querySelectorAll('#pl-body tr[data-pg]').forEach(function(tr){ if(tr.getAttribute('data-pg')===key) tr.classList.toggle('hidden', !open); });
    b.textContent=(open?'▾ ':'▸ ')+b.textContent.replace(/^[▸▾]\s*/,'');
    b.setAttribute('aria-expanded', open);
    return;
  }
  if(act==='expandall' || act==='collapseall'){
    plan.open={};
    if(act==='expandall') plGroups().forEach(function(g){ if(g.key.charAt(0)!=='#') plan.open[g.key]=1; });
    plRender(); return;
  }
  if(act==='carry') return plCarryDialog(b.getAttribute('data-g'));
  if(act==='carryundo') return plCarryUndo(b);
  if(act==='gotr'){
    e.preventDefault();
    if(typeof planSub!=='function') return;
    planSub('tr');   // เปิดงานที่นำเข้าแล้วของวันเดียวกับแพลน ให้ลบได้เลย
    var day=$('tr-day'); if(day){ day.value=plan.date; if(typeof trLoadDay==='function') trLoadDay(); }
    return;
  }
  if(act==='delgrp'){
    var gk=b.getAttribute('data-g'), grp=plGroups().filter(function(g){ return g.key===gk; })[0];
    if(!grp || !confirm('ลบ BL '+plan.rows[grp.idx[0]].bl+' ('+grp.idx.length+' ตู้) ออกจากแพลน?')) return;
    grp.idx.slice().reverse().forEach(function(i){ plan.rows.splice(i,1); });
    plan.dirty=true; plRender(); return;
  }
  if(act==='del'){
    var tr=b.closest('tr[data-i]'); var i=+tr.getAttribute('data-i');
    plan.rows.splice(i,1); plan.dirty=true; plRender(); return;
  }
  if(act==='draft') return plSave('draft', b);
  if(act==='save') return plSave('save', b);
  if(act==='tsave') return plTransportSave(b);
  if(act==='confirm') return plSave('confirm', b);
  if(act==='unconfirm'){
    if(!confirm('ยกเลิก Confirm แพลนวันที่ '+plDmy(plan.date)+'?\nชิปปิ้งจะไม่เห็นงานของวันนี้จนกว่าจะ Confirm อีกครั้ง')) return;
    return plSave('draft', b);
  }
  if(act==='delete'){
    if(!confirm('ลบแพลนวันที่ '+plDmy(plan.date)+' ทั้งหมด?\n(ประวัติ SMS ที่ส่งไปแล้วยังเก็บไว้)')) return;
    b.disabled=true;
    api({action:'planDelete', token:state.token, date:plan.date}).then(function(res){
      if(!guard(res)) return;
      if(!res.ok){ b.disabled=false; toast(plErr(res.error)); return; }
      plan.dirty=false; toast('ลบแพลนแล้ว'); plOpen(plan.date);
    });
  }
}

/** สถานะการลงตารางขนส่งของวันนี้ — เทียบเวลาบันทึกแพลนล่าสุดกับเวลาลงตารางขนส่งล่าสุด */
function plTableStateHtml(){
  var p=plan.data && plan.data.plan, at=plan.data && plan.data.tableSavedAt;
  var st='font-size:12.5px;align-self:center;';
  if(!at) return '<span style="'+st+'color:#b45309">ยังไม่ลงตารางขนส่ง</span>';
  if(plan.dirty || (p && p.updatedAt && p.updatedAt>at)) return '<span style="'+st+'color:#b45309" title="ลงตารางล่าสุด '+esc(plDT(at))+'">⚠ แพลนเปลี่ยนหลังลงตารางขนส่ง</span>';
  return '<span style="'+st+'color:#047857">✓ ลงตารางขนส่งแล้ว '+esc(plDT(at))+'</span>';
}

/** 📋 บันทึกตารางขนส่ง — ใช้แพลนที่บันทึกไว้ (ต้องบันทึกแพลนก่อน) · ตารางขนส่งแสดงตามที่กดครั้งล่าสุด */
function plTransportSave(btn){
  if(plan.dirty){ toast('มีการแก้ไขที่ยังไม่บันทึก — กด 💾 บันทึกแพลนงาน ก่อน แล้วค่อยลงตารางขนส่ง', 4500); return; }
  var bls=plUniq(plan.rows.map(function(r){ return plBlKey(r.bl); }));
  if(!confirm('ลงตารางขนส่งวันที่ '+plDmy(plan.date)+'?\n\n• BL ในแพลน '+bls.length+' BL จะแสดงในตารางขนส่ง (เพิ่มตู้ / ชิปปิ้ง / BL ที่เพิ่มเอง)\n• BL ที่เคยลงไว้แต่เอาออกจากแพลนแล้ว จะไม่แสดงในตารางขนส่ง (ค่าใช้จ่ายที่กรอกไว้ไม่หาย)')) return;
  btn.disabled=true;
  api({action:'planTransportSave', token:state.token, date:plan.date}).then(function(res){
    btn.disabled=false;
    if(!guard(res)) return;
    if(!res.ok){ toast(plErr(res.error), 4000); return; }
    var t=res.transportTable||{};
    toast('📋 ลงตารางขนส่งแล้ว — แสดง '+(t.shown||0)+' BL'+(t.created?' • BL ใหม่ '+t.created:'')+(t.hidden?' • เอาออก '+t.hidden+' BL':''), 4500);
    plOpen(plan.date);
  }).catch(function(){ btn.disabled=false; toast('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'); });
}

function plSave(mode, btn){
  var rows=plan.rows.filter(function(r){ return r.bl || r.containerNo; });
  if(mode==='confirm'){
    if(!rows.length){ toast('ยังไม่มีงานในแพลน'); return; }
    var unassigned=rows.filter(function(r){ return !r.username; }).length;
    if(unassigned){ toast('ยังมี '+unassigned+' แถวที่ไม่ได้เลือกชิปปิ้ง', 3500); return; }
    var per={}; rows.forEach(function(r){ per[r.username]=(per[r.username]||0)+1; });
    var lines=Object.keys(per).map(function(u){ return '• '+plShipperName(u)+' '+per[u]+' ตู้'; }).join('\n');
    var noPhone=rows.filter(function(r){ return !plSmsPhone(r.phone); }).length;
    if(!confirm('Confirm แพลนวันที่ '+plDmy(plan.date)+' และส่งงานให้ชิปปิ้ง?\n\n'+lines+(noPhone?'\n\n⚠️ ไม่มีเบอร์มือถือ '+noPhone+' ตู้ (ชิปปิ้งส่ง SMS หาคนขับไม่ได้)':''))) return;
  }
  btn.disabled=true;
  var items=rows.map(function(r){
    return { id:r.id, bl:r.bl, containerNo:r.containerNo, port:r.port, destination:r.destination, customer:r.customer, source:r.source,
             sheetShipping:r.sheetShipping, driverName:r.driverName, plate:r.plate, phone:r.phone, username:r.username, assignedBy:r.assignedBy };
  });
  api({action:'planSave', token:state.token, date:plan.date, mode:mode, items:items, driverFile:plan.driverFile}).then(function(res){
    btn.disabled=false;
    if(!guard(res)) return;
    if(!res.ok){ toast(plErr(res.error, res.detail), 4000); return; }
    plan.dirty=false;
    var tt=res.transportTable;
    toast(mode==='confirm' ? '✅ Confirm แพลนแล้ว — ส่งงานให้ชิปปิ้ง '+Object.keys(res.perShipper||{}).length+' คน'+(plan.date>='2026-12-01'?' • ยังไม่ลงตารางขนส่ง (กด 📋 บันทึกตารางขนส่ง)':'')
      : '💾 บันทึกแพลนแล้ว'+(res.status==='confirmed'?' (ยัง Confirm อยู่ ชิปปิ้งเห็นข้อมูลล่าสุด)':''), 4500);
    plOpen(plan.date);
  }).catch(function(){ btn.disabled=false; toast('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'); });
}

function plRefreshTracking(btn){
  btn.disabled=true;
  api({action:'smsTracking', token:state.token, date:plan.date}).then(function(res){
    btn.disabled=false;
    if(!guard(res) || !res.ok) return;
    plan.data.sms=res.sms||[];
    document.querySelectorAll('#pl-body tr[data-i]').forEach(function(tr){
      var row=plan.rows[+tr.getAttribute('data-i')]; var td=tr.querySelector('.pl-sms');
      if(row && td) td.innerHTML=plSmsCell(row);
    });
    toast('อัปเดตสถานะ SMS แล้ว');
  });
}

// ---------- อ่านไฟล์ / ข้อความข้อมูลคนขับรถ ----------

var PL_FIELDS = {
  bl:['bl','blno','bl#','เลขbl','เลขที่bl','booking','bookingno','billoflading'],
  container:['เลขตู้','ตู้','หมายเลขตู้','เบอร์ตู้','container','containerno','cntr','cntrno','ctnr','ctn'],
  port:['port','ท่า','ท่าเรือ','ท่ารับตู้','ท่าส่งออก','portname'],
  destination:['ปลายทาง','destination','dest'],
  driver:['ชื่อพขร','พขร','ชื่อคนขับ','คนขับ','ชื่อคนขับรถ','คนขับรถ','driver','drivername','พนักงานขับรถ','ชื่อพนักงานขับรถ'],
  plate:['ทะเบียน','ทะเบียนรถ','plate','licenseplate','ทะเบียนหัวหาง','หัวหาง','truck','truckno'],
  phone:['โทรศัพท์','เบอร์โทร','เบอร์','โทร','เบอร์โทรศัพท์','tel','phone','mobile','เบอร์คนขับ','โทรศัพท์คนขับ','เบอร์มือถือ']
};
function plNormHead(v){ return String(v==null?'':v).toLowerCase().replace(/[\s.:：=\/\\_\-()[\]]+/g,''); }
function plFieldOf(head){
  var h=plNormHead(head); if(!h) return '';
  for(var f in PL_FIELDS){ if(PL_FIELDS[f].indexOf(h)>=0) return f; }
  if(/^(ชุด|จำนวน|รวม)/.test(h)) return '';   // "ชุด 4 ตู้" / "จำนวนตู้ : 4" ไม่ใช่เลขตู้
  // หัวคอลัมน์ที่เขียนต่างไปเล็กน้อย — เช็คเลขตู้ก่อนเบอร์โทร ("เบอร์ตู้" ต้องไม่กลายเป็นเบอร์โทร)
  if(/ตู้|container|cntr/.test(h)) return 'container';
  if(/พขร|คนขับ|driver/.test(h)) return 'driver';
  if(/ทะเบียน|plate/.test(h)) return 'plate';
  if(/โทร|เบอร์|phone|mobile|^tel/.test(h)) return 'phone';
  if(/ปลายทาง|destination/.test(h)) return 'destination';
  if(/^port|^ท่า/.test(h)) return 'port';
  if(/^bl|^b\/l|booking/.test(h)) return 'bl';
  return '';
}
function plCell(v){
  if(v==null) return '';
  return String(v).replace(/ /g,' ').trim();
}

/** แถวของชีต (array of arrays) → รายการคนขับรถ — ลองแบบตารางก่อน ไม่เจอหัวคอลัมน์ค่อยอ่านแบบ "หัวข้อ : ค่า" */
function plParseRows(aoa){
  for(var r=0; r<Math.min(aoa.length,15); r++){
    var cols={}, n=0;
    (aoa[r]||[]).forEach(function(cell, c){ var f=plFieldOf(cell); if(f && cols[f]==null){ cols[f]=c; n++; } });
    if(n>=3 && (cols.container!=null || cols.bl!=null)){
      var out=[];
      for(var k=r+1; k<aoa.length; k++){
        var row=aoa[k]||[], rec={};
        Object.keys(cols).forEach(function(f){ rec[f]=plCell(row[cols[f]]); });
        if(rec.container || rec.bl) out.push(rec);
      }
      return out;
    }
  }
  var lines=[];
  aoa.forEach(function(row){
    var cells=(row||[]).map(plCell).filter(Boolean);
    if(!cells.length) return;
    if(cells.some(function(c){ return c.indexOf('\n')>=0; })) cells.forEach(function(c){ c.split(/\r?\n/).forEach(function(l){ lines.push(l); }); });
    else lines.push(cells.join(' : '));
  });
  return plParseLines(lines);
}

/**
 * ข้อความ "หัวข้อ : ค่า" → รายการตู้ · ชุดหลายตู้เขียน BL / PORT / ปลายทาง ครั้งเดียวที่หัวชุด แล้วไล่ 1. 2. 3. ทีละตู้
 * (รูปแบบที่ผู้ใช้ส่งมา 25 ธ.ค. 69) — หัวชุดใช้กับทุกตู้จนกว่าจะเจอ BL ใหม่ · ตู้ที่เขียนค่าของตัวเองใช้ค่านั้น
 */
function plParseLines(lines){
  var out=[], cur={}, head={};
  function inHead(){ return cur.container==null && !cur.driver && !cur.plate && !cur.phone; }   // ยังไม่ถึงตู้แรกของชุด
  function flush(){ if(cur.container || cur.bl) out.push(Object.assign({}, head, cur)); cur={}; }
  lines.forEach(function(line){
    line=String(line||'');
    if(/^\s*ชุด/.test(line)){ if(!inHead()){ flush(); head={}; } return; }   // "ชุด 4 ตู้" = ขึ้นชุดใหม่
    var m=/^\s*([^:：=]{1,40}?)\s*[:：=]+\s*(.*)$/.exec(line);
    if(!m) return;
    var f=plFieldOf(m[1]); if(!f) return;
    var val=m[2].replace(/^[\s:：=]+/,'').trim();
    if(f==='container' && inHead()) cur={};   // จบหัวชุด (ค่าอยู่ใน head แล้ว) — ตู้แรกเขียน PORT ของตัวเองซ้ำได้
    // เริ่มตู้ใหม่เมื่อเจอหัวข้อซ้ำ หรือเจอ BL/เลขตู้หลังจากตู้ก่อนหน้ามีข้อมูลคนขับแล้ว
    if(cur[f]!=null || ((f==='bl'||f==='container') && (cur.driver||cur.phone||cur.plate))) flush();
    if(f==='bl') head={};                     // BL ใหม่ = ไม่ใช้หัวชุดเดิม
    if(f==='container' && head.bl) cur.bl=head.bl;
    cur[f]=val;
    if(inHead()) ['bl','port','destination'].forEach(function(k){ if(cur[k]) head[k]=cur[k]; });
  });
  flush();
  return out;
}

function plTextToRecords(text){
  var raw=String(text||'').replace(/\r/g,'');
  if(raw.indexOf('\t')>=0) return plParseRows(raw.split('\n').map(function(l){ return l.split('\t'); }));
  return plParseLines(raw.split('\n'));
}

function plReadDriverFile(file){
  var name=file.name||'ไฟล์';
  var done=function(aoa){ plApplyDrivers(plParseRows(aoa), name); };
  var fail=function(msg){ $('pl-drv-msg').innerHTML='<div class="err" style="margin-top:10px">'+esc(msg)+'</div>'; };
  var reader=new FileReader();
  if(/\.csv$/i.test(name)){
    reader.onload=function(){ done(plCsvRows(String(reader.result||''))); };
    reader.readAsText(file, 'utf-8');
    return;
  }
  if(typeof XLSX==='undefined'){ fail('ตัวอ่านไฟล์ Excel ยังไม่โหลด (ต้องใช้อินเทอร์เน็ต) — หรือบันทึกเป็น .csv แล้วอัปใหม่'); return; }
  reader.onload=function(){
    try {
      var wb=XLSX.read(new Uint8Array(reader.result), {type:'array'});
      var all=[];
      // อ่านทุกชีตในไฟล์ แล้วเลือกชีตแรกที่อ่านเจอข้อมูลคนขับ
      for(var i=0;i<wb.SheetNames.length;i++){
        var aoa=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[i]], {header:1, raw:false, defval:''});
        var recs=plParseRows(aoa);
        if(recs.length){ all=recs; break; }
      }
      plApplyDrivers(all, name);
    } catch(e){ fail('อ่านไฟล์ไม่ได้: '+(e && e.message || e)); }
  };
  reader.readAsArrayBuffer(file);
}

function plCsvRows(text){
  var rows=[], row=[], cell='', q=false;
  text=text.replace(/^﻿/,'');
  for(var i=0;i<text.length;i++){
    var ch=text[i];
    if(q){ if(ch==='"'){ if(text[i+1]==='"'){ cell+='"'; i++; } else q=false; } else cell+=ch; continue; }
    if(ch==='"') q=true;
    else if(ch===','){ row.push(cell); cell=''; }
    else if(ch==='\n'){ row.push(cell); rows.push(row); row=[]; cell=''; }
    else if(ch!=='\r') cell+=ch;
  }
  if(cell || row.length){ row.push(cell); rows.push(row); }
  return rows;
}

/** จับคู่ข้อมูลคนขับกับแถวงาน: เลขตู้ก่อน → ไม่มีเลขตู้ใช้ BL (แถวแรกที่ยังไม่มีคนขับ) → ไม่เจอ = เพิ่มแถวใหม่ */
function plApplyDrivers(records, fileName){
  var msg=$('pl-drv-msg');
  if(!records.length){
    msg.innerHTML='<div class="err" style="margin-top:10px">ไม่พบข้อมูลคนขับรถใน '+esc(fileName)+' — ตรวจหัวคอลัมน์ตามตาราง mapping ด้านล่าง</div>';
    return;
  }
  var matched=0, added=0, filled={};
  records.forEach(function(rec){
    var ck=plCntKey(rec.container), row=null, idx=-1;
    if(ck){ for(var i=0;i<plan.rows.length;i++){ if(plCntKey(plan.rows[i].containerNo)===ck){ row=plan.rows[i]; idx=i; break; } } }
    else if(rec.bl){
      var bk=plBlKey(rec.bl);
      for(var j=0;j<plan.rows.length;j++){ if(!filled[j] && plBlKey(plan.rows[j].bl)===bk){ row=plan.rows[j]; idx=j; break; } }
    }
    if(!row){
      row={ id:null, bl:rec.bl||'', containerNo:(rec.container||'').toUpperCase(), port:'', destination:'', customer:'', source:'DRIVER FILE',
            sheetShipping:'', sheetUser:'', driverName:'', plate:'', phone:'', username:'', assignedBy:'' };
      plan.rows.push(row); idx=plan.rows.length-1; added++;
    } else matched++;
    filled[idx]=1;
    if(rec.bl && !row.bl) row.bl=rec.bl;
    if(rec.port) row.port=rec.port;
    if(rec.destination) row.destination=rec.destination;
    if(rec.driver) row.driverName=rec.driver;
    if(rec.plate) row.plate=rec.plate.replace(/\s+/g,' ');
    if(rec.phone) row.phone=rec.phone;
    plAuto(row);
  });
  plan.driverFile=fileName; plan.dirty=true;
  plRender();
  var withoutDriver=plan.rows.filter(function(r,i){ return !filled[i]; }).length;
  $('pl-drv-msg').innerHTML='<div class="pl-ok">อ่าน <b>'+esc(fileName)+'</b>: '+records.length+' ตู้ • จับคู่กับงานในตารางได้ <b>'+matched+'</b>'+
    (added?' • <span style="color:#c2410c">ไม่อยู่ในตาราง เพิ่มเป็นแถวใหม่ '+added+'</span>':'')+
    (withoutDriver?' • งานที่ยังไม่มีข้อมูลคนขับ '+withoutDriver:'')+'</div>';
}

function plPasteDialog(){
  var bg=document.createElement('div');
  bg.className='modal-bg';
  bg.innerHTML='<div class="modal" style="max-width:620px"><h3>วางข้อมูลคนขับรถ</h3>'+
    '<p class="muted" style="margin:-6px 0 10px">วางข้อความแบบ “หัวข้อ : ค่า” (เช่นที่ส่งต่อมาจาก LINE) — ชุดหลายตู้เขียน BL / PORT / ปลายทาง ครั้งเดียวที่หัวชุด วางหลายชุดต่อกันได้ • หรือก๊อปทั้งตารางจาก Excel มาวางก็ได้</p>'+
    '<textarea id="pl-paste-text" rows="16" style="width:100%;font-family:ui-monospace,Menlo,monospace;font-size:13px" placeholder="ชุด 2 ตู้\nBL : 123456789\nPORT : A0\nปลายทาง : แม่สอดฟรีโซน\n\n1.\nเลขตู้ : ABCU1234567\nชื่อ พขร : สมชาย ใจดี\nทะเบียน : 70-0001 ตาก - 70-0002 ตาก\nโทรศัพท์ : 081-000-0001\n\n2.\nเลขตู้ : ABCU7654321\nชื่อ พขร : สมหมาย ใจดี\nทะเบียน : 70-0003 ตาก - 70-0004 ตาก\nโทรศัพท์ : 081-000-0002"></textarea>'+
    '<div class="actions" style="margin-top:12px"><button class="btn btn-ghost btn-sm" data-x>ยกเลิก</button><button class="btn btn-primary btn-sm" data-ok>อ่านข้อมูล</button></div></div>';
  document.body.appendChild(bg);
  var close=function(){ bg.remove(); };
  bg.querySelector('[data-x]').onclick=close;
  bg.addEventListener('click', function(e){ if(e.target===bg) close(); });
  bg.querySelector('[data-ok]').onclick=function(){
    var recs=plTextToRecords($('pl-paste-text').value);
    if(!recs.length){ toast('อ่านข้อมูลไม่ได้ — ต้องมีบรรทัด BL หรือ เลขตู้'); return; }
    close(); plApplyDrivers(recs, 'ข้อความที่วาง');
  };
  setTimeout(function(){ $('pl-paste-text').focus(); }, 50);
}

function plDownloadTemplate(){
  var head=['BL','เลขตู้','PORT','ปลายทาง','ชื่อ พขร','ทะเบียน','โทรศัพท์'];
  var sample=['AMP0564621','SELU4613043','KERRY','MSFZ','บุญฤทธิ์ ศรีบุญเรือง','71-1270 ฉะเชิงเทรา - 71-1271 ฉะเชิงเทรา','093-143-8926'];
  if(typeof XLSX==='undefined'){
    var csv='﻿'+[head,sample].map(function(r){ return r.map(function(c){ return '"'+String(c).replace(/"/g,'""')+'"'; }).join(','); }).join('\n');
    var a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'})); a.download='แบบฟอร์มข้อมูลคนขับรถ.csv'; a.click();
    return;
  }
  var ws=XLSX.utils.aoa_to_sheet([head, sample]);
  ws['!cols']=[{wch:16},{wch:16},{wch:10},{wch:10},{wch:24},{wch:40},{wch:16}];
  var wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'คนขับรถ');
  XLSX.writeFile(wb, 'แบบฟอร์มข้อมูลคนขับรถ.xlsx');
}

// ======================= ตั้งค่า: ชิปปิ้งประจำท่า (รายเดือน) =======================

var pa = { ready:false, period:'', ports:[], shippers:[], map:{}, prev:null, extra:[] };

function initPortAssign(){
  if(pa.ready) return;
  pa.ready=true;
  var now=new Date();
  $('pa-month').value=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0');
  $('pa-month').addEventListener('change', function(){ paLoad(); });
  $('pa-copy').addEventListener('click', function(){
    if(!pa.prev || !pa.prev.rows.length){ toast('ยังไม่มีเดือนก่อนหน้าที่ตั้งไว้'); return; }
    pa.prev.rows.forEach(function(r){ pa.map[r.portKey]={ port:r.port, username:r.username }; if(paPortIndex(r.port)<0) pa.extra.push(r.port); });
    paRender(); $('pa-hint').textContent='คัดลอกจากเดือน '+paMonthTh(pa.prev.period)+' แล้ว — กดบันทึกเพื่อใช้';
  });
  $('pa-add').addEventListener('click', function(){
    var p=prompt('ชื่อท่าที่ต้องการเพิ่ม (เช่น A5, SiamCSP)'); p=String(p||'').trim();
    if(!p) return;
    if(paPortIndex(p)>=0){ toast('มีท่านี้อยู่แล้ว'); return; }
    pa.extra.push(p); paRender();
  });
  $('pa-save').addEventListener('click', paSave);
  $('pa-sets').addEventListener('change', function(e){
    var sel=e.target.closest('select[data-set]'); if(!sel) return;
    paApplySet(+sel.getAttribute('data-set'), sel.value);
  });
  $('pa-body').addEventListener('change', function(e){
    var sel=e.target.closest('select[data-pk]'); if(!sel) return;
    var key=sel.getAttribute('data-pk');
    pa.map[key]={ port:sel.getAttribute('data-port'), username:sel.value };
    paSummary(); $('pa-sets').innerHTML=paSetsHtml(); $('pa-hint').textContent='ยังไม่ได้บันทึก';
  });
  paLoad();
}

/**
 * Set ท่า — เลือกชิปปิ้งทีเดียวให้ทุกท่าในชุด (ผู้ใช้กำหนด 2 ธ.ค. 69)
 * ท่าในชุดที่ยังไม่มีในรายการท่า (เช่น DG) เพิ่มเข้าตารางให้เมื่อเลือก · ท่านอกชุดเลือกรายท่าได้เหมือนเดิม
 */
var PA_SETS = [
  { name:'Set1', ports:['C1C2','D1D2'] },
  { name:'Set2', ports:['B2','B3','B4','B5','C3','KERRY','SiamCSP'] },
  { name:'Set3', ports:['A0','B1','A1','A3','A4','A5','DG'] }
];
function paSetUser(set){
  var users=set.ports.map(function(p){ return String((pa.map[plPortKey(p)]||{}).username||'').toLowerCase(); });
  var uniq=users.filter(function(u,i){ return users.indexOf(u)===i; });
  return uniq.length===1 ? uniq[0] : (uniq.length ? '*' : '');
}
function paSetsHtml(){
  return '<div class="pa-sets"><div class="pa-sets-h"><b>Set ท่า</b> <span class="muted">เลือกชิปปิ้งทีเดียวทั้งชุด แล้วกดบันทึก</span></div>'+
    PA_SETS.map(function(set, i){
      var cur=paSetUser(set);
      var opts=(cur==='*'?'<option value="*" selected>— หลายคน —</option>':'')+'<option value=""'+(cur===''?' selected':'')+'>— ไม่กำหนด —</option>'+
        pa.shippers.map(function(s){
          return '<option value="'+esc(s.username)+'"'+(cur===s.username.toLowerCase()?' selected':'')+'>'+esc(s.name||s.username)+(s.shippingCode?' ('+esc(s.shippingCode)+')':'')+'</option>';
        }).join('');
      return '<div class="pa-set"><span class="pa-set-name">'+esc(set.name)+'</span><span class="pa-set-ports">'+set.ports.map(esc).join(' · ')+'</span>'+
        '<select data-set="'+i+'" aria-label="ชิปปิ้งของ '+esc(set.name)+'">'+opts+'</select></div>';
    }).join('')+'</div>';
}
function paApplySet(i, username){
  var set=PA_SETS[i]; if(!set || username==='*') return;
  set.ports.forEach(function(p){
    var at=paPortIndex(p);
    if(at<0){ pa.extra.push(p); at=paPortIndex(p); }
    var name=paAllPorts()[at];
    pa.map[plPortKey(name)]={ port:name, username:username };
  });
  paRender();
  $('pa-hint').textContent='ยังไม่ได้บันทึก — '+set.name+' ('+set.ports.join(', ')+') = '+(username ? (pa.shippers.filter(function(s){ return s.username===username; })[0]||{}).name||username : 'ไม่กำหนด');
}

function paMonthTh(period){
  var m=['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
  return m[+String(period).slice(4,6)-1]+' '+(+String(period).slice(0,4)+543);
}
function paAllPorts(){ return pa.ports.concat(pa.extra); }
function paPortIndex(p){ var k=plPortKey(p); var all=paAllPorts(); for(var i=0;i<all.length;i++) if(plPortKey(all[i])===k) return i; return -1; }

function paLoad(){
  var period=String($('pa-month').value||'').replace('-','');
  $('pa-body').innerHTML='<tr><td colspan="3"><div class="center-load"><span class="spinner"></span> กำลังโหลด…</div></td></tr>';
  api({action:'portAssignmentData', token:state.token, period:period}).then(function(res){
    if(!guard(res)) return;
    if(!res.ok){ $('pa-body').innerHTML='<tr><td colspan="3"><div class="err">'+esc(plErr(res.error))+'</div></td></tr>'; return; }
    pa.period=res.period; pa.ports=res.ports||[]; pa.shippers=res.shippers||[]; pa.prev=res.prev; pa.extra=[]; pa.map={};
    (res.rows||[]).forEach(function(r){ pa.map[r.portKey]={ port:r.port, username:r.username }; if(paPortIndex(r.port)<0) pa.extra.push(r.port); });
    $('pa-copy').textContent = pa.prev ? 'คัดลอกจากเดือน '+paMonthTh(pa.prev.period) : 'คัดลอกจากเดือนก่อน';
    $('pa-hint').textContent = res.rows && res.rows.length ? '' : 'เดือนนี้ยังไม่ได้ตั้ง';
    paRender();
  });
}

function paRender(){
  var all=paAllPorts();
  $('pa-body').innerHTML=all.map(function(p, i){
    var key=plPortKey(p), cur=(pa.map[key]||{}).username||'';
    var opts='<option value="">— ไม่กำหนด —</option>'+pa.shippers.map(function(s){
      return '<option value="'+esc(s.username)+'"'+(cur.toLowerCase()===s.username.toLowerCase()?' selected':'')+'>'+esc(s.name||s.username)+(s.shippingCode?' ('+esc(s.shippingCode)+')':'')+'</option>';
    }).join('');
    return '<tr><td>'+(i+1)+'</td><td class="name">'+esc(p)+'</td><td><select data-pk="'+esc(key)+'" data-port="'+esc(p)+'" style="min-width:200px">'+opts+'</select></td></tr>';
  }).join('') || '<tr><td colspan="3" class="muted">ยังไม่มีรายการท่า — เพิ่มได้ที่ ตั้งค่าระบบ → รายการเบิก → ท่า</td></tr>';
  $('pa-sets').innerHTML=paSetsHtml();
  paSummary();
}

function paSummary(){
  var by={};
  Object.keys(pa.map).forEach(function(k){ var r=pa.map[k]; if(r.username) (by[r.username]=by[r.username]||[]).push(r.port); });
  var names={}; pa.shippers.forEach(function(s){ names[s.username.toLowerCase()]=s.name||s.username; });
  var keys=Object.keys(by);
  $('pa-summary').innerHTML = keys.length
    ? keys.sort().map(function(u){ return '<div class="pa-sum"><b>'+esc(names[u.toLowerCase()]||u)+'</b> <span>'+by[u].map(esc).join(', ')+'</span></div>'; }).join('')
    : '<div class="muted">ยังไม่ได้กำหนดชิปปิ้งให้ท่าไหนในเดือน '+esc(paMonthTh(pa.period||''))+'</div>';
}

function paSave(){
  var btn=$('pa-save');
  var rows=Object.keys(pa.map).map(function(k){ return pa.map[k]; }).filter(function(r){ return r.username; });
  btn.disabled=true;
  api({action:'savePortAssignments', token:state.token, period:pa.period, rows:rows}).then(function(res){
    btn.disabled=false;
    if(!guard(res)) return;
    if(!res.ok){ toast(plErr(res.error, res.detail)); return; }
    $('pa-hint').textContent='บันทึกแล้ว ('+res.saved+' ท่า) • '+new Date().toLocaleTimeString('th-TH');
    toast('บันทึกชิปปิ้งประจำท่าเดือน '+paMonthTh(pa.period)+' แล้ว');
    if(plan.data && plan.data.period===pa.period){ plan.assign={}; rows.forEach(function(r){ plan.assign[plPortKey(r.port)]=r.username; }); }
  }).catch(function(){ btn.disabled=false; toast('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'); });
}

// ======================= ตั้งค่า: รูปแผนที่นัดหมาย =======================

var mm = { ready:false, list:[], ports:[], mapImg:null, photoImg:null, blob:null, w:0, h:0 };

function initMaps(){
  if(mm.ready) return;
  mm.ready=true;
  $('mm-map').addEventListener('change', function(){ mmLoadImg(this.files[0], 'mapImg'); });
  $('mm-photo').addEventListener('change', function(){ mmLoadImg(this.files[0], 'photoImg'); });
  $('mm-upload').addEventListener('click', mmUpload);
  $('mm-list').addEventListener('click', mmOnListClick);
  mmLoad();
}

function mmLoad(){
  api({action:'meetingMaps', token:state.token}).then(function(res){
    if(!guard(res) || !res.ok) return;
    mm.list=res.maps||[]; mm.ports=res.ports||[];
    $('mm-port').innerHTML='<option value="">— ไม่ผูกท่า —</option>'+mm.ports.map(function(p){ return '<option>'+esc(p)+'</option>'; }).join('');
    var c=res.smsConfig||{};
    $('mm-sms').innerHTML = c.dryRun
      ? '<div class="pill pending" style="display:inline-block">🧪 SMS โหมดทดสอบ (SMS_DRY_RUN) — บันทึกเหมือนส่งแล้ว แต่ไม่ส่งจริง</div>'
      : (c.ready ? '<div class="pill approved" style="display:inline-block">✅ ThaiBulkSMS พร้อมส่ง</div>'
                 : '<div class="pill rejected" style="display:inline-block">⚠️ ยังไม่ได้ตั้ง THAIBULKSMS_API_KEY / THAIBULKSMS_API_SECRET ใน Vercel — ชิปปิ้งยังส่งผ่านแอป SMS ในมือถือตัวเองได้</div>');
    mmRenderList();
  });
}

function mmRenderList(){
  if(!mm.list.length){ $('mm-list').innerHTML='<div class="muted">ยังไม่มีรูปแผนที่</div>'; return; }
  $('mm-list').innerHTML=mm.list.map(function(m){
    return '<div class="mm-card'+(m.active?'':' off')+'" data-id="'+esc(m.id)+'">'+
      '<a href="'+esc(m.url)+'" target="_blank" rel="noopener"><img src="'+esc(m.url)+'" alt="'+esc(m.name)+'" loading="lazy"></a>'+
      '<div class="mm-meta"><b>'+esc(m.name)+'</b><div class="muted">'+(m.port?'ท่า '+esc(m.port):'ไม่ผูกท่า')+' • '+m.width+'×'+m.height+(m.active?'':' • <b>ปิดใช้งาน</b>')+'</div></div>'+
      '<div class="mm-acts"><button class="btn btn-ghost btn-sm" data-act="edit">แก้ชื่อ/ท่า</button>'+
      '<button class="btn btn-ghost btn-sm" data-act="toggle">'+(m.active?'ปิดใช้งาน':'เปิดใช้งาน')+'</button></div>'+
    '</div>';
  }).join('');
}

function mmOnListClick(e){
  var b=e.target.closest('[data-act]'); if(!b) return;
  var card=b.closest('[data-id]'); var id=card.getAttribute('data-id');
  var m=mm.list.filter(function(x){ return x.id===id; })[0]; if(!m) return;
  var payload={ action:'saveMeetingMap', token:state.token, id:id, name:m.name, port:m.port };
  if(b.getAttribute('data-act')==='toggle') payload.active=!m.active;
  else {
    var name=prompt('ชื่อรูป', m.name); if(name==null) return;
    var port=prompt('ผูกกับท่า (เว้นว่าง = ไม่ผูกท่า)\nท่าที่มี: '+mm.ports.join(', '), m.port); if(port==null) return;
    payload.name=name.trim()||m.name; payload.port=port.trim();
  }
  b.disabled=true;
  api(payload).then(function(res){ b.disabled=false; if(!guard(res)) return; if(!res.ok){ toast(plErr(res.error)); return; } mmLoad(); });
}

function mmLoadImg(file, slot){
  mm[slot]=null; mm.blob=null;
  if(!file){ mmCompose(); return; }
  var url=URL.createObjectURL(file), img=new Image();
  img.onload=function(){ mm[slot]=img; if(slot==='mapImg' && !$('mm-name').value) $('mm-name').value=file.name.replace(/\.[^.]+$/,''); mmCompose(); };
  img.onerror=function(){ toast('เปิดรูปนี้ไม่ได้ — ใช้ไฟล์ JPG/PNG'); };
  img.src=url;
}

/** รวมแผนที่ + รูปหน้างานจริงเป็นภาพเดียว (เรียงบน-ล่าง มีแถบหัวข้อ) — มีแค่แผนที่ก็ย่อขนาดอย่างเดียว */
function mmCompose(){
  var prev=$('mm-preview');
  if(!mm.mapImg){ prev.innerHTML=''; $('mm-upload').disabled=true; return; }
  var a=mm.mapImg, b=mm.photoImg, c=document.createElement('canvas'), g=c.getContext('2d');
  var W=Math.min(1400, Math.max(a.naturalWidth, b?b.naturalWidth:0));
  var ha=Math.round(a.naturalHeight*W/a.naturalWidth), hb=b?Math.round(b.naturalHeight*W/b.naturalWidth):0;
  var bar=b?Math.round(W*0.045):0;
  var H=ha+hb+bar*2;
  if(H>4200){ var s=4200/H; W=Math.round(W*s); ha=Math.round(ha*s); hb=Math.round(hb*s); bar=Math.round(bar*s); H=ha+hb+bar*2; }
  c.width=W; c.height=H;
  g.fillStyle='#fff'; g.fillRect(0,0,W,H);
  var label=function(y, text, color){
    g.fillStyle=color; g.fillRect(0,y,W,bar);
    g.fillStyle='#fff'; g.font='bold '+Math.round(bar*0.55)+'px "Noto Sans Thai", sans-serif'; g.textBaseline='middle';
    g.fillText(text, Math.round(bar*0.4), y+bar/2);
  };
  if(b) label(0, 'แผนที่จุดนัด', '#0B2A52');
  g.drawImage(a, 0, bar, W, ha);
  if(b){ label(bar+ha, 'หน้างานจริง', '#e08a00'); g.drawImage(b, 0, bar*2+ha, W, hb); }
  mm.w=W; mm.h=H;
  c.toBlob(function(blob){
    mm.blob=blob;
    prev.innerHTML='<img src="'+URL.createObjectURL(blob)+'" alt="ตัวอย่าง"><div class="muted">'+W+'×'+H+' px • '+Math.round(blob.size/1024)+' KB</div>';
    $('mm-upload').disabled=false;
  }, 'image/jpeg', 0.85);
}

function mmUpload(){
  var name=$('mm-name').value.trim();
  if(!mm.blob){ toast('เลือกรูปแผนที่ก่อน'); return; }
  if(!name){ toast('ตั้งชื่อรูปก่อน'); $('mm-name').focus(); return; }
  var btn=$('mm-upload'); btn.disabled=true; btn.textContent='กำลังอัปโหลด…';
  var reset=function(){ btn.disabled=false; btn.textContent='⬆ อัปโหลดรูป'; };
  api({action:'signMapUpload', token:state.token}).then(function(up){
    if(!guard(up)) return;
    if(!up.ok) throw new Error(up.error);
    return fetch(up.uploadUrl, { method:'PUT', headers:{'Content-Type':'image/jpeg'}, body:mm.blob }).then(function(r){
      if(!r.ok) throw new Error('upload_failed');
      return api({ action:'saveMeetingMap', token:state.token, key:up.key, name:name, port:$('mm-port').value, width:mm.w, height:mm.h, size:mm.blob.size });
    });
  }).then(function(res){
    reset();
    if(!res) return;
    if(!res.ok){ toast(plErr(res.error)); return; }
    toast('อัปโหลดรูปแผนที่แล้ว');
    $('mm-name').value=''; $('mm-map').value=''; $('mm-photo').value=''; mm.mapImg=mm.photoImg=mm.blob=null; mmCompose();
    mmLoad();
  }).catch(function(e){ reset(); toast('อัปโหลดไม่สำเร็จ: '+plErr(String(e && e.message || e))); });
}

// ======================= ตั้งค่า: จุดนัดพบที่อนุญาต (หน้า /staff แสดงเป็นหมุด) =======================

var mp = { ready:false, rows:[], key:'', gmap:null, markers:[], draft:null, editing:'' };

function initMeetingPoints(){
  if(mp.ready){ mpLoad(); return; }
  mp.ready=true;
  $('mp-save').addEventListener('click', mpSave);
  $('mp-cancel').addEventListener('click', mpResetForm);
  $('mp-here').addEventListener('click', function(){
    if(!navigator.geolocation){ toast('เบราว์เซอร์ไม่รองรับตำแหน่ง'); return; }
    navigator.geolocation.getCurrentPosition(function(p){ mpSetDraft(p.coords.latitude, p.coords.longitude, true); },
      function(){ toast('หาตำแหน่งไม่ได้'); }, { enableHighAccuracy:true, timeout:15000 });
  });
  ['mp-lat','mp-lng'].forEach(function(id){ $(id).addEventListener('change', function(){
    var la=Number($('mp-lat').value), ln=Number($('mp-lng').value); if(la && ln) mpSetDraft(la, ln, true); }); });
  $('mp-body').addEventListener('click', function(e){
    var b=e.target.closest('[data-mp]'); if(!b) return;
    var r=mp.rows.filter(function(x){ return x.id===b.getAttribute('data-mp'); })[0]; if(!r) return;
    if(b.getAttribute('data-act')==='edit'){
      mp.editing=r.id; $('mp-name').value=r.name; $('mp-port').value=r.port; $('mp-note').value=r.note; $('mp-kind').value=r.kind||'MEETING';
      $('mp-form-title').textContent='แก้ไขจุด'; $('mp-cancel').classList.remove('hidden');
      mpSetDraft(r.latitude, r.longitude, true); window.scrollTo(0,0);
    } else {
      api({ action:'meetingPointSave', token:state.token, id:r.id, name:r.name, port:r.port, kind:r.kind, lat:r.latitude, lng:r.longitude, note:r.note, active:!r.active })
        .then(function(res){ if(!res.ok){ toast(plErr(res.error)); return; } mpLoad(); });
    }
  });
  mpLoad();
}
function mpLoad(){
  api({ action:'meetingPointList', token:state.token }).then(function(res){
    if(!guard(res) || !res.ok) return;
    mp.rows=res.rows||[]; mp.key=res.mapsKey||'';
    $('mp-body').innerHTML=mp.rows.length ? mp.rows.map(function(r){
      return '<tr'+(r.active?'':' style="opacity:.5"')+'><td>'+(r.kind==='XRAY'?'🛃 เครื่อง X-Ray':'📍 จุดนัดพบ')+'</td><td class="name">'+esc(r.name)+'</td><td>'+esc(r.port||'-')+'</td>'+
        '<td><a target="_blank" rel="noopener" href="https://www.google.com/maps?q='+r.latitude+','+r.longitude+'">'+r.latitude.toFixed(5)+', '+r.longitude.toFixed(5)+'</a></td>'+
        '<td>'+esc(r.note||'')+'</td><td>'+(r.active?'<span class="pill approved">ใช้งาน</span>':'<span class="pill">ปิด</span>')+'</td>'+
        '<td><button class="btn btn-ghost btn-sm" data-mp="'+esc(r.id)+'" data-act="edit">แก้ไข</button> <button class="btn btn-ghost btn-sm" data-mp="'+esc(r.id)+'" data-act="toggle">'+(r.active?'ปิด':'เปิด')+'</button></td></tr>';
    }).join('') : '<tr><td colspan="7" class="muted" style="padding:16px">ยังไม่มีจุด — แตะบนแผนที่เพื่อปักหมุดจุดแรก</td></tr>';
    mpDrawMap();
  });
}
function mpDrawMap(){
  var box=$('mp-map');
  if(!mp.key){ box.innerHTML='ยังไม่ได้ตั้งค่า Google Maps (GOOGLE_MAPS_BROWSER_KEY) — กรอกละติจูด/ลองจิจูดเอง หรือกด "ใช้ตำแหน่งปัจจุบัน" ได้'; return; }
  if(!window.google || !google.maps){
    if(!mp.loading){ mp.loading=true; window.__mpReady=mpDrawMap;
      var s=document.createElement('script'); s.async=true;
      s.src='https://maps.googleapis.com/maps/api/js?key='+encodeURIComponent(mp.key)+'&callback=__mpReady&loading=async&language=th&region=TH';
      s.onerror=function(){ box.textContent='โหลด Google Maps ไม่สำเร็จ'; }; document.head.appendChild(s); }
    return;
  }
  if(!mp.gmap){
    box.innerHTML=''; box.style.display='block';
    mp.gmap=new google.maps.Map(box, { center:{lat:13.08,lng:100.91}, zoom:13, mapTypeId:'hybrid', streetViewControl:false });
    mp.gmap.addListener('click', function(e){ mpSetDraft(e.latLng.lat(), e.latLng.lng(), false); });
  }
  mp.markers.forEach(function(m){ m.setMap(null); }); mp.markers=[];
  var b=new google.maps.LatLngBounds();
  mp.rows.forEach(function(r){
    var m=new google.maps.Marker({ map:mp.gmap, position:{lat:r.latitude,lng:r.longitude}, title:r.name, opacity:r.active?1:.45,
      label:{ text:(r.kind==='XRAY'?'X':'')+(r.port||(r.kind==='XRAY'?'':'•')).slice(0,3), color:'#fff', fontSize:'10px', fontWeight:'700' } });
    mp.markers.push(m); b.extend(m.getPosition());
  });
  if(mp.rows.length>1) mp.gmap.fitBounds(b, 50); else if(mp.rows.length===1){ mp.gmap.setCenter(b.getCenter()); mp.gmap.setZoom(16); }
}
function mpSetDraft(lat, lng, pan){
  $('mp-lat').value=Number(lat).toFixed(6); $('mp-lng').value=Number(lng).toFixed(6);
  if(mp.gmap){
    if(!mp.draft) mp.draft=new google.maps.Marker({ map:mp.gmap, icon:{ path:google.maps.SymbolPath.CIRCLE, scale:9, fillColor:'#D4A044', fillOpacity:1, strokeColor:'#0B2A52', strokeWeight:3 }, title:'จุดใหม่' });
    mp.draft.setPosition({ lat:Number(lat), lng:Number(lng) });
    if(pan){ mp.gmap.panTo({ lat:Number(lat), lng:Number(lng) }); mp.gmap.setZoom(17); }
  }
  if(!$('mp-name').value) $('mp-name').focus();
}
function mpResetForm(){
  mp.editing=''; ['mp-name','mp-port','mp-note','mp-lat','mp-lng'].forEach(function(id){ $(id).value=''; }); $('mp-kind').value='MEETING';
  $('mp-form-title').textContent='เพิ่มจุดนัดพบ / เครื่อง X-Ray'; $('mp-cancel').classList.add('hidden');
  if(mp.draft){ mp.draft.setMap(null); mp.draft=null; }
}
function mpSave(){
  var body={ action:'meetingPointSave', token:state.token, name:$('mp-name').value.trim(), port:$('mp-port').value.trim(), kind:$('mp-kind').value,
    lat:Number($('mp-lat').value), lng:Number($('mp-lng').value), note:$('mp-note').value.trim() };
  if(mp.editing) body.id=mp.editing;
  if(!body.name){ toast('ตั้งชื่อจุดก่อน'); return; }
  if(!body.lat || !body.lng){ toast('ปักหมุดบนแผนที่ หรือกรอกพิกัดก่อน'); return; }
  api(body).then(function(res){
    if(!guard(res)) return;
    if(!res.ok){ toast(res.error==='bad_location'?'พิกัดไม่ถูกต้อง':plErr(res.error)); return; }
    toast('บันทึกจุดแล้ว'); mpResetForm(); mpLoad();
  });
}
