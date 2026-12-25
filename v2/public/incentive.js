/**
 * เมนู "เบี้ยขยันชิปปิ้ง" (admin เท่านั้น) — สรุปยอดรายเดือนแทนชีตที่กรอกมือ (ผู้ใช้กำหนด 21 ธ.ค. 69)
 * 4 ตาราง วันที่ × ชิปปิ้ง + รวมเบี้ยขยัน หน้าตาตามชีตเดิม · ฟรีโซน / ผ่านแดน ระบบนับให้ · เกษตร-ป่าไม้ / Should be กรอกเอง
 * ช่องที่กรอกเองทับค่าระบบ (ตัวสีน้ำเงิน) ล้างช่อง = กลับไปใช้ค่าระบบ · คลิกเลขวันที่ = ทาสีวันหยุด / หมายเหตุ
 * 📝 รายงานรายคน: เลือกวัน OT (500/วัน) แล้วคัดลอกข้อความไปส่งชิปปิ้ง (ผู้ใช้กำหนด 25 ธ.ค. 69)
 * เซิร์ฟเวอร์: src/lib/incentive.ts • ใช้ $, api, state, esc, toast, guard จาก admin.html และ TableImage.show (table-image.js)
 */
var incv = { mounted:false, month:'', data:null, seq:0 };
var INCV_T = {
  free:   { title:'รายการตรวจปล่อยฟรีโซน', unit:'ตู้', count:'จำนวนตู้' },
  transit:{ title:'รายการตรวจปล่อย (ผ่านแดน)', unit:'ตู้', count:'จำนวนชิปเม้น' },
  agri:   { title:'รายการผ่านเกษตร,ป่าไม้', unit:'ชุด', count:'จำนวนชิปเม้น' },
  should: { title:'รายการ Should be & ยกเลิกใบขน', unit:'ชุด', count:'จำนวนชิปเม้น' }
};
var INCV_TH_MONTH = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];
var INCV_C = { head:'#ff9090', green:'#a0cd85', total:'#86cc49', cell:'#fff0c8', red:'#ff0000', orange:'#ff9900', blue:'#b7d2ee', line:'#1f2937' };

// ---------------- คำนวณ ----------------
function incvMonthTitle(){ var p=incv.month.split('-'); return 'เดือน '+INCV_TH_MONTH[Number(p[1])-1]+' ปี '+(Number(p[0])+543); }
function incvAuto(t, d, u){ return incv.data.auto[t+'|'+d+'|'+u]; }
function incvManual(t, d, u){ return incv.data.manual.cells[t+'|'+d+'|'+u]; }
function incvVal(t, d, u){ var m=incvManual(t,d,u); return m!=null ? m : (incvAuto(t,d,u)||0); }
function incvSum(t, u){ var n=0; for(var d=1; d<=incv.data.days; d++) n+=incvVal(t,d,u); return n; }
function incvTableSum(t){ return incv.data.shippers.reduce(function(a, s){ return a+incvSum(t, s.username); }, 0); }
function incvPay(u){ return incv.data.tables.reduce(function(a, t){ return a+incvSum(t.key, u)*t.rate; }, 0); }
function incvMoney(n){ return n ? n.toLocaleString('en-US', { minimumFractionDigits:2, maximumFractionDigits:2 }) : '-'; }
function incvBaht(n){ return n.toLocaleString('en-US'); }
function incvHead(t, f){ return incv.data.manual.heads[t+'|'+f]; }
/** สีของเลขวันที่: ที่ตั้งเองมาก่อน ไม่ตั้ง = วันอาทิตย์แดง · สีส้มและปิดงานแสดงเฉพาะตารางฟรีโซน (ตามชีตเดิม) */
function incvDay(t, d){
  var m=incv.data.manual.days[d]||{}, p=incv.month.split('-');
  var c=m.color || (new Date(Date.UTC(+p[0], +p[1]-1, d)).getUTCDay()===0 ? 'red' : 'none');
  if(c==='orange' && t!=='free') c='none';
  return { color:c==='none'?'':INCV_C[c], closed:!!m.closed && t==='free', note:m.note||'' };
}

