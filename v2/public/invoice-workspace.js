/**
 * หัวข้อที่อยู่ในใบ VAT แต่ไม่ต้องคิด VAT — ค่าแลก DO เป็นเงินที่ออกแทนลูกค้า
 * ต้องตรงกับ INVOICE_VAT_EXEMPT_LABELS ฝั่งเซิร์ฟเวอร์ ไม่งั้นยอดหน้าเว็บกับที่บันทึกจะไม่ตรงกัน
 */
var INV_VAT_EXEMPT = ['ADV - ค่าแลก DO (NON VAT)'];
function invVatExempt(label){
  return INV_VAT_EXEMPT.indexOf(String(label==null?'':label).replace(/\s+/g,' ').trim()) >= 0;
}
/** ฐานภาษี = ยอดรวมหักหัวข้อที่ไม่คิด VAT ออก */
function invVatBase(items){
  return Math.round(items.reduce(function(sum,item){
    return sum + (invVatExempt(item.label) ? 0 : (Number(item.amount)||0));
  },0)*100)/100;
}
function invoicePeriod(){ return $('inv-issue-date').value.slice(0,7).replace('-',''); }
/**
 * ใบค่ามัดจำตู้ (ชนิด D) — ใช้เลขรันเดียวกับ NV ของ BL นั้นแล้วต่อท้าย -D เช่น NV20261005-D
 * รายการเดียว ชื่อตายตัว ไม่คิด VAT (เซิร์ฟเวอร์บังคับชื่อและเลขรันอีกชั้น)
 */
var INV_KINDS=['V','NV','D'];
function invDepositLabel(){ return (invState.cfg&&invState.cfg.depositLabel)||'ADV - ค่ามัดจำตู้'; }
function invNumberPattern(kind,period){
  return new RegExp(kind==='D' ? '^NV'+period+'([0-9]{2,6})-D$' : '^'+kind+period+'([0-9]{2,6})$');
}
/** เลขรันของใบ (ไม่สนชนิด) — ใช้เทียบว่า V/NV/D ของ BL เดียวกันเป็นเลขเดียวกัน */
function invSeqOf(number){
  var m=String(number||'').match(/^N?V[0-9]{6}([0-9]+)(-D)?$/);
  return m?Number(m[1]):0;
}
/** เดือนของเลขที่ใบ (yyyymm) */
function invPeriodOf(number){
  var m=String(number||'').match(/^N?V([0-9]{6})/);
  return m?m[1]:'';
}
/**
 * เลขเริ่มต้นมีชุดเดียว — V กับ NV ใช้ลำดับเดียวกันเสมอ
 * รับได้ทั้ง V20260901 / NV20260901 / 20260901 / 1
 */
function invoiceStart(){
  var value = $('inv-start').value.trim().toUpperCase();
  var period=invoicePeriod();
  if(value.indexOf('NV'+period)===0) value=value.slice(('NV'+period).length);
  else if(value.indexOf('V'+period)===0) value=value.slice(('V'+period).length);
  else if(value.indexOf(period)===0 && value.length>6) value=value.slice(6);
  if(!/^[0-9]{1,6}$/.test(value) || Number(value)<1) return null;
  return Number(value);
}
function fillInvoiceStarts(){
  var el=$('inv-start');
  if(!el.value) el.value=(invState.cfg && invState.cfg.period===invoicePeriod() && invState.cfg.next.V) || 'V'+invoicePeriod()+'01';
}
/**
 * เติมเลขให้ทุกแถวตามเลขเริ่มต้น — หนึ่ง BL กินหนึ่งลำดับ ไม่ว่าจะออกกี่ใบ
 *
 * V กับ NV ของ BL เดียวกันใช้เลขเดียวกันเสมอ เช่น V20260901 คู่กับ NV20260901
 * BL ที่ออกแต่ใบ V เลข NV ของชุดนั้นจะถูกข้ามไปเลย ไม่เอากลับมาใช้กับ BL ถัดไป
 * BL ถัดไปจึงได้ V20260902 + NV20260902 ไม่ใช่ NV20260901
 *
 * แถวที่ผู้ใช้พิมพ์เลขเองไว้ (numberEdited) จะไม่ถูกเขียนทับ แต่ยังกินลำดับตามเดิม
 * เพื่อไม่ให้แถวถัดไปได้เลขซ้ำกับที่พิมพ์ไว้
 */
function assignInvoiceNumbers(){
  var seq=invoiceStart();
  (invState.visible||[]).forEach(function(row,i){
    row.numbers=row.numbers||{};
    // เลขของแถวนี้ตัวเดียว ใช้ร่วมกันทั้ง V และ NV
    var running=seq===null || seq>999999?null:seq++;
    ['V','NV'].forEach(function(kind){
      // BL ที่ออกไปแล้วอาจมีแค่ฝั่งเดียว (เช่น NON VAT ไม่มียอด) — ฝั่งที่ไม่ได้ออกยังต้องได้เลขถัดไปตามปกติ
      var created=row.createdPair&&row.createdPair.find(function(doc){return doc.kind===kind;});
      var auto=running===null?'':kind+invoicePeriod()+String(running).padStart(2,'0');
      if(created) row.numbers[kind]=created.number;
      else if(row.issued&&row.issued[kind]) row.numbers[kind]=row.issued[kind];
      else if(!(row.numberEdited&&row.numberEdited[kind])) row.numbers[kind]=auto;
      var el=$('inv-number-'+i+'-'+kind);
      if(el&&el.value!==row.numbers[kind]&&document.activeElement!==el) el.value=row.numbers[kind]||'';
    });
    // ใบมัดจำตู้ใช้เลขชุดเดียวกับ NV เสมอ (แก้เลขเองไม่ได้ — แก้ที่เลข NV แทน)
    row.numbers.D=(row.issued&&row.issued.D) ? row.issued.D : depositNumberFor(row);
    var dEl=$('inv-number-'+i+'-D');
    if(dEl) dEl.value=row.numbers.D||'';
  });
}
/**
 * เลขใบมัดจำตู้ของแถวนี้ — ถ้า BL ออกใบ V/NV ไปแล้วต้องใช้เลขรันของใบนั้น
 * (ไม่ใช่เลขรันใหม่จากช่องเลขเริ่มต้น) ไม่งั้นจะได้คนละชุดกับ V/NV
 */
function depositNumberFor(row){
  var base=(row.issued&&(row.issued.NV||row.issued.V)) || (row.numbers&&row.numbers.NV) || '';
  var seq=invSeqOf(base), period=invPeriodOf(base)||invoicePeriod();
  return seq ? 'NV'+period+String(seq).padStart(2,'0')+'-D' : '';
}
/**
 * จำเงื่อนไขค้นหาไว้ — สลับแท็บแล้วกลับมาต้องได้ค่าเดิม รวมถึงเปิดหน้าใหม่ด้วย
 * เก็บเฉพาะตัวกรอง ไม่เก็บยอดหรือเลขใบ เพราะต้องดึงสดจากเซิร์ฟเวอร์เสมอ
 */
