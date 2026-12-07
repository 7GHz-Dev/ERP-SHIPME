/**
 * เมนู "🔎 ตรวจข้อมูลกับชีต" (admin เท่านั้น) — ผู้ใช้กำหนด 7 ธ.ค. 69
 * เทียบทุก BL ในตารางขนส่งของระบบกับชีต Transport Request (แท็บ MSFZ + TRANSIT) ว่าช่องไหนไม่ตรงกัน — ดูอย่างเดียว ไม่แก้ทั้งสองฝั่ง
 * เซิร์ฟเวอร์: src/lib/sheet-check.ts (sheetCheck) · ตัวเทียบ: src/lib/sheet-check-rules.ts • ใช้ $, api, state, esc, toast จาก admin.html
 */
var sheetCheck = { mounted:false, loading:false, data:null, error:'', status:'issues', field:'', q:'', from:'' };

var SC_FIELD = { bl:'เลข BL', transportDate:'วันลาก (TRANSPORT)', eta:'ETA', customer:'ชิปเปอร์', quantity:'จำนวนตู้ (CON)', containers:'เลขตู้',
  vessel:'สายเรือ (SHIPLINE)', vesselName:'เรือ (VESSEL)', port:'ท่า (PORT)', count:'จำนวนตู้ไม่เท่าจำนวนเลขตู้' };
var SC_FIELD_ORDER = ['containers','count','quantity','transportDate','bl','port','vesselName','vessel','customer','eta'];
var SC_STATUS = { diff:['ไม่ตรง','rejected'], missing:['ไม่พบในชีต','pending'], unread:['อ่านชีตไม่ได้','pending'], match:['ตรงกัน','approved'] };
var SC_TAB_ERROR = { unreadable:'เปิดอ่านไม่ได้ — ชีตต้องตั้งสิทธิ์ "ทุกคนที่มีลิงก์ดูได้"', no_header:'หาหัวตาราง (BILL OF LADING) ไม่เจอ', unreachable:'เชื่อมต่อ Google ไม่ได้ — ลองใหม่' };

function scDate(v){ var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(v||''); return m ? Number(m[3])+'/'+Number(m[2])+'/'+m[1] : (v||''); }
function scText(field, v){ return (field==='transportDate' || field==='eta') ? scDate(v) : String(v==null?'':v); }
/**
 * ค่าของฝั่งหนึ่ง — ส่วนที่ต่างจากอีกฝั่ง (ตัดหัวท้ายที่เหมือนกันออก) ขึ้นแถบเหลือง
 * ฟอนต์ความกว้างคงที่ เพราะที่ผิดบ่อยคือ O กับ 0 ในเลขเที่ยวเรือ ซึ่งฟอนต์ปกติดูไม่ออก
 */
function scVal(field, v, other){
  var s=scText(field, v), o=scText(field, other);
  if(s==='') return '<span class="muted">(ว่าง)</span>';
  var a=0, max=Math.min(s.length, o.length);
  while(a<max && s.charAt(a)===o.charAt(a)) a++;
  var z=0;
  while(z<max-a && s.charAt(s.length-1-z)===o.charAt(o.length-1-z)) z++;
  var mid=s.slice(a, s.length-z);
  // ต่างทั้งค่า (หรืออีกฝั่งว่าง) ไม่ต้องขึ้นแถบ — แถบมีไว้ชี้จุดต่างในค่าที่เกือบเหมือนกัน
  var body = (a+z===0 || !mid) ? esc(s) : esc(s.slice(0,a))+'<mark style="background:#fde047;border-radius:3px;padding:0 1px">'+esc(mid)+'</mark>'+esc(s.slice(s.length-z));
  return '<b style="font-family:ui-monospace,Consolas,Menlo,monospace;font-size:12.5px">'+body+'</b>';
}
function scWhen(iso){
  var d=new Date(iso); if(isNaN(d.getTime())) return '';
  return d.toLocaleString('th-TH-u-ca-gregory', { day:'numeric', month:'numeric', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'Asia/Bangkok' });
}
function scSheetUrl(gid, row){
  var d=sheetCheck.data;
  return 'https://docs.google.com/spreadsheets/d/'+encodeURIComponent(d.sheetId)+'/edit#gid='+encodeURIComponent(gid)+(row?'&range=A'+row:'');
}
/** วันนี้ (เวลาไทย) ถอยหลัง n วัน → yyyy-MM-dd */
function scDaysAgo(n){
  var t=new Date(Date.now()+7*3600000-n*86400000);
  return t.toISOString().slice(0,10);
}