// ---------------- หน้าจอ ----------------
function incvCss(){
  if($('incv-css')) return;
  var s=document.createElement('style'); s.id='incv-css';
  s.textContent=[
    '.wrap:has(#tab-incentive:not(.hidden)){max-width:none}',
    '.incv-grid{display:flex;flex-wrap:wrap;gap:28px;align-items:flex-start}',
    '.incv-box{overflow-x:auto;max-width:100%}',
    '.incv-t{border-collapse:collapse;color:#111;font-size:14px;font-variant-numeric:tabular-nums}',
    '.incv-t th,.incv-t td{border:1px solid '+INCV_C.line+';text-align:center;padding:0 6px;height:25px;white-space:nowrap}',
    '.incv-cap{text-align:center;font-weight:700;color:#111;margin:0 0 4px;line-height:1.5}',
    '.incv-cap b{color:#dc2626}',
    '.incv-h td,.incv-h th{background:'+INCV_C.head+';font-weight:700}',
    '.incv-g th{background:'+INCV_C.green+';font-weight:700}',
    '.incv-t td.c{background:'+INCV_C.cell+';padding:0;min-width:66px}',
    '.incv-t td.d{padding:0;min-width:48px}',
    '.incv-t td.d button{all:unset;box-sizing:border-box;display:block;width:100%;line-height:25px;cursor:pointer;color:#111}',
    '.incv-t td.d button:focus-visible{outline:2px solid #1d4ed8;outline-offset:-2px}',
    '.incv-t .n{position:relative}',
    '.incv-t .n:after{content:"";position:absolute;top:0;right:0;border-top:7px solid #111;border-left:7px solid transparent}',
    '.incv-t input{all:unset;box-sizing:border-box;width:100%;min-width:62px;height:25px;text-align:center;color:#111;cursor:text}',
    '.incv-t input:focus{outline:2px solid #1d4ed8;outline-offset:-2px;background:#fff}',
    '.incv-t input.m{color:#1d4ed8;font-weight:700}',
    '.incv-t tr.sum td{background:'+INCV_C.total+';font-weight:700}',
    '.incv-tot{margin:12px auto 0;width:max-content;background:'+INCV_C.head+';color:#111;font-weight:700;padding:3px 22px;border-bottom:3px double #111}',
    '.incv-pay{margin-top:26px}',
    '.incv-pay td,.incv-pay th{background:'+INCV_C.blue+';font-weight:700;padding:0 14px}',
    '.incv-pay th{color:#dc2626}.incv-pay td.r{text-align:right;min-width:90px}',
    '.incv-pay td.a{background:transparent;border:0;padding:3px 0 3px 10px}',
    '.incv-dlg.incv-rep{width:min(480px,94vw);box-sizing:border-box;max-height:92vh;overflow:auto}',
    '.incv-cal{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;text-align:center}',
    '.incv-cal span{font-size:12px;color:#64748b}.incv-cal .su{color:#dc2626}',
    '.incv-cal button{height:36px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#0f172a;font:inherit;cursor:pointer;padding:0}',
    '.incv-cal button.su{color:#dc2626}',
    '.incv-cal button[aria-pressed=true]{background:#1d4ed8;border-color:#1d4ed8;color:#fff;font-weight:700}',
    '.incv-cal button:focus-visible{outline:2px solid #1d4ed8;outline-offset:2px}',
    '.incv-rep textarea{box-sizing:border-box;width:100%;min-height:290px;font:inherit;line-height:1.55;resize:vertical}',
    '.incv-dlg{border:0;border-radius:14px;padding:20px;width:min(380px,92vw);color:#0f172a;background:#fff}',
    '.incv-dlg::backdrop{background:rgba(15,23,42,.45)}',
    '.incv-dlg label{display:block;margin:12px 0 4px;font-weight:600}',
    '.incv-dlg select,.incv-dlg input[type=text]{width:100%}'
  ].join('');
  document.head.appendChild(s);
}

