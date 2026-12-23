/**
 * เมนูแพลนงาน → แถบ "แพลนจาก ERP KOLA รอรับทราบ" (ผู้จัดการ / admin) — ผู้ใช้กำหนด 7 ธ.ค. 69
 * KOLA เป็นหลัก: KOLA ส่งการเพิ่ม / แก้ / ย้ายวัน / ลดแพลนลากตู้มาเป็น "รอบ" ตารางขนส่งและแพลนงานยังไม่เปลี่ยน
 * จนกว่าจะกด "รับทราบและปรับแพลน" ที่แถบนี้ — ระบบปรับตามทุกรอบที่ค้าง (เก่าก่อน) แล้วบอก KOLA ว่าใครรับทราบเมื่อไร
 * รายการลดที่แถวกรอกค่าใช้จ่าย / หมายเหตุ / วันส่งเอกสารแล้ว ต้องติ๊กยืนยันจึงลบ (ไม่ติ๊ก = คงแถวไว้)
 * เซิร์ฟเวอร์: src/lib/kola-rounds.ts (kolaRoundsPending · kolaRoundAck) • ใช้ $, api, state, esc, toast จาก admin.html
 * ทุกการเปลี่ยนแพลนจาก KOLA (ส่งแพลนใหม่ · แก้ไข · เลื่อนวันลาก · ขอยกเลิก) เด้ง pop-up + เสียง + กระดิ่งที่หัวหน้าทุกเมนู — kolaNoticesStart / kola-notices.js (9 ธ.ค. 69)
 */
var kolaRounds = { loading:false, rounds:[], busy:false, last:null };
var kolaNotices = null;

/**
 * กระดิ่งแจ้งเตือนการเปลี่ยนแพลนจาก ERP KOLA — ผู้จัดการ / admin (คนที่กดรับทราบได้) · ถามทุก 30 วินาทีจากทุกเมนู
 * known = รอบที่เบราว์เซอร์นี้จำรายการไว้แล้ว — เซิร์ฟเวอร์ส่งแค่สถานะของรอบนั้น ไม่ส่งรายการซ้ำทุก 30 วินาที
 */
function kolaNoticesStart(){
  if(kolaNotices || !window.KolaNotices || !state.user || ['admin','manager'].indexOf(state.user.role)<0 || !$('who')) return;
  kolaNotices = KolaNotices.mount({
    system:'shipme', user: state.user.username || state.user.name || 'user', anchor: $('who'),
    load: function(known){
      return api({ action:'kolaRoundsPending', token:state.token, known: known || [] }).then(function(res){
        if(!res || !res.ok) throw new Error((res && res.error) || 'kolaRoundsPending');
        return res.notices || [];
      });
    },
    goLabel: 'ไปเมนูแพลนงาน (กดรับทราบ)',
    go: function(){
      switchTab('plan');
      setTimeout(function(){ var b=$('kola-rounds'); if(b && !b.classList.contains('hidden')) b.scrollIntoView({ block:'start', behavior:'smooth' }); }, 700);
    },
    hint: 'ตารางขนส่ง / แพลนงานของ SHIPME ยังไม่เปลี่ยนจนกว่าผู้จัดการ / admin กด "รับทราบและปรับแพลน" ที่เมนูแพลนงาน · รายการยกเลิกที่แถวกรอกค่าใช้จ่ายแล้วต้องติ๊กยืนยันจึงลบ',
    // กด "รับทราบและปรับแพลน" ใน pop-up / กระดิ่งได้เลย ไม่ต้องไปกดที่เมนูแพลนงานอีก (ผู้ใช้กำหนด 13 ธ.ค. 69) — ผู้จัดการ / admin เท่านั้นที่เห็นกระดิ่ง
    ackHint: 'กด "รับทราบและปรับแพลน" ที่นี่ได้เลย — ตารางขนส่ง / แพลนงานของ SHIPME เพิ่ม / แก้ / ย้ายวัน / ลดตาม ERP KOLA ทันที ไม่ต้องไปกดที่เมนูแพลนงานอีก'
      + ' · แถวที่กรอกค่าใช้จ่าย / หมายเหตุ / วันส่งเอกสารแล้วจะคงไว้ (ลบเองที่ตารางขนส่งถ้าต้องการ หรือกดรับทราบที่เมนูแพลนงานเพื่อติ๊กยืนยันลบ)',
    ack: kolaNoticeAck
  });
}