var INV_FILTER_KEY='invoiceFilters';
var INV_FILTER_IDS=['inv-search','inv-from','inv-to'];
function saveInvoiceFilters(){
  var data={};
  INV_FILTER_IDS.forEach(function(id){ data[id]=$(id).value; });
  try{ localStorage.setItem(INV_FILTER_KEY,JSON.stringify(data)); }catch(e){ /* โหมดส่วนตัวเขียนไม่ได้ ไม่ใช่เรื่องคอขาดบาดตาย */ }
}
function restoreInvoiceFilters(){
  var data=null;
  try{ data=JSON.parse(localStorage.getItem(INV_FILTER_KEY)||'null'); }catch(e){ data=null; }
  if(!data) return;
  INV_FILTER_IDS.forEach(function(id){ if(typeof data[id]==='string') $(id).value=data[id]; });
}
function initInvoiceWorkspace(){
  if(invState.workspaceReady) return; invState.workspaceReady=true;
  // Build the local date explicitly to avoid UTC date changes around midnight.
  var d=new Date(); $('inv-issue-date').value=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  restoreInvoiceFilters();
  // เลือกวันที่เริ่มต้น = ตั้งวันที่สิ้นสุดให้ตรงกัน แต่แก้เองทีหลังได้
  $('inv-from').addEventListener('change',function(){
    if(this.value && (!$('inv-to').value || $('inv-to').value < this.value)) $('inv-to').value=this.value;
    saveInvoiceFilters(); loadInvoiceSources();
  });
  $('inv-to').addEventListener('change',function(){ saveInvoiceFilters(); loadInvoiceSources(); });
  // inv-from / inv-to จัดการบันทึกเองแล้วด้านบน เหลือแค่ช่องค้นหากับตัวกรอง
  $('inv-search').addEventListener('input',saveInvoiceFilters);
  $('inv-start').addEventListener('input',assignInvoiceNumbers);
  $('inv-issue-date').addEventListener('change',function(){
    $('inv-start').value=''; fillInvoiceStarts(); assignInvoiceNumbers();
  });
  $('inv-all').addEventListener('change',function(){
    var checked=this.checked;
    (invState.visible||[]).forEach(function(row){row.picked=checked;});
    $('inv-src-body').querySelectorAll('.inv-pick').forEach(function(cb){cb.checked=checked;}); updateInvoicePicked();
  });
  invWhtBind();
  $('inv-preview-picked').addEventListener('click',function(){runInvoicePair(false,pickedInvoiceRows());});
  $('inv-create-picked').addEventListener('click',function(){runInvoicePair(true,pickedInvoiceRows());});
}
function inlineInvoiceItems(row,kind){
  if(kind==='D'){
    if(!row.deposit) return [];
    return [{no:1,label:invDepositLabel(),amount:Math.round(Number(row.deposit.amount)*100)/100,qty:0,unitPrice:0,note:''}];
  }
  return ((row.invoiceItems||{})[kind]||[]).filter(function(item){return item.selected;}).map(function(item,i){
    return {no:i+1,label:item.label.trim(),amount:Math.round(Number(item.amount)*100)/100,qty:0,unitPrice:0,note:''};
  });
}
function invoiceRowIssued(row){
  return !!(row.createdPair || (row.issued && (row.issued.V || row.issued.NV || row.issued.D)));
}
/** ส่วนใบค่ามัดจำตู้ ใต้ช่อง NON VAT — ปุ่มเพิ่ม / ช่องยอด / สร้างแยกเมื่อ V/NV ออกไปแล้ว */
function renderDepositBlock(row,index){
  var issuedD=row.issued&&row.issued.D;
  var head='<div class="inv-deposit" style="margin-top:12px;padding-top:10px;border-top:1px dashed #cbd5e1">';
  if(issuedD){
    return head+'<div class="muted" style="font-size:12px;margin-bottom:4px">ใบแจ้งหนี้ค่ามัดจำตู้</div>'
      +'<span class="pill approved">'+esc(issuedD)+'</span></div>';
  }
  if(!row.deposit){
    return head+'<button class="btn btn-ghost btn-sm inv-dep-add" data-row="'+index+'">+ ใบแจ้งหนี้ค่ามัดจำตู้</button></div>';
  }
  var amt=Number(row.deposit.amount);
  var pairIssued=invoiceRowIssued(row);
  return head+'<div class="muted" style="font-size:12px;margin-bottom:4px">ใบแจ้งหนี้ค่ามัดจำตู้ (ไม่มี VAT)</div>'
    +'<input type="text" class="inv-row-number" id="inv-number-'+index+'-D" disabled aria-label="เลขที่ใบแจ้งหนี้ค่ามัดจำตู้" value="'+esc(row.numbers&&row.numbers.D||'')+'">'
    +'<div class="inv-cost-row"><input type="checkbox" checked disabled aria-hidden="true"><label>'+esc(invDepositLabel())+'</label>'
    +'<input type="number" min="0" max="1000000000" step="0.01" class="inv-dep-amt" data-row="'+index+'" value="'+(Number.isFinite(amt)?amt:'')+'" aria-label="ยอดค่ามัดจำตู้" placeholder="ยอดมัดจำ"></div>'
    +'<div class="inv-row-actions" style="margin-top:8px">'
    +(pairIssued?'<button class="btn btn-primary btn-sm inv-dep-create" data-row="'+index+'">สร้างใบมัดจำตู้</button>':'')
    +'<button class="btn btn-ghost btn-sm inv-dep-del" data-row="'+index+'">ลบใบมัดจำตู้</button></div></div>';
}
function renderInlineInvoiceItems(row,index,kind){
  // ออกใบไปแล้วห้ามแก้ยอดหรือเลข — ต้องให้ admin ยกเลิกใบเดิมก่อน
  var locked=invoiceRowIssued(row)?' disabled':'';
  return '<input type="text" class="inv-row-number inv-number-edit" id="inv-number-'+index+'-'+kind+'" data-row="'+index+'" data-kind="'+kind+'"'+locked+' aria-label="เลขที่ใบแจ้งหนี้ '+kind+'" placeholder="เลขที่ใบแจ้งหนี้"><div class="inv-cost-list">'+((row.invoiceItems||{})[kind]||[]).map(function(item,i){
    var attrs=' data-row="'+index+'" data-kind="'+kind+'" data-item="'+i+'"'+locked;
    var id='inv-cost-'+index+'-'+kind+'-'+i;
    return '<div class="inv-cost-row"><input id="'+id+'" type="checkbox" class="inv-cost"'+attrs+(item.selected?' checked':'')+' aria-label="เลือก '+esc(item.label)+'">'
      +(item.custom?'<input type="text" class="inv-cost"'+attrs+' value="'+esc(item.label)+'" placeholder="ชื่อรายการ" aria-label="ชื่อรายการ '+kind+'">':'<label for="'+id+'">'+esc(item.label)+invSrcTag(item.src)+'</label>')
      +'<input type="number" min="0" max="1000000000" step="0.01" class="inv-cost"'+attrs+' value="'+item.amount+'" aria-label="'+esc(item.label)+' ยอดก่อน VAT"></div>'
      +(kind==='V'&&invIsPrb(item)&&invPrbTable(row)?invPrbServiceRow(row,index,item.selected,locked):'');
  }).join('')+'</div><button class="btn btn-ghost btn-sm inv-add-inline" data-row="'+index+'" data-kind="'+kind+'"'+locked+' style="margin-top:10px">+ เพิ่มรายการ '+(kind==='V'?'VAT':'NON VAT')+'</button><div class="inv-cost-total" id="inv-total-'+index+'-'+kind+'"></div>';
}
/**
 * ช่อง "ค่าบริการ พรบ." ใต้รายการ ADV - ค่าพรบ. (ผู้ใช้กำหนด 9 ธ.ค. 69) — ขึ้นเมื่อติ๊กค่าพรบ.
 * ยอดนี้ลงคอลัมน์ ค่าบริการ พรบ. ของตารางขนส่งอย่างเดียว ไม่อยู่ในใบแจ้งหนี้ ไม่ถูกคิดรวม / VAT / หัก ณ ที่จ่าย
 * เฉพาะงานที่ยอดมาจากตารางขนส่งและพบแถวของ BL (งานตั้งแต่ ธ.ค. 69) — เดือนที่ยังเป็นชีตไม่มีช่องนี้
 */