function initIncentive(){
  if(incv.mounted) return;
  incv.mounted=true; incvCss();
  incv.month=new Date(Date.now()+7*3600000).toISOString().slice(0,7);
  $('tab-incentive').innerHTML=
    '<h2 style="margin:0 0 6px">เบี้ยขยันชิปปิ้ง</h2>'+
    '<p class="muted" id="incv-help" style="margin:0 0 12px"></p>'+
    '<div class="toolbar" style="margin-bottom:14px">'+
      '<label class="muted" style="display:flex;align-items:center;gap:8px;font-weight:600">เดือน <input type="month" id="incv-month" value="'+incv.month+'"></label>'+
      '<button id="incv-reload" class="btn btn-ghost btn-sm">🔄 โหลดใหม่</button>'+
      '<button id="incv-img" class="btn btn-primary btn-sm">🖼️ สร้างรูปสรุป</button>'+
      '<button id="incv-repbtn" class="btn btn-primary btn-sm">📝 รายงานรายคน / OT</button>'+
      '<span id="incv-msg" class="muted" role="status"></span></div>'+
    '<div id="incv-warn"></div><div id="incv-body"></div>'+
    '<dialog id="incv-dlg" class="incv-dlg"></dialog><dialog id="incv-rep" class="incv-dlg incv-rep" aria-labelledby="incv-rep-h"></dialog>';
  $('incv-month').addEventListener('change', function(){ if(this.value){ incv.month=this.value; incvLoad(); } });
  $('incv-reload').addEventListener('click', incvLoad);
  $('incv-img').addEventListener('click', incvImage);
  $('incv-repbtn').addEventListener('click', function(){ if(incv.data) incvReport(incv.data.shippers[0].username); });
  $('incv-body').addEventListener('change', incvChange);
  $('incv-body').addEventListener('keydown', incvKey);
  $('incv-body').addEventListener('focusin', function(e){ if(e.target.tagName==='INPUT') e.target.select(); });
  $('incv-body').addEventListener('click', function(e){ var b=e.target.closest('button[data-day]'); if(b) return incvDayDialog(Number(b.getAttribute('data-day')));
    b=e.target.closest('button[data-rep]'); if(b) incvReport(b.getAttribute('data-rep')); });
  incvLoad();
}

function incvLoad(){
  var seq=++incv.seq;
  incv.data=null; $('incv-warn').innerHTML=''; $('incv-msg').textContent=''; $('incv-img').disabled=$('incv-repbtn').disabled=true;
  $('incv-body').innerHTML='<span class="spinner"></span> กำลังนับจากระบบ…';
  api({ action:'incentiveLoad', token:state.token, month:incv.month }).then(function(r){
    if(seq!==incv.seq || !guard(r)) return;
    if(!r.ok){ $('incv-body').innerHTML='<div class="err">โหลดไม่สำเร็จ ('+esc(r.error)+')</div>'; return; }
    incv.data=r; $('incv-img').disabled=$('incv-repbtn').disabled=false; incvRender();
  }).catch(function(e){ console.error(e); if(seq===incv.seq) $('incv-body').innerHTML='<div class="err">เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ — กดโหลดใหม่</div>'; });
}

function incvRender(){
  var D=incv.data;
  $('incv-help').innerHTML='ฟรีโซน / ผ่านแดน นับตู้ให้จาก<b>'+(D.source==='plan'?'แพลนงาน':'ชีตงานขนส่ง')+'</b> • เกษตร-ป่าไม้ และ Should be / ยกเลิกใบขน กรอกเอง • '+
    'พิมพ์ทับช่องไหนก็ได้ บันทึกทันที (<b style="color:#1d4ed8">ตัวสีน้ำเงิน</b> = กรอกเอง ล้างช่อง = กลับไปใช้ค่าระบบ) • คลิกเลขวันที่เพื่อทาสีวันหยุดหรือใส่หมายเหตุ';
  $('incv-warn').innerHTML=D.skipped.length ? '<div class="err" style="margin-bottom:12px">ยังไม่ได้นับ: '+D.skipped.map(function(x){
    return esc(x.name||'ยังไม่กำหนดชิปปิ้ง')+' '+x.count+' ตู้'; }).join(' · ')+'</div>' : '';
  $('incv-body').innerHTML='<div class="incv-grid">'+D.tables.map(incvTableHtml).join('')+'</div>'+
    '<table class="incv-t incv-pay"><thead><tr><th>ชิปปิ้ง</th><th>รวมเบี้ยขยัน</th><th>OT</th><th>รวมทั้งหมด</th></tr></thead><tbody>'+
    D.shippers.map(function(s){ return '<tr><td>'+esc(s.name)+'</td><td class="r" data-pay="'+esc(s.username)+'"></td><td class="r" data-ot="'+esc(s.username)+'"></td><td class="r" data-net="'+esc(s.username)+'"></td>'+
      '<td class="a"><button type="button" class="btn btn-primary btn-sm" data-rep="'+esc(s.username)+'" aria-label="รายงาน '+esc(s.name)+'">📝 รายงาน / ใส่ OT</button></td></tr>'; }).join('')+
    '<tr><td>รวมทั้งหมด</td><td class="r" id="incv-payall"></td><td class="r" id="incv-otall"></td><td class="r" id="incv-netall"></td></tr></tbody></table>';
  incvPaint();
}