function initSheetCheck(){
  if(sheetCheck.mounted) return;
  sheetCheck.mounted=true;
  sheetCheck.from=scDaysAgo(30);
  $('tab-sheetcheck').innerHTML =
      '<div class="card" style="margin-bottom:14px">'
    + '<div class="toolbar"><b style="font-size:16px">🔎 ตรวจข้อมูลกับชีต Transport Request</b><span class="grow"></span>'
    + '<label style="display:flex;align-items:center;gap:6px">วันลากตั้งแต่ <input id="sc-from" type="date" value="'+sheetCheck.from+'"></label>'
    + '<button id="sc-all" class="btn btn-ghost btn-sm">ทุกวัน</button>'
    + '<button id="sc-run" class="btn btn-primary btn-sm">↻ ตรวจใหม่</button></div>'
    + '<p class="muted" style="margin:6px 0 0">เทียบทุก BL ในตารางขนส่งของระบบกับชีต ราย BL: วันลาก · ETA · ชิปเปอร์ · จำนวนตู้ · เลขตู้ · สายเรือ · เรือ · ท่า '
    + '— อ่านชีตสดทุกครั้งที่กดตรวจ หน้านี้ดูอย่างเดียว ไม่แก้ข้อมูลทั้งในระบบและในชีต</p>'
    + '<div id="sc-meta" class="muted" style="margin-top:6px"></div></div>'
    + '<div id="sc-body"></div>';
  $('sc-run').addEventListener('click', function(){ sheetCheck.from=$('sc-from').value||''; sheetCheckLoad(); });
  $('sc-all').addEventListener('click', function(){ $('sc-from').value=''; sheetCheck.from=''; sheetCheckLoad(); });
  $('sc-from').addEventListener('change', function(){ sheetCheck.from=$('sc-from').value||''; sheetCheckLoad(); });
  sheetCheckLoad();
}

function sheetCheckLoad(){
  if(sheetCheck.loading) return;
  sheetCheck.loading=true; sheetCheck.error='';
  $('sc-run').disabled=true; $('sc-run').textContent='กำลังอ่านชีต…';
  if(!sheetCheck.data) $('sc-body').innerHTML='<div class="card muted">กำลังอ่านชีตและเทียบข้อมูล…</div>';
  var done=function(){ sheetCheck.loading=false; $('sc-run').disabled=false; $('sc-run').textContent='↻ ตรวจใหม่'; };
  api({ action:'sheetCheck', token:state.token, from:sheetCheck.from }).then(function(res){
    done();
    if(!res || !res.ok){ sheetCheck.error=(res && res.error)||'failed'; sheetCheck.data=null; sheetCheckRender(); return; }
    sheetCheck.data=res;
    // ช่องที่กรองอยู่ไม่มีแล้วในผลรอบนี้ = เลิกกรอง
    if(sheetCheck.field && !(res.fields||{})[sheetCheck.field]) sheetCheck.field='';
    sheetCheckRender();
  }).catch(function(){ done(); sheetCheck.error='network'; sheetCheck.data=null; sheetCheckRender(); });
}

function scMatches(it){
  var s=sheetCheck.status;
  if(s==='issues' && it.status==='match') return false;
  if(s!=='issues' && s!=='all' && it.status!==s) return false;
  if(sheetCheck.field && !it.diffs.some(function(d){ return d.field===sheetCheck.field; })) return false;
  var q=sheetCheck.q.trim().toUpperCase();
  if(q && (it.bl+' '+it.customer).toUpperCase().indexOf(q)<0) return false;
  return true;
}

