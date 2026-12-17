/**
 * ตั้งค่าระบบ → LINE OA (ADMIN) — เพิ่ม LINE OA แล้วเลือกตัวที่ใช้ "ส่งเข้ากลุ่ม LINE" (แบบเดียวกับ ERP-KOLA)
 *
 * แผนฟรีของ LINE มีโควตาข้อความต่อเดือน และข้อความเข้ากลุ่มนับทุกคนในกลุ่ม — หมดแล้วการ์ดงานปล่อยตู้ส่งไม่ออก
 * หน้านี้ให้เห็นโควตาของทุก OA · bot ของแต่ละ OA อยู่ในกลุ่มที่ระบบส่งเข้าหรือยัง · Webhook ชี้มาที่ระบบไหม
 * เซิร์ฟเวอร์: src/lib/line-accounts.ts
 *
 * ใช้ $, api, state, esc, toast, guard, errTH จากสคริปต์หลักของ admin.html
 */
var loa = { busy:false };

var LOA_ERR = {
  line_account_missing:'ใส่ Channel access token และ Channel secret ให้ครบ',
  line_secret_format:'Channel secret ต้องเป็นตัวอักษร 0-9 a-f 32 ตัว (LINE Developers → Basic settings)',
  line_token_invalid:'ใช้ token นี้ไม่ได้',
  line_account_is_main:'OA นี้คือ LINE OA หลักที่ตั้งใน Vercel อยู่แล้ว',
  line_account_exists:'เพิ่ม OA นี้ไว้แล้ว',
  line_account_unreadable:'ถอดรหัส token ของ OA นี้ไม่ได้ — ลบแล้วเพิ่มใหม่',
  line_account_main:'OA หลัก (Vercel) ลบจากหน้านี้ไม่ได้',
  line_webhook_set_failed:'ตั้ง Webhook URL ไม่สำเร็จ',
  not_found:'ไม่พบ OA นี้ — กดโหลดใหม่'
};
function loaErr(r){ var m=LOA_ERR[r.error] || (typeof errTH==='function' ? errTH(r.error) : r.error); return r.detail ? m+' — '+r.detail : m; }

function loaCss(){
  if(document.getElementById('loa-css')) return;
  var s=document.createElement('style'); s.id='loa-css';
  s.textContent=[
    '.loa-list{display:grid;gap:14px;max-width:900px}',
    '.loa-card{border:1px solid var(--line,#e2e8f0);border-radius:14px;padding:14px 16px;background:#fff}',
    '.loa-card.on{border-color:#06C755;box-shadow:0 0 0 2px rgba(6,199,85,.18)}',
    '.loa-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
    '.loa-name{font-weight:700;font-size:16px}',
    '.loa-row{display:grid;grid-template-columns:150px 1fr;gap:4px 12px;margin-top:10px;font-size:14px}',
    '.loa-row>div:nth-child(odd){color:#64748b}',
    '.loa-bar{height:8px;border-radius:6px;background:#eef2f7;overflow:hidden;max-width:320px;margin-top:4px}',
    '.loa-bar>i{display:block;height:100%;background:#06C755}',
    '.loa-bar.warn>i{background:#d97706}.loa-bar.full>i{background:#dc2626}',
    '.loa-groups{margin:0;padding:0;list-style:none}',
    '.loa-groups li{padding:2px 0}',
    '.loa-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}',
    '.loa-steps{margin:8px 0 0 18px;padding:0;color:#475569;font-size:13px;line-height:1.7}',
    '.loa-form{display:grid;gap:8px;max-width:620px;margin-top:10px}',
    '.loa-form input{width:100%;font-family:ui-monospace,Menlo,monospace}'
  ].join('');
  document.head.appendChild(s);
}