function incvTableHtml(t){
  var D=incv.data, T=INCV_T[t.key], h='', n=D.shippers.length;
  function head(f, name){ var v=incvHead(t.key, f); return '<td class="c" style="background:transparent"><input inputmode="numeric" data-head="'+f+'" data-t="'+t.key+'" value="'+(v==null?'':v)+'" aria-label="'+esc(T.title+' '+name)+'"></td>'; }
  h+='<div class="incv-box"><p class="incv-cap">'+esc(T.title)+'<br>'+esc(incvMonthTitle())+'<br><b>'+t.rate+'/'+T.unit+'</b></p>';
  h+='<table class="incv-t incv-h" style="width:100%;margin-bottom:12px"><tr><th></th><th>KOLA</th><th>อื่นๆ</th><th>รวม</th></tr>'+
     '<tr><th>'+T.count+'</th>'+head('kola','KOLA')+head('other','อื่นๆ')+'<td data-headsum="'+t.key+'"></td></tr></table>';
  h+='<table class="incv-t"><thead class="incv-g"><tr><th>วันที่</th>'+D.shippers.map(function(s){ return '<th>'+esc(s.name)+'</th>'; }).join('')+'</tr></thead><tbody>';
  for(var d=1; d<=D.days; d++){
    var m=incvDay(t.key, d);
    h+='<tr><td class="d'+(m.note?' n':'')+'" style="background:'+(m.color||INCV_C.cell)+'"><button type="button" data-day="'+d+'" title="'+esc(m.note||'คลิกเพื่อทาสี / ใส่หมายเหตุ')+'">'+d+'</button></td>';
    D.shippers.forEach(function(s){
      h+='<td class="c"'+(m.closed?' style="background:'+INCV_C.red+'"':'')+'><input inputmode="numeric" data-t="'+t.key+'" data-d="'+d+'" data-u="'+esc(s.username)+'" aria-label="'+esc(T.title+' วันที่ '+d+' '+s.name)+'"></td>';
    });
    h+='</tr>';
  }
  h+='<tr class="sum"><td style="background:transparent;border:0"></td>'+D.shippers.map(function(s){ return '<td data-sum="'+t.key+'|'+esc(s.username)+'"></td>'; }).join('')+'</tr></tbody></table>';
  return h+'<div class="incv-tot">รวม &nbsp;&nbsp; <span data-total="'+t.key+'"></span></div></div>';
}

/** เติมตัวเลขทุกช่อง + ยอดรวม (ไม่สร้างช่องใหม่ โฟกัสจึงไม่หลุดตอนกรอกต่อเนื่อง) */
function incvPaint(){
  var root=$('incv-body');
  function each(sel, fn){ Array.prototype.forEach.call(root.querySelectorAll(sel), fn); }
  each('input[data-d]', function(i){
    var t=i.getAttribute('data-t'), d=i.getAttribute('data-d'), u=i.getAttribute('data-u'), m=incvManual(t,d,u), a=incvAuto(t,d,u);
    if(document.activeElement!==i) i.value = m!=null ? m : (a||'');
    i.classList.toggle('m', m!=null);
    i.title = m!=null && (t==='free'||t==='transit') ? 'กรอกเอง — ระบบนับได้ '+(a||0) : '';
  });
  each('[data-sum]', function(x){ var p=x.getAttribute('data-sum').split('|'); x.textContent=incvSum(p[0], p[1]); });
  each('[data-total]', function(x){ x.textContent=incvTableSum(x.getAttribute('data-total')); });
  each('[data-headsum]', function(x){ var t=x.getAttribute('data-headsum'); x.textContent=(incvHead(t,'kola')||0)+(incvHead(t,'other')||0); });
  each('[data-pay]', function(x){ x.textContent=incvMoney(incvPay(x.getAttribute('data-pay'))); });
  each('[data-ot]', function(x){ x.textContent=incvMoney(incvOtPay(x.getAttribute('data-ot'))); });
  each('[data-net]', function(x){ var u=x.getAttribute('data-net'); x.textContent=incvMoney(incvPay(u)+incvOtPay(u)); });
  var pay=0, otp=0;
  incv.data.shippers.forEach(function(s){ pay+=incvPay(s.username); otp+=incvOtPay(s.username); });
  $('incv-payall').textContent=incvMoney(pay); $('incv-otall').textContent=incvMoney(otp); $('incv-netall').textContent=incvMoney(pay+otp);
}

