/**
 * แพลนงาน → ⏰ เวรขอล่วงเวลา (ไม่รวมปิดบัญชี) — ผู้จัดการ / admin
 *
 * เลือกวันที่ → ติ๊กชุดงานจากแพลนของวันนั้น (1 BL = 1 ชุด = 2 ใบ ใบละ 200 บาท = 400 บาท)
 * → เลือกชิปปิ้งที่ไปขอล่วงเวลา → บันทึก → รูปข้อความขนาดพอดี (คัดลอก / บันทึก / แชร์ ส่งไลน์)
 * 1 BL อยู่ได้รายการเดียวต่อวัน · บันทึก / แก้ / ลบ → คอลัมน์ค่าล่วงเวลาของ BL ในตารางขนส่ง (งานตั้งแต่ ธ.ค. 69)
 * เซิร์ฟเวอร์: overtime-requests.ts
 *
 * ใช้ $, api, state, esc, toast, guard, errTH จากสคริปต์หลักของ admin.html และ TableImage.show (table-image.js)
 */
var ot = { ready:false, date:'', data:null, picked:{}, editId:'', user:'', busy:false };

var OT_ERR = {
  bad_date:'วันที่ไม่ถูกต้อง', ot_no_sets:'ยังไม่ได้เลือกชุดงาน', ot_too_many:'เลือกได้ไม่เกิน 100 ชุดต่อรายการ',
  unknown_shipper:'ยังไม่ได้เลือกชิปปิ้ง', ot_bl_taken:'BL นี้อยู่ในรายการขอล่วงเวลาอื่นของวันนี้แล้ว',
  ot_not_in_plan:'BL นี้ไม่อยู่ในแพลนของวันนี้แล้ว — กดโหลดใหม่', not_found:'ไม่พบรายการนี้ — กดโหลดใหม่'
};
var OT_GROUPS = ['แม่สอดฟรีโซน', 'ผ่านแดน', 'อื่น ๆ'];