function initLineOa(){
  loaCss();
  var root=$('sub-lineoa');
  if(!root.getAttribute('data-ready')){
    root.setAttribute('data-ready','1');
    root.innerHTML=
      '<h3 class="sec">LINE OA ที่ใช้ส่งเข้ากลุ่ม LINE</h3>'+
      '<p class="muted" style="margin:0 0 12px">'+
        'ใช้กับ <b>การ์ดงานปล่อยตู้</b> และ <b>คำตอบถามชิปปิ้ง</b> ที่ส่งเข้ากลุ่ม — โควตาข้อความ LINE นับ <b>ทุกคนในกลุ่ม</b> (กลุ่ม 6 คน ส่ง 1 ครั้ง = 6 ข้อความ) '+
        'โควตาหมดก็เพิ่ม OA อีกตัวแล้วกด <b>ใช้ OA นี้ส่งเข้ากลุ่ม</b> ได้ทันที ไม่ต้อง deploy<br>'+
        '• กลุ่ม LINE หนึ่งมี OA ได้ทีละตัว — สลับ OA แล้วต้อง <b>เอา OA เดิมออกจากกลุ่ม แล้วเชิญ OA ใหม่เข้ากลุ่ม</b> ทุกกลุ่ม (ดูช่อง “กลุ่มที่ระบบส่งเข้า”) '+
        '• ข้อความหาคนขับ / ชิปปิ้งรายคน, หน้า LIFF และ Rich Menu ยังใช้ OA หลักเสมอ'+
      '</p>'+
      '<div class="toolbar" style="margin-bottom:12px"><button id="loa-reload" class="btn btn-ghost btn-sm">🔄 โหลดใหม่</button><span id="loa-msg" class="muted"></span></div>'+
      '<div id="loa-list" class="loa-list"></div>'+
      '<details id="loa-add" class="opt-card" style="max-width:900px;margin-top:16px">'+
        '<summary style="cursor:pointer;font-weight:700">＋ เพิ่ม LINE OA</summary>'+
        '<ol class="loa-steps">'+
          '<li>LINE Official Account Manager → สร้าง OA ใหม่ → ตั้งค่า → Messaging API → เปิดใช้ (เลือก Provider เดียวกับ OA หลักได้ยิ่งดี)</li>'+
          '<li>ตั้งค่า → การตอบกลับ: เปิด <b>Webhook</b> · ปิดข้อความตอบกลับอัตโนมัติ · เปิด <b>อนุญาตให้บัญชีเข้าร่วมแชทกลุ่ม</b></li>'+
          '<li>LINE Developers Console → channel ของ OA นั้น → แท็บ Basic settings คัดลอก <b>Channel secret</b> · แท็บ Messaging API → <b>Channel access token (long-lived)</b> กด Issue แล้วคัดลอก</li>'+
          '<li>วางทั้งสองค่าด้านล่าง → กด <b>ตั้ง Webhook มาที่ระบบนี้</b> ในการ์ดของ OA ใหม่ (ปุ่มในการ์ดยิงกลับเข้าระบบได้)</li>'+
          '<li>ในแต่ละกลุ่ม LINE ของชิปปิ้ง: เอา OA เดิมออก → เชิญ OA ใหม่เข้า → กด <b>ใช้ OA นี้ส่งเข้ากลุ่ม</b></li>'+
        '</ol>'+
        '<div class="loa-form">'+
          '<label>Channel access token (long-lived)<input id="loa-token" type="password" autocomplete="off" spellcheck="false"></label>'+
          '<label>Channel secret<input id="loa-secret" type="password" autocomplete="off" spellcheck="false" maxlength="64"></label>'+
          '<div><button id="loa-save" class="btn btn-primary btn-sm">เพิ่ม LINE OA</button></div>'+
        '</div>'+
      '</details>';
    $('loa-reload').addEventListener('click', loaLoad);
    $('loa-save').addEventListener('click', loaAdd);
    $('loa-list').addEventListener('click', loaAction);
  }
  loaLoad();
}

function loaMsg(t){ $('loa-msg').textContent=t||''; }

function loaLoad(){
  if(loa.busy) return;
  loa.busy=true; loaMsg('');
  $('loa-list').innerHTML='<div class="muted"><span class="spinner"></span> กำลังถาม LINE (โควตา · กลุ่ม · Webhook)…</div>';
  api({ action:'lineAccountsList', token:state.token }).then(function(r){
    loa.busy=false;
    if(!guard(r)) return;
    if(!r.ok){ $('loa-list').innerHTML='<div class="err">'+esc(loaErr(r))+'</div>'; return; }
    loa.data=r;
    $('loa-list').innerHTML = r.accounts.length ? r.accounts.map(loaCard).join('')
      : '<div class="muted">ยังไม่มี LINE OA — ตั้ง LINE_CHANNEL_ACCESS_TOKEN ใน Vercel หรือเพิ่มด้านล่าง</div>';
    if(!r.accounts.some(function(a){ return !a.fromEnv; })) $('loa-add').open=true;
  }).catch(function(){ loa.busy=false; $('loa-list').innerHTML='<div class="err">เชื่อมต่อเซิร์ฟเวอร์ไม่ได้</div>'; });
}