/** บันทึก 1 ช่อง — ไม่สำเร็จคืนค่าเดิมให้เห็น ไม่ปล่อยให้เข้าใจว่าบันทึกแล้ว */
function incvSave(patch, undo){
  var data=incv.data;
  patch.action='incentiveSave'; patch.token=state.token; patch.month=incv.month;
  $('incv-msg').textContent='กำลังบันทึก…';
  function fail(msg){ undo(); if(incv.data===data) incvRender(); $('incv-msg').textContent=''; toast(msg, 5000); }
  // ส่งทีละคำสั่งตามลำดับที่กด — กดเปิด/ปิดช่องเดิมเร็ว ๆ ค่าสุดท้ายต้องเป็นค่าที่เห็นบนจอ
  var send=function(){ return api(patch); };
  incv.q=(incv.q||Promise.resolve()).then(send, send);
  incv.q.then(function(r){
    if(!r.ok){ fail('บันทึกไม่สำเร็จ — คืนค่าเดิมแล้ว ('+r.error+')'); guard(r); return; }
    if(incv.data===data) $('incv-msg').textContent='บันทึกแล้ว ✓';
  }).catch(function(){ fail('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ — ยังไม่ได้บันทึก คืนค่าเดิมแล้ว'); });
}

function incvChange(e){
  var i=e.target; if(i.tagName!=='INPUT' || !incv.data) return;
  var raw=i.value.trim(), t=i.getAttribute('data-t'), f=i.getAttribute('data-head');
  if(raw!=='' && !/^\d{1,4}$/.test(raw)){ toast('ใส่ได้เฉพาะจำนวนเต็ม 0–9999'); i.value=''; i.blur(); incvRender(); return; }
  var rec=f ? incv.data.manual.heads : incv.data.manual.cells, d=i.getAttribute('data-d'), u=i.getAttribute('data-u');
  var key=f ? t+'|'+f : t+'|'+d+'|'+u, old=rec[key], v=raw==='' ? null : Number(raw);
  if(!f && v!==null && v===(incvAuto(t,d,u)||0)) v=null;   // เท่ากับที่ระบบนับ = ไม่ต้องทับ (แพลนเปลี่ยนแล้วยอดยังตาม)
  if((old==null?null:old)===v){ incvPaint(); return; }
  if(v===null) delete rec[key]; else rec[key]=v;
  incvPaint();
  if(!f && v===null) i.value=incvAuto(t,d,u)||'';
  incvSave(f ? { kind:'head', table:t, field:f, value:v } : { kind:'cell', table:t, day:Number(d), username:u, value:v },
    function(){ if(old==null) delete rec[key]; else rec[key]=old; });
}

/** Enter / ลูกศรขึ้น-ลง = เลื่อนไปวันถัดไป / ก่อนหน้าในคอลัมน์เดียวกัน */
function incvKey(e){
  var i=e.target, step=(e.key==='Enter'||e.key==='ArrowDown') ? 1 : (e.key==='ArrowUp' ? -1 : 0);
  if(!step || i.tagName!=='INPUT') return;
  e.preventDefault();
  var next=i.hasAttribute('data-d') && Array.prototype.filter.call($('incv-body').querySelectorAll('input[data-d="'+(Number(i.getAttribute('data-d'))+step)+'"]'), function(x){
    return x.getAttribute('data-t')===i.getAttribute('data-t') && x.getAttribute('data-u')===i.getAttribute('data-u'); })[0];
  if(next) next.focus(); else i.blur();
}

