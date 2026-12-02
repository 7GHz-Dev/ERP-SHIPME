/**
 * สร้างรูปตาราง (PNG) ไว้ส่งไลน์ — วาดด้วย canvas เอง ไม่พึ่งไลบรารี
 * ใช้ที่ แพลนงาน → "แจ้งชิปปิ้ง" (job-plan.js) และ ตารางขนส่ง → "สร้างรูปส่งไลน์" (transport-table.js)
 *
 * TableImage.draw(spec) → Promise<canvas>
 *   spec = { title, subtitle, badge, chips:[text], sections:[{ title, meta, tone:'amber'|'blue'|'slate',
 *            columns:[{ h, align:'left'|'center'|'right', min, max }], rows:[{ cells:[cell], band:bool, sep:bool }] }],
 *            notes:[{ text, color }], footer }
 *   cell = string | { t, color, bold, mark:'ok'|'no'|'unk' }   (t มี \n = หลายบรรทัด)
 * TableImage.show(canvas, fileName) — หน้าต่างดูรูป + คัดลอก / บันทึก / แชร์ (มือถือ)
 */
(function(global){
  'use strict';
  var FONT='Sarabun, "Noto Sans Thai", Tahoma, sans-serif';
  var SCALE=2, PAD=28, CELL_X=12, LINE_H=22, ROW_PAD=7;
  var TONES={
    amber:{ bg:'#fff7e0', bar:'#f59e0b', text:'#7c4a03' },
    blue:{ bg:'#e8f1ff', bar:'#3b82f6', text:'#1e3a8a' },
    slate:{ bg:'#eef2f7', bar:'#64748b', text:'#1e293b' }
  };
  var fontsReady=null;
  function loadFonts(){
    if(fontsReady) return fontsReady;
    var list=[['400','Sarabun-Regular'],['700','Sarabun-Bold']];
    fontsReady=Promise.all(list.map(function(f){
      if(!global.FontFace) return null;
      var face=new FontFace('Sarabun','url(/fonts/'+f[1]+'.ttf)',{ weight:f[0] });
      return face.load().then(function(x){ document.fonts.add(x); }).catch(function(){});
    })).catch(function(){});
    return fontsReady;
  }
  function norm(c){ return (c && typeof c==='object') ? c : { t:c==null?'':String(c) }; }
  function font(ctx, size, bold){ ctx.font=(bold?'700 ':'400 ')+size+'px '+FONT; }

  /** ตัดบรรทัดตามความกว้าง (ภาษาไทยไม่มีช่องว่าง — ตัดตามตัวอักษร เลือกตัดที่ช่องว่างก่อน) */
  function wrap(ctx, text, maxW){
    var out=[];
    String(text).split('\n').forEach(function(line){
      if(ctx.measureText(line).width<=maxW){ out.push(line); return; }
      var cur='';
      for(var i=0;i<line.length;i++){
        var next=cur+line[i];
        if(ctx.measureText(next).width>maxW && cur){
          var sp=cur.lastIndexOf(' ');
          if(sp>0){ out.push(cur.slice(0,sp)); cur=cur.slice(sp+1)+line[i]; }
          else { out.push(cur); cur=line[i]; }
        } else cur=next;
      }
      if(cur) out.push(cur);
    });
    return out.length?out:[''];
  }

  function markW(){ return 30; }
  function drawMark(ctx, kind, cx, cy){
    var col={ ok:'#16a34a', no:'#dc2626', unk:'#94a3b8' }[kind]||'#94a3b8';
    ctx.save();
    ctx.fillStyle=col; ctx.beginPath(); ctx.arc(cx, cy, 10, 0, Math.PI*2); ctx.fill();
    ctx.strokeStyle='#fff'; ctx.lineWidth=2.6; ctx.lineCap='round'; ctx.lineJoin='round'; ctx.beginPath();
    if(kind==='ok'){ ctx.moveTo(cx-4.5, cy+0.5); ctx.lineTo(cx-1.2, cy+4); ctx.lineTo(cx+5, cy-3.5); ctx.stroke(); }
    else if(kind==='no'){ ctx.moveTo(cx-4, cy-4); ctx.lineTo(cx+4, cy+4); ctx.moveTo(cx+4, cy-4); ctx.lineTo(cx-4, cy+4); ctx.stroke(); }
    else { ctx.moveTo(cx-4, cy); ctx.lineTo(cx+4, cy); ctx.stroke(); }
    ctx.restore();
  }

  function layout(ctx, spec){
    // ความกว้างคอลัมน์: ยาวสุดของหัว/ข้อมูล ภายในช่วง min–max (ใช้ชุดเดียวกันทุก section ที่คอลัมน์ตรงกัน)
    spec.sections.forEach(function(sec){
      sec.widths=sec.columns.map(function(col, ci){
        font(ctx, 15, true);
        var w=Math.max.apply(null, String(col.h).split('\n').map(function(s){ return ctx.measureText(s).width; }));
        sec.rows.forEach(function(r){
          var c=norm(r.cells[ci]);
          if(c.mark){ w=Math.max(w, markW()); return; }
          font(ctx, 15, c.bold);
          String(c.t).split('\n').forEach(function(s){ w=Math.max(w, ctx.measureText(s).width); });
        });
        w=Math.ceil(w)+CELL_X*2;
        return Math.max(col.min||0, Math.min(col.max||420, w));
      });
      sec.width=sec.widths.reduce(function(a,b){ return a+b; },0);
    });
    var tableW=Math.max.apply(null, spec.sections.map(function(s){ return s.width; }).concat([560]));
    // คอลัมน์สุดท้ายยืดให้เต็มความกว้างเดียวกันทุก section
    spec.sections.forEach(function(sec){ sec.widths[sec.widths.length-1]+=tableW-sec.width; sec.width=tableW; });
    return tableW;
  }

  function measureRows(ctx, sec){
    sec.rows.forEach(function(r){
      r.lines=r.cells.map(function(cell, ci){
        var c=norm(cell);
        if(c.mark) return [''];
        font(ctx, 15, c.bold);
        return wrap(ctx, c.t, sec.widths[ci]-CELL_X*2);
      });
      r.h=Math.max.apply(null, r.lines.map(function(l){ return l.length; }))*LINE_H+ROW_PAD*2;
    });
    font(ctx, 15, true);
    sec.headLines=sec.columns.map(function(col, ci){ return wrap(ctx, col.h, sec.widths[ci]-CELL_X*2); });
    sec.headH=Math.max.apply(null, sec.headLines.map(function(l){ return l.length; }))*20+16;
  }

  function draw(spec){
    return loadFonts().then(function(){
      var probe=document.createElement('canvas').getContext('2d');
      var tableW=layout(probe, spec), W=tableW+PAD*2;
      spec.sections.forEach(function(sec){ measureRows(probe, sec); });
      font(probe, 14, false);
      var noteLines=[];
      (spec.notes||[]).forEach(function(n){ wrap(probe, n.text, tableW).forEach(function(l){ noteLines.push({ t:l, color:n.color }); }); });
      // ความสูงรวม
      var H=PAD+64+(spec.chips&&spec.chips.length?44:0)+8;
      spec.sections.forEach(function(sec){ H+=46+sec.headH+sec.rows.reduce(function(a,r){ return a+r.h; },0)+20; });
      H+=noteLines.length?noteLines.length*21+12:0;
      H+=34+PAD;

      var cv=document.createElement('canvas'); cv.width=W*SCALE; cv.height=H*SCALE;
      var ctx=cv.getContext('2d'); ctx.scale(SCALE, SCALE); ctx.textBaseline='middle';
      ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,W,H);
      var y=PAD;
      // ---- หัวรูป ----
      ctx.fillStyle='#1f3a5f'; roundRect(ctx, PAD, y, tableW, 64, 12); ctx.fill();
      ctx.fillStyle='#fff'; font(ctx, 24, true); ctx.textAlign='left'; ctx.fillText(spec.title||'', PAD+18, y+(spec.subtitle?24:32));
      if(spec.subtitle){ font(ctx, 15, false); ctx.fillStyle='#cbd5e1'; ctx.fillText(spec.subtitle, PAD+18, y+47); }
      if(spec.badge){
        font(ctx, 18, true); var bw=ctx.measureText(spec.badge).width+28;
        ctx.fillStyle='#fbbf24'; roundRect(ctx, PAD+tableW-bw-14, y+15, bw, 34, 17); ctx.fill();
        ctx.fillStyle='#1f2937'; ctx.textAlign='center'; ctx.fillText(spec.badge, PAD+tableW-bw/2-14, y+32);
      }
      y+=64+8;
      if(spec.chips && spec.chips.length){
        var x=PAD; font(ctx, 14, true); ctx.textAlign='left';
        spec.chips.forEach(function(ch){
          var w=ctx.measureText(ch).width+22;
          if(x+w>PAD+tableW) return;
          ctx.fillStyle='#f1f5f9'; roundRect(ctx, x, y+4, w, 30, 15); ctx.fill();
          ctx.fillStyle='#334155'; ctx.fillText(ch, x+11, y+19); x+=w+8;
        });
        y+=44;
      }
      // ---- แต่ละ section ----
      spec.sections.forEach(function(sec){
        var tone=TONES[sec.tone]||TONES.slate;
        y+=6;
        ctx.fillStyle=tone.bg; roundRect(ctx, PAD, y, tableW, 36, 8); ctx.fill();
        ctx.fillStyle=tone.bar; roundRect(ctx, PAD, y, 6, 36, 3); ctx.fill();
        ctx.fillStyle=tone.text; font(ctx, 18, true); ctx.textAlign='left'; ctx.fillText(sec.title||'', PAD+18, y+18);
        if(sec.meta){ font(ctx, 15, true); ctx.textAlign='right'; ctx.fillText(sec.meta, PAD+tableW-14, y+18); }
        y+=40;
        // หัวตาราง
        ctx.fillStyle='#f1f5f9'; ctx.fillRect(PAD, y, tableW, sec.headH);
        var x0=PAD; font(ctx, 15, true); ctx.fillStyle='#334155';
        sec.columns.forEach(function(col, ci){
          var w=sec.widths[ci], ls=sec.headLines[ci];
          ls.forEach(function(l, li){ textAt(ctx, l, col.align, x0, w, y+8+li*20+10); });
          x0+=w;
        });
        y+=sec.headH;
        line(ctx, PAD, y, PAD+tableW, y, '#94a3b8', 1.5);
        // แถว
        sec.rows.forEach(function(r, ri){
          if(r.band){ ctx.fillStyle='#f8fafc'; ctx.fillRect(PAD, y, tableW, r.h); }
          if(r.sep && ri) line(ctx, PAD, y, PAD+tableW, y, '#94a3b8', 1.2);
          var x=PAD;
          r.cells.forEach(function(cell, ci){
            var c=norm(cell), w=sec.widths[ci], col=sec.columns[ci];
            if(c.mark){ drawMark(ctx, c.mark, x+w/2, y+r.h/2); }
            else {
              font(ctx, 15, c.bold); ctx.fillStyle=c.color||'#0f172a';
              var ls=r.lines[ci], top=y+(r.h-ls.length*LINE_H)/2+LINE_H/2;
              ls.forEach(function(l, li){ textAt(ctx, l, col.align, x, w, top+li*LINE_H); });
            }
            x+=w;
          });
          y+=r.h;
          if(!(sec.rows[ri+1] && sec.rows[ri+1].sep)) line(ctx, PAD, y, PAD+tableW, y, '#e2e8f0', 1);
        });
        line(ctx, PAD, y, PAD+tableW, y, '#94a3b8', 1.5);
        y+=20;
      });
      // ---- หมายเหตุ ----
      if(noteLines.length){
        font(ctx, 14, false); ctx.textAlign='left';
        noteLines.forEach(function(n){ ctx.fillStyle=n.color||'#475569'; ctx.fillText(n.t, PAD, y+10); y+=21; });
        y+=12;
      }
      font(ctx, 12, false); ctx.fillStyle='#94a3b8'; ctx.textAlign='right';
      ctx.fillText(spec.footer||'', PAD+tableW, y+14);
      return cv;
    });
  }
  function textAt(ctx, t, align, x, w, y){
    if(align==='left'){ ctx.textAlign='left'; ctx.fillText(t, x+CELL_X, y); }
    else if(align==='right'){ ctx.textAlign='right'; ctx.fillText(t, x+w-CELL_X, y); }
    else { ctx.textAlign='center'; ctx.fillText(t, x+w/2, y); }
  }
  function line(ctx, x1, y1, x2, y2, color, w){ ctx.strokeStyle=color; ctx.lineWidth=w; ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke(); }
  function roundRect(ctx, x, y, w, h, r){
    ctx.beginPath(); ctx.moveTo(x+r, y); ctx.arcTo(x+w, y, x+w, y+h, r); ctx.arcTo(x+w, y+h, x, y+h, r);
    ctx.arcTo(x, y+h, x, y, r); ctx.arcTo(x, y, x+w, y, r); ctx.closePath();
  }

  // ---------------- หน้าต่างดูรูป ----------------
  var CSS='.ti-back{position:fixed;inset:0;z-index:1000;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:16px}'
    +'.ti-box{background:#fff;border-radius:14px;max-width:min(1100px,100%);max-height:100%;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,.3)}'
    +'.ti-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:12px 14px;border-bottom:1px solid #e2e8f0}'
    +'.ti-head b{flex:1 1 auto;font-size:15px}'
    +'.ti-head button{border:1px solid #cbd5e1;background:#fff;border-radius:10px;padding:8px 14px;font:inherit;font-weight:600;cursor:pointer;min-height:40px}'
    +'.ti-head button.pri{background:#06c755;border-color:#06c755;color:#fff}'
    +'.ti-body{overflow:auto;padding:14px;background:#f1f5f9}'
    +'.ti-body img{display:block;max-width:100%;height:auto;margin:0 auto;border-radius:8px;box-shadow:0 2px 10px rgba(0,0,0,.12)}'
    +'.ti-msg{font-size:13px;color:#047857;padding:0 14px 10px}';
  function show(cv, fileName){
    if(!document.getElementById('ti-css')){ var s=document.createElement('style'); s.id='ti-css'; s.textContent=CSS; document.head.appendChild(s); }
    var back=document.createElement('div'); back.className='ti-back';
    var canCopy=!!(navigator.clipboard && global.ClipboardItem);
    back.innerHTML='<div class="ti-box" role="dialog" aria-modal="true" aria-label="รูปสำหรับส่งไลน์"><div class="ti-head"><b>รูปสำหรับส่งไลน์</b>'
      +(canCopy?'<button type="button" class="pri" data-a="copy">📋 คัดลอกรูป</button>':'')
      +'<button type="button" data-a="share" hidden>📤 แชร์</button>'
      +'<button type="button" data-a="save">⬇ บันทึกรูป</button><button type="button" data-a="close">ปิด</button></div>'
      +'<div class="ti-msg" aria-live="polite"></div><div class="ti-body"><img alt="ตัวอย่างรูป"></div></div>';
    document.body.appendChild(back);
    var img=back.querySelector('img'), msg=back.querySelector('.ti-msg');
    img.src=cv.toDataURL('image/png');
    var blobP=new Promise(function(res){ cv.toBlob(res, 'image/png'); });
    blobP.then(function(blob){
      var file=blob && global.File ? new File([blob], fileName, { type:'image/png' }) : null;
      if(file && navigator.canShare && navigator.canShare({ files:[file] })){
        var sb=back.querySelector('[data-a=share]'); sb.hidden=false;
        sb.onclick=function(){ navigator.share({ files:[file] }).catch(function(){}); };
      }
    });
    function close(){ back.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e){ if(e.key==='Escape') close(); }
    document.addEventListener('keydown', onKey);
    back.addEventListener('click', function(e){
      if(e.target===back) return close();
      var a=e.target.closest && e.target.closest('button') && e.target.closest('button').getAttribute('data-a');
      if(a==='close') close();
      else if(a==='save'){ var l=document.createElement('a'); l.href=img.src; l.download=fileName; document.body.appendChild(l); l.click(); l.remove(); }
      else if(a==='copy'){
        // ส่ง Promise ให้ ClipboardItem ตรง ๆ — Safari ต้องเรียก write ภายในจังหวะที่ผู้ใช้กด
        navigator.clipboard.write([new ClipboardItem({ 'image/png': blobP })])
          .then(function(){ msg.textContent='คัดลอกรูปแล้ว — ไปที่แชทไลน์แล้วกดวาง (Ctrl+V / ⌘V)'; })
          .catch(function(){ msg.style.color='#b91c1c'; msg.textContent='คัดลอกไม่ได้ในเบราว์เซอร์นี้ — กด "บันทึกรูป" แล้วส่งไฟล์แทน'; });
      }
    });
  }

  global.TableImage={ draw:draw, show:show };
})(window);