function loaPill(ok, yes, no){ return '<span class="pill '+(ok?'approved':'rejected')+'">'+esc(ok?yes:no)+'</span>'; }

function loaQuota(q){
  if(!q) return '-';
  if(!q.ok) return '<span class="muted">อ่านโควตาไม่ได้ ('+esc(q.error||'')+')</span>';
  if(q.limit==null) return 'ใช้ไป '+(q.used!=null?q.used.toLocaleString():'?')+' ข้อความ · ไม่จำกัด';
  var pct=q.limit ? Math.min(100, Math.round((q.used||0)*100/q.limit)) : 100;
  var cls=pct>=100?'full':(pct>=80?'warn':'');
  return '<b>'+(q.used||0).toLocaleString()+' / '+q.limit.toLocaleString()+'</b> ข้อความเดือนนี้ — '+
    (q.left>0 ? 'เหลือ '+q.left.toLocaleString() : '<b style="color:#dc2626">หมดแล้ว</b>')+
    '<div class="loa-bar '+cls+'"><i style="width:'+pct+'%"></i></div>';
}

function loaWebhook(a){
  var w=a.webhook; if(!w) return '-';
  if(!w.matches) return loaPill(false,'','ยังไม่ชี้มาที่ระบบ')+' <span class="muted">'+esc(w.endpoint||'(ว่าง)')+'</span>'+
    ' <button class="btn btn-ghost btn-sm" data-act="webhook" data-id="'+esc(a.id)+'">ตั้ง Webhook มาที่ระบบนี้</button>';
  var t=w.test;
  return loaPill(true,'ชี้มาที่ระบบ','')+(w.active?'':' <b>ยังไม่ได้เปิด Use webhook</b>')+
    (t ? ' · ทดสอบ '+(t.ok ? loaPill(true,'ผ่าน','') : loaPill(false,'','ไม่ผ่าน')+' '+esc(t.reason||'')+(t.statusCode==401?' — Channel secret ไม่ตรง':'')) : '');
}

function loaGroups(a){
  if(!a.groups || !a.groups.length) return '<span class="muted">ยังไม่ได้ผูกกลุ่ม LINE กับชิปปิ้ง</span>';
  return '<ul class="loa-groups">'+a.groups.map(function(g){
    return '<li>'+(g.ok?'✅':'⬜')+' <b>'+esc(g.name||g.id)+'</b> <span class="muted">('+esc(g.uses.join(', '))+')</span>'+
      (g.ok ? (g.members!=null?' · '+g.members+' คน':'') : ' — <span style="color:#b91c1c">OA นี้ยังไม่อยู่ในกลุ่ม</span>')+'</li>';
  }).join('')+'</ul>';
}

function loaCard(a){
  var bot=a.bot||{};
  var head='<div class="loa-head"><span class="loa-name">'+esc(a.name)+'</span>'+
    (a.basicId?'<span class="muted">'+esc(a.basicId)+'</span>':'')+
    (a.fromEnv?'<span class="pill pending">หลัก (Vercel)</span>':'')+
    (a.active?'<span class="pill approved">ใช้ส่งเข้ากลุ่มอยู่</span>':'')+'</div>';
  var rows=[
    ['Token', bot.ok ? loaPill(true,'ใช้ได้','') : loaPill(false,'','ใช้ไม่ได้')+' '+esc(bot.error||'')],
    ['โควตาข้อความ', loaQuota(a.quota)],
    ['Webhook', loaWebhook(a)],
    ['กลุ่มที่ระบบส่งเข้า', loaGroups(a)]
  ];
  var acts=[];
  if(!a.active && bot.ok) acts.push('<button class="btn btn-primary btn-sm" data-act="select" data-id="'+esc(a.id)+'">ใช้ OA นี้ส่งเข้ากลุ่ม</button>');
  if(!a.fromEnv) acts.push('<button class="btn btn-ghost btn-sm" data-act="remove" data-id="'+esc(a.id)+'" style="color:#b91c1c">ลบ</button>');
  return '<div class="loa-card'+(a.active?' on':'')+'">'+head+
    '<div class="loa-row">'+rows.map(function(r){ return '<div>'+r[0]+'</div><div>'+r[1]+'</div>'; }).join('')+'</div>'+
    (acts.length?'<div class="loa-actions">'+acts.join('')+'</div>':'')+'</div>';
}