function invIsPrb(item){ return !item.custom && (item.code==='Ins' || String(item.label||'').trim()==='ADV - ค่าพรบ.'); }
function invPrbTable(row){ return !!(row.costSource && row.costSource.table && row.costSource.record); }
function invPrbServiceRow(row,index,show,locked){
  var v=Number(row.prbService);
  return '<div class="inv-cost-row inv-prbsvc-row" id="inv-prbsvc-row-'+index+'"'+(show?'':' style="display:none"')+'>'
    +'<input type="checkbox" disabled aria-hidden="true" style="visibility:hidden">'
    +'<label for="inv-prbsvc-'+index+'">ค่าบริการ พรบ. <span title="ลงคอลัมน์ ค่าบริการ พรบ. ในตารางขนส่งเมื่อบันทึกใบ — ไม่แสดงและไม่ถูกคิดยอดในใบแจ้งหนี้" style="font-size:10px;padding:0 5px;border-radius:8px;border:1px solid #f59e0b;color:#92400e;background:#fffbeb;white-space:nowrap">ลงตารางขนส่ง · ไม่ขึ้นในใบ</span></label>'
    +'<input type="number" min="0" max="1000000000" step="0.01" class="inv-prbsvc" id="inv-prbsvc-'+index+'" data-row="'+index+'"'+locked
    +' value="'+(row.prbService!==''&&row.prbService!=null&&Number.isFinite(v)&&v>0?v:'')+'" placeholder="0.00" aria-label="ค่าบริการ พรบ. (ลงตารางขนส่ง ไม่ขึ้นในใบแจ้งหนี้)"></div>';
}
/**
 * ค่าที่ส่งไปกับการบันทึกใบ — ไม่ติ๊กค่าพรบ. = ไม่ส่ง (ไม่แตะคอลัมน์ในตาราง)
 * ไม่ได้แตะช่อง = ส่งเฉพาะเมื่อมียอดเดิมจากตาราง · พิมพ์แล้วลบจนว่าง = 0 (ล้างยอดในตาราง)
 */
function invPrbPayload(row){
  if(!invPrbTable(row)) return undefined;
  var on=((row.invoiceItems||{}).V||[]).some(function(item){ return item.selected&&invIsPrb(item); });
  if(!on) return undefined;
  var blank=row.prbService===''||row.prbService==null, v=blank?0:Number(row.prbService);
  if(!Number.isFinite(v)||v<0) return undefined;
  if(!row.prbServiceTouched&&!(v>0)) return undefined;
  return Math.round(v*100)/100;
}
function updateInlineInvoiceTotal(row,index,kind){
  var list=inlineInvoiceItems(row,kind);
  var subtotal=Math.round(list.reduce(function(sum,item){return sum+(Number.isFinite(item.amount)?item.amount:0);},0)*100)/100;
  var vat=kind==='V'?Math.round(invVatBase(list)*7)/100:0;
  $('inv-total-'+index+'-'+kind).innerHTML='<span>ก่อน VAT '+baht(subtotal)+'</span><b>รวม '+baht(Math.round((subtotal+vat)*100)/100)+'</b>';
}
/** ที่มาของยอดตั้งต้น (งานตั้งแต่ ธ.ค. 69 ดึงจากตารางขนส่ง — ดู invoice-transport.ts) */
var INV_SRC={kola:['KOLA','ยอดที่ตั้งเบิกแล้วใน ERP KOLA (ตามตารางขนส่ง)'],table:['ตาราง','ยอดในตารางขนส่ง'],settlement:['ใบปิดบัญชี','ตารางขนส่งยังว่าง — ใช้ยอดจากใบปิดบัญชีชิปปิ้ง']};
function invSrcTag(src){
  var s=INV_SRC[src]; if(!s) return '';
  return ' <span title="'+esc(s[1])+'" style="font-size:10px;padding:0 5px;border-radius:8px;border:1px solid var(--line,#ccd);color:var(--muted,#667);white-space:nowrap">'+esc(s[0])+'</span>';
}
function invSrcNote(row){
  var c=row.costSource; if(!c||!c.table) return '';
  var parts=['<div class="muted" style="font-size:11px;margin-top:4px">ยอดจากตารางขนส่ง'+(c.record?' ('+esc(c.record)+')':'')+' · บันทึกใบแล้วลงตารางให้</div>'];
  if(!c.record) parts.push('<div style="font-size:11px;color:#b45309">ไม่พบ BL นี้ในตารางขนส่ง — ใช้ยอดจากใบปิดบัญชี และบันทึกลงตารางไม่ได้</div>');
  if(c.kola!=='ok') parts.push('<div style="font-size:11px;color:#b45309">ดึงยอด DO/DEM จาก ERP KOLA ไม่ได้ — ตรวจยอดก่อนบันทึก</div>');
  return parts.join('');
}
function invTransportMsg(t){
  if(!t) return '';
  if(t.error) return ' • ⚠ ลงตารางขนส่งไม่สำเร็จ';
  return (t.updated?' • ลงตารางขนส่งแล้ว '+t.updated+' BL':'')+((t.missing||[]).length?' • ไม่พบในตารางขนส่ง: '+t.missing.join(', '):'');
}
function loadInvoiceSources(){
  $('inv-src-body').innerHTML='<tr><td colspan="9" class="muted">กำลังโหลด…</td></tr>';
  api({action:'invoiceSources',token:state.token,from:$('inv-from').value,to:$('inv-to').value}).then(function(res){
    if(!res.ok){$('inv-inline-msg').textContent='โหลดไม่สำเร็จ: '+res.error;return;}
    invState.sources=(res.rows||[]).sort(function(a,b){return a.inspectDate.localeCompare(b.inspectDate)||a.bl.localeCompare(b.bl)||a.settlementId.localeCompare(b.settlementId);});
    renderInvoiceSources();
  }).catch(function(){ $('inv-inline-msg').textContent='โหลดรายการไม่สำเร็จ โปรดลองใหม่'; });
}
function renderInvoiceSources(){
  // เซิร์ฟเวอร์ตัด BL ที่ออกใบไปแล้วออกให้ตั้งแต่ต้นทาง เหลือแค่กรองด้วยคำค้น
  var q=$('inv-search').value.trim().toLowerCase();
  var rows=invState.sources.filter(function(row){
    return !q||[row.bl,row.name,row.username].join(' ').toLowerCase().indexOf(q)>=0;
  });
  invState.visible=rows;
  $('inv-src-body').innerHTML=rows.map(function(row,i){
    var issued=INV_KINDS.map(function(kind){return row.issued&&row.issued[kind]?'<span class="pill approved">'+esc(row.issued[kind])+'</span>':'';}).join('');
    return '<tr><td><input type="checkbox" class="inv-pick" data-row="'+i+'"'+(row.picked?' checked':'')+'></td><td>'+esc(row.inspectDate)+'</td><td>'+esc(row.name||row.username)+'</td><td><b>'+esc(row.bl)+'</b>'+invSrcNote(row)+'</td><td class="right">'+(row.containers||0)+'</td>'
      +'<td>'+renderInlineInvoiceItems(row,i,'V')+'</td><td>'+renderInlineInvoiceItems(row,i,'NV')+'<div class="inv-wht" id="inv-wht-'+i+'">'+invWhtRender(row,i)+'</div></td><td>'+(issued||'<span class="muted">ยังไม่ออก</span>')+'</td>'
      +'<td><div class="inv-row-actions"><button class="btn btn-ghost btn-sm inv-row-preview" data-row="'+i+'">Preview</button><button class="btn btn-primary btn-sm inv-row-create" data-row="'+i+'"'+(invoiceRowIssued(row)?' disabled':'')+'>สร้างใบแจ้งหนี้</button></div></td></tr>';
  }).join('')||'<tr><td colspan="9" class="muted">ไม่มีรายการ</td></tr>';
  $('inv-src-body').querySelectorAll('.inv-pick').forEach(function(cb){cb.onchange=function(){rows[Number(cb.dataset.row)].picked=cb.checked;updateInvoicePicked();};});
  $('inv-src-body').querySelectorAll('.inv-cost').forEach(function(input){
    input.addEventListener(input.type==='checkbox'?'change':'input',function(){
      var row=rows[Number(input.dataset.row)],item=row.invoiceItems[input.dataset.kind][Number(input.dataset.item)];
      if(input.type==='checkbox'){
        item.selected=input.checked;
        // ติ๊ก / เอาติ๊กค่าพรบ. ออก = แสดง / ซ่อนช่องค่าบริการ พรบ.
        var prbRow=input.dataset.kind==='V'&&invIsPrb(item)?$('inv-prbsvc-row-'+input.dataset.row):null;
        if(prbRow) prbRow.style.display=item.selected?'':'none';
      }
      else if(input.type==='text') item.label=input.value;
      else item.amount=input.value===''?NaN:Number(input.value);
      updateInlineInvoiceTotal(row,Number(input.dataset.row),input.dataset.kind);
      if(input.dataset.kind==='V') invWhtRefresh(Number(input.dataset.row));
    });
  });
  $('inv-src-body').querySelectorAll('.inv-prbsvc').forEach(function(input){
    input.addEventListener('input',function(){ var row=rows[Number(input.dataset.row)]; row.prbService=input.value===''?'':Number(input.value); row.prbServiceTouched=true; });
  });
  // แก้เลขที่ใบแจ้งหนี้เองได้รายแถว — normalize ให้เป็นรูปแบบเดียวกับที่เซิร์ฟเวอร์รับ
  $('inv-src-body').querySelectorAll('.inv-number-edit').forEach(function(input){
    input.addEventListener('input',function(){
      var row=rows[Number(input.dataset.row)],kind=input.dataset.kind;
      row.numbers=row.numbers||{};row.numberEdited=row.numberEdited||{};
      row.numbers[kind]=input.value.trim().toUpperCase();
      row.numberEdited[kind]=true;
      updateInvoicePicked();
    });
    // ช่องว่าง = กลับไปใช้เลขรันอัตโนมัติ • พิมพ์เลขรัน 1–3 หลัก (115) = เติม V/NV + ปีเดือนให้ • 0 นำหน้าเกิน (V202610005) = V20261005
    input.addEventListener('blur',function(){
      var row=rows[Number(input.dataset.row)],kind=input.dataset.kind;
      if(!input.value.trim()){ if(row.numberEdited) row.numberEdited[kind]=false; assignInvoiceNumbers(); }
      else {
        var v=input.value.trim().toUpperCase().replace(/\s+/g,''), m=v.match(/^(?:N?V([0-9]{6}))?([0-9]{1,6})$/);
        if(m && Number(m[2])>0 && (m[1] ? v.indexOf(kind+m[1])===0 : m[2].length<=3)){
          v=kind+(m[1]||invoicePeriod())+String(Number(m[2])).padStart(2,'0');
          input.value=v; row.numbers[kind]=v;
        }
      }
      updateInvoicePicked();
    });
  });
  $('inv-src-body').querySelectorAll('.inv-add-inline').forEach(function(btn){btn.onclick=function(){
    var row=rows[Number(btn.dataset.row)],items=row.invoiceItems[btn.dataset.kind];
    if(items.length>=100){$('inv-inline-msg').textContent='เพิ่มได้ไม่เกิน 100 รายการต่อใบ';return;}
    items.push({label:'',amount:0,selected:true,custom:true});renderInvoiceSources();
    var fields=$('inv-src-body').querySelectorAll('input[type=text][data-row="'+btn.dataset.row+'"][data-kind="'+btn.dataset.kind+'"]');
    if(fields.length) fields[fields.length-1].focus();
  };});
  // ใบค่ามัดจำตู้
  $('inv-src-body').querySelectorAll('.inv-dep-add').forEach(function(btn){btn.onclick=function(){
    var row=rows[Number(btn.dataset.row)];
    row.deposit={amount:NaN};renderInvoiceSources();
    var el=$('inv-src-body').querySelector('.inv-dep-amt[data-row="'+btn.dataset.row+'"]');
    if(el) el.focus();
  };});
  $('inv-src-body').querySelectorAll('.inv-dep-del').forEach(function(btn){btn.onclick=function(){
    rows[Number(btn.dataset.row)].deposit=null;renderInvoiceSources();
  };});
  $('inv-src-body').querySelectorAll('.inv-dep-amt').forEach(function(input){
    input.addEventListener('input',function(){
      var row=rows[Number(input.dataset.row)];
      if(row.deposit) row.deposit.amount=input.value===''?NaN:Number(input.value);
    });
  });
  $('inv-src-body').querySelectorAll('.inv-dep-create').forEach(function(btn){btn.onclick=function(){
    runDepositOnly(rows[Number(btn.dataset.row)]);
  };});
  ['preview','create'].forEach(function(action){$('inv-src-body').querySelectorAll('.inv-row-'+action).forEach(function(btn){btn.onclick=function(){runInvoicePair(action==='create',[rows[Number(btn.dataset.row)]]);};});});
  rows.forEach(function(row,i){['V','NV'].forEach(function(kind){updateInlineInvoiceTotal(row,i,kind);});});
  assignInvoiceNumbers();updateInvoicePicked();
}
function pickedInvoiceRows(){return (invState.visible||[]).filter(function(row){return row.picked;});}
function updateInvoicePicked(){
  var rows=pickedInvoiceRows(),busy=!!invState.saving;
  if(!busy){
    $('inv-pane-new').querySelectorAll('[data-invoice-busy]').forEach(function(el){el.disabled=false;el.removeAttribute('data-invoice-busy');});
  }
  $('inv-picked').textContent='เลือกไว้ '+rows.length+' รายการ';
  $('inv-preview-picked').disabled=busy||!rows.length;
  $('inv-create-picked').disabled=busy||!rows.length||rows.some(invoiceRowIssued);
  $('inv-all').checked=!!invState.visible.length&&rows.length===invState.visible.length;
  $('inv-all').indeterminate=rows.length>0&&rows.length<invState.visible.length;
  if(busy){
    $('inv-pane-new').querySelectorAll('input,select,button').forEach(function(el){
      if(!el.disabled){el.setAttribute('data-invoice-busy','');el.disabled=true;}
    });
  }
}
/**
 * ดึงใบที่บันทึกไว้แล้วจากเซิร์ฟเวอร์ เพื่อให้ Preview ใช้เลขและยอดที่บันทึกจริง
 * ไม่ใช่เลขที่รันใหม่จากช่อง "เลขเริ่มต้น" — ใช้ได้แม้รีโหลดหน้าไปแล้ว
 */