/** รับทราบทุกรอบที่รอจาก pop-up — kolaRoundAck แบบเดียวกับปุ่มในเมนูแพลนงาน แต่ไม่มีติ๊กยืนยัน: แถวที่กรอกค่าใช้จ่ายแล้วคงไว้ */
function kolaNoticeAck(ids){
  return api({ action:'kolaRoundAck', token:state.token, ids:ids, force:[] }).then(function(res){
    if(!res || !res.ok){
      if(res && res.done && res.done.length){ kolaRounds.last=res.done; kolaRoundsAfterAck(); }
      throw new Error((res && (res.detail || res.error)) || 'ไม่สำเร็จ');
    }
    kolaRounds.last=res.done||[];
    kolaRoundsAfterAck();
    var sums=[]; kolaRounds.last.forEach(function(d){ if(d.summary && sums.indexOf(d.summary)<0) sums.push(d.summary); });
    return kolaRounds.last.length
      ? 'รับทราบแล้ว '+kolaRounds.last.length+' รอบ — ปรับแพลนตาม ERP KOLA แล้ว'+(sums.length?'\n'+sums.join(' · '):'')
      : 'ไม่มีรอบที่รอรับทราบแล้ว (อาจมีคนรับทราบไปก่อน)';
  });
}

/** หลังรับทราบ (จากแถบในเมนูแพลนงาน หรือ pop-up) — แถบรอบโหลดใหม่ · แพลนงานของวันที่เปิดอยู่ดึงใหม่ให้เห็นงานที่เพิ่ม / ลด */
function kolaRoundsAfterAck(){
  kolaRounds.rounds=[];
  kolaRoundsLoad();
  if(typeof plan!=='undefined' && plan.date && typeof plOpen==='function'){
    if(plan.dirty) toast('แพลนที่เปิดอยู่ยังไม่ได้บันทึก — บันทึกแล้วกด "ดึงงาน" เพื่อดูงานที่เพิ่ม / ลด', 6000);
    else plOpen(plan.date);
  }
}

var KR_ACTION = { add:['🟢 เพิ่ม','#dcfce7','#166534'], edit:['✏️ แก้','#fef9c3','#854d0e'], move:['📅 ย้ายวัน','#dbeafe','#1e40af'], remove:['❌ ลด','#fee2e2','#991b1b'] };
var KR_FIELD = { bl:'เลข BL', transportDate:'วันลาก', source:'ไฟล์งาน', containers:'ตู้', quantity:'จำนวนตู้', eta:'ETA', port:'ท่า', customer:'ชิปเปอร์', vessel:'สายเรือ', vesselName:'เรือ' };

function krDm(iso){ return /^\d{4}-\d{2}-\d{2}/.test(iso||'') ? Number(iso.slice(8,10))+'/'+Number(iso.slice(5,7)) : '-'; }
function krWhen(iso){
  var d=new Date(iso); if(isNaN(d.getTime())) return '';
  return d.toLocaleString('th-TH-u-ca-gregory', { day:'numeric', month:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'Asia/Bangkok' });
}
/** ช่องที่ KOLA แก้ — "ท่า C3 → KERRY" · ตู้บอกจำนวนเดิม → ใหม่ */
function krFields(fields){
  return Object.keys(fields||{}).filter(function(k){ return k!=='transportDate' && KR_FIELD[k]; }).map(function(k){
    var v=fields[k]||[], a=String(v[0]||''), b=String(v[1]||'');
    if(k==='containers'){ return 'ตู้ '+(a?a.split(', ').length:0)+' → '+(b?b.split(', ').length:0); }
    if(k==='eta'){ return 'ETA '+krDm(a)+' → '+krDm(b); }
    return KR_FIELD[k]+' '+(a||'-')+' → '+(b||'-');
  }).join(' · ');
}