function scDiffHtml(it){
  if(it.status==='missing') return '<span class="muted">ไม่พบเลข BL นี้ในแท็บ '+esc(it.source==='MAESOT FREEZONE'?'MSFZ':it.source)+' ของชีต</span>';
  if(it.status==='unread') return '<span class="muted">อ่านแท็บของไฟล์งานนี้ไม่ได้ จึงยังไม่ได้เทียบ</span>';
  if(!it.diffs.length) return '<span class="muted">ตรงกันทุกช่อง</span>';
  return it.diffs.map(function(d){
    return '<div style="margin:2px 0"><span class="pill" style="background:#e0e7ff;color:#3730a3">'+esc(SC_FIELD[d.field]||d.field)+'</span> '
      + 'ระบบ '+scVal(d.field,d.erp,d.sheet)+' <span class="muted">·</span> ชีต '+scVal(d.field,d.sheet,d.erp)
      + (d.detail?'<div class="sub" style="color:#991b1b">'+esc(d.detail)+'</div>':'')+'</div>';
  }).join('');
}

function sheetCheckRender(){
  var box=$('sc-body'), d=sheetCheck.data;
  if(!d){
    $('sc-meta').textContent='';
    box.innerHTML='<div class="card" style="border-left:5px solid #dc2626">ตรวจไม่สำเร็จ'
      + (sheetCheck.error==='forbidden'?' — หน้านี้ใช้ได้เฉพาะผู้ดูแล (admin)'
        :sheetCheck.error==='sheet_not_configured'?' — ยังไม่ได้ตั้งค่า TRANSPORT_REQUEST_SHEET_ID (ID ของชีต Transport Request) บนเซิร์ฟเวอร์'
        :sheetCheck.error==='network'?' — เชื่อมต่อไม่ได้ ลองกด "ตรวจใหม่"':' ('+esc(sheetCheck.error)+')')+'</div>';
    return;
  }
  $('sc-meta').innerHTML='ตรวจเมื่อ '+esc(scWhen(d.checkedAt))+' · '+d.tabs.map(function(t){
    var name=t.source==='MAESOT FREEZONE'?'MSFZ':t.source;
    return '<a href="'+scSheetUrl(t.gid)+'" target="_blank" rel="noopener">แท็บ '+esc(name)+'</a> '
      + (t.error?'<b style="color:#991b1b">'+esc(SC_TAB_ERROR[t.error]||t.error)+'</b>':t.rows.toLocaleString()+' BL');
  }).join(' · ');

  var s=d.summary, issues=s.diff+s.missing+s.unread;
  var stat=function(key, n, label, color){
    var on=sheetCheck.status===key;
    return '<button class="stat sc-stat" data-status="'+key+'" style="cursor:pointer;text-align:left;font:inherit;'+(on?'outline:3px solid var(--blue);':'')+'">'
      + '<div class="n" style="color:'+color+'">'+n.toLocaleString()+'</div><div class="l">'+label+'</div></button>';
  };
  var stats='<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:14px">'
    + stat('issues', issues, 'ต้องดู (ไม่ตรง + ไม่พบ)', issues?'#dc2626':'#16a34a')
    + stat('diff', s.diff, 'มีช่องไม่ตรง', '#dc2626')
    + stat('missing', s.missing, 'ไม่พบในชีต', '#b45309')
    + (s.unread?stat('unread', s.unread, 'อ่านชีตไม่ได้', '#b45309'):'')
    + stat('match', s.match, 'ตรงกันทุกช่อง', '#16a34a')
    + stat('all', s.total, 'BL ทั้งหมดในระบบ', 'var(--blue)')+'</div>';

  var keys=SC_FIELD_ORDER.filter(function(k){ return (d.fields||{})[k]; });
  var chips = keys.length ? '<div class="toolbar" style="margin-bottom:10px;flex-wrap:wrap;gap:6px"><span class="muted">ช่องที่ไม่ตรง:</span>'
    + keys.map(function(k){
        var on=sheetCheck.field===k;
        return '<button class="btn btn-sm sc-field '+(on?'btn-primary':'btn-ghost')+'" data-field="'+k+'">'+esc(SC_FIELD[k])+' '+d.fields[k]+'</button>';
      }).join('')
    + (sheetCheck.field?'<button class="btn btn-sm btn-ghost sc-field" data-field="">✕ ทุกช่อง</button>':'')+'</div>' : '';

  var list=d.items.filter(scMatches);
  var rows=list.map(function(it, i){
    var st=SC_STATUS[it.status]||[it.status,'pending'];
    return '<tr><td class="no">'+(i+1)+'</td><td style="white-space:nowrap">'+esc(scDate(it.transportDate))+'</td>'
      + '<td><span class="mono"><b>'+esc(it.bl)+'</b></span><div class="sub">'+esc(it.source==='MAESOT FREEZONE'?'MSFZ':it.source)+(it.customer?' · '+esc(it.customer):'')+'</div></td>'
      + '<td><span class="pill '+st[1]+'">'+st[0]+'</span></td>'
      + '<td>'+scDiffHtml(it)+'</td>'
      + '<td style="white-space:nowrap">'+(it.sheetRow?'<a href="'+scSheetUrl(it.gid,it.sheetRow)+'" target="_blank" rel="noopener">แถว '+it.sheetRow+'</a>'
          + (it.sheetRows>1?'<div class="sub">ชีตมี BL นี้ '+it.sheetRows+' แถว</div>':''):'<span class="muted">-</span>')+'</td></tr>';
  }).join('');

  box.innerHTML = stats
    + '<div class="card">'+chips
    + '<div class="toolbar" style="margin-bottom:8px"><input id="sc-q" type="search" placeholder="ค้นเลข BL / ชิปเปอร์" value="'+esc(sheetCheck.q)+'" style="min-width:240px">'
    + '<span class="grow"></span><span class="muted">แสดง '+list.length.toLocaleString()+' จาก '+d.items.length.toLocaleString()+' BL'
    + (d.from?' · วันลากตั้งแต่ '+esc(scDate(d.from)):' · ทุกวัน')+'</span></div>'
    + (list.length
        ? '<div class="tablewrap" style="max-height:68vh"><table class="inv-tbl"><thead><tr><th>#</th><th>วันลาก</th><th>เลข BL</th><th>สถานะ</th><th>ไม่ตรงตรงไหน (ระบบ · ชีต)</th><th>ในชีต</th></tr></thead><tbody>'+rows+'</tbody></table></div>'
        : '<p class="muted" style="margin:12px 0">'+(d.items.length ? (sheetCheck.status==='issues' && !sheetCheck.field && !sheetCheck.q ? '✅ ทุก BL ตรงกับชีตทุกช่อง' : 'ไม่มี BL ตามที่กรอง') : 'ไม่มี BL ในตารางขนส่งของระบบในช่วงวันที่เลือก')+'</p>')
    + '</div>';

  Array.prototype.forEach.call(box.querySelectorAll('.sc-stat'), function(b){
    b.addEventListener('click', function(){ sheetCheck.status=b.getAttribute('data-status'); sheetCheckRender(); });
  });
  Array.prototype.forEach.call(box.querySelectorAll('.sc-field'), function(b){
    b.addEventListener('click', function(){
      var f=b.getAttribute('data-field');
      sheetCheck.field = sheetCheck.field===f ? '' : f;
      // กรองตามช่อง = ดูแถวที่ไม่ตรง — สถานะ "ตรงกัน" / "ไม่พบ" จะไม่มีแถวให้ดู
      if(sheetCheck.field && (sheetCheck.status==='match' || sheetCheck.status==='missing' || sheetCheck.status==='unread')) sheetCheck.status='issues';
      sheetCheckRender();
    });
  });
  var q=$('sc-q');
  q.addEventListener('input', function(){
    sheetCheck.q=q.value;
    var pos=q.selectionStart;
    sheetCheckRender();
    var again=$('sc-q'); again.focus(); try{ again.setSelectionRange(pos,pos); }catch(e){}
  });
}