async function fetchIssuedDocuments(row){
  var numbers=INV_KINDS.map(function(kind){return row.issued&&row.issued[kind];}).filter(Boolean);
  var loaded=[];
  for(var i=0;i<numbers.length;i++){
    var res=await api({action:'getInvoice',token:state.token,number:numbers[i]});
    if(!res.ok) throw new Error('ดึงใบที่บันทึกไว้ไม่สำเร็จ ('+numbers[i]+'): '+res.error);
    var inv=res.invoice;
    loaded.push({number:inv.number,kind:inv.kind,issueDate:inv.issueDate,bl:inv.bl,settlementId:inv.settlementId,
      items:inv.items,subtotal:Number(inv.subtotal),vat:Number(inv.vat),total:Number(inv.total),
      customerName:inv.customerName,customerAddress:inv.customerAddress,customerTaxId:inv.customerTaxId,preparedBy:inv.preparedBy,
      jobType:inv.jobType,transportDate:inv.transportDate});
  }
  return loaded;
}
async function invoicePairDocuments(rows){
  var customer=invState.cfg.customer,documents=[];
  for(var r=0;r<rows.length;r++){
    var row=rows[r],from=documents.length;
    await pushRowDocuments(row);
    // ประเภทงาน (MSFZ/TRNS) + วันที่ตรวจปล่อย พิมพ์ใต้ B/L — ใช้ของแถวนี้ถ้าใบไหนยังไม่มี
    documents.slice(from).forEach(function(doc){
      if(!doc.jobType) doc.jobType=row.jobType||'';
      if(!doc.transportDate) doc.transportDate=row.inspectDate||'';
    });
  }
  return documents;
  async function pushRowDocuments(row){
    // ออกใบไปแล้ว — ใช้ค่าที่บันทึกไว้เสมอ (createdPair คือชุดที่เพิ่งบันทึกในรอบนี้)
    if(row.createdPair||invoiceRowIssued(row)){
      documents.push.apply(documents,row.createdPair||await fetchIssuedDocuments(row));
      // V/NV ออกแล้ว แต่ใบมัดจำตู้ยังเป็นร่าง — Preview ให้เห็นด้วย
      if(row.deposit&&!(row.issued&&row.issued.D)) pushDraft(row,'D');
      return;
    }
    INV_KINDS.forEach(function(kind){ pushDraft(row,kind); });
  }
  function pushDraft(row,kind){
    var items=inlineInvoiceItems(row,kind),subtotal=Math.round(items.reduce(function(sum,item){return sum+item.amount;},0)*100)/100;
    // BL ที่ไม่มีค่าใช้จ่ายฝั่งนั้น (ส่วนใหญ่คือ NON VAT ที่ยังไม่มีค่าแลก DO)
    // ให้ข้ามใบนั้นไปเลย ออกเฉพาะฝั่งที่มียอดจริง ไม่ใช่บล็อกทั้ง BL
    if(!items.length) return;
    var vat=kind==='V'?Math.round(invVatBase(items)*7)/100:0;
    documents.push({number:row.numbers[kind],kind:kind,issueDate:$('inv-issue-date').value,bl:row.bl,settlementId:row.settlementId,items:items,
      subtotal:subtotal,vat:vat,total:Math.round((subtotal+vat)*100)/100,customerName:customer.name,customerAddress:customer.address,customerTaxId:customer.taxId,preparedBy:state.user.name});
  }
}
function showInvoicePDF(popup,blob,filename,download){
  var url=URL.createObjectURL(blob);
  // Keep the URL alive while either the preview or the main page is open.
  invState.pdfUrls=invState.pdfUrls||[];invState.pdfUrls.push(url);
  if(popup&&!popup.closed){
    popup.document.body.innerHTML='';popup.document.title=filename;
    var link=popup.document.createElement('a');link.href=url;link.download=filename;link.textContent='ดาวน์โหลด PDF รวม V + NV';link.style.cssText='display:block;padding:12px;background:#edf2ff;font:14px Tahoma';popup.document.body.appendChild(link);
    var frame=popup.document.createElement('iframe');frame.src=url;frame.title='ใบแจ้งหนี้รวม VAT และ NON VAT';frame.style.cssText='width:100%;height:calc(100vh - 50px);border:0';popup.document.body.appendChild(frame);
  }
  var fallback=document.createElement('a');fallback.href=url;fallback.download=filename;fallback.textContent='ดาวน์โหลด PDF รวม V + NV';
  $('inv-inline-msg').appendChild(document.createElement('br'));$('inv-inline-msg').appendChild(fallback);
  if(download) fallback.click();
}
async function runInvoicePair(save,rows){
  if(invState.saving||!rows.length) return;
  if(!invState.cfg){$('inv-inline-msg').textContent='กำลังโหลดข้อมูลบริษัท โปรดลองอีกครั้ง';return;}
  assignInvoiceNumbers();
  if(rows.length>50){$('inv-inline-msg').textContent='เลือกได้สูงสุดครั้งละ 50 งาน';return;}
  if(!$('inv-issue-date').value){
    $('inv-inline-msg').textContent='กรอกวันที่ออกใบแจ้งหนี้';return;
  }
  if(save&&rows.some(invoiceRowIssued)){
    $('inv-inline-msg').textContent='BL ที่เลือกมีใบที่ออกไปแล้ว — ต้องให้ผู้ดูแลยกเลิกใบเดิมก่อนจึงจะออกใหม่ได้';return;
  }
  // เปิดใบมัดจำตู้ไว้แต่ยังไม่กรอกยอด — บอกให้ชัด ดีกว่าปล่อยให้ใบหายไปเงียบ ๆ
  var noDeposit=rows.find(function(row){return row.deposit&&!(row.issued&&row.issued.D)&&!(Number(row.deposit.amount)>0);});
  if(noDeposit){$('inv-inline-msg').textContent=noDeposit.bl+' — กรอกยอดค่ามัดจำตู้ หรือกด "ลบใบมัดจำตู้"';return;}
  if(save){
    var whtBad=null;
    rows.some(function(row){ var why=invWhtProblem(row); if(why){ whtBad=row.bl+' — '+why; return true; } return false; });
    if(whtBad){$('inv-inline-msg').textContent=whtBad;return;}
  }
  var docs;
  try{ docs=await invoicePairDocuments(rows); }
  catch(error){ $('inv-inline-msg').textContent='ไม่สำเร็จ: '+error.message; return; }
  var bad=docs.find(function(doc){return doc.items.some(function(item){return !item.label||item.label.length>200||!Number.isFinite(item.amount)||item.amount<0||item.amount>1e9;});});
  if(bad){$('inv-inline-msg').textContent=bad.bl+' — รายการ '+bad.kind+' ต้องมีชื่อและยอดที่ถูกต้อง';return;}
  // เลขที่แก้เองต้องอยู่ในรูปแบบเดียวกับที่เซิร์ฟเวอร์รับ (เช่น V20260901) ไม่งั้นบันทึกไม่ผ่าน
  // เช็คเฉพาะตอนบันทึก — Preview ของใบเก่าอาจเป็นคนละเดือนกับวันที่ออกใบที่ตั้งอยู่ตอนนี้
  var badNumber=save&&docs.find(function(doc){
    return !invNumberPattern(doc.kind,invoicePeriod()).test(String(doc.number||''));
  });
  if(badNumber){
    var sample=badNumber.kind==='D'?'NV'+invoicePeriod()+'01-D':badNumber.kind+invoicePeriod()+'01';
    $('inv-inline-msg').textContent=badNumber.bl+' — เลขที่ใบ '+badNumber.kind+' ไม่ถูกต้อง ต้องเป็นรูปแบบ '+sample;return;
  }
  // ใบคู่ V/NV ของ BL เดียวกันต้องใช้เลขลำดับเดียวกัน (กติกาเดิมฝั่งเซิร์ฟเวอร์)
  if(save){
    var mismatch=rows.find(function(row){
      var seqs=docs.filter(function(doc){return doc.settlementId===row.settlementId&&doc.bl===row.bl;})
        .map(function(doc){return invSeqOf(doc.number);});
      return seqs.some(function(n){return n!==seqs[0];});
    });
    if(mismatch){
      $('inv-inline-msg').textContent=mismatch.bl+' — เลขใบ V, NV และมัดจำตู้ของ BL เดียวกันต้องเป็นลำดับเดียวกัน';return;
    }
  }
  // ทุก BL ต้องมีอย่างน้อยฝั่งใดฝั่งหนึ่ง ไม่งั้นไม่มีอะไรให้ออก
  var empty=rows.find(function(row){return !docs.some(function(doc){return doc.settlementId===row.settlementId&&doc.bl===row.bl;});});
  if(empty){$('inv-inline-msg').textContent=empty.bl+' — ต้องเลือกรายการอย่างน้อย 1 รายการ (VAT หรือ NON VAT)';return;}
  if(!docs.length){$('inv-inline-msg').textContent='ไม่มีรายการให้ออกใบ';return;}

  // เตือนตั้งแต่ก่อนยิง — เลขซ้ำกันเองในชุดที่กำลังจะออก
  // Preview ของใบที่บันทึกไว้แล้วไม่ต้องเช็ค เพราะเลขพวกนั้นถูกจองไว้อยู่แล้วโดยตั้งใจ
  var dupNumbers=!save?[]:docs.map(function(d){return d.number;})
    .filter(function(n,i,arr){return arr.indexOf(n)!==i;})
    .filter(function(n,i,arr){return arr.indexOf(n)===i;});
  if(dupNumbers.length){
    $('inv-inline-msg').textContent='เลขใบแจ้งหนี้ซ้ำกันเองในชุดนี้: '+dupNumbers.join(', ')+' — แก้เลขเริ่มต้นแล้วลองใหม่';
    return;
  }
  // เตือนเลขที่ออกไปแล้วในระบบ (ดูจากรายการที่โหลดมา)
  var used=[];
  (invState.sources||[]).forEach(function(r){
    INV_KINDS.forEach(function(k){ if(r.issued&&r.issued[k]) used.push(r.issued[k]); });
  });
  var clashNumbers=!save?[]:docs.filter(function(d){return used.indexOf(d.number)>=0;}).map(function(d){return d.number;});
  if(clashNumbers.length){
    $('inv-inline-msg').textContent='เลขนี้ถูกใช้ไปแล้ว: '+clashNumbers.join(', ')+' — แก้เลขเริ่มต้นแล้วลองใหม่';
    return;
  }
  // BL ที่เคยออกใบชนิดเดียวกันไปแล้ว — ห้ามออกซ้ำเด็ดขาด
  // ถ้าต้องใช้เลขเดิมหรือออกใหม่ ต้องให้ผู้ดูแลยกเลิกใบเดิมก่อน (ยกเลิก = ลบ คืนเลขให้ว่าง)
  if(save){
    var dupBl=[];
    rows.forEach(function(row){
      INV_KINDS.forEach(function(k){
        var has=docs.some(function(d){return d.settlementId===row.settlementId&&d.bl===row.bl&&d.kind===k;});
        if(has&&row.issued&&row.issued[k]) dupBl.push(row.bl+' ('+k+' = '+row.issued[k]+')');
      });
    });
    if(dupBl.length){
      $('inv-inline-msg').textContent='BL เหล่านี้ออกใบแจ้งหนี้ไปแล้ว: '+dupBl.join(', ')+' — ต้องให้ผู้ดูแลยกเลิกใบเดิมก่อนจึงจะออกใหม่ได้';
      return;
    }
  }
  // สร้างใบแจ้งหนี้ = บันทึกและจองเลขอย่างเดียว ไม่แตะ PDF
  // Preview เท่านั้นที่เปิดหน้าต่างและสร้างไฟล์
  var popup=null;
  if(!save){
    popup=window.open('','_blank','popup,width=1000,height=850');
    if(popup){popup.document.body.textContent='กำลังจัดเตรียม PDF…';popup.document.body.style.margin='0';}
  }
  invState.saving=true;updateInvoicePicked();
  $('inv-inline-msg').textContent=save?'กำลังบันทึกใบแจ้งหนี้…':'กำลังสร้าง Preview…';
  var saved=false;
  try{
    if(save){
      var res=await api({action:'saveInvoiceBatch',token:state.token,kind:'BOTH',issueDate:docs[0].issueDate,targets:rows.map(function(row){
        var pair=docs.filter(function(doc){return doc.settlementId===row.settlementId&&doc.bl===row.bl;});
        // ส่งเฉพาะฝั่งที่มีจริง — BL ที่ไม่มีค่า NON VAT จะมีแค่ใบ V
        var numbers={},items={};
        pair.forEach(function(doc){numbers[doc.kind]=doc.number;items[doc.kind]=doc.items;});
        return {settlementId:row.settlementId,bl:row.bl,numbers:numbers,items:items,wht:invWhtPayload(row),prbService:invPrbPayload(row)};
      })});
      if(!res.ok){
        if(res.error==='invoice_number_used') throw new Error('เลขใบแจ้งหนี้ซ้ำ: '+(res.numbers||[]).join(', ')+' — กด "โหลดใหม่" แล้วเปลี่ยนเลขเริ่มต้น');
        if(res.error==='bl_already_invoiced') throw new Error('BL นี้ออกใบไปแล้ว: '+(res.duplicates||[]).map(function(d){return d.bl+' ('+d.kind+' = '+d.number+')';}).join(', '));
        throw new Error(invSaveError(res));
      }
      saved=true;
      rows.forEach(function(row){row.createdPair=res.created.filter(function(doc){return doc.settlementId===row.settlementId&&doc.bl===row.bl;});row.issued=row.issued||{};row.createdPair.forEach(function(doc){row.issued[doc.kind]=doc.number;});});
      // ขยับเลขเริ่มต้นไปหลังลำดับสูงสุดที่เพิ่งออก — นับรวมทั้ง V และ NV เพราะใช้ชุดเดียวกัน
      var seqs=res.created.map(function(doc){return Number(doc.seq);}).filter(function(n){return n>0;});
      if(seqs.length){
        var max=Math.max.apply(null,seqs);
        $('inv-start').value='V'+invoicePeriod()+String(Math.max(max+1,invoiceStart()||1)).padStart(2,'0');
      }
      renderInvoiceSources();loadInvoiceList();
      $('inv-inline-msg').textContent='บันทึกใบแจ้งหนี้แล้ว '+res.created.length+' ใบ — เลขที่ '+res.created.map(function(doc){return doc.number;}).join(', ')
        +(res.whtCount?' • ใบหัก ณ ที่จ่ายกระทำการแทน '+res.whtCount+' ใบ':'')+invTransportMsg(res.transportTable)+' (กด Preview เพื่อดูไฟล์)';
      return;
    }
    var blob=await InvoicePDF.create(docs,invState.cfg.company);
    $('inv-inline-msg').textContent='Preview '+docs.length+' ใบ'+(rows.every(function(row){return !!row.createdPair;})?' — เลขที่บันทึกไว้แล้ว':' — ยังไม่ได้บันทึก');
    showInvoicePDF(popup,blob,'Preview-'+docs[0].number+'-'+docs[docs.length-1].number+'.pdf',false);
  }catch(error){
    var message=(saved?'บันทึกแล้ว แต่ปรับหน้าจอไม่สำเร็จ กด "โหลดใหม่" อีกครั้ง: ':'ไม่สำเร็จ: ')+error.message;
    $('inv-inline-msg').textContent=message;if(popup&&!popup.closed)popup.document.body.textContent=message;
    if(saved){renderInvoiceSources();loadInvoiceList();}
  }finally{invState.saving=false;updateInvoicePicked();}
}

