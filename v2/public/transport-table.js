/**
 * ตารางขนส่ง — ชีตงานขนส่งที่ sync เข้าระบบ (ก่อน ธ.ค. 69) + ตารางของระบบ (API transportTable)
 * ใช้ทั้งแท็บ "ตารางขนส่ง" ในหน้า admin และหน้า /transport (ลิงก์จากหน้าพนักงาน)
 *
 * TransportTable.mount(root, { api: function(payload) → Promise, token: string })
 * - เลือกไฟล์ (MAESOT FREEZONE / TRANSIT) + เดือน (แท็บในชีต) — เปิดมาเป็นเดือนล่าสุด
 * - กรองในเดือนนั้น: ช่องค้นหา + ชิปปิ้ง • ค้นทุกเดือน (BL / ตู้ / ชิปเปอร์ / คนรถ / หมายเหตุ ≥ 3 ตัวอักษร)
 * - รูปแบบตามแท็บ "สำเนาของ พฤศจิกายน69": 1 แถว = 1 BL เลขตู้เรียงในช่องเดียว สีหัวคอลัมน์ตามกลุ่ม
 * - ซ่อนคอลัมน์ที่ว่างทั้งคอลัมน์ได้ • แถวรวมท้ายตาราง • หัวตารางค้างตอนเลื่อน
 * - ปุ่มมุมมอง ทั้งหมด / แพลนงาน / บัญชี / แจ้งปลายทาง / กำหนดเอง — เลือกชุดคอลัมน์ (VIEWS) จำค่าไว้ในเครื่อง
 *   "⚙ เลือกคอลัมน์" ติ๊กคอลัมน์เอง (มุมมองกำหนดเอง) • กรองวันที่ TRANSPORT
 * - "🖼 สร้างรูปส่งไลน์" — รูปตารางตามแถว/คอลัมน์ที่แสดงอยู่ (table-image.js)
 * - แลก DO / DEM / Detention / คชจ. อื่นๆ ของตารางระบบ: ยอดที่ตั้งเบิกแล้วใน ERP KOLA (row.kola) — กดที่ตัวเลขดูแยกรายการ
 *   (แลก DO = ค่า DO + ค่าแลก DO ล่าช้า) ช่องที่มาจาก KOLA แก้ในตารางไม่ได้
 * - ADMIN (เซิร์ฟเวอร์ส่ง canEdit มา): คลิกช่องของตารางระบบ (ตั้งแต่ ธ.ค. 69) เพื่อแก้ — API updateTransportRecord
 *   คอลัมน์ที่ดึงจากใบปิดบัญชี/ใบแจ้งหนี้ และเดือนที่มาจากชีต แก้ไม่ได้
 */