function incvDayDialog(day){
  var m=incv.data.manual.days[day]||{}, dlg=$('incv-dlg');
  dlg.innerHTML='<form method="dialog"><h3 style="margin:0">วันที่ '+day+' '+esc(incvMonthTitle().replace('เดือน ',''))+'</h3>'+
    '<label for="incv-dc">สีของวันที่</label><select id="incv-dc"><option value="">อัตโนมัติ (วันอาทิตย์ = แดง)</option><option value="red">แดง — วันหยุด</option><option value="orange">ส้ม (แสดงเฉพาะตารางฟรีโซน)</option><option value="none">ไม่มีสี</option></select>'+
    '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="incv-dx"> ปิดงาน — ทาแดงทั้งแถวในตารางฟรีโซน</label>'+
    '<label for="incv-dn">หมายเหตุ</label><input type="text" id="incv-dn" maxlength="200">'+
    '<div class="toolbar" style="margin-top:16px"><span class="grow"></span><button class="btn btn-ghost btn-sm" value="cancel" formnovalidate>ยกเลิก</button><button class="btn btn-primary btn-sm" value="ok">บันทึก</button></div></form>';
  $('incv-dc').value=m.color||''; $('incv-dx').checked=!!m.closed; $('incv-dn').value=m.note||'';
  dlg.returnValue='';
  dlg.onclose=function(){
    if(dlg.returnValue!=='ok' || !incv.data) return;
    var days=incv.data.manual.days, old=days[day], v={};
    if($('incv-dc').value) v.color=$('incv-dc').value;
    if($('incv-dx').checked) v.closed=true;
    if($('incv-dn').value.trim()) v.note=$('incv-dn').value.trim();
    if(Object.keys(v).length) days[day]=v; else delete days[day];
    incvRender();
    incvSave({ kind:'day', day:day, color:v.color||'', closed:!!v.closed, note:v.note||'' }, function(){ if(old) days[day]=old; else delete days[day]; });
  };
  dlg.showModal();
}

// ---------------- รายงานรายคน (ข้อความ) + OT ----------------
/** วันที่มี OT ของคนนี้ เรียงน้อยไปมาก */
function incvOtDays(u){
  var out=[], ot=incv.data.manual.ot||{};
  for(var d=1; d<=incv.data.days; d++) if(ot[d+'|'+u]) out.push(d);
  return out;
}
function incvOtPay(u){ return incvOtDays(u).length*incv.data.otRate; }

/** ข้อความรายงาน — แสดงเฉพาะรายการที่มียอด */
function incvReportText(u){
  var D=incv.data, s=D.shippers.filter(function(x){ return x.username===u; })[0], days=incvOtDays(u);
  var L=['สรุปเบี้ยขยัน '+s.name, incvMonthTitle(), ''];
  D.tables.forEach(function(t){
    var n=incvSum(t.key, u), T=INCV_T[t.key];
    if(n) L.push('• '+T.title.replace(/^รายการ\s*/, '')+' '+n.toLocaleString('en-US')+' '+T.unit+' × '+t.rate+' = '+incvBaht(n*t.rate)+' บาท');
  });
  if(!incvPay(u)) L.push('• ไม่มียอดเบี้ยขยัน');
  if(days.length){
    L.push('รวมเบี้ยขยัน '+incvBaht(incvPay(u))+' บาท', '');
    L.push('• OT '+days.length+' วัน × '+D.otRate+' = '+incvBaht(incvOtPay(u))+' บาท', '   (วันที่ '+days.join(', ')+')');
  }
  L.push('', 'รวมทั้งหมด '+incvBaht(incvPay(u)+incvOtPay(u))+' บาท');
  return L.join('\n');
}