/** ข้อความ error ของการบันทึกใบที่เพิ่มมากับใบมัดจำตู้ */
function invSaveError(res){
  if(res.error==='seq_used_by_other_bl') return 'เลข '+(res.number||'')+' ใช้กับ BL อื่นไปแล้ว'+(res.other?(' ('+res.other+(res.otherBl?(' / '+res.otherBl):'')+')'):'')+' — กด "โหลดใหม่" แล้วเปลี่ยนเลขเริ่มต้น';
  if(res.error==='deposit_seq_mismatch') return 'ใบมัดจำตู้ของ '+(res.bl||'')+' ต้องใช้เลขรันเดียวกับใบ V/NV ('+String(res.expected||'').padStart(2,'0')+')';
  if(res.error==='bad_deposit') return 'ใบมัดจำตู้ของ '+(res.bl||'')+' ต้องมียอดมากกว่า 0';
  if(res.error==='bad_invoice_number') return 'เลขที่ใบไม่ถูกต้อง: '+(res.number||'');
  if(res.error==='bad_wht_date') return (res.bl||'')+' — วันที่ใบหัก ณ ที่จ่ายไม่ถูกต้อง';
  if(res.error==='bad_wht_item') return (res.bl||'')+' — รายการใบหัก ณ ที่จ่ายต้องมีชื่อและยอดมากกว่า 0';
  if(res.error==='bad_wht') return (res.bl||'')+' — ข้อมูลใบหัก ณ ที่จ่ายไม่ถูกต้อง';
  return res.error;
}