function krOpHtml(op){
  var a=KR_ACTION[op.action]||[op.action,'#e5e7eb','#111827'];
  var detail=[];
  if(op.action==='move') detail.push('จาก '+krDm(op.fromDate)+' → '+krDm(op.transportDate));
  else detail.push((op.action==='remove'?'เดิมลาก ':'ลาก ')+krDm(op.transportDate));
  if(op.action==='add' && op.boxes) detail.push(op.boxes+' ตู้');
  if(op.prevBl) detail.push('เลข BL เดิม '+op.prevBl);
  var cr=(op.fields||{}).carry; if(cr) detail.push(cr[1] || 'ยกเลิกตกค้าง');   // ตู้ตกค้าง (ลากไม่ทันวันเดิม)
  var f=krFields(op.fields); if(f) detail.push(f);
  if(op.source) detail.push(op.source==='MAESOT FREEZONE'?'MSFZ':op.source);
  var costly = op.action==='remove' && op.costly
    ? '<label style="display:block;margin-top:3px;color:#991b1b;font-weight:600"><input type="checkbox" class="kr-force" value="'+esc(op.key)+'"> '
      + 'แถวนี้กรอกค่าใช้จ่าย / หมายเหตุ / วันส่งเอกสารแล้ว — ติ๊กเพื่อลบทิ้ง (ไม่ติ๊ก = คงแถวไว้)</label>' : '';
  var why = op.action==='remove' && op.reason ? '<div style="margin-top:2px;color:#991b1b;font-weight:600">เหตุผลที่ขอยกเลิก: '+esc(op.reason)+'</div>' : '';
  return '<li style="margin:4px 0"><span class="badge" style="background:'+a[1]+';color:'+a[2]+'">'+a[0]+'</span> '
    + '<b style="font-family:ui-monospace,Menlo,monospace">'+esc(op.bl)+'</b>'+(op.customer?' · '+esc(op.customer):'')
    + ' <span class="muted">· '+esc(detail.join(' · '))+'</span>'+why+costly+'</li>';
}

function kolaRoundsRender(){
  var box=$('kola-rounds'); if(!box) return;
  var rounds=kolaRounds.rounds, last=kolaRounds.last;
  var done = last ? '<div class="card" style="margin-bottom:12px;border-left:5px solid #16a34a"><b>รับทราบแล้ว '+last.length+' รอบ — ปรับตารางขนส่ง / แพลนงานตาม ERP KOLA แล้ว</b>'
    + '<ul style="margin:6px 0 0;padding-left:18px">'+last.map(function(d){ return '<li>'+esc(d.summary)+'</li>'; }).join('')+'</ul></div>' : '';
  if(!rounds.length){ box.innerHTML=done; box.classList.toggle('hidden', !done); return; }
  var total=rounds.reduce(function(n,r){ return n+r.ops.length; },0);
  box.classList.remove('hidden');
  box.innerHTML = done
    + '<div class="card" style="margin-bottom:12px;border-left:5px solid #f59e0b;background:#fffbeb">'
    + '<div class="toolbar" style="margin-bottom:6px"><b>📨 แพลนจาก ERP KOLA รอรับทราบ — '+rounds.length+' รอบ · '+total+' รายการ</b><span class="grow"></span>'
    + '<button id="kr-reload" class="btn btn-ghost btn-sm">↻ รีเฟรช</button>'
    + '<button id="kr-ack" class="btn btn-ok btn-sm"'+(kolaRounds.busy?' disabled':'')+'>'+(kolaRounds.busy?'กำลังปรับแพลน…':'✅ รับทราบและปรับแพลน')+'</button></div>'
    + '<p class="muted" style="margin:0 0 8px">ตารางขนส่ง / แพลนงานยังไม่เปลี่ยนจนกว่าจะกดรับทราบ — กดแล้วระบบปรับตามทุกรอบด้านล่างให้ตรงกับ ERP KOLA (เรียงตามเวลาที่ส่ง) '
    + 'ย้ายวันใช้ระบบเลื่อนวันเดิม ค่าใช้จ่ายตามไป</p>'
    + rounds.map(function(r){
        return '<div style="margin-top:8px"><b>'+esc(krWhen(r.sentAt))+'</b> <span class="muted">· ส่งโดย '+esc(r.sentBy||'KOLA')+' · '+r.ops.length+' รายการ</span>'
          + '<ul style="margin:4px 0 0;padding-left:18px;list-style:none">'+r.ops.map(krOpHtml).join('')+'</ul></div>';
      }).join('')
    + '</div>';
  $('kr-reload').addEventListener('click', function(){ kolaRounds.last=null; kolaRoundsLoad(); });
  $('kr-ack').addEventListener('click', kolaRoundsAck);
}