function otErr(code, detail){
  var msg = OT_ERR[code] || (typeof errTH==='function' ? errTH(code) : code);
  return detail ? msg+' ('+detail+')' : msg;
}
function otYmd(d){ return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function otDmy(ymd){ var p=String(ymd||'').split('-'); return p.length===3 ? p[2]+'/'+p[1]+'/'+p[0] : ymd; }
function otKey(bl){ return String(bl==null?'':bl).toUpperCase().replace(/\s+/g,''); }
function otMoney(n){ return Number(n||0).toLocaleString('en-US', { maximumFractionDigits:2 }); }
/** เลข BL ในรูป — แบบ "KG1222026-74557(ONEYTYOGM5970300)" ใช้เลขในวงเล็บ (ตามตัวอย่างของผู้ใช้) */
function otShowBl(bl){ var m=String(bl||'').match(/\(([^()]+)\)\s*$/); return m ? m[1].trim() : String(bl||'').trim(); }
function otSetPrice(){ var d=ot.data||{}; return (d.slipsPerSet||2)*(d.slipPrice||200); }

function initPlanOvertime(){
  if(!ot.ready){
    ot.ready=true;
    if(!document.getElementById('ot-css')){
      var s=document.createElement('style'); s.id='ot-css';
      s.textContent='.ot-lists{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px;margin:0 0 16px}'
        +'.ot-card{border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;background:#fff}'
        +'.ot-card.editing{border-color:#3b82f6;box-shadow:0 0 0 2px #bfdbfe}'
        +'.ot-card h4{margin:0 0 4px;font-size:16px}'
        +'.ot-card .ot-num{font-size:13px;color:#475569;margin-bottom:10px}'
        +'.ot-card .ot-acts{display:flex;gap:6px;flex-wrap:wrap}'
        +'.ot-form{border:1px solid #e2e8f0;border-radius:12px;background:#fff;padding:14px}'
        +'.ot-form h4{margin:0 0 10px;font-size:16px}'
        +'.ot-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px}'
        +'.ot-row select{min-height:40px;min-width:200px}'
        +'.ot-grp{margin:0 0 12px}'
        +'.ot-grp-h{display:flex;align-items:center;gap:8px;font-weight:700;padding:8px 10px;background:#eef2f7;border-radius:8px 8px 0 0}'
        +'.ot-grp-h label{display:flex;align-items:center;gap:8px;cursor:pointer}'
        +'.ot-set{display:grid;grid-template-columns:28px minmax(170px,1.4fr) minmax(120px,1fr) 70px minmax(90px,.8fr);gap:8px;align-items:center;'
        +'padding:8px 10px;border-bottom:1px solid #f1f5f9;cursor:pointer;min-height:44px}'
        +'.ot-set:hover{background:#f8fafc}'
        +'.ot-set.on{background:#eff6ff}'
        +'.ot-set.off{opacity:.55;cursor:not-allowed}'
        +'.ot-set input{width:18px;height:18px}'
        +'.ot-bl{font-weight:700;word-break:break-all}'
        +'.ot-sub{font-size:12.5px;color:#64748b}'
        +'.ot-sum{position:sticky;bottom:0;display:flex;align-items:center;gap:10px;flex-wrap:wrap;background:#fff;border-top:1px solid #e2e8f0;padding:10px 0 0;margin-top:6px}'
        +'.ot-sum b{font-size:15px}'
        +'@media (max-width:640px){.ot-set{grid-template-columns:28px 1fr;}.ot-set .ot-hide{display:none}}';
      document.head.appendChild(s);
    }
    $('tab-ot').innerHTML =
      '<h3 class="sec">⏰ เวรขอล่วงเวลา <span class="muted" style="font-weight:400">(ไม่รวมปิดบัญชี)</span></h3>'+
      '<p class="muted" style="margin:0 0 14px">ติ๊กชุดงานจากแพลนของวันนั้น — <b>1 ชุด (1 BL) = 2 ใบ ใบละ 200 บาท = 400 บาท</b> '+
      '→ เลือกชิปปิ้งที่ไปขอล่วงเวลา → บันทึก แล้วระบบสร้างรูปไว้ส่งไลน์ · BL หนึ่งอยู่ได้รายการเดียวต่อวัน<br>'+
      'บันทึกแล้วยอดลงช่อง <b>ค่าล่วงเวลา</b> ของ BL ในตารางขนส่งด้วย (รวมกับค่าล่วงเวลาจากใบปิดบัญชี) · แก้ / ลบรายการ ตารางปรับตาม</p>'+
      '<div class="toolbar">'+
        '<label class="muted" style="display:flex;align-items:center;gap:8px;font-weight:600">วันที่ขอล่วงเวลา <input type="date" id="ot-date"></label>'+
        '<button id="ot-today" class="btn btn-ghost btn-sm">วันนี้</button>'+
        '<button id="ot-tmr" class="btn btn-ghost btn-sm">พรุ่งนี้</button>'+
        '<button id="ot-refresh" class="btn btn-ghost btn-sm">↻ โหลดใหม่</button>'+
      '</div>'+
      '<div id="ot-body"></div>';
    $('ot-date').addEventListener('change', function(){ otLoad(); });
    $('ot-today').addEventListener('click', function(){ $('ot-date').value=otYmd(new Date()); otLoad(); });
    $('ot-tmr').addEventListener('click', function(){ var d=new Date(); d.setDate(d.getDate()+1); $('ot-date').value=otYmd(d); otLoad(); });
    $('ot-refresh').addEventListener('click', function(){ otLoad(); });
    $('ot-body').addEventListener('click', otOnClick);
    $('ot-body').addEventListener('change', otOnChange);
  }
  // วันเริ่มต้น = วันที่เปิดอยู่ในเมนูแพลนงาน (ยังไม่เคยเปิด = พรุ่งนี้)
  if(!$('ot-date').value){
    var d=new Date(); d.setDate(d.getDate()+1);
    $('ot-date').value=(typeof plan!=='undefined' && plan && plan.date) || otYmd(d);
  }
  otLoad();
}

function otLoad(){
  var date=$('ot-date').value;
  if(!date){ toast('กรุณาเลือกวันที่'); return; }
  if(date!==ot.date){ ot.picked={}; ot.editId=''; ot.user=''; }
  $('ot-body').innerHTML='<div class="center-load"><span class="spinner"></span> กำลังโหลด…</div>';
  api({ action:'overtimeLoad', token:state.token, date:date }).then(function(res){
    if(!guard(res)) return;
    if(!res.ok){ $('ot-body').innerHTML='<div class="err">'+esc(otErr(res.error))+'</div>'; return; }
    ot.data=res; ot.date=res.date;
    if(ot.editId && !otList(ot.editId)){ ot.editId=''; ot.picked={}; }
    otRender();
  }).catch(function(){ $('ot-body').innerHTML='<div class="err">เชื่อมต่อเซิร์ฟเวอร์ไม่ได้</div>'; });
}

function otList(id){ return ((ot.data&&ot.data.lists)||[]).filter(function(l){ return l.id===id; })[0]||null; }
function otShipperName(u){
  var s=((ot.data&&ot.data.shippers)||[]).filter(function(x){ return x.username.toLowerCase()===String(u||'').toLowerCase(); })[0];
  return s ? (s.name||s.username) : u;
}
/** BL → ชื่อชิปปิ้งของรายการอื่นในวันเดียวกัน (ติ๊กซ้ำไม่ได้) */
function otTaken(){
  var out={};
  ((ot.data&&ot.data.lists)||[]).forEach(function(l){
    if(l.id===ot.editId) return;
    l.items.forEach(function(it){ out[otKey(it.bl)]=l.shipperName||l.username; });
  });
  return out;
}

function otRender(){
  var d=ot.data, taken=otTaken(), html='';
  // รายการที่บันทึกแล้ว
  if(d.lists.length){
    html+='<div class="ot-lists">'+d.lists.map(function(l){
      return '<div class="ot-card'+(l.id===ot.editId?' editing':'')+'">'+
        '<h4>ชิปปิ้ง : '+esc(l.shipperName||l.username)+'</h4>'+
        '<div class="ot-num">'+l.sets+' BL · '+l.slips+' ใบ · <b>'+otMoney(l.amount)+' บาท</b></div>'+
        '<div class="ot-acts">'+
          '<button class="btn btn-primary btn-sm" data-a="img" data-id="'+esc(l.id)+'">🖼 สร้างรูป</button>'+
          '<button class="btn btn-ghost btn-sm" data-a="copy" data-id="'+esc(l.id)+'">📋 คัดลอกข้อความ</button>'+
          '<button class="btn btn-ghost btn-sm" data-a="edit" data-id="'+esc(l.id)+'">✏️ แก้ไข</button>'+
          '<button class="btn btn-ghost btn-sm" data-a="del" data-id="'+esc(l.id)+'" style="color:#b91c1c">🗑 ลบ</button>'+
        '</div></div>';
    }).join('')+'</div>';
  }
  // ฟอร์มสร้าง / แก้ไข
  var editing=ot.editId?otList(ot.editId):null;
  html+='<div class="ot-form"><h4>'+(editing?'✏️ แก้ไขรายการของ '+esc(editing.shipperName||editing.username):'➕ สร้างรายการขอล่วงเวลา')+
    ' <span class="muted" style="font-weight:400">วันที่ '+esc(otDmy(d.date))+'</span></h4>';
  var keys={};
  d.sets.forEach(function(s){ keys[s.key]=1; });
  // ของเดิมในรายการที่แก้แต่ไม่อยู่ในแพลนแล้ว — ยังแสดงให้เอาออกได้
  var extra=editing ? editing.items.filter(function(it){ return !keys[otKey(it.bl)]; }).map(function(it){
    return { bl:it.bl, key:otKey(it.bl), group:it.group, customer:'', port:'', containers:0, gone:true };
  }) : [];
  var sets=d.sets.concat(extra);
  if(!sets.length){
    html+='<div class="pl-noplan">ยังไม่มีงานในแพลนของวันที่ '+esc(otDmy(d.date))+' — บันทึกแพลนที่เมนูย่อย "แพลนงาน" ก่อน</div></div>';
    $('ot-body').innerHTML=html; return;
  }
  html+='<div class="ot-row"><label style="font-weight:600" for="ot-user">ชิปปิ้งที่ไปขอล่วงเวลา</label>'+
    '<select id="ot-user"><option value="">— เลือกชิปปิ้ง —</option>'+
    d.shippers.map(function(s){ return '<option value="'+esc(s.username)+'"'+(s.username.toLowerCase()===String(ot.user).toLowerCase()?' selected':'')+'>'+esc(s.name||s.username)+'</option>'; }).join('')+
    '</select></div>';
  OT_GROUPS.forEach(function(g){
    var list=sets.filter(function(s){ return s.group===g; });
    if(!list.length) return;
    var free=list.filter(function(s){ return !taken[s.key]; });
    var allOn=free.length && free.every(function(s){ return ot.picked[s.key]; });
    html+='<div class="ot-grp"><div class="ot-grp-h"><label><input type="checkbox" data-grp="'+esc(g)+'"'+(allOn?' checked':'')+(free.length?'':' disabled')+'> '+esc(g)+'</label>'+
      '<span class="muted" style="font-weight:400">'+list.length+' BL</span></div>';
    list.forEach(function(s){
      var by=taken[s.key], on=!by && !!ot.picked[s.key];
      html+='<label class="ot-set'+(on?' on':'')+(by?' off':'')+'">'+
        '<input type="checkbox" data-key="'+esc(s.key)+'"'+(on?' checked':'')+(by?' disabled':'')+'>'+
        '<span><span class="ot-bl">'+esc(s.bl)+'</span>'+(by?'<br><span class="ot-sub">อยู่ในรายการของ '+esc(by)+'</span>':'')+
          (s.gone?'<br><span class="ot-sub" style="color:#b45309">ไม่อยู่ในแพลนแล้ว</span>':'')+'</span>'+
        '<span class="ot-sub ot-hide">'+esc(s.customer||'')+'</span>'+
        '<span class="ot-sub ot-hide">'+(s.containers?s.containers+' ตู้':'')+'</span>'+
        '<span class="ot-sub ot-hide">'+esc(s.port||'')+(s.username?' · '+esc(otShipperName(s.username)):'')+'</span>'+
      '</label>';
    });
    html+='</div>';
  });
  html+='<div class="ot-sum"><b id="ot-total"></b><span style="flex:1"></span>'+
    (editing?'<button class="btn btn-ghost" data-a="cancel">ยกเลิกแก้ไข</button>':'')+
    '<button class="btn btn-primary" data-a="save" id="ot-save">💾 บันทึก + สร้างรูป</button></div></div>';
  $('ot-body').innerHTML=html;
  otTotal();
}

function otPickedKeys(){
  var taken=otTaken();
  return Object.keys(ot.picked).filter(function(k){ return ot.picked[k] && !taken[k]; });
}
function otTotal(){
  var n=otPickedKeys().length, per=(ot.data.slipsPerSet||2);
  var el=$('ot-total'); if(!el) return;
  el.textContent=n ? 'เลือก '+n+' BL · '+(n*per)+' ใบ · '+otMoney(n*otSetPrice())+' บาท' : 'ยังไม่ได้เลือกชุดงาน';
}

/** ข้อความผลลงตารางขนส่งต่อท้าย toast */
function otTableMsg(t){
  if(!t || t.skipped) return '';
  if(t.error) return ' · ⚠ ลงตารางขนส่งไม่สำเร็จ';
  var m=' · ตารางขนส่ง: ปรับค่าล่วงเวลา '+(t.updated||0)+' BL';
  if(t.missing && t.missing.length) m+=' · ไม่พบในตาราง: '+t.missing.join(', ');
  return m;
}

function otOnChange(e){
  var t=e.target;
  if(t.id==='ot-user'){ ot.user=t.value; return; }
  if(t.hasAttribute('data-key')){
    ot.picked[t.getAttribute('data-key')]=t.checked;
    t.closest('.ot-set').classList.toggle('on', t.checked);
    otSyncGroups(); otTotal(); return;
  }
  if(t.hasAttribute('data-grp')){
    var box=t.closest('.ot-grp');
    Array.prototype.forEach.call(box.querySelectorAll('input[data-key]:not(:disabled)'), function(c){
      c.checked=t.checked; ot.picked[c.getAttribute('data-key')]=t.checked; c.closest('.ot-set').classList.toggle('on', t.checked);
    });
    otTotal();
  }
}
function otSyncGroups(){
  Array.prototype.forEach.call(document.querySelectorAll('#ot-body .ot-grp'), function(box){
    var all=box.querySelectorAll('input[data-key]:not(:disabled)'), on=box.querySelectorAll('input[data-key]:not(:disabled):checked');
    var g=box.querySelector('input[data-grp]'); if(g) g.checked=all.length>0 && all.length===on.length;
  });
}

function otOnClick(e){
  var b=e.target.closest && e.target.closest('button[data-a]');
  if(!b) return;
  var a=b.getAttribute('data-a'), l=otList(b.getAttribute('data-id'));
  if(a==='save') return otSave();
  if(a==='cancel'){ ot.editId=''; ot.picked={}; ot.user=''; otRender(); return; }
  if(!l) return;
  if(a==='img') return otShowImage(l);
  if(a==='copy'){
    var txt=otLines(l).map(function(x){ return x.t; }).join('\n');
    (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function(){ toast('คัดลอกข้อความแล้ว'); }, function(){ toast('คัดลอกไม่ได้ในเบราว์เซอร์นี้'); });
    return;
  }
  if(a==='edit'){
    ot.editId=l.id; ot.user=l.username; ot.picked={};
    l.items.forEach(function(it){ ot.picked[otKey(it.bl)]=true; });
    otRender();
    var f=document.querySelector('#ot-body .ot-form'); if(f) f.scrollIntoView({ behavior:'smooth', block:'start' });
    return;
  }
  if(a==='del'){
    if(!confirm('ลบรายการขอล่วงเวลาของ '+(l.shipperName||l.username)+' ('+l.sets+' BL '+otMoney(l.amount)+' บาท)?')) return;
    api({ action:'overtimeDelete', token:state.token, id:l.id }).then(function(res){
      if(!guard(res)) return;
      if(!res.ok){ toast(otErr(res.error)); return; }
      if(ot.editId===l.id){ ot.editId=''; ot.picked={}; ot.user=''; }
      ot.data.lists=res.lists; otRender(); toast('ลบแล้ว'+otTableMsg(res.table), 4500);
    }).catch(function(){ toast('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'); });
  }
}

function otSave(){
  if(ot.busy) return;
  var keys=otPickedKeys();
  if(!keys.length){ toast('ยังไม่ได้เลือกชุดงาน'); return; }
  if(!ot.user){ toast('ยังไม่ได้เลือกชิปปิ้ง'); $('ot-user').focus(); return; }
  // ส่งเลข BL ตามที่แสดง (รวมของเดิมในรายการที่แก้แต่ไม่อยู่ในแพลนแล้ว)
  var byKey={};
  ot.data.sets.forEach(function(s){ byKey[s.key]=s.bl; });
  var editing=ot.editId?otList(ot.editId):null;
  if(editing) editing.items.forEach(function(it){ if(!byKey[otKey(it.bl)]) byKey[otKey(it.bl)]=it.bl; });
  var bls=keys.map(function(k){ return byKey[k]; }).filter(Boolean);
  ot.busy=true; $('ot-save').disabled=true;
  api({ action:'overtimeSave', token:state.token, date:ot.date, id:ot.editId||undefined, username:ot.user, bls:bls }).then(function(res){
    ot.busy=false;
    if(!guard(res)) return;
    if(!res.ok){ $('ot-save').disabled=false; toast(otErr(res.error, res.detail), 4000); return; }
    ot.data.lists=res.lists; ot.editId=''; ot.picked={}; ot.user='';
    otRender();
    toast('บันทึกแล้ว'+otTableMsg(res.table), 4500);
    var l=otList(res.id); if(l) otShowImage(l);
  }).catch(function(){ ot.busy=false; $('ot-save').disabled=false; toast('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'); });
}

/** ชิปปิ้งของ BL ในแพลน — แพลนปัจจุบันของวันนั้นก่อน ไม่มีแล้วใช้ที่เก็บไว้ตอนบันทึก */
function otOwner(it){
  var k=otKey(it.bl), set=((ot.data&&ot.data.sets)||[]).filter(function(s){ return s.key===k; })[0];
  if(set && ot.data.date===ot.date) return set.username ? otShipperName(set.username) : '';
  return it.ownerName || (it.owner ? otShipperName(it.owner) : '');
}
/** บรรทัดข้อความของรายการ (ใช้ทั้งรูปและคัดลอกข้อความ) — kind: title | sub | gap | group | bl | total */
function otLines(l){
  var out=[{ t:'ขอล่วงเวลาวันที่ '+otDmy(l.date), k:'title' }, { t:'ชิปปิ้ง : '+(l.shipperName||l.username), k:'sub' }, { t:'', k:'gap' }];
  var n=0;
  OT_GROUPS.forEach(function(g){
    var items=l.items.filter(function(it){ return (it.group||'อื่น ๆ')===g; });
    if(!items.length) return;
    var slips=items.reduce(function(a, it){ return a+(it.slips||0); }, 0), amt=items.reduce(function(a, it){ return a+(it.amount||0); }, 0);
    out.push({ t:g+' '+slips+' ใบ = '+otMoney(amt)+' บาท', k:'group', next:n>0 });
    items.forEach(function(it){ n++; var who=otOwner(it); out.push({ t:n+'. BL : '+otShowBl(it.bl)+(who?' ('+who+')':''), k:'bl' }); });
  });
  out.push({ t:'', k:'gap' });
  out.push({ t:'รวม '+l.sets+' BL '+l.slips+' ใบ '+otMoney(l.amount)+' บาท', k:'total' });
  return out;
}

var otFonts=null;
function otLoadFonts(){
  if(otFonts) return otFonts;
  otFonts=Promise.all([['400','Sarabun-Regular'],['700','Sarabun-Bold']].map(function(f){
    if(!window.FontFace) return null;
    var face=new FontFace('Sarabun','url(/fonts/'+f[1]+'.ttf)',{ weight:f[0] });
    return face.load().then(function(x){ document.fonts.add(x); }).catch(function(){});
  })).catch(function(){});
  return otFonts;
}

/** วาดรูปข้อความ — กว้างเท่าบรรทัดที่ยาวที่สุด + ขอบ (ขนาดกระชับ) */
function otDraw(l){
  return otLoadFonts().then(function(){
    var FONT='Sarabun, "Noto Sans Thai", Tahoma, sans-serif', SCALE=2, PAD=26;
    var ST={ title:{ s:22, b:true, c:'#0f172a', h:34 }, sub:{ s:18, b:true, c:'#1d4ed8', h:30 }, gap:{ s:12, h:12 },
             group:{ s:18, b:true, c:'#b45309', h:30 }, bl:{ s:17, c:'#1e293b', h:27 }, total:{ s:19, b:true, c:'#047857', h:36 } };
    var lines=otLines(l), probe=document.createElement('canvas').getContext('2d'), w=0, h=0;
    function font(ctx, st){ ctx.font=(st.b?'700 ':'400 ')+st.s+'px '+FONT; }
    lines.forEach(function(x){
      var st=ST[x.k]; h+=st.h+(x.next?6:0);
      if(x.t){ font(probe, st); w=Math.max(w, probe.measureText(x.t).width + (x.k==='total'?24:0)); }
    });
    var W=Math.ceil(w+PAD*2), H=Math.ceil(h+PAD*2-8);
    var cv=document.createElement('canvas'); cv.width=W*SCALE; cv.height=H*SCALE;
    var ctx=cv.getContext('2d'); ctx.scale(SCALE, SCALE);
    ctx.fillStyle='#ffffff'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle='#f59e0b'; ctx.fillRect(0, 0, W, 5);   // แถบสีบนรูป
    ctx.textBaseline='middle';
    var y=PAD-4;
    lines.forEach(function(x){
      var st=ST[x.k];
      if(x.next) y+=6;   // เว้นเล็กน้อยก่อนกลุ่มถัดไป (ไม่ใช่บรรทัดว่าง)
      if(x.k==='total'){
        ctx.fillStyle='#ecfdf5'; ctx.fillRect(PAD-12, y+2, W-PAD*2+24, st.h-4);
        ctx.fillStyle='#10b981'; ctx.fillRect(PAD-12, y+2, 4, st.h-4);
      }
      if(x.t){ font(ctx, st); ctx.fillStyle=st.c; ctx.fillText(x.t, PAD + (x.k==='total'?6:0), y+st.h/2); }
      y+=st.h;
    });
    return cv;
  });
}

function otShowImage(l){
  otDraw(l).then(function(cv){
    TableImage.show(cv, 'ขอล่วงเวลา-'+l.date+'-'+(l.shipperName||l.username)+'.png');
  }).catch(function(){ toast('สร้างรูปไม่สำเร็จ'); });
}