/**
 * สร้างใบมัดจำตู้อย่างเดียว ให้ BL ที่ออกใบ V/NV ไปแล้ว
 * ใช้เลขรันของใบเดิม จึงต้องออกในเดือนเดียวกับใบเดิม (เลขที่ใบผูกกับเดือน)
 */
async function runDepositOnly(row){
  if(invState.saving||!row||!row.deposit) return;
  var amount=Math.round(Number(row.deposit.amount)*100)/100;
  if(!(amount>0)){$('inv-inline-msg').textContent=row.bl+' — กรอกยอดค่ามัดจำตู้ก่อน';return;}
  var number=depositNumberFor(row);
  if(!number){$('inv-inline-msg').textContent=row.bl+' — หาเลขรันของใบ V/NV ไม่เจอ กด "โหลดใหม่" แล้วลองอีกครั้ง';return;}
  var period=invPeriodOf(number);
  if(period!==invoicePeriod()){
    $('inv-inline-msg').textContent=row.bl+' — ใบมัดจำตู้ใช้เลข '+number+' ต้องออกในเดือนเดียวกับใบ V/NV ('+period.slice(4)+'/'+period.slice(0,4)+') เปลี่ยน "วันที่ออกใบ" ก่อน';
    return;
  }
  if(!confirm('สร้างใบแจ้งหนี้ค่ามัดจำตู้ '+number+'\nBL '+row.bl+'\nยอด '+baht(amount)+' บาท (ไม่มี VAT)?')) return;
  invState.saving=true;updateInvoicePicked();
  $('inv-inline-msg').textContent='กำลังบันทึกใบมัดจำตู้…';
  try{
    var res=await api({action:'saveInvoiceBatch',token:state.token,kind:'BOTH',issueDate:$('inv-issue-date').value,targets:[{
      settlementId:row.settlementId,bl:row.bl,numbers:{D:number},
      items:{D:[{label:invDepositLabel(),amount:amount}]}
    }]});
    if(!res.ok){
      if(res.error==='invoice_number_used') throw new Error('เลข '+number+' ถูกใช้ไปแล้ว');
      if(res.error==='bl_already_invoiced') throw new Error('BL นี้มีใบมัดจำตู้แล้ว');
      throw new Error(invSaveError(res));
    }
    row.issued=row.issued||{};
    res.created.forEach(function(doc){ row.issued[doc.kind]=doc.number; });
    row.createdPair=(row.createdPair||[]).concat(res.created);
    renderInvoiceSources();loadInvoiceList();
    $('inv-inline-msg').textContent='บันทึกใบมัดจำตู้แล้ว — เลขที่ '+number+' (กด Preview เพื่อดูไฟล์)';
  }catch(error){
    $('inv-inline-msg').textContent='ไม่สำเร็จ: '+error.message;
  }finally{invState.saving=false;updateInvoicePicked();}
}