function incvReport(u){
  var data=incv.data, dlg=$('incv-rep'), p=incv.month.split('-');
  var first=new Date(Date.UTC(+p[0], +p[1]-1, 1)).getUTCDay();
  var cal=['อา','จ','อ','พ','พฤ','ศ','ส'].map(function(n, i){ return '<span'+(i?'':' class="su"')+'>'+n+'</span>'; }).join('');
  for(var d=1; d<=data.days; d++) cal+='<button type="button" data-otd="'+d+'"'+((first+d-1)%7?'':' class="su"')+(d===1?' style="grid-column:'+(first+1)+'"':'')+' aria-label="OT วันที่ '+d+'">'+d+'</button>';
  dlg.innerHTML='<h3 id="incv-rep-h" style="margin:0">รายงานรายคน <span class="muted" style="font-weight:400;font-size:14px">'+esc(incvMonthTitle())+'</span></h3>'+
    '<select id="incv-rep-who" aria-label="เลือกชิปปิ้ง" style="margin-top:10px;font-weight:700">'+data.shippers.map(function(x){ return '<option value="'+esc(x.username)+'"'+(x.username===u?' selected':'')+'>'+esc(x.name)+'</option>'; }).join('')+'</select>'+
    '<div style="margin:14px 0 6px"><b>1. กดเลือกวันที่มี OT</b> <span class="muted">(วันละ '+data.otRate+' บาท · บันทึกทันที)</span></div>'+
    '<div class="incv-cal">'+cal+'</div><div id="incv-rep-ot" role="status" style="margin-top:6px;font-weight:600"></div>'+
    '<label for="incv-rep-t">2. ข้อความรายงาน <span class="muted" style="font-weight:400">(แก้ก่อนคัดลอกได้ · เปลี่ยนวัน OT = สร้างข้อความใหม่)</span></label><textarea id="incv-rep-t"></textarea>'+
    '<div style="margin-top:14px;display:flex;gap:10px;justify-content:flex-end"><button type="button" class="btn btn-ghost btn-sm" data-x="close">ปิด</button>'+
    '<button type="button" class="btn btn-primary btn-sm" data-x="copy">📋 คัดลอกข้อความ</button></div>';
  function paint(){
    if(incv.data!==data) return;
    var ot=data.manual.ot, days=incvOtDays(u);
    Array.prototype.forEach.call(dlg.querySelectorAll('[data-otd]'), function(b){ b.setAttribute('aria-pressed', ot[b.getAttribute('data-otd')+'|'+u] ? 'true' : 'false'); });
    $('incv-rep-ot').textContent='OT '+days.length+' วัน = '+incvBaht(incvOtPay(u))+' บาท';
    $('incv-rep-t').value=incvReportText(u);
    incvPaint();
  }
  dlg.onclick=function(e){
    var b=e.target.closest('button'); if(!b) return;
    if(b.getAttribute('data-x')==='close') return dlg.close();
    if(b.getAttribute('data-x')==='copy'){
      var ta=$('incv-rep-t');
      return (navigator.clipboard ? navigator.clipboard.writeText(ta.value) : Promise.reject()).then(function(){ b.textContent='✓ คัดลอกแล้ว'; setTimeout(function(){ b.textContent='📋 คัดลอกข้อความ'; }, 1800); },
        function(){ ta.focus(); ta.select(); b.textContent='กด Ctrl/⌘+C เพื่อคัดลอก'; });
    }
    var day=Number(b.getAttribute('data-otd')), key=day+'|'+u, ot=data.manual.ot, on=!ot[key];
    function set(v){ if(v) ot[key]=1; else delete ot[key]; }
    set(on); paint();
    incvSave({ kind:'ot', day:day, username:u, on:on }, function(){
      set(!on);
      if(dlg.open && incv.data===data && $('incv-rep-who').value===u){ paint(); $('incv-rep-ot').textContent='⚠️ บันทึก OT วันที่ '+day+' ไม่สำเร็จ — คืนค่าเดิมแล้ว ลองกดใหม่'; }
    });
  };
  $('incv-rep-who').onchange=function(){ incvReport(this.value); };
  paint(); if(!dlg.open) dlg.showModal();
}

// ---------------- รูปสรุป (หน้าตาตามชีต) ----------------
function incvImage(){
  if(!incv.data) return;
  if(document.activeElement) document.activeElement.blur();
  otLoadFonts().then(function(){ TableImage.show(incvDraw(), 'เบี้ยขยันชิปปิ้ง-'+incv.month+'.png'); })
    .catch(function(){ toast('สร้างรูปไม่สำเร็จ'); });
}