(function(global){
  'use strict';
  // ลำดับ/สีหัวคอลัมน์ตามแท็บ "สำเนาของ พฤศจิกายน69" ในชีต (1 แถว = 1 BL)
  // g = สีกลุ่มหัวคอลัมน์ • hr = หัวคอลัมน์ตัวแดง • red = ตัวเลขสีแดง
  var B='#a4c2f4', Y='#ffd966', P='#ffc7ce', O='#ff9900';
  var COLS = [
    { k:'eta', h:'ETA', t:'date', g:B },
    { k:'transportDate', h:'TRANSPORT', t:'date', g:B },
    { k:'customer', h:'ชิปเปอร์', t:'wrap', g:B },
    { k:'vessel', h:'SHIPLINE', g:B },
    { k:'bl', h:'เลข BL', g:B },
    { k:'containerNo', h:'CONTAINER NO.', t:'stack', g:B },
    { k:'quantity', h:'จำนวนตู้', t:'qty', g:Y },
    { k:'doFee', h:'แลก DO', t:'money', g:Y, red:1 },
    { k:'dem', h:'DEM', t:'money', g:Y, hr:1 },
    { k:'extraMovement', h:'EXTRA MOVEMENT', t:'money', g:Y, hr:1, red:1 },
    { k:'storage', h:'STORAGE', t:'money', g:Y, hr:1 },
    { k:'relocation', h:'RELOCATION', t:'money', g:Y, hr:1 },   // ผู้ใช้กำหนด 14 ธ.ค. 69 — หัวคอลัมน์ตัวแดง
    { k:'liftOn', h:'LIFT ON', t:'money', g:Y },
    { k:'liftOff', h:'LIFT OFF', t:'money', g:Y },
    { k:'orderForm', h:'ORDER FORM', t:'money', g:Y },
    { k:'overtime', h:'ค่าล่วงเวลา', t:'money', g:P },
    { k:'sealFee', h:'ค่าตะกั่ว', t:'money', g:P },
    { k:'prb', h:'พรบ.', t:'money', g:P },
    { k:'prbService', h:'ค่าบริการ พรบ.', t:'money', g:O },
    { k:'inspectorFee', h:'ค่านายตรวจ', t:'money', g:O },
    { k:'er', h:'ค่าแลก ER', t:'money', g:O },
    { k:'knock', h:'น็อคตู้', t:'money', g:O },
    { k:'tire', h:'ยางเกิน', t:'money', g:O },
    { k:'falseDecl', h:'สำแดงเท็จ', t:'money', g:O },
    { k:'detention', h:'ค่า Detention', t:'money', g:B },
    { k:'repairFee', h:'ค่าซ่อมตู้', t:'money', g:B },
    { k:'otherFee', h:'คชจ. อื่นๆ', t:'money', g:B },
    { k:'note', h:'หมายเหตุ', t:'star', g:B },
    { k:'port', h:'ท่าส่งออก', g:B },
    { k:'importPort', h:'ท่านำเข้า', g:B },
    { k:'shipping', h:'ชิปปิ้ง', g:B },
    // เลขที่ใบแจ้งหนี้ทุกใบของ BL บรรทัดละใบ · คอลัมน์ "ปิดบัญชีแล้ว" เอาออก (ผู้ใช้กำหนด 9 ธ.ค. 69)
    { k:'invoiceNo', h:'เลขที่ใบแจ้งหนี้', t:'stack', g:B }
  ];
  var SOURCE_COL = { k:'_where', h:'ไฟล์ / เดือน', g:B };
  // มุมมอง = ชุดคอลัมน์ที่แสดง (ลำดับตาม COLS) — ผู้ใช้กำหนด 2 ธ.ค. 69
  var VIEWS = [
    { id:'all', label:'ทั้งหมด', keys:null },
    { id:'plan', label:'แพลนงาน', keys:['eta','transportDate','customer','vessel','bl','containerNo','quantity','doFee','dem','note','port','importPort','shipping'] },
    { id:'account', label:'บัญชี', keys:['transportDate','customer','vessel','bl','containerNo','quantity','doFee','dem','extraMovement','storage','relocation',
      'liftOn','liftOff','orderForm','overtime','sealFee','prb','prbService','inspectorFee','er','knock','tire','falseDecl','detention','repairFee',
      'otherFee','note','port','importPort','shipping','invoiceNo'] },
    { id:'dest', label:'แจ้งปลายทาง', keys:['transportDate','customer','vessel','bl','containerNo','quantity'] },
    { id:'custom', label:'กำหนดเอง', keys:null }
  ];
  var VIEW_KEY='tt_view', COLS_KEY='tt_cols';
  // ค่าใช้จ่ายที่ฝ่ายบัญชีดูได้เท่านั้น — เซิร์ฟเวอร์ส่ง costsHidden มาเมื่อผู้ใช้ไม่ใช่ฝ่ายบัญชี/ADMIN (ยอดถูกตัดตั้งแต่ฝั่งเซิร์ฟเวอร์)
  var ACCOUNT_COLS=['dem','extraMovement','storage','relocation','liftOn','liftOff','orderForm','overtime','sealFee','prb','prbService',
    'inspectorFee','er','knock','tire','falseDecl','detention','repairFee','otherFee'];
  // แผนกที่ไม่ใช่บัญชี: ช่องแลก DO แสดงสถานะเอกสารจากแพลนงานแทนยอดเงิน (DO · E-Office · มีใบขน ติ๊กเองได้)
  var STATUS_COL = { k:'doFee', h:'สถานะ', t:'docs', g:Y };
  function savedView(){ try { var v=localStorage.getItem(VIEW_KEY); return VIEWS.some(function(x){ return x.id===v; }) ? v : 'all'; } catch(e){ return 'all'; } }
  function savedCols(){
    try { var v=JSON.parse(localStorage.getItem(COLS_KEY)||'null'); if(Array.isArray(v) && v.length) return v; } catch(e){}
    return VIEWS[1].keys.slice();
  }
  // ช่องที่ ADMIN แก้ได้ (เก็บใน transport_records) → ชนิดช่องกรอก
  var EDIT = { eta:'date', transportDate:'date', customer:'text', vessel:'text', bl:'text', containerNo:'area', quantity:'int',
    doFee:'money', dem:'money', extraMovement:'money', storage:'money', relocation:'money', liftOn:'money', liftOff:'money', orderForm:'money', overtime:'money',
    sealFee:'money', prb:'money', prbService:'money', detention:'money', repairFee:'money', note:'area', importPort:'text', shipping:'ship' };
  var EDIT_ERR = { bad_number:'ตัวเลขไม่ถูกต้อง', bad_date:'วันที่ไม่ถูกต้อง', bl_required:'ต้องมีเลข BL', duplicate_bl:'มี BL นี้ในวันนั้นอยู่แล้ว',
    unknown_shipper:'ไม่พบชิปปิ้งคนนี้', forbidden:'เฉพาะ ADMIN แก้ได้', not_found:'ไม่พบแถวนี้ (อาจถูกลบไปแล้ว) — กดโหลดใหม่',
    field_not_editable:'ช่องนี้แก้ไม่ได้' };
  var LINE = '#9aa3ad';
  var CSS = ''
    + '.tt{font-size:14px;color:#0f172a}'
    + '.tt-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px}'
    + '.tt-seg{display:inline-flex;border:1px solid #cbd5e1;border-radius:10px;overflow:hidden}'
    + '.tt-seg button{border:0;background:#fff;padding:8px 14px;font:inherit;font-weight:600;color:#334155;cursor:pointer;min-height:38px}'
    + '.tt-seg button+button{border-left:1px solid #cbd5e1}'
    + '.tt-seg button.on{background:#1f3a5f;color:#fff}'
    + '.tt-view{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:#475569}'
    + '.tt-view .tt-seg button{padding:7px 12px;min-height:36px}'
    + '.tt-view .tt-seg button.on{background:#047857}'
    + '.tt select,.tt input[type=search]{padding:8px 10px;border:1px solid #cbd5e1;border-radius:10px;font:inherit;background:#fff;min-height:38px;max-width:100%}'
    + '.tt input[type=search]{flex:1 1 220px;min-width:0}'
    + '.tt-btn{border:1px solid #cbd5e1;background:#fff;border-radius:10px;padding:8px 12px;font:inherit;font-weight:600;color:#1f3a5f;cursor:pointer;min-height:38px}'
    + '.tt-btn:disabled{opacity:.5;cursor:default}'
    + '.tt-chk{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:#475569}'
    + '.tt-info{font-size:13px;color:#64748b;margin:0 2px 8px}'
    + '.tt-info b{color:#0f172a}'
    + '.tt-wrap{overflow:auto;max-height:calc(100vh - 230px);min-height:240px;border:1px solid '+LINE+';background:#fff}'
    + '.tt table{border-collapse:separate;border-spacing:0;width:max-content;min-width:100%;font-family:Sarabun,"Noto Sans Thai",Tahoma,sans-serif;font-size:13px;color:#000}'
    + '.tt th{position:sticky;top:0;z-index:2;color:#000;font-weight:700;text-align:center;vertical-align:middle;padding:8px 8px;line-height:1.25;'
    +   'border-right:1px solid '+LINE+';border-bottom:2px solid #333;white-space:normal;min-width:72px;max-width:130px}'
    + '.tt th.hr{color:#e00000}'
    + '.tt td{padding:3px 8px;border-right:1px solid '+LINE+';border-bottom:1px solid '+LINE+';white-space:nowrap;vertical-align:middle;text-align:center;background:#fff}'
    + '.tt tbody tr:hover td{background:#eef6ff}'
    + '.tt .n{font-variant-numeric:tabular-nums}'
    + '.tt .red{color:#e00000}'
    + '.tt .st{white-space:pre-line;line-height:1.3}'
    + '.tt .w{white-space:normal;min-width:160px;max-width:300px;text-align:left}'
    + '.tt .r{white-space:normal;min-width:140px;max-width:230px}'
    + '.tt .ix{color:#64748b;background:#f8fafc}'
    + '.tt tfoot td{position:sticky;bottom:0;background:#e3eaf4;font-weight:700;color:#1f3a5f;border-top:2px solid #333}'
    + '.tt-empty{padding:28px;text-align:center;color:#64748b}'
    + '.tt-where{font-size:12px;color:#475569}'
    + '.tt td.ed{cursor:pointer}'
    + '.tt td.ed:hover{box-shadow:inset 0 0 0 2px #3b82f6}'
    + '.tt td.editing{padding:0;box-shadow:inset 0 0 0 2px #1d4ed8;background:#fff}'
    + '.tt td.editing input,.tt td.editing textarea,.tt td.editing select{font:inherit;width:100%;min-width:120px;box-sizing:border-box;border:0;padding:6px 8px;background:#fff;outline:none}'
    + '.tt td.editing textarea{min-height:90px;min-width:180px;resize:vertical}'
    + '.tt td.saving{opacity:.5}'
    + '.tt-msg{display:inline-block;margin-left:6px;font-weight:600}'
    + '.tt td.kv{cursor:pointer;text-decoration:underline dotted #047857;text-underline-offset:3px}'
    + '.tt td.kv:hover{background:#ecfdf5}'
    + '.tt-kb{font:inherit;font-size:11px;font-weight:600;margin-left:6px;padding:2px 8px;border:1px solid #047857;border-radius:999px;background:#ecfdf5;color:#065f46;cursor:pointer;white-space:nowrap;vertical-align:middle}'
    + '.tt td.oc{text-align:left;white-space:nowrap;min-width:150px;line-height:1.35}'
    + '.tt-oc-g+.tt-oc-g{margin-top:4px}'
    + '.tt-oc-t{margin-top:3px;font-weight:700;border-top:1px dashed #cbd5e1;padding-top:2px}'
    + '.tt-ob{font:inherit;font-size:11px;font-weight:600;margin-top:4px;padding:2px 8px;border:1px solid #1f3a5f;border-radius:999px;background:#eef2f7;color:#1f3a5f;cursor:pointer;white-space:nowrap}'
    + '.tt-ob:hover{background:#dbe4ef}.tt-ob:focus-visible{outline:2px solid #1f3a5f;outline-offset:1px}'
    + '.tt-ocm-back{position:fixed;inset:0;z-index:1000;background:rgba(15,23,42,.5);display:flex;align-items:center;justify-content:center;padding:16px}'
    + '.tt-ocm{background:#fff;border-radius:14px;width:min(560px,100%);max-height:100%;overflow:auto;padding:16px;box-shadow:0 20px 50px rgba(0,0,0,.3)}'
    + '.tt-ocm h4{margin:0 0 4px;font-size:16px}.tt-ocm .m{font-size:12.5px;color:#64748b;margin-bottom:12px}'
    + '.tt-ocm .g{border:1px solid #e2e8f0;border-radius:10px;padding:10px;margin-bottom:10px;background:#f8fafc}'
    + '.tt-ocm .gh,.tt-ocm .it{display:flex;gap:6px;align-items:center;margin-bottom:6px}'
    + '.tt-ocm input{padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;min-height:40px;min-width:0}'
    + '.tt-ocm .gh input{flex:1;font-weight:700}.tt-ocm .it input.l{flex:1}.tt-ocm .it input.a{width:120px;text-align:right}'
    + '.tt-ocm .it{padding-left:14px}'
    + '.tt-ocm button{font:inherit;border:1px solid #cbd5e1;background:#fff;border-radius:8px;padding:6px 12px;cursor:pointer;min-height:40px}'
    + '.tt-ocm button.x{color:#b91c1c;min-width:40px}.tt-ocm button.pri{background:#1f3a5f;border-color:#1f3a5f;color:#fff;font-weight:700}'
    + '.tt-ocm .ft{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:12px}.tt-ocm .ft b{flex:1}'
    + '.tt-ocm .err{color:#b91c1c;font-size:13px;min-height:18px}'
    + '.tt-kb:hover{background:#d1fae5}.tt-kb:focus-visible{outline:2px solid #047857;outline-offset:1px}'
    + '.tt-pop td .c{display:block;font-size:11px;color:#64748b}'
    + '.tt-pop{position:fixed;z-index:50;background:#fff;border:1px solid #cbd5e1;border-radius:10px;box-shadow:0 10px 30px rgba(15,23,42,.18);padding:10px 12px;min-width:240px;max-width:340px;font-size:13px;color:#0f172a}'
    + '.tt-pop h4{margin:0 0 6px;font-size:13px}'
    + '.tt-pop table{width:100%;border-collapse:collapse;font-size:13px}'
    + '.tt-pop td{padding:3px 0;border:0;text-align:left;white-space:normal;background:none}'
    + '.tt-pop td.a{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;padding-left:12px}'
    + '.tt-pop tr.t td{border-top:1px solid #cbd5e1;font-weight:700}'
    + '.tt-pop .m{color:#64748b;font-size:12px;margin-top:6px}'
    + '.tt-colpick{position:fixed;z-index:50;background:#fff;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 10px 30px rgba(15,23,42,.18);padding:12px;width:min(520px,calc(100vw - 24px));max-height:70vh;overflow:auto;font-size:13px}'
    + '.tt-colpick h4{margin:0 0 8px;font-size:14px}'
    + '.tt-colpick .g{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:4px 10px}'
    + '.tt-colpick label{display:flex;align-items:center;gap:6px;padding:4px 2px;cursor:pointer;min-height:30px}'
    + '.tt-colpick .a{display:flex;gap:8px;justify-content:flex-end;margin-top:10px;flex-wrap:wrap}'
    + '.tt-img{background:#06c755;border-color:#06c755;color:#fff}'
    + '@media (max-width:640px){.tt-wrap{max-height:calc(100vh - 290px)}.tt table{font-size:12.5px}}';

  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
  function money(n){ return Number(n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}); }
  /** ยอดในรายการค่าใช้จ่ายอื่น ๆ — ไม่มีสตางค์ไม่ต้องแสดง .00 (1,000 · 1,000.50) */
  function money0(n){ return Number(n||0).toLocaleString('en-US',{maximumFractionDigits:2}); }
  function dmy(v){ var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v||'')); return m ? (+m[3])+'/'+(+m[2])+'/'+m[1] : String(v||''); }
  function stamp(iso){
    var d=new Date(iso); if(isNaN(d)) return '';
    return String(d.getDate()).padStart(2,'0')+'/'+String(d.getMonth()+1).padStart(2,'0')+'/'+d.getFullYear()+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
  }
  /** สถานะเอกสาร (row.docs จาก doc-status.ts) — DO · E-Office (กดเปิดไฟล์) · ใบขน (ปุ่มติ๊กเอง) */
  var PILL='display:inline-block;font-size:11px;line-height:1.6;padding:0 7px;border-radius:999px;margin:1px 2px;white-space:nowrap;text-decoration:none;border:0;font-family:inherit;';
  var P_OK=PILL+'background:#dcfce7;color:#166534;', P_NO=PILL+'background:#fee2e2;color:#b91c1c;', P_GRAY=PILL+'background:#e5e7eb;color:#4b5563;';
  function docsCell(row, at){
    var d=row.docs||{}, m=d.declMark;
    var DO={ yes:['✓ DO',P_OK], no:['✗ DO',P_NO], notfound:['DO ไม่พบใน KOLA',P_GRAY] }[d.do] || ['? DO',P_GRAY];
    var eo=d.eoffice ? (d.eoffice.url ? '<a style="'+P_OK+'" href="'+esc(d.eoffice.url)+'" target="_blank" rel="noopener" title="'+esc(d.eoffice.fileName)+'">✓ E-Office</a>'
      : '<span style="'+P_OK+'">✓ E-Office</span>') : '<span style="'+P_NO+'">✗ E-Office</span>';
    var tip=m ? 'ติ๊กโดย '+m.by+' • '+stamp(m.at)+' — กดเพื่อเอาติ๊กออก' : 'กดเพื่อติ๊กว่ามีใบขนแล้ว';
    var decl='<button type="button" class="tt-decl" data-i="'+at+'" style="'+(m?P_OK:P_GRAY)+'cursor:pointer" title="'+esc(tip)+'">'+(m?'✓ ใบขน':'+ ใบขน')+'</button>';
    return '<td class="tt-docs"><span style="'+DO[1]+'">'+DO[0]+'</span>'+eo+decl+'</td>';
  }
  function docsText(row){
    var d=row.docs||{};
    return ({ yes:'DO ✓', no:'DO ✗' }[d.do] || 'DO ?')+'  E-Office '+(d.eoffice?'✓':'✗')+(d.declMark?'  ใบขน ✓':'');
  }
  function isEmpty(col, v){
    if(col.t==='docs') return false;
    if(col.t==='money'||col.t==='qty') return !(Number(v)>0);
    if(col.t==='bool') return !v;
    if(col.t==='star') return String(v||'').indexOf('*')<0;
    return !String(v==null?'':v).trim();
  }
  /** แลก DO จาก KOLA มีค่าแลก DO ล่าช้ารวมอยู่ไหม (แยกรายการใน row.kola.lines) */
  function doLate(r){ return ((r.kola && r.kola.lines) || []).some(function(l){ return l.col==='doFee' && /ล่าช้า/.test(l.label||''); }); }
  /**
   * ค่าใช้จ่ายอื่นของงานนี้จาก ERP KOLA นอกจาก "ค่า DO" (ค่ามัดจำตู้ไม่นับ — ไม่ถูกส่งมาอยู่แล้ว kola-do-pay.ts chargeColumn)
   * ไม่มี = ช่องแลก DO แสดงตัวเลขปกติ · มี = มีปุ่ม "รายละเอียด" ให้กดดู (ผู้ใช้กำหนด 8 ธ.ค. 69)
   */
  function kolaExtras(r){ return ((r.kola && r.kola.lines) || []).filter(function(l){ return !(l.col==='doFee' && l.label==='ค่า DO'); }); }
  function cell(col, row){
    var v=row[col.k];
    if(col.k==='_where') return '<td class="tt-where">'+esc(row.source)+'<br>'+esc(row.sheet)+'</td>';
    if(col.t==='money') return '<td class="n'+(col.red?' red':'')+'">'+(Number(v)>0?money(v):'')+'</td>';
    if(col.t==='qty') return '<td class="n">'+(Number(v)>0?Math.round(Number(v)).toLocaleString('en-US'):'')+'</td>';
    // หมายเหตุ: แสดงแค่เครื่องหมาย * (นับใบหัก ณ ที่จ่าย) ไม่แสดงคำอธิบาย/ยอดที่แยกไปอยู่ในคอลัมน์ของตัวเองแล้ว
    if(col.t==='star') return '<td>'+esc((String(v||'').match(/\*/g)||[]).join(''))+'</td>';
    if(col.t==='date') return '<td>'+esc(dmy(v))+'</td>';
    if(col.t==='bool') return '<td>'+(v?'✓':'')+'</td>';
    if(col.t==='stack') return '<td class="st">'+esc(v)+'</td>';
    if(col.t==='wide') return '<td class="w">'+esc(v)+'</td>';
    if(col.t==='wrap') return '<td class="r">'+esc(v)+'</td>';
    return '<td>'+esc(v)+'</td>';
  }
  function injectCss(){
    if(document.getElementById('tt-css')) return;
    var s=document.createElement('style'); s.id='tt-css'; s.textContent=CSS; document.head.appendChild(s);
  }

  function mount(root, opts){
    injectCss();
    var st={ tabs:[], source:'', sheet:'', rows:[], q:'', searching:false, loading:false, hideEmpty:false, ship:'', day:'', canEdit:false, shippers:[], view:savedView(), custom:savedCols() };
    root.classList.add('tt');
    root.innerHTML = ''
      + '<div class="tt-bar"><div class="tt-seg" role="group" aria-label="ไฟล์"></div>'
      + '<select class="tt-sheet" aria-label="เดือน (แท็บในชีต)"></select>'
      + '<select class="tt-ship" aria-label="ชิปปิ้ง"><option value="">ทุกชิปปิ้ง</option></select>'
      + '<select class="tt-day" aria-label="วันที่ TRANSPORT"><option value="">ทุกวัน TRANSPORT</option></select>'
      + '<button type="button" class="tt-btn tt-reload" title="โหลดข้อมูลล่าสุดจากระบบ">โหลดใหม่</button></div>'
      + '<div class="tt-bar"><input type="search" class="tt-q" placeholder="ค้นหา BL / ตู้ / ชิปเปอร์ / คนรถ / หมายเหตุ" aria-label="ค้นหา">'
      + '<button type="button" class="tt-btn tt-all" title="ค้นหาทุกเดือนทุกไฟล์ (อย่างน้อย 3 ตัวอักษร)">🔎 ค้นทุกเดือน</button>'
      + '<span class="tt-view">มุมมอง <span class="tt-seg tt-views" role="group" aria-label="มุมมองคอลัมน์">'
      +   VIEWS.map(function(v){ return '<button type="button" data-v="'+v.id+'">'+esc(v.label)+'</button>'; }).join('')+'</span></span>'
      + '<button type="button" class="tt-btn tt-cols" title="ติ๊กเลือกคอลัมน์ที่จะแสดงเอง">⚙ เลือกคอลัมน์</button>'
      + '<label class="tt-chk"><input type="checkbox" class="tt-hide"> ซ่อนคอลัมน์ว่าง</label>'
      + '<button type="button" class="tt-btn tt-img" title="สร้างรูปตารางตามแถวและคอลัมน์ที่แสดงอยู่ ไว้ส่งไลน์">🖼 สร้างรูปส่งไลน์</button></div>'
      + '<div class="tt-info"></div><div class="tt-wrap"></div>';
    var $ = function(sel){ return root.querySelector(sel); };

    function load(params){
      st.loading=true; info('กำลังโหลด…');
      var payload={ action:'transportTable', token:opts.token };
      for(var k in params) payload[k]=params[k];
      return opts.api(payload).then(function(res){
        st.loading=false;
        if(!res || !res.ok){
          var e=res&&res.error;
          info(e==='search_too_short' ? 'พิมพ์อย่างน้อย 3 ตัวอักษรเพื่อค้นทุกเดือน'
            : (e==='session_expired'||e==='invalid_token'||e==='no_token') ? 'หมดเวลาเข้าสู่ระบบ — กรุณาเข้าสู่ระบบใหม่'
            : e==='forbidden' ? 'บัญชีนี้ไม่มีสิทธิ์ดูตารางขนส่ง' : 'โหลดไม่สำเร็จ: '+(e||'ไม่ทราบสาเหตุ'));
          return;
        }
        st.tabs=res.tabs||[]; st.rows=res.rows||[];
        st.canEdit=!!res.canEdit; st.canEditOther=!!res.canEditOther; st.shippers=res.shippers||[]; st.costsHidden=!!res.costsHidden;
        if(res.q){ st.searching=true; st.q=res.q; st.truncated=!!res.truncated; }
        else { st.searching=false; st.q=''; st.source=res.source; st.sheet=res.sheet; st.system=!!res.system; }
        st.ship=''; st.day='';
        renderBar(); render();
      }).catch(function(){ st.loading=false; info('โหลดไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วกด "โหลดใหม่"'); });
    }
    function info(html){ $('.tt-info').innerHTML=html; }

    function renderBar(){
      var sources=[]; st.tabs.forEach(function(t){ if(sources.indexOf(t.source)<0) sources.push(t.source); });
      $('.tt-seg').innerHTML=sources.map(function(s){
        return '<button type="button" data-s="'+esc(s)+'" class="'+(!st.searching&&s===st.source?'on':'')+'" aria-pressed="'+(!st.searching&&s===st.source)+'">'+esc(s)+'</button>';
      }).join('');
      var mine=st.tabs.filter(function(t){ return t.source===st.source; });
      $('.tt-sheet').innerHTML=mine.map(function(t){
        return '<option value="'+esc(t.sheet)+'"'+(t.sheet===st.sheet?' selected':'')+'>'+esc(t.sheet)+' ('+(t.bls||t.rows)+' BL)</option>';
      }).join('');
      $('.tt-sheet').disabled=st.searching;
      var ships={}; st.rows.forEach(function(r){ var s=String(r.shipping||'').trim(); if(s) ships[s]=(ships[s]||0)+1; });
      $('.tt-ship').innerHTML='<option value="">ทุกชิปปิ้ง</option>'+Object.keys(ships).sort().map(function(s){
        return '<option value="'+esc(s)+'"'+(s===st.ship?' selected':'')+'>'+esc(s)+' ('+ships[s]+')</option>';
      }).join('');
      var days={}; st.rows.forEach(function(r){ if(r.transportDate) days[r.transportDate]=(days[r.transportDate]||0)+1; });
      $('.tt-day').innerHTML='<option value="">ทุกวัน TRANSPORT</option>'+Object.keys(days).sort().map(function(d){
        return '<option value="'+esc(d)+'"'+(d===st.day?' selected':'')+'>'+esc(dmy(d))+' ('+days[d]+' BL)</option>';
      }).join('');
    }

    function visibleRows(){
      var q=$('.tt-q').value.trim().toLowerCase();
      return st.rows.filter(function(r){
        if(st.ship && String(r.shipping||'').trim()!==st.ship) return false;
        if(st.day && r.transportDate!==st.day) return false;
        if(!q || st.searching) return true;
        return [r.bl,r.containerNo,r.customer,r.shipping,r.driver,r.note,r.vessel,r.port,r.invoiceNo].join(' ').toLowerCase().indexOf(q)>=0;
      });
    }

    function viewCols(){
      var v=VIEWS.filter(function(x){ return x.id===st.view; })[0];
      var keys=v && v.id==='custom' ? st.custom : (v && v.keys);
      return allowedCols().filter(function(c){ return !keys || keys.indexOf(c.k)>=0; });
    }
    function markView(){
      Array.prototype.forEach.call(root.querySelectorAll('.tt-views button'), function(b){
        var on=b.getAttribute('data-v')===st.view; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
      });
    }
    function allowedCols(){
      if(!st.costsHidden) return COLS;
      return COLS.filter(function(c){ return ACCOUNT_COLS.indexOf(c.k)<0; }).map(function(c){ return c.k==='doFee' ? STATUS_COL : c; });
    }
    function shownCols(rows){
      return viewCols().filter(function(c){
        if(!st.hideEmpty) return true;
        return rows.some(function(r){ return !isEmpty(c, r[c.k]); });
      });
    }
    // ---- เลือกคอลัมน์เอง ----
    var picker=null;
    function closePicker(){ if(picker){ picker.remove(); picker=null; } }
    function openPicker(btn){
      if(picker){ closePicker(); return; }
      closePop();
      var cur=viewCols().map(function(c){ return c.k; });
      picker=document.createElement('div'); picker.className='tt-colpick'; picker.setAttribute('role','dialog'); picker.setAttribute('aria-label','เลือกคอลัมน์');
      picker.innerHTML='<h4>เลือกคอลัมน์ที่จะแสดง</h4>'+(st.costsHidden?'<div style="color:#64748b;margin:-4px 0 8px">คอลัมน์ค่าใช้จ่าย (DEM … คชจ. อื่นๆ) ฝ่ายบัญชีดูได้เท่านั้น</div>':'')+'<div class="g">'+allowedCols().map(function(c){
        return '<label><input type="checkbox" value="'+c.k+'"'+(cur.indexOf(c.k)>=0?' checked':'')+'> '+esc(c.h)+'</label>';
      }).join('')+'</div><div class="a"><button type="button" class="tt-btn" data-p="all">เลือกทั้งหมด</button>'
        +'<button type="button" class="tt-btn" data-p="none">ล้าง</button><button type="button" class="tt-btn" data-p="close">เสร็จ</button></div>';
      document.body.appendChild(picker);
      var r=btn.getBoundingClientRect();
      picker.style.left=Math.max(12, Math.min(r.left, innerWidth-picker.offsetWidth-12))+'px';
      picker.style.top=Math.max(12, Math.min(r.bottom+6, innerHeight-picker.offsetHeight-12))+'px';
      function apply(){
        var keys=[].map.call(picker.querySelectorAll('input:checked'), function(i){ return i.value; });
        st.custom=keys.length?keys:['bl']; st.view='custom';
        try { localStorage.setItem(COLS_KEY, JSON.stringify(st.custom)); localStorage.setItem(VIEW_KEY, 'custom'); } catch(e){}
        render();
      }
      picker.addEventListener('change', apply);
      picker.addEventListener('click', function(e){
        var a=e.target.getAttribute && e.target.getAttribute('data-p'); if(!a) return;
        if(a==='close') return closePicker();
        [].forEach.call(picker.querySelectorAll('input'), function(i){ i.checked=a==='all' || (a==='none' && i.value==='bl'); });
        apply();
      });
    }
    // ---- รูปส่งไลน์ ----
    function imgCell(c, r){
      var v=r[c.k];
      if(c.t==='docs') return docsText(r);
      if(c.t==='money') return Number(v)>0 ? money(v) : '';
      if(c.t==='qty') return Number(v)>0 ? { t:String(Math.round(Number(v))), bold:true } : '';
      if(c.t==='date') return dmy(v);
      if(c.t==='bool') return v ? '✓' : '';
      if(c.t==='star') return (String(v||'').match(/\*/g)||[]).join('');
      if(c.k==='bl') return { t:String(v||''), bold:true };
      return String(v==null?'':v);
    }
    function makeImage(btn){
      if(!global.TableImage){ msg('โหลดตัวสร้างรูปไม่สำเร็จ — รีเฟรชหน้า'); return; }
      var rows=visibleRows(), cols=shownCols(rows);
      if(!rows.length){ msg('ไม่มีแถวให้สร้างรูป'); return; }
      if(rows.length>200){ msg('แถวเยอะเกินไป ('+rows.length+' BL) — เลือกวันที่ TRANSPORT หรือชิปปิ้งก่อน (ไม่เกิน 200 BL)'); return; }
      var view=VIEWS.filter(function(x){ return x.id===st.view; })[0];
      var days=[]; rows.forEach(function(r){ if(r.transportDate && days.indexOf(r.transportDate)<0) days.push(r.transportDate); });
      days.sort();
      var boxes=rows.reduce(function(n,r){ return n+(Number(r.quantity)||0); },0);
      var when=days.length===1 ? '' : (days.length ? 'TRANSPORT '+dmy(days[0])+' – '+dmy(days[days.length-1]) : '');
      var title=(view && view.id==='dest' ? 'แจ้งปลายทาง' : 'ตารางขนส่ง')+(days.length===1?' '+dmy(days[0]):'');
      var ALIGN={ customer:'left', bl:'left', note:'left' };
      if(btn) btn.disabled=true;
      global.TableImage.draw({
        title:title, subtitle:[st.searching?'ผลค้นหา "'+st.q+'"':st.source, when, st.ship?'ชิปปิ้ง '+st.ship:''].filter(Boolean).join(' • '),
        badge:boxes+' ตู้',
        sections:[{ title:rows.length+' BL', tone:'slate', meta:boxes+' ตู้',
          columns:[{ h:'#', align:'center', min:44 }].concat(cols.map(function(c){
            return { h:c.h, align:ALIGN[c.k] || (c.t==='money'?'right':'center'), min:c.k==='bl'?170:60, max:c.t==='wrap'?260:(c.k==='note'?260:420) };
          })),
          rows:rows.map(function(r,i){ return { band:i%2===1, cells:[String(i+1)].concat(cols.map(function(c){ return imgCell(c, r); })) }; }) }],
        footer:'ERP SHIPME • สร้าง '+new Date().toLocaleString('th-TH',{day:'numeric',month:'short',year:'2-digit',hour:'2-digit',minute:'2-digit'})
      }).then(function(cv){ global.TableImage.show(cv, (view && view.id==='dest'?'dest-':'transport-')+(days.length===1?days[0]:'table')+'.png'); })
        .catch(function(){ msg('สร้างรูปไม่สำเร็จ'); })
        .then(function(){ if(btn) btn.disabled=false; });
    }
    function render(){
      closePop();
      markView();
      var rows=visibleRows();
      var cols=(st.searching?[SOURCE_COL]:[]).concat(shownCols(rows));
      if(!rows.length) cols=(st.searching?[SOURCE_COL]:[]).concat(viewCols().slice(0,8));
      var tab=st.tabs.filter(function(t){ return t.source===st.source && t.sheet===st.sheet; })[0];
      var boxes=rows.reduce(function(n,r){ return n+(Number(r.quantity)||0); },0);
      var head = st.searching
        ? 'ผลค้นหา "<b>'+esc(st.q)+'</b>" ทุกเดือน • '+rows.length+' BL'+(st.truncated?' (แสดง 300 BL แรก — พิมพ์ให้เจาะจงขึ้น)':'')+' • <a href="#" class="tt-back">กลับไปดูรายเดือน</a>'
        : '<b>'+esc(st.source)+' — '+esc(st.sheet)+'</b> • '+rows.length+(rows.length!==st.rows.length?' จาก '+st.rows.length:'')+' BL • '+boxes.toLocaleString('en-US')+' ตู้'
          +(tab&&tab.from?' • วันที่ '+dmy(tab.from)+' – '+dmy(tab.to):'')
          +(st.system?' • <b style="color:#047857">ข้อมูลจากระบบ</b> (Transport Request + ใบปิดบัญชี + ใบแจ้งหนี้)':'')
          +(tab&&tab.syncedAt?(st.system?' • อัปเดตล่าสุด ':' • อัปเดตจากชีตล่าสุด ')+stamp(tab.syncedAt):'');
      if(st.costsHidden) head+='<br><span style="color:#475569">สถานะ = DO / E-Office จากแพลนงาน • กด “+ ใบขน” เพื่อติ๊กว่ามีใบขนแล้ว</span>';
      else if(rows.some(function(r){ return r.system; })){
        head+=rows.some(function(r){ return r.kolaDo==='unknown'; })
          ? '<br><span style="color:#b45309">⚠ ดึงยอดชำระค่าแลก DO จาก ERP KOLA ไม่ได้ตอนนี้ — แลก DO / DEM / Detention แสดงยอดที่บันทึกในระบบ กด "โหลดใหม่" อีกครั้ง</span>'
          : '<br><span style="color:#047857">แลก DO / DEM / Detention = ยอดชำระที่ตั้งเบิกแล้วใน ERP KOLA (แลก DO ที่มีค่าใช้จ่ายอื่นด้วย มีปุ่ม "รายละเอียด" · DEM / Detention ตัวเลขขีดเส้นใต้ กดดูแยกรายการ)</span>';
      }
      if(st.canEdit && rows.some(function(r){ return r.system; }))
        head+='<br>✏️ <b>ADMIN</b>: คลิกช่องเพื่อแก้ — Enter หรือคลิกที่อื่น = บันทึก • Esc ยกเลิก • เลขตู้/หมายเหตุ ขึ้นบรรทัดใหม่ได้ (Ctrl+Enter บันทึก) (ค่านายตรวจ / ER / น็อคตู้ / ยางเกิน / สำแดงเท็จ / เลขที่ใบแจ้งหนี้ ดึงอัตโนมัติ แก้ไม่ได้)';
      if(rows.some(function(r){ return Number(r.otDuty)>0; }))
        head+='<br><span style="background:#fca5a5;color:#7f1d1d;font-weight:700;padding:0 6px;border-radius:4px">ค่าล่วงเวลาพื้นแดง</span> = มีเวรขอล่วงเวลา (ไม่รวมปิดบัญชี · เมนูแพลนงาน) — ชี้ที่ช่องดูยอดแยกกับใบปิดบัญชี';
      info(head+'<span class="tt-msg"></span>');
      var back=$('.tt-back'); if(back) back.addEventListener('click',function(e){ e.preventDefault(); $('.tt-q').value=''; load({ source:st.source, sheet:st.sheet }); });
      if(!rows.length){
        $('.tt-wrap').innerHTML='<div class="tt-empty">'+(st.rows.length?'ไม่มีแถวที่ตรงกับตัวกรอง':'ไม่มีข้อมูล')+'</div>';
        return;
      }
      var totals={}; cols.forEach(function(c){ if(c.t==='money'||c.t==='qty') totals[c.k]=rows.reduce(function(s,r){ return s+(Number(r[c.k])||0); },0); });
      var html='<table><thead><tr><th style="background:#e2e8f0;min-width:36px">#</th>'+cols.map(function(c){
        return '<th'+(c.hr?' class="hr"':'')+' style="background:'+c.g+'">'+esc(c.h)+'</th>';
      }).join('')+'</tr></thead><tbody>';
      rows.forEach(function(r,i){
        var at=st.rows.indexOf(r), ed=st.canEdit && r.system;
        var kc=(r.kola && r.kola.cols) || [];
        html+='<tr><td class="ix">'+(i+1)+'</td>'+cols.map(function(c){ return otDutyMark(c, r, (function(){
          if(c.t==='docs') return docsCell(r, at);
          // คชจ. อื่นๆ ที่ ADMIN เพิ่มเป็นหัวข้อ + รายการย่อย — แสดงทุกหัวข้อในช่อง (ผู้ใช้กำหนด 9 ธ.ค. 69)
          // ADMIN + ฝ่ายบัญชี (canEditOther) ใส่ คชจ. อื่นๆ ได้
          var oed=(st.canEdit || st.canEditOther) && r.system;
          if(c.k==='otherFee' && r.system && (r.otherCosts||[]).length) return otherCell(r, at, oed);
          var h=cell(c,r);
          if(c.k==='otherFee' && oed) h=h.replace('</td>', '<div><button type="button" class="tt-ob" data-i="'+at+'" title="เพิ่มหัวข้อค่าใช้จ่ายอื่น ๆ พร้อมรายการย่อย">＋ ค่าใช้จ่ายอื่น</button></div></td>');
          // ยอดจาก ERP KOLA — กดดูแยกรายการ (ไม่ใช่ช่องแก้)
          if(kc.indexOf(c.k)>=0){
            // แลก DO จาก KOLA ที่มีแค่ค่า DO (ไม่มีค่าแลก DO ล่าช้า) ไม่ต้องเน้นสีแดง (ผู้ใช้กำหนด 3 ธ.ค. 69)
            if(c.k==='doFee'){
              if(!doLate(r)) h=h.replace(' red"','"');
              // มีแค่ค่า DO = ตัวเลขปกติ (ไม่ใช่ช่องกด) · มีค่าใช้จ่ายอื่นด้วย = ปุ่มดูรายละเอียดทุกรายการของงานนี้
              if(!kolaExtras(r).length) return h;
              return h.replace('</td>', '<button type="button" class="tt-kb" data-i="'+at+'" title="ดูรายละเอียดค่าใช้จ่ายจาก ERP KOLA">รายละเอียด</button></td>');
            }
            return h.replace('<td class="', '<td data-i="'+at+'" data-bd="'+c.k+'" title="ยอดจาก ERP KOLA — กดดูแยกรายการ" class="kv ');
          }
          if(!ed || !EDIT[c.k]) return h;
          var attr=' data-i="'+at+'" data-k="'+c.k+'" title="คลิกเพื่อแก้"';
          return /^<td class="/.test(h) ? h.replace('<td class="', '<td'+attr+' class="ed ') : h.replace('<td', '<td'+attr+' class="ed"');
        })()); }).join('')+'</tr>';
      });
      html+='</tbody><tfoot><tr><td></td>'+cols.map(function(c,i){
        if(c.k in totals) return '<td class="n">'+(c.t==='qty'?Math.round(totals[c.k]).toLocaleString('en-US'):money(totals[c.k]))+'</td>';
        return i===0?'<td>รวม '+rows.length+' BL</td>':'<td></td>';
      }).join('')+'</tr></tfoot></table>';
      $('.tt-wrap').innerHTML=html;
    }

    /**
     * ค่าล่วงเวลาที่มาจากเวรขอล่วงเวลา (ไม่รวมปิดบัญชี) — พื้นแดงให้เด่น แยกจากค่าล่วงเวลาในใบปิดบัญชีชิปปิ้ง (ผู้ใช้กำหนด 9 ธ.ค. 69)
     * r.otDuty = ยอดเวรขอล่วงเวลาของแถว (systemRows) · ยอดในช่อง = ใบปิดบัญชี + เวรขอล่วงเวลา
     */
    function otDutyMark(c, r, h){
      var duty=Number(r.otDuty)||0;
      if(c.k!=='overtime' || !(duty>0)) return h;
      var rest=Math.max(0, (Number(r.overtime)||0)-duty);
      var tip='เวรขอล่วงเวลา '+money(duty)+' บาท'+(rest>0?' + ใบปิดบัญชี '+money(rest)+' บาท':'');
      var style='background:#fca5a5;color:#7f1d1d;font-weight:700;-webkit-print-color-adjust:exact;print-color-adjust:exact';
      if(/^<td[^>]*\stitle="/.test(h)) h=h.replace(/(^<td[^>]*\stitle=")([^"]*)"/, function(m, a, t){ return a+esc(tip)+' · '+t+'"'; });
      else h=h.replace(/^<td/, '<td title="'+esc(tip)+'"');
      return h.replace(/^<td/, '<td style="'+style+'"');
    }

    /** ช่อง คชจ. อื่นๆ ที่มีหัวข้อ: หัวข้อตัวหนา + "- รายการ ยอด" · ยอดจาก ERP KOLA เป็นปุ่มดูแยกรายการ · หลายบรรทัดมียอดรวมท้าย */
    function otherCell(r, at, ed){
      var groups=r.otherCosts||[], kola=Number(r.otherKola)||0, h='';
      groups.forEach(function(g){
        h+='<div class="tt-oc-g">'+(g.topic?'<b>'+esc(g.topic)+'</b>':'')+(g.items||[]).map(function(it){
          return '<div>- '+esc(it.label||'')+(Number(it.amount)>0?' '+money0(it.amount):'')+'</div>';
        }).join('')+'</div>';
      });
      if(kola>0) h+='<div><button type="button" class="tt-kb" style="margin:4px 0 0" data-i="'+at+'" data-bd="otherFee" title="ยอดจาก ERP KOLA — กดดูแยกรายการ">ERP KOLA '+money0(kola)+'</button></div>';
      var n=groups.reduce(function(a,g){ return a+(g.items||[]).filter(function(it){ return Number(it.amount)>0; }).length; },0)+(kola>0?1:0);
      if(n>1) h+='<div class="tt-oc-t">รวม '+money(r.otherFee)+'</div>';
      if(ed) h+='<div><button type="button" class="tt-ob" data-i="'+at+'">✏️ แก้ค่าใช้จ่ายอื่น</button></div>';
      return '<td class="oc">'+h+'</td>';
    }
    /** หน้าต่างเพิ่ม / แก้ค่าใช้จ่ายอื่น ๆ (ADMIN) — หัวข้อ + รายการย่อย → API updateTransportRecord field otherCosts */
    function openOtherCosts(row){
      closePop();
      var back=document.createElement('div'); back.className='tt-ocm-back';
      back.innerHTML='<div class="tt-ocm" role="dialog" aria-modal="true" aria-label="ค่าใช้จ่ายอื่น ๆ">'+
        '<h4>ค่าใช้จ่ายอื่น ๆ — '+esc(row.bl)+'</h4>'+
        '<div class="m">ใส่หัวข้อ (เช่น SHOULD BE · ยกเลิกใบขน) แล้วกรอกรายการย่อยของหัวข้อนั้น — ยอดรวมเข้าช่อง คชจ. อื่นๆ'+
          (Number(row.otherKola)>0?' (รวมกับยอดจาก ERP KOLA '+money0(row.otherKola)+')':'')+'</div>'+
        '<div class="gs"></div><button type="button" data-a="addg">＋ เพิ่มหัวข้อ</button>'+
        '<div class="ft"><b class="sum"></b><button type="button" data-a="cancel">ยกเลิก</button><button type="button" class="pri" data-a="save">💾 บันทึก</button></div>'+
        '<div class="err" aria-live="polite"></div></div>';
      document.body.appendChild(back);
      var box=back.querySelector('.gs');
      function itemHtml(it){
        return '<div class="it"><input class="l" placeholder="รายการ เช่น ค่าธรรมเนียม" maxlength="80" value="'+esc(it.label||'')+'">'+
          '<input class="a" inputmode="decimal" placeholder="ยอด" value="'+(Number(it.amount)>0?esc(String(it.amount)):'')+'">'+
          '<button type="button" class="x" data-a="deli" aria-label="ลบรายการ">×</button></div>';
      }
      function groupHtml(g){
        return '<div class="g"><div class="gh"><input class="t" placeholder="หัวข้อ เช่น SHOULD BE" maxlength="80" value="'+esc(g.topic||'')+'">'+
          '<button type="button" class="x" data-a="delg" aria-label="ลบหัวข้อ">ลบหัวข้อ</button></div>'+
          '<div class="its">'+((g.items&&g.items.length?g.items:[{}]).map(itemHtml).join(''))+'</div>'+
          '<button type="button" data-a="addi">＋ รายการย่อย</button></div>';
      }
      box.innerHTML=((row.otherCosts&&row.otherCosts.length)?row.otherCosts:[{ topic:'', items:[{}] }]).map(groupHtml).join('');
      function num(v){ var s=String(v||'').replace(/,/g,'').trim(); return s===''?0:Number(s); }
      function collect(){
        return [].map.call(box.querySelectorAll('.g'), function(g){
          return { topic:g.querySelector('.t').value.trim(), items:[].map.call(g.querySelectorAll('.it'), function(it){
            return { label:it.querySelector('.l').value.trim(), amount:it.querySelector('.a').value };
          }) };
        });
      }
      function bad(){
        return [].some.call(box.querySelectorAll('.it .a'), function(a){ var n=num(a.value); return !isFinite(n) || n<0; });
      }
      function sum(){
        var t=0; [].forEach.call(box.querySelectorAll('.it .a'), function(a){ var n=num(a.value); if(isFinite(n)&&n>0) t+=n; });
        back.querySelector('.sum').textContent='รวม '+money0(t)+' บาท'+(Number(row.otherKola)>0?' (+ ERP KOLA '+money0(row.otherKola)+')':'');
      }
      sum();
      function close(){ back.remove(); document.removeEventListener('keydown', onKey); }
      function onKey(e){ if(e.key==='Escape') close(); }
      document.addEventListener('keydown', onKey);
      back.addEventListener('input', sum);
      back.addEventListener('click', function(e){
        if(e.target===back) return close();
        var b=e.target.closest && e.target.closest('button[data-a]'); if(!b) return;
        var a=b.getAttribute('data-a');
        if(a==='cancel') return close();
        if(a==='addg'){ box.insertAdjacentHTML('beforeend', groupHtml({ items:[{}] })); var ts=box.querySelectorAll('.g .t'); ts[ts.length-1].focus(); return; }
        if(a==='delg'){ b.closest('.g').remove(); sum(); return; }
        if(a==='addi'){ var its=b.closest('.g').querySelector('.its'); its.insertAdjacentHTML('beforeend', itemHtml({})); var ls=its.querySelectorAll('.l'); ls[ls.length-1].focus(); return; }
        if(a==='deli'){ b.closest('.it').remove(); sum(); return; }
        if(a==='save'){
          var err=back.querySelector('.err');
          if(bad()){ err.textContent='ยอดต้องเป็นตัวเลขไม่ติดลบ'; return; }
          b.disabled=true; err.textContent='';
          opts.api({ action:'updateTransportRecord', token:opts.token, id:row.id, field:'otherCosts', value:collect() }).then(function(res){
            b.disabled=false;
            if(!res || !res.ok){ err.textContent='บันทึกไม่สำเร็จ: '+(EDIT_ERR[res&&res.error]||(res&&res.error)||'ไม่ทราบสาเหตุ'); return; }
            var i=st.rows.indexOf(row);
            if(res.hidden){ if(i>=0) st.rows.splice(i,1); }
            else if(i>=0) st.rows[i]=Object.assign({}, row, res.row);
            close(); render(); msg('บันทึกค่าใช้จ่ายอื่นแล้ว', true);
          }).catch(function(){ b.disabled=false; err.textContent='เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ — ยังไม่บันทึก'; });
        }
      });
      var first=box.querySelector('.t'); if(first) first.focus();
    }

    function msg(text, ok){
      var m=$('.tt-msg'); if(!m) return;
      m.style.color=ok?'#047857':'#b91c1c'; m.textContent=text ? ' • '+text : '';
    }
    // ---- ADMIN แก้ช่อง ----
    function openEditor(td){
      if(td.classList.contains('editing')) return;
      var row=st.rows[+td.getAttribute('data-i')], k=td.getAttribute('data-k'), kind=EDIT[k];
      if(!row || !kind) return;
      var cur=k==='shipping' ? (row.username||'') : (k==='importPort' ? row.importPort : row[k]);
      if(kind==='money'||kind==='int') cur=Number(cur)>0 ? String(cur) : '';
      var html;
      if(kind==='ship'){
        html='<select><option value="">— ไม่ระบุ —</option>'+st.shippers.map(function(s){
          return '<option value="'+esc(s.username)+'"'+(s.username.toLowerCase()===String(cur).toLowerCase()?' selected':'')+'>'+esc(s.label)+'</option>';
        }).join('')+'</select>';
      } else if(kind==='area') html='<textarea>'+esc(cur)+'</textarea>';
      else html='<input type="'+(kind==='date'?'date':'text')+'"'+(kind==='money'||kind==='int'?' inputmode="decimal"':'')+' value="'+esc(cur)+'">';
      td.classList.add('editing'); td.innerHTML=html;
      var el=td.firstChild, done=false;
      el.focus(); if(el.select && kind!=='date') el.select();
      function finish(save){
        if(done) return; done=true;
        var v=el.value;
        if(!save || String(v)===String(cur==null?'':cur)){ render(); return; }
        td.classList.add('saving');
        opts.api({ action:'updateTransportRecord', token:opts.token, id:row.id, field:k, value:v }).then(function(res){
          if(!res || !res.ok){ render(); msg('บันทึกไม่สำเร็จ: '+(EDIT_ERR[res&&res.error]||(res&&res.error)||'ไม่ทราบสาเหตุ')); return; }
          var i=st.rows.indexOf(row);
          if(res.hidden){
            if(i>=0) st.rows.splice(i,1);
            render(); msg('บันทึกแล้ว — แถวนี้ย้ายไปวัน/เดือนอื่นแล้ว', true);
            return;
          }
          if(i>=0) st.rows[i]=Object.assign({}, row, res.row);
          renderBar(); render(); msg('บันทึกแล้ว', true);
        }).catch(function(){ render(); msg('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ — ยังไม่บันทึก'); });
      }
      el.addEventListener('keydown',function(e){
        if(e.key==='Escape'){ e.preventDefault(); finish(false); }
        else if(e.key==='Enter' && (kind!=='area' || e.ctrlKey || e.metaKey)){ e.preventDefault(); finish(true); }
      });
      el.addEventListener('blur',function(){ finish(true); });
      if(kind==='ship') el.addEventListener('change',function(){ finish(true); });
    }
    // ---- ติ๊ก "มีใบขน" เอง (API setDeclFlag — เก็บราย BL) ----
    function toggleDecl(btn){
      var row=st.rows[+btn.getAttribute('data-i')]; if(!row) return;
      var on=!!(row.docs && row.docs.declMark);
      if(on && !confirm('เอาติ๊ก "มีใบขน" ของ BL '+row.bl+' ออก?')) return;
      btn.disabled=true;
      opts.api({ action:'setDeclFlag', token:opts.token, bl:row.bl, value:!on }).then(function(res){
        if(!res || !res.ok){ btn.disabled=false; msg('บันทึกไม่สำเร็จ: '+((res&&res.error)||'ไม่ทราบสาเหตุ')); return; }
        // BL เดียวกันหลายแถว (คนละวัน) ใช้สถานะเดียวกัน
        var k=String(row.bl||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
        st.rows.forEach(function(r){ if(String(r.bl||'').toUpperCase().replace(/[^A-Z0-9]/g,'')===k){ r.docs=Object.assign({}, r.docs, { declMark:res.declMark }); } });
        render(); msg(res.declMark ? '✓ มีใบขน — '+row.bl : 'เอาติ๊กใบขนออกแล้ว — '+row.bl, true);
      }).catch(function(){ btn.disabled=false; msg('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'); });
    }
    // ---- แยกรายการยอดจาก ERP KOLA ----
    var pop=null;
    function closePop(){ if(pop){ pop.remove(); pop=null; } }
    function openPop(td){
      closePop();
      // td.kv = รายการของคอลัมน์นั้น · ปุ่ม "รายละเอียด" ที่ช่องแลก DO (ไม่มี data-bd) = ทุกรายการของงานนี้ บอกคอลัมน์กำกับ
      var row=st.rows[+td.getAttribute('data-i')], k=td.getAttribute('data-bd');
      if(!row || !row.kola) return;
      var colOf=function(key){ return COLS.filter(function(c){ return c.k===key; })[0]; };
      var col=colOf(k);
      var lines=row.kola.lines.filter(function(l){ return !k || l.col===k; });
      var sum=lines.reduce(function(s,l){ return s+l.amount; },0);
      pop=document.createElement('div'); pop.className='tt-pop'; pop.setAttribute('role','dialog');
      pop.innerHTML='<h4>'+esc(k?(col?col.h:k):'ค่าใช้จ่ายจาก ERP KOLA')+' — '+esc(row.bl)+'</h4><table>'+
        lines.map(function(l){ var lc=colOf(l.col); return '<tr><td>'+esc(l.label)+(k?'':'<span class="c">คอลัมน์ '+esc(lc?lc.h:l.col)+'</span>')+'</td><td class="a">'+money(l.amount)+'</td></tr>'; }).join('')+
        (lines.length>1?'<tr class="t"><td>รวม</td><td class="a">'+money(sum)+'</td></tr>':'')+'</table>'+
        '<div class="m">จาก ERP KOLA '+esc(row.kola.jobNo)+(row.kola.claimedAt?' • ตั้งเบิก '+esc(stamp(row.kola.claimedAt)):'')+'</div>';
      document.body.appendChild(pop);
      var r=td.getBoundingClientRect(), w=pop.offsetWidth, h=pop.offsetHeight;
      pop.style.left=Math.max(8, Math.min(r.left, innerWidth-w-8))+'px';
      pop.style.top=(r.bottom+h+8<innerHeight ? r.bottom+4 : Math.max(8, r.top-h-4))+'px';
    }
    document.addEventListener('click',function(e){ if(pop && !pop.contains(e.target) && !(e.target.closest && e.target.closest('td.kv,.tt-kb'))) closePop(); });
    document.addEventListener('keydown',function(e){ if(e.key==='Escape'){ closePop(); closePicker(); } });
    document.addEventListener('click',function(e){ if(picker && !picker.contains(e.target) && !(e.target.closest && e.target.closest('.tt-cols'))) closePicker(); });
    root.querySelector('.tt-wrap').addEventListener('scroll', closePop);
    root.addEventListener('click',function(e){
      var ob=e.target.closest&&e.target.closest('.tt-ob');
      if(ob){ var orow=st.rows[+ob.getAttribute('data-i')]; if(orow && (st.canEdit || st.canEditOther)) openOtherCosts(orow); return; }
      var kb=e.target.closest&&e.target.closest('.tt-kb');
      if(kb){ openPop(kb); return; }
      var kv=e.target.closest&&e.target.closest('td.kv');
      if(kv){ openPop(kv); return; }
      var vb=e.target.closest&&e.target.closest('.tt-views button');
      if(vb){ st.view=vb.getAttribute('data-v'); try { localStorage.setItem(VIEW_KEY, st.view); } catch(err){} closePicker(); render(); return; }
      if(e.target.closest&&e.target.closest('.tt-cols')){ openPicker(e.target.closest('.tt-cols')); return; }
      var db=e.target.closest&&e.target.closest('.tt-decl');
      if(db){ toggleDecl(db); return; }
      if(e.target.closest&&e.target.closest('.tt-img')){ makeImage(e.target.closest('.tt-img')); return; }
      var td=e.target.closest&&e.target.closest('td.ed');
      if(td && st.canEdit){ openEditor(td); return; }
      var b=e.target.closest&&e.target.closest('.tt-seg button');
      if(b){ $('.tt-q').value=''; load({ source:b.getAttribute('data-s') }); }
    });
    $('.tt-sheet').addEventListener('change',function(){ $('.tt-q').value=''; load({ source:st.source, sheet:this.value }); });
    $('.tt-ship').addEventListener('change',function(){ st.ship=this.value; render(); });
    $('.tt-day').addEventListener('change',function(){ st.day=this.value; render(); });
    $('.tt-hide').addEventListener('change',function(){ st.hideEmpty=this.checked; render(); });
    $('.tt-reload').addEventListener('click',function(){ st.searching ? load({ q:st.q }) : load({ source:st.source, sheet:st.sheet }); });
    var timer;
    $('.tt-q').addEventListener('input',function(){
      if(st.searching) return;
      clearTimeout(timer); timer=setTimeout(render,150);
    });
    $('.tt-q').addEventListener('keydown',function(e){ if(e.key==='Enter' && this.value.trim().length>=3) load({ q:this.value.trim() }); });
    $('.tt-all').addEventListener('click',function(){
      var q=$('.tt-q').value.trim();
      if(q.length<3){ info('พิมพ์อย่างน้อย 3 ตัวอักษรในช่องค้นหา แล้วกด "ค้นทุกเดือน"'); $('.tt-q').focus(); return; }
      load({ q:q });
    });
    load({});
    return { reload:function(){ load({ source:st.source, sheet:st.sheet }); } };
  }

  global.TransportTable = { mount:mount };
})(window);