/* ---------- หัก ณ ที่จ่าย 3% กระทำการแทน (ใต้ช่อง NON VAT) ----------
 * หัวข้อในใบ V ที่ต้องออกใบหัก: ค่าแลก DO (VAT) / LIFT ON / LIFT OFF / EXTRA MOVEMENT / STORAGE — เฉพาะที่มียอด
 * ฐาน = ยอดก่อน VAT ในใบ V • เริ่มต้นหัวข้อละ 1 ใบ เลือก "ใบที่" เพื่อรวมหลายหัวข้อเป็นใบเดียว • เพิ่มรายการเองได้
 * บันทึกอย่างเดียว ไม่เปลี่ยนยอดใบแจ้งหนี้ — เซิร์ฟเวอร์คิด 3% ใหม่เอง (invoice-wht.ts)
 */
var INV_WHT_RATE=0.03;
var INV_WHT_LABEL=/ค่าแลก\s*DO\s*\(VAT\)|LIFT\s*-?\s*ON|LIFT\s*-?\s*OFF|EXTRA\s*MOVEMENT|STORAGE/i;
function invWhtRound(n){ return Math.round(n*100)/100; }
function invWhtState(row){
  if(!row.wht) row.wht={group:{},certs:{},manual:[],next:1,removed:{}};
  if(!row.wht.removed) row.wht.removed={};
  return row.wht;
}
/** รายการที่ต้องหัก — จากใบ V (เลือกไว้และมียอด) + ที่เพิ่มเอง */
function invWhtLines(row){
  var st=invWhtState(row), out=[];
  ((row.invoiceItems||{}).V||[]).forEach(function(item){
    var base=invWhtRound(Number(item.amount));
    if(!item.selected||!(base>0)||!INV_WHT_LABEL.test(item.label||'')||/NON\s*VAT/i.test(item.label)) return;
    var key='v:'+item.label.trim();
    if(st.removed[key]) return;   // ผู้ใช้กด ✕ ไม่ต้องออกใบหักหัวข้อนี้
    out.push({key:key,label:item.label.trim(),base:base});
  });
  st.manual.forEach(function(m,i){
    out.push({key:'m:'+m.id,label:m.label,base:invWhtRound(Number(m.base)),manual:true,mi:i});
  });
  // หัวข้อที่เพิ่งโผล่ = ใบใหม่ของตัวเอง (หัวข้อละ 1 ใบ)
  out.forEach(function(line){
    if(!st.group[line.key]){ st.group[line.key]=st.next++; }
    var g=st.group[line.key];
    if(!st.certs[g]) st.certs[g]={no:'',date:row.inspectDate||''};
    line.g=g;
  });
  return out;
}
/** ใบตามลำดับที่โผล่ — [{g, lines, base, amount}] */
function invWhtCerts(row){
  var lines=invWhtLines(row), order=[], map={};
  lines.forEach(function(line){
    if(!map[line.g]){ map[line.g]={g:line.g,lines:[]}; order.push(map[line.g]); }
    map[line.g].lines.push(line);
  });
  order.forEach(function(c){
    c.base=invWhtRound(c.lines.reduce(function(s,l){return s+(Number.isFinite(l.base)?l.base:0);},0));
    c.amount=invWhtRound(c.lines.reduce(function(s,l){return s+(Number.isFinite(l.base)?invWhtRound(l.base*INV_WHT_RATE):0);},0));
  });
  return order;
}
function invWhtRender(row,index){
  var st=invWhtState(row), certs=invWhtCerts(row);
  var locked=invoiceRowIssued(row)?' disabled':'';
  var total=invWhtRound(certs.reduce(function(s,c){return s+c.amount;},0));
  var html='<div class="inv-wht-head"><b>หัก ณ ที่จ่าย 3% กระทำการแทน</b>'
    +(certs.length?'<span class="inv-wht-sum">'+certs.length+' ใบ · หักรวม '+baht(total)+'</span>':'')+'</div>';
  if(!certs.length){
    html+='<div class="muted inv-wht-empty">ไม่มีหัวข้อที่ต้องหัก (DO (VAT), LIFT ON, LIFT OFF, EXTRA MOVEMENT, STORAGE)</div>';
  }
  certs.forEach(function(c,n){
    var cert=st.certs[c.g];
    // แถวบน: ใบที่ · ยอดหัก · ลบทั้งใบ / แถวล่าง: วันที่ · เลขที่ใบหัก (ช่อง NON VAT แคบ ใส่แถวเดียวไม่พอ)
    html+='<div class="inv-wht-cert"><div class="inv-wht-certhead"><b>ใบที่ '+(n+1)+'</b>'
      +'<span class="inv-wht-amt">หัก '+baht(c.amount)+'</span>'
      +'<button type="button" class="btn btn-ghost btn-sm wht-cdel" data-row="'+index+'" data-g="'+c.g+'"'+locked+' title="ลบใบหักใบนี้ทั้งใบ" aria-label="ลบใบหัก ใบที่ '+(n+1)+' ทั้งใบ">🗑</button></div>'
      +'<div class="inv-wht-certfields"><label>วันที่ <input type="date" class="wht-date" data-row="'+index+'" data-g="'+c.g+'" value="'+esc(cert.date)+'"'+locked+' aria-label="วันที่ใบหัก ณ ที่จ่าย ใบที่ '+(n+1)+'"></label>'
      +'<label>เลขที่ <input type="text" class="wht-no" data-row="'+index+'" data-g="'+c.g+'" value="'+esc(cert.no)+'" maxlength="40" placeholder="เลขที่ใบหัก"'+locked+' aria-label="เลขที่ใบหัก ณ ที่จ่าย ใบที่ '+(n+1)+'"></label></div>';
    c.lines.forEach(function(line){
      var opts='';
      certs.forEach(function(o,k){ opts+='<option value="'+o.g+'"'+(o.g===c.g?' selected':'')+'>ใบที่ '+(k+1)+'</option>'; });
      opts+='<option value="new">แยกเป็นใบใหม่</option>';
      var label=line.manual
        ? '<input type="text" class="wht-mlabel" data-row="'+index+'" data-mi="'+line.mi+'" value="'+esc(line.label)+'" placeholder="ชื่อรายการ" maxlength="200"'+locked+' aria-label="ชื่อรายการหัก ณ ที่จ่าย">'
        : '<span class="inv-wht-label">'+esc(line.label.replace(/^ADV\s*-\s*/,''))+'</span>';
      var base=line.manual
        ? '<input type="number" min="0" step="0.01" class="wht-mbase" data-row="'+index+'" data-mi="'+line.mi+'" value="'+(Number.isFinite(line.base)&&line.base?line.base:'')+'" placeholder="ฐาน" title="ยอดก่อน VAT"'+locked+' aria-label="ยอดก่อน VAT ของรายการที่เพิ่มเอง">'
        : '<span class="inv-wht-base" title="ยอดก่อน VAT ในใบ V">'+baht(line.base)+'</span>';
      html+='<div class="inv-wht-line">'+label+base
        +'<span class="inv-wht-3">3% = '+(Number.isFinite(line.base)?baht(invWhtRound(line.base*INV_WHT_RATE)):'—')+'</span>'
        +(certs.length>1||c.lines.length>1?'<select class="wht-move" data-row="'+index+'" data-key="'+esc(line.key)+'"'+locked+' aria-label="ย้ายไปใบที่">'+opts+'</select>':'')
        +'<button type="button" class="btn btn-ghost btn-sm wht-ldel" data-row="'+index+'" data-key="'+esc(line.key)+'"'+locked+' title="ลบรายการนี้ออกจากใบหัก" aria-label="ลบ '+esc(line.label)+' ออกจากใบหัก">✕</button>'
        +'</div>';
    });
    html+='</div>';
  });
  html+='<div class="inv-wht-acts"><button type="button" class="btn btn-ghost btn-sm wht-add" data-row="'+index+'"'+locked+'>+ เพิ่มรายการเอง</button>'
    +(certs.length>1?'<button type="button" class="btn btn-ghost btn-sm wht-merge" data-row="'+index+'"'+locked+' title="รวมทุกหัวข้อเป็นใบหักใบเดียว">รวมเป็นใบเดียว</button>':'')
    +(certs.some(function(c){return c.lines.length>1;})?'<button type="button" class="btn btn-ghost btn-sm wht-split" data-row="'+index+'"'+locked+' title="กลับเป็นหัวข้อละ 1 ใบ">แยกหัวข้อละใบ</button>':'')
    +(invWhtRemovedCount(row)?'<button type="button" class="btn btn-ghost btn-sm wht-restore" data-row="'+index+'"'+locked+' title="เอาหัวข้อจากใบ V ที่ลบไว้กลับมา">↩ คืนรายการที่ลบ ('+invWhtRemovedCount(row)+')</button>':'')
    +'</div>';
  return html;
}
/** หัวข้อจากใบ V ที่ลบออกไว้ และยังมียอดอยู่ในใบ V */
function invWhtRemovedCount(row){
  var st=invWhtState(row);
  return ((row.invoiceItems||{}).V||[]).filter(function(item){
    return item.selected&&Number(item.amount)>0&&st.removed['v:'+String(item.label||'').trim()];
  }).length;
}
function invWhtRefresh(index){
  var el=$('inv-wht-'+index), row=(invState.visible||[])[index];
  if(el&&row) el.innerHTML=invWhtRender(row,index);
}
/** ตั้ง handler ครั้งเดียวที่ตาราง (ตารางวาดใหม่บ่อย) */
function invWhtBind(){
  var body=$('inv-src-body');
  function rowOf(el){ return (invState.visible||[])[Number(el.dataset.row)]; }
  body.addEventListener('input',function(e){
    var el=e.target, row=rowOf(el); if(!row||!el.classList) return;
    var st=invWhtState(row);
    if(el.classList.contains('wht-no')) st.certs[el.dataset.g].no=el.value.trim();
    else if(el.classList.contains('wht-mlabel')) st.manual[Number(el.dataset.mi)].label=el.value;
    else if(el.classList.contains('wht-mbase')) st.manual[Number(el.dataset.mi)].base=el.value===''?NaN:Number(el.value);
  });
  body.addEventListener('change',function(e){
    var el=e.target, row=rowOf(el); if(!row||!el.classList) return;
    var st=invWhtState(row), index=Number(el.dataset.row);
    if(el.classList.contains('wht-date')){ st.certs[el.dataset.g].date=el.value; return; }
    if(el.classList.contains('wht-mbase')){ invWhtRefresh(index); return; }
    if(el.classList.contains('wht-move')){
      if(el.value==='new'){ var g=st.next++; st.certs[g]={no:'',date:row.inspectDate||''}; st.group[el.dataset.key]=g; }
      else st.group[el.dataset.key]=Number(el.value);
      invWhtRefresh(index);
    }
  });
  body.addEventListener('click',function(e){
    var el=e.target.closest&&e.target.closest('.wht-add,.wht-merge,.wht-split,.wht-ldel,.wht-cdel,.wht-restore');
    if(!el) return;
    var row=rowOf(el); if(!row) return;
    var st=invWhtState(row), index=Number(el.dataset.row), certs=invWhtCerts(row);
    if(el.classList.contains('wht-add')){
      st.manual.push({id:st.next+'_'+Date.now(),label:'',base:NaN});
      invWhtRefresh(index);
      var inputs=$('inv-wht-'+index).querySelectorAll('.wht-mlabel');
      if(inputs.length) inputs[inputs.length-1].focus();
    } else if(el.classList.contains('wht-merge')){
      var first=certs[0].g;
      certs.forEach(function(c){ c.lines.forEach(function(line){ st.group[line.key]=first; }); });
      invWhtRefresh(index);
    } else if(el.classList.contains('wht-split')){
      // ใบแรกของแต่ละกลุ่มเก็บวันที่/เลขเดิมไว้ หัวข้อที่เหลือได้ใบใหม่
      certs.forEach(function(c){ c.lines.slice(1).forEach(function(line){
        var g=st.next++; st.certs[g]={no:'',date:st.certs[c.g].date}; st.group[line.key]=g;
      }); });
      invWhtRefresh(index);
    } else if(el.classList.contains('wht-ldel')){
      invWhtRemove(st,[el.dataset.key]);
      invWhtRefresh(index);
    } else if(el.classList.contains('wht-cdel')){
      var cert=certs.filter(function(c){return String(c.g)===el.dataset.g;})[0];
      if(cert) invWhtRemove(st,cert.lines.map(function(line){return line.key;}));
      invWhtRefresh(index);
    } else if(el.classList.contains('wht-restore')){
      // หัวข้อที่คืนมาได้ใบใหม่ของตัวเอง (หัวข้อละ 1 ใบ เหมือนตอนเริ่ม)
      Object.keys(st.removed).forEach(function(key){ delete st.group[key]; });
      st.removed={};
      invWhtRefresh(index);
    }
  });
}
/** ลบรายการออกจากใบหัก — หัวข้อจากใบ V จำไว้ว่าลบ (คืนได้) / รายการที่เพิ่มเองลบทิ้ง */
function invWhtRemove(st,keys){
  keys.forEach(function(key){
    delete st.group[key];
    if(key.indexOf('m:')===0){
      st.manual=st.manual.filter(function(m){return 'm:'+m.id!==key;});
    } else st.removed[key]=true;
  });
}
/** ส่งให้เซิร์ฟเวอร์ — ใบละ {certNo, certDate, items:[{label, base}]} */
function invWhtPayload(row){
  if(invoiceRowIssued(row)) return [];
  var st=invWhtState(row);
  return invWhtCerts(row).map(function(c){
    return {certNo:st.certs[c.g].no||'',certDate:st.certs[c.g].date||'',
      items:c.lines.map(function(line){return {label:String(line.label||'').trim(),base:line.base};})};
  });
}
function invWhtProblem(row){
  if(invoiceRowIssued(row)) return '';
  var st=invWhtState(row), certs=invWhtCerts(row);
  for(var n=0;n<certs.length;n++){
    var c=certs[n];
    if(!/^\d{4}-\d{2}-\d{2}$/.test(st.certs[c.g].date||'')) return 'ใบหัก ณ ที่จ่ายใบที่ '+(n+1)+' ยังไม่มีวันที่';
    for(var k=0;k<c.lines.length;k++){
      var line=c.lines[k];
      if(!String(line.label||'').trim()) return 'ใบหัก ณ ที่จ่ายใบที่ '+(n+1)+' — กรอกชื่อรายการที่เพิ่มเอง หรือกด ✕ ลบ';
      if(!(line.base>0)) return 'ใบหัก ณ ที่จ่ายใบที่ '+(n+1)+' — '+line.label+' ต้องมียอดมากกว่า 0';
    }
  }
  return '';
}