/** โหลดรอบที่ค้าง — เรียกทุกครั้งที่เปิดเมนูแพลนงาน / สลับเมนูย่อย (admin.html switchTab · planSub) */
function kolaRoundsLoad(){
  if(kolaRounds.loading || !$('kola-rounds')) return;
  kolaRounds.loading=true;
  api({ action:'kolaRoundsPending', token:state.token, notices:false }).then(function(res){   // รายการกระดิ่งไม่ต้อง (กระดิ่งถามเอง)
    kolaRounds.loading=false;
    if(!res || !res.ok) return;   // ไม่มีสิทธิ์ / ยังไม่ได้ migrate — ไม่แสดงแถบ
    kolaRounds.rounds=res.rounds||[];
    kolaRoundsRender();
  }).catch(function(){ kolaRounds.loading=false; });
}

function kolaRoundsAck(){
  if(kolaRounds.busy) return;
  var force=Array.prototype.map.call(document.querySelectorAll('#kola-rounds .kr-force:checked'), function(c){ return c.value; });
  var keep=document.querySelectorAll('#kola-rounds .kr-force:not(:checked)').length;
  var total=kolaRounds.rounds.reduce(function(n,r){ return n+r.ops.length; },0);
  var msg='รับทราบแพลนจาก ERP KOLA '+kolaRounds.rounds.length+' รอบ ('+total+' รายการ) แล้วปรับตารางขนส่ง / แพลนงานตามนี้ใช่ไหม'
    + (force.length?'\n\nจะลบ '+force.length+' แถวที่กรอกค่าใช้จ่ายแล้ว (ค่าที่กรอกไว้ในแถวนั้นหายไปด้วย)':'')
    + (keep?'\n\nแถวที่กรอกค่าใช้จ่ายแล้วและไม่ได้ติ๊ก '+keep+' แถว จะคงไว้ในตารางขนส่ง':'');
  if(!window.confirm(msg)) return;
  // คนกดรับทราบเห็นรอบเหล่านี้แล้ว — กระดิ่งไม่เด้ง pop-up ซ้ำให้คนนี้
  if(kolaNotices) kolaNotices.seen(kolaRounds.rounds.map(function(r){ return r.id; }));
  kolaRounds.busy=true; kolaRoundsRender();
  api({ action:'kolaRoundAck', token:state.token, force:force, ids:kolaRounds.rounds.map(function(r){ return r.id; }) }).then(function(res){   // เฉพาะรอบที่เห็นบนหน้าจอ
    kolaRounds.busy=false;
    if(!res || !res.ok){
      toast('ปรับแพลนไม่สำเร็จ'+(res&&res.detail?' ('+res.detail+')':'')+' — กดรับทราบใหม่ได้', 5000);
      if(res && res.done && res.done.length) kolaRounds.last=res.done;
    } else {
      kolaRounds.last=res.done||[];
      toast('รับทราบแล้ว '+kolaRounds.last.length+' รอบ — ปรับแพลนตาม ERP KOLA แล้ว', 3500);
    }
    if(kolaNotices) kolaNotices.refresh();   // กระดิ่งเปลี่ยนเป็น "รับทราบแล้ว" ทันที
    kolaRoundsAfterAck();
  }).catch(function(){ kolaRounds.busy=false; kolaRoundsRender(); toast('เชื่อมต่อไม่ได้ — ลองใหม่', 4000); });
}