function loaFind(id){ return ((loa.data&&loa.data.accounts)||[]).filter(function(a){ return a.id===id; })[0]; }

function loaAction(e){
  var b=e.target.closest('button[data-act]'); if(!b || loa.busy) return;
  var act=b.getAttribute('data-act'), id=b.getAttribute('data-id'), a=loaFind(id)||{ name:id };
  var req;
  if(act==='select'){
    var missing=(a.groups||[]).filter(function(g){ return !g.ok; });
    if(!confirm('ส่งเข้ากลุ่ม LINE ด้วย '+a.name+' ตั้งแต่ครั้งถัดไป?'+
      (missing.length ? '\n\n⚠️ OA นี้ยังไม่อยู่ใน '+missing.length+' กลุ่ม:\n'+missing.map(function(g){ return '• '+(g.name||g.id); }).join('\n')+'\nเชิญเข้ากลุ่มก่อน ไม่อย่างนั้นการ์ดของกลุ่มนั้นจะส่งไม่สำเร็จ' : ''))) return;
    req={ action:'lineAccountSelect', id:id };
  } else if(act==='remove'){
    if(!confirm('ลบ '+a.name+' ออกจากระบบ?'+(a.active?'\n\nตอนนี้ใช้ OA นี้ส่งเข้ากลุ่มอยู่ — ลบแล้วจะกลับไปใช้ OA หลัก':''))) return;
    req={ action:'lineAccountRemove', id:id };
  } else if(act==='webhook'){
    var now=a.webhook&&a.webhook.endpoint;
    if(!confirm('ตั้ง Webhook URL ของ '+a.name+' เป็น\n'+(loa.data&&loa.data.expectedWebhook)+' ?'+
      (now ? '\n\nตอนนี้ชี้ไปที่ '+now+'\nถ้า OA นี้ใช้กับระบบอื่นอยู่ ระบบนั้นจะไม่ได้รับข้อความอีก' : ''))) return;
    req={ action:'lineAccountWebhook', id:id };
  } else return;
  req.token=state.token;
  loa.busy=true; b.disabled=true; loaMsg('กำลังบันทึก…');
  api(req).then(function(r){
    loa.busy=false; b.disabled=false;
    if(!guard(r)) return;
    if(!r.ok){ loaMsg(''); toast(loaErr(r), 5000); return; }
    toast(act==='select' ? 'ส่งเข้ากลุ่มด้วย '+(r.name||a.name)+' แล้ว'
      : act==='remove' ? 'ลบแล้ว'+(r.wasActive?' — กลับไปใช้ OA หลัก':'')
      : 'ตั้ง Webhook แล้ว'+(r.webhook&&r.webhook.test&&!r.webhook.test.ok?' แต่ทดสอบไม่ผ่าน — ตรวจ Channel secret':''), 4000);
    loaLoad();
  }).catch(function(){ loa.busy=false; b.disabled=false; loaMsg(''); toast('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้', 4000); });
}

function loaAdd(){
  if(loa.busy) return;
  var token=$('loa-token').value.trim(), secret=$('loa-secret').value.trim();
  if(!token || !secret){ toast(LOA_ERR.line_account_missing, 4000); return; }
  var b=$('loa-save'); loa.busy=true; b.disabled=true; loaMsg('กำลังตรวจ token กับ LINE…');
  api({ action:'lineAccountAdd', token:state.token, accessToken:token, channelSecret:secret }).then(function(r){
    loa.busy=false; b.disabled=false;
    if(!guard(r)) return;
    if(!r.ok){ loaMsg(''); toast(loaErr(r), 6000); return; }
    $('loa-token').value=''; $('loa-secret').value=''; $('loa-add').open=false;
    toast('เพิ่ม '+r.name+' แล้ว — ตั้ง Webhook แล้วเชิญเข้ากลุ่ม จากนั้นกด “ใช้ OA นี้ส่งเข้ากลุ่ม”', 6000);
    loaLoad();
  }).catch(function(){ loa.busy=false; b.disabled=false; loaMsg(''); toast('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้', 4000); });
}