function incvDraw(){
  var D=incv.data, S=2, PAD=24, GAP=36, DW=54, CW=86, RH=25, n=D.shippers.length, TW=DW+CW*n;
  var W=PAD*2+TW*4+GAP*3, yHead=PAD+78, yGrid=yHead+RH*2+14, yEnd=yGrid+RH*(D.days+2), yPay=yEnd+RH+42, H=yPay+RH*(n+2)+PAD;
  var cv=document.createElement('canvas'); cv.width=W*S; cv.height=H*S;
  var g=cv.getContext('2d'); g.scale(S,S); g.fillStyle='#fff'; g.fillRect(0,0,W,H); g.textBaseline='middle';
  function text(t, x, y, o){ o=o||{}; g.font=(o.b?'700 ':'400 ')+(o.s||15)+'px Sarabun, "Noto Sans Thai", Tahoma, sans-serif'; g.fillStyle=o.c||'#111'; g.textAlign=o.a||'center'; g.fillText(String(t), x, y, o.max); }
  function box(x, y, w, bg, t, o){
    g.fillStyle=bg; g.fillRect(x,y,w,RH); g.strokeStyle=INCV_C.line; g.lineWidth=1; g.strokeRect(x+.5,y+.5,w,RH);
    if(t!=='' && t!=null){ o=o||{}; o.max=w-8; text(t, o.a==='right' ? x+w-8 : x+w/2, y+RH/2+1, o); }
  }
  D.tables.forEach(function(t, ti){
    var T=INCV_T[t.key], x=PAD+ti*(TW+GAP), mid=x+TW/2, y=yGrid, w3=(TW-120)/3;
    text(T.title, mid, PAD+10, { b:1, s:17 }); text(incvMonthTitle(), mid, PAD+34, { b:1, s:16 }); text(t.rate+'/'+T.unit, mid, PAD+58, { b:1, c:'#ff0000' });
    ['','KOLA','อื่นๆ','รวม'].forEach(function(h, i){ box(i?x+120+w3*(i-1):x, yHead, i?w3:120, INCV_C.head, h, { b:1 }); });
    var k=incvHead(t.key,'kola'), o=incvHead(t.key,'other');
    [T.count, k==null?'':k, o==null?'':o, (k||0)+(o||0)].forEach(function(h, i){ box(i?x+120+w3*(i-1):x, yHead+RH, i?w3:120, INCV_C.head, h, { b:1 }); });
    box(x, y, DW, INCV_C.green, 'วันที่', { b:1 });
    D.shippers.forEach(function(s, i){ box(x+DW+CW*i, y, CW, INCV_C.green, s.name, { b:1, s:14 }); });
    for(var d=1; d<=D.days; d++){
      y+=RH; var m=incvDay(t.key, d);
      box(x, y, DW, m.color||INCV_C.cell, d);
      if(m.note){ g.fillStyle='#111'; g.beginPath(); g.moveTo(x+DW-7,y); g.lineTo(x+DW,y); g.lineTo(x+DW,y+7); g.fill(); }
      D.shippers.forEach(function(s, i){ box(x+DW+CW*i, y, CW, m.closed?INCV_C.red:INCV_C.cell, incvVal(t.key, d, s.username)||''); });
    }
    y+=RH;
    D.shippers.forEach(function(s, i){ box(x+DW+CW*i, y, CW, INCV_C.total, incvSum(t.key, s.username), { b:1 }); });
    y+=RH+16;
    g.fillStyle=INCV_C.head; g.fillRect(mid-70, y, 140, RH); text('รวม', mid-32, y+RH/2+1, { b:1 }); text(incvTableSum(t.key), mid+32, y+RH/2+1, { b:1 });
    g.fillStyle='#111'; g.fillRect(mid-70, y+RH, 140, 1.5); g.fillRect(mid-70, y+RH+3, 140, 1.5);
  });
  // ชิปปิ้ง · เบี้ยขยัน · OT · รวม (เหมือนตารางรวมบนหน้าจอ)
  var cols=[145,125,135,135], px=(W-540)/2, y=yPay, pay=0, otp=0;
  function payRow(cells, o){ var x=px; cells.forEach(function(c, i){ box(x, y, cols[i], INCV_C.blue, c, { b:1, c:o&&o.c, a:i&&!(o&&o.c)?'right':'center' }); x+=cols[i]; }); y+=RH; }
  payRow(['ชิปปิ้ง','รวมเบี้ยขยัน','OT ('+D.otRate+'/วัน)','รวมทั้งหมด'], { c:'#ff0000' });
  D.shippers.forEach(function(s){ var p=incvPay(s.username), o=incvOtPay(s.username); pay+=p; otp+=o; payRow([s.name, incvMoney(p), incvMoney(o), incvMoney(p+o)]); });
  payRow(['รวมทั้งหมด', incvMoney(pay), incvMoney(otp), incvMoney(pay+otp)]);
  return cv;
}
