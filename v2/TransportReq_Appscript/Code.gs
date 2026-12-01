/**
 * ระบบแจ้งลากตู้สินค้า — Web App สำหรับเลือกชุดงานและตรวจข้อมูลก่อนส่ง 2 ระบบ ERP
 *
 *  ERP1_JOBS        : 1 แถว = 1 ชุด (B/L)
 *  ERP2_CONTAINERS  : 1 แถว = 1 ตู้
 *
 * ไฟล์ในโปรเจกต์ Apps Script:  Code.gs (ไฟล์นี้) + Index.html
 * เปิดใช้งาน:
 *   - ใน Sheet: เมนู "🚚 แจ้งลากตู้" > "เปิดหน้าจัดการ" (เปิดเป็นหน้าต่างใน Sheet)
 *   - หรือ Deploy > New deployment > Web app แล้วเปิดลิงก์ในเบราว์เซอร์
 */

const CFG = {
  // ไฟล์ Google Sheet ที่ใช้ (ID จากลิงก์ .../spreadsheets/d/<ID>/edit); เว้นว่าง = ใช้ไฟล์ที่สคริปต์ผูกอยู่
  SPREADSHEET_ID: '1LyC8o1eYEawjr7IvHkd7Eqd3cAIs90CsZrtB_b7pzpY',
  MAIN_SHEET_GID: 727115354,        // แท็บงานหลัก (เลข gid= ในลิงก์); null = ไม่ระบุ
  MAIN_SHEET: '',                   // หรือระบุชื่อแท็บ; ถ้าไม่ระบุทั้งสองอย่าง = หาแท็บแรกที่มีหัวตารางครบ
  ERP1_SHEET: 'ERP1_JOBS',
  ERP2_SHEET: 'ERP2_CONTAINERS',
  HEADER_SEARCH_ROWS: 15,
  DATE_FMT: 'dd/MM/yyyy',
  TZ: '',                           // เว้นว่าง = ใช้ timezone ของไฟล์ Sheet (แนะนำ) หรือระบุเช่น 'Asia/Bangkok'
  HEADERS: {
    eta: 'ETA',
    transport: 'TRANSPORT',
    shipper: 'SHIPPER',
    con: 'CON',
    bl: 'BILL OF LADING',
    containers: 'CONTAINER NO.',
    shipline: 'SHIPLINE',
    vessel: 'VESSEL',
    port: 'PORT',
  },
  // บังคับตำแหน่งคอลัมน์ (ใช้เมื่อหาจากชื่อหัวแล้วได้คอลัมน์ผิด) เช่น { eta: 'C', transport: 'G' }
  COLUMN_OVERRIDE: {},
  // ส่งเข้า ERP SHIPME (เมนูแพลนงาน) — กุญแจเก็บใน Script Properties ชื่อ SHIPME_SYNC_TOKEN ห้ามใส่กุญแจไว้ในโค้ด
  // ใช้ค่า TOKEN ในสคริปต์ sync ของชีตงานขนส่ง (TRANSPORT_SYNC_TOKEN) หรือ KOLA_SYNC_TOKEN ของ ERP SHIPME ก็ได้
  SHIPME: {
    API_URL: 'https://erp-shipme-ovmf-theta.vercel.app/api',
    SOURCE: 'MAESOT FREEZONE',      // ไฟล์งานในตารางขนส่งของ ERP: MAESOT FREEZONE | TRANSIT
    SENT_BY: 'แจ้งลากตู้ (Sheet)',
  },
};

const ERP1_COLS = ['BATCH_ID', 'CREATED_AT', 'CREATED_BY', 'SRC_SHEET', 'SRC_ROW',
  'ETA', 'TRANSPORT_DATE', 'SHIPPER', 'CON_QTY', 'BL_NO', 'CONTAINER_LIST', 'CONTAINER_COUNT',
  'SHIPLINE', 'VESSEL', 'VOYAGE', 'PORT', 'VALIDATION', 'STATUS', 'PAYLOAD_JSON'];

const ERP2_COLS = ['BATCH_ID', 'CREATED_AT', 'SRC_SHEET', 'SRC_ROW', 'BL_NO', 'CONTAINER_NO',
  'CONTAINER_SEQ', 'ETA', 'TRANSPORT_DATE', 'SHIPPER', 'SHIPLINE', 'VESSEL', 'VOYAGE', 'PORT',
  'VALIDATION', 'STATUS', 'PAYLOAD_JSON'];

const STATUS = { PENDING: 'PENDING_REVIEW', ERROR: 'ERROR', CANCELLED: 'CANCELLED', SENT: 'SENT' };

/* ================================ ENTRY ================================== */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🚚 แจ้งลากตู้')
    .addItem('เปิดหน้าจัดการ', 'openManager')
    .addItem('สร้าง/รีเซ็ตหัวชีต ERP', 'ensureOutputSheets')
    .addToUi();
}

function openManager() {
  const html = HtmlService.createHtmlOutputFromFile('Index').setWidth(1400).setHeight(820);
  SpreadsheetApp.getUi().showModalDialog(html, 'จัดการแจ้งลากตู้');
}

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('แจ้งลากตู้สินค้า')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/* ============================ API (เรียกจากหน้าเว็บ) ============================ */

/** รายการงานทั้งหมดในชีตหลัก + สถานะว่าตู้ไหนเตรียมไปแล้ว */
function apiGetJobs() {
  const ss = ss_();
  const main = getMainSheet_(ss);
  const { erp2 } = ensureOutputSheets();
  const history = loadHistory_(erp2);

  const last = main.sheet.getLastRow();
  const jobs = [];
  if (last > main.hdr.row) {
    const values = main.sheet.getRange(main.hdr.row + 1, 1, last - main.hdr.row, main.sheet.getLastColumn()).getValues();
    values.forEach(function (v, i) {
      const job = readJob_(v, main.hdr.cols);
      if (!job.bl && !job.containers.length) return;
      const prepared = {};
      job.containers.forEach(function (c) {
        if (history[job.bl + '|' + c]) prepared[c] = history[job.bl + '|' + c];
      });
      jobs.push({
        row: main.hdr.row + 1 + i,
        eta: fmtDate_(job.eta),
        transport: fmtDate_(job.transport),
        shipper: job.shipper,
        conQty: job.conQty,
        bl: job.bl,
        containers: job.containers,
        invalid: job.containers.filter(function (c) { return !isValidContainer_(c); }),
        shipline: job.shipline,
        vessel: job.vessel,
        port: job.port,
        prepared: prepared,
        errors: validateJob_(job),
      });
    });
  }
  const mapping = {};
  Object.keys(CFG.HEADERS).forEach(function (k) { mapping[CFG.HEADERS[k]] = colLetter_(main.hdr.cols[k]); });
  return {
    sheetName: main.sheet.getName(), headerRow: main.hdr.row, mapping: mapping,
    jobs: jobs, user: Session.getActiveUser().getEmail() || '',
  };
}

/** สร้างข้อมูลตัวอย่าง ERP1/ERP2 จากแถวที่เลือก โดยยังไม่บันทึก */
function apiPreview(rows) {
  const b = buildBatch_(rows, 'PREVIEW');
  return {
    erp1: b.erp1Rows.map(function (r) { return toObj_(ERP1_COLS, r); }),
    erp2: b.erp2Rows.map(function (r) { return toObj_(ERP2_COLS, r); }),
    duplicates: b.duplicates,
  };
}

/** บันทึก Batch จริงลงชีต ERP1_JOBS / ERP2_CONTAINERS */
function apiCreateBatch(rows, allowDuplicates) {
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const batchId = 'HAUL-' + Utilities.formatDate(new Date(), tz_(), 'yyyyMMdd-HHmmss');
    const b = buildBatch_(rows, batchId);
    if (!b.erp1Rows.length) throw new Error('แถวที่เลือกไม่มีข้อมูล B/L หรือเลขตู้');
    if (b.duplicates.length && !allowDuplicates) {
      return { needConfirm: true, duplicates: b.duplicates };
    }
    const { erp1, erp2 } = ensureOutputSheets();
    appendAndFormat_(erp1, b.erp1Rows, ERP1_COLS);
    appendAndFormat_(erp2, b.erp2Rows, ERP2_COLS);
    const si1 = ERP1_COLS.indexOf('STATUS'), si2 = ERP2_COLS.indexOf('STATUS');
    return {
      ok: true,
      batchId: batchId,
      erp1Count: b.erp1Rows.length,
      erp2Count: b.erp2Rows.length,
      erp1Errors: b.erp1Rows.filter(function (r) { return r[si1] === STATUS.ERROR; }).length,
      erp2Errors: b.erp2Rows.filter(function (r) { return r[si2] === STATUS.ERROR; }).length,
    };
  } finally {
    lock.releaseLock();
  }
}

/** สรุปรายการ Batch ทั้งหมด (ล่าสุดก่อน) */
function apiGetBatches() {
  const { erp1, erp2 } = ensureOutputSheets();
  const r1 = readSheetObjs_(erp1, ERP1_COLS);
  const r2 = readSheetObjs_(erp2, ERP2_COLS);
  const map = {};
  r1.forEach(function (r) {
    const b = map[r.BATCH_ID] = map[r.BATCH_ID] || {
      batchId: r.BATCH_ID, createdAt: r.CREATED_AT, createdBy: r.CREATED_BY,
      jobs: 0, containers: 0, errors: 0, statuses: {}, transportDates: {},
    };
    b.jobs++;
    if (r.STATUS === STATUS.ERROR) b.errors++;
    b.statuses[r.STATUS] = (b.statuses[r.STATUS] || 0) + 1;
    if (r.TRANSPORT_DATE) b.transportDates[r.TRANSPORT_DATE] = true;
  });
  r2.forEach(function (r) { if (map[r.BATCH_ID]) map[r.BATCH_ID].containers++; });
  return Object.keys(map).map(function (k) {
    const b = map[k];
    b.transportDates = Object.keys(b.transportDates);
    b.status = batchStatus_(b.statuses);
    return b;
  }).sort(function (a, b) { return a.batchId < b.batchId ? 1 : -1; });
}

function apiGetBatchDetail(batchId) {
  const { erp1, erp2 } = ensureOutputSheets();
  const f = function (r) { return r.BATCH_ID === batchId; };
  return {
    erp1: readSheetObjs_(erp1, ERP1_COLS).filter(f),
    erp2: readSheetObjs_(erp2, ERP2_COLS).filter(f),
  };
}

function apiCancelBatch(batchId) {
  const ss = ss_();
  let n = 0;
  [[CFG.ERP1_SHEET, ERP1_COLS], [CFG.ERP2_SHEET, ERP2_COLS]].forEach(function (pair) {
    const sh = ss.getSheetByName(pair[0]);
    if (!sh || sh.getLastRow() < 2) return;
    const stCol = pair[1].indexOf('STATUS') + 1;
    const ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
    const st = sh.getRange(2, stCol, ids.length, 1).getValues();
    ids.forEach(function (row, i) {
      if (row[0] === batchId && st[i][0] !== STATUS.SENT && st[i][0] !== STATUS.CANCELLED) {
        st[i][0] = STATUS.CANCELLED; n++;
      }
    });
    sh.getRange(2, stCol, ids.length, 1).setValues(st);
    sh.getRange(2, stCol, ids.length, 1).getValues().forEach(function (v, i) {
      if (ids[i][0] === batchId && v[0] === STATUS.CANCELLED) sh.getRange(i + 2, stCol).setBackground('#e0e0e0');
    });
  });
  return { cancelled: n };
}

/* ============================ ส่งเข้า ERP SHIPME ============================ */

/**
 * ส่งงานของ Batch เข้าแพลนงาน ERP SHIPME แบบ ERP2 — ตู้ละแถว (เฉพาะแถว PENDING_REVIEW ในชีต ERP2_CONTAINERS)
 * ERP: POST /api action transportRequestPush → รวมเป็น BL + วัน TRANSPORT → ตารางขนส่งของระบบ → แพลนงานของวันนั้น
 *   - ตู้ที่ตรวจไม่ผ่าน (ERROR) ไม่ถูกส่ง ตู้อื่นของ BL เดียวกันส่งได้ตามปกติ
 *   - ตู้ของ BL เดิมที่ส่งมาทีหลัง = เพิ่มเข้าตู้เดิมใน ERP (ไม่แทนที่) · ส่งตู้เดิมซ้ำ = อัปเดตข้อมูล BL ไม่เกิดงานซ้ำ
 * ส่งสำเร็จ → แถวตู้ใน ERP2 = SENT ทีละตู้ · แถว ERP1 ของ BL นั้น (ถ้ายัง PENDING_REVIEW) = SENT
 * BL ที่ ERP ตีกลับ ตู้ยังเป็น PENDING_REVIEW แก้แล้วกดส่งใหม่ได้
 */
function apiSendToShipme(batchId) {
  const token = PropertiesService.getScriptProperties().getProperty('SHIPME_SYNC_TOKEN');
  if (!token) throw new Error('ยังไม่ได้ตั้งกุญแจ: Apps Script → Project Settings → Script Properties เพิ่ม SHIPME_SYNC_TOKEN ใส่ค่า TOKEN จากสคริปต์ sync ของชีตงานขนส่ง (MAESOT FREEZONE) หรือ KOLA_SYNC_TOKEN ของ ERP SHIPME');
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const { erp1, erp2 } = ensureOutputSheets();
    const t2 = readWithRows_(erp2, ERP2_COLS);
    const pending = t2.filter(function (x) { return x.obj.BATCH_ID === batchId && x.obj.STATUS === STATUS.PENDING; });
    if (!pending.length) return { sent: 0, containers: 0, errors: [], message: 'ไม่มีตู้ที่สถานะ PENDING_REVIEW ใน Batch นี้' };

    // ERP2 ตามคอลัมน์ในชีต (วันที่แปลงเป็น yyyy-MM-dd)
    const rows = pending.map(function (x, i) {
      const r = x.obj;
      return {
        line: i + 1, BATCH_ID: r.BATCH_ID, BL_NO: String(r.BL_NO || ''), CONTAINER_NO: String(r.CONTAINER_NO || ''),
        CONTAINER_SEQ: String(r.CONTAINER_SEQ || ''), ETA: toYmd_(r.ETA), TRANSPORT_DATE: toYmd_(r.TRANSPORT_DATE),
        SHIPPER: String(r.SHIPPER || ''), SHIPLINE: String(r.SHIPLINE || ''), VESSEL: String(r.VESSEL || ''),
        VOYAGE: String(r.VOYAGE || ''), PORT: String(r.PORT || ''),
      };
    });
    const resp = UrlFetchApp.fetch(CFG.SHIPME.API_URL, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ action: 'transportRequestPush', token: token, rows: rows, commit: true,
        source: CFG.SHIPME.SOURCE, sentBy: CFG.SHIPME.SENT_BY }),
    });
    let res = {};
    try { res = JSON.parse(resp.getContentText()); } catch (e) { res = {}; }
    if (!res.ok) {
      const why = { invalid_token: 'กุญแจ SHIPME_SYNC_TOKEN ไม่ตรงกับ ERP', sync_not_configured: 'ERP ยังไม่ได้ตั้ง KOLA_SYNC_TOKEN',
        no_rows: 'ไม่มีตู้ที่ส่งได้' }[res.error];
      throw new Error('ERP SHIPME ไม่รับข้อมูล: ' + (why || res.error || ('HTTP ' + resp.getResponseCode())));
    }

    // ตู้ของ BL ที่ ERP บันทึกแล้ว (new / update) → SENT
    const sentKey = {}, okBl = {}, errors = [];
    (res.results || []).forEach(function (r) {
      if (r.status === 'error') { errors.push({ bl: r.bl, error: r.error }); return; }
      okBl[r.bl] = true;
      (r.sent || []).forEach(function (c) { sentKey[r.bl + '|' + c] = true; });
    });
    (res.rejected || []).forEach(function (r) { errors.push({ bl: r.bl, error: (r.container ? r.container + ' — ' : '') + r.error }); });
    const stCol1 = ERP1_COLS.indexOf('STATUS') + 1, stCol2 = ERP2_COLS.indexOf('STATUS') + 1;
    let containers = 0;
    pending.forEach(function (x) {
      const c = String(x.obj.CONTAINER_NO || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (sentKey[x.obj.BL_NO + '|' + c]) { erp2.getRange(x.row, stCol2).setValue(STATUS.SENT).setBackground('#cfe2ff'); containers++; }
    });
    readWithRows_(erp1, ERP1_COLS).forEach(function (x) {
      if (x.obj.BATCH_ID === batchId && x.obj.STATUS === STATUS.PENDING && okBl[x.obj.BL_NO]) {
        erp1.getRange(x.row, stCol1).setValue(STATUS.SENT).setBackground('#cfe2ff');
      }
    });
    const s = res.summary || {};
    return { sent: Object.keys(okBl).length, containers: containers, created: s.new || 0, updated: s.update || 0,
      noShipping: s.noShipping || 0, errors: errors };
  } finally {
    lock.releaseLock();
  }
}

/** อ่านชีตพร้อมเลขแถว (ค่าที่แสดงผล) */
function readWithRows_(sh, cols) {
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, cols.length).getDisplayValues()
    .map(function (r, i) { return { row: i + 2, obj: toObj_(cols, r) }; });
}

/** วันที่ dd/MM/yyyy (หรือ Date) → yyyy-MM-dd ตามที่ ERP รับ */
function toYmd_(v) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  const m = String(v || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return String(v || '').trim();
  let y = Number(m[3]); if (y > 2400) y -= 543;
  return y + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
}

/* =============================== CORE LOGIC =============================== */

function buildBatch_(rowNumbers, batchId) {
  const ss = ss_();
  const main = getMainSheet_(ss);
  const { erp2 } = ensureOutputSheets();
  const history = loadHistory_(erp2);
  const sheet = main.sheet;
  const lastCol = sheet.getLastColumn();
  const now = new Date();
  const nowStr = Utilities.formatDate(now, tz_(), 'dd/MM/yyyy HH:mm:ss');
  const user = Session.getActiveUser().getEmail() || 'unknown';

  const erp1Rows = [], erp2Rows = [], duplicates = [];
  const seenInBatch = {};

  rowNumbers.map(Number).sort(function (a, b) { return a - b; }).forEach(function (r) {
    if (r <= main.hdr.row) return;
    const v = sheet.getRange(r, 1, 1, lastCol).getValues()[0];
    const job = readJob_(v, main.hdr.cols);
    if (!job.bl && !job.containers.length) return;

    const vv = splitVesselVoyage_(job.vessel);
    const errs = validateJob_(job);
    const contErrs = {};
    job.containers.forEach(function (c) {
      const e = [];
      if (!isValidContainer_(c)) e.push('เลขตู้ ' + c + ' รูปแบบ/check digit ไม่ถูกต้อง');
      if (seenInBatch[c]) e.push('ตู้ ' + c + ' ซ้ำในชุดที่เลือก');
      const prev = history[job.bl + '|' + c];
      if (prev) {
        e.push('ตู้ ' + c + ' เคยเตรียมแล้วใน ' + prev);
        duplicates.push({ container: c, bl: job.bl, batchId: prev });
      }
      seenInBatch[c] = true;
      contErrs[c] = e;
    });
    const jobErrs = errs.concat([].concat.apply([], job.containers.map(function (c) { return contErrs[c]; })));

    const common = {
      batchId: batchId, blNo: job.bl, shipper: job.shipper,
      etaDate: fmtDate_(job.eta), transportDate: fmtDate_(job.transport),
      shipLine: job.shipline, vessel: vv.vessel, voyage: vv.voyage, port: job.port,
    };

    // ERP1: 1 แถวต่อชุด
    const p1 = Object.assign({}, common, { containerQty: job.containers.length, containers: job.containers });
    erp1Rows.push([batchId, nowStr, user, sheet.getName(), r,
      common.etaDate, common.transportDate, job.shipper, job.conQty, job.bl,
      job.containers.join(', '), job.containers.length, job.shipline, vv.vessel, vv.voyage, job.port,
      jobErrs.length ? jobErrs.join(' | ') : 'OK',
      jobErrs.length ? STATUS.ERROR : STATUS.PENDING,
      JSON.stringify(p1)]);

    // ERP2: 1 แถวต่อตู้
    job.containers.forEach(function (c, i) {
      const e = errs.concat(contErrs[c]);
      const seq = (i + 1) + '/' + job.containers.length;
      const p2 = Object.assign({}, common, { containerNo: c, containerSeq: seq });
      erp2Rows.push([batchId, nowStr, sheet.getName(), r, job.bl, c, seq,
        common.etaDate, common.transportDate, job.shipper, job.shipline, vv.vessel, vv.voyage, job.port,
        e.length ? e.join(' | ') : 'OK',
        e.length ? STATUS.ERROR : STATUS.PENDING,
        JSON.stringify(p2)]);
    });
  });

  return { erp1Rows: erp1Rows, erp2Rows: erp2Rows, duplicates: duplicates };
}

function validateJob_(job) {
  const errs = [];
  if (!job.bl) errs.push('ไม่มีเลข B/L');
  if (!job.containers.length) errs.push('ไม่มีเลขตู้');
  if (!job.transport) errs.push('ไม่มีวันที่ลาก (TRANSPORT)');
  if (job.conQty && job.conQty !== job.containers.length) {
    errs.push('CON=' + job.conQty + ' แต่พบเลขตู้ ' + job.containers.length + ' ตู้');
  }
  return errs;
}

/* ================================ HELPERS ================================= */

function norm_(s) { return String(s || '').toUpperCase().replace(/\s+/g, ' ').trim(); }

function ss_() {
  return CFG.SPREADSHEET_ID ? SpreadsheetApp.openById(CFG.SPREADSHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
}

function getMainSheet_(ss) {
  let sheets;
  if (CFG.MAIN_SHEET_GID !== null && CFG.MAIN_SHEET_GID !== '' && CFG.MAIN_SHEET_GID !== undefined) {
    sheets = ss.getSheets().filter(function (s) { return s.getSheetId() === Number(CFG.MAIN_SHEET_GID); });
    if (!sheets.length) throw new Error('ไม่พบแท็บ gid=' + CFG.MAIN_SHEET_GID + ' ในไฟล์ ' + ss.getName());
  } else {
    sheets = CFG.MAIN_SHEET ? [ss.getSheetByName(CFG.MAIN_SHEET)] : ss.getSheets();
  }
  for (let i = 0; i < sheets.length; i++) {
    const sh = sheets[i];
    if (!sh || [CFG.ERP1_SHEET, CFG.ERP2_SHEET].indexOf(sh.getName()) >= 0) continue;
    const hdr = findHeader_(sh);
    if (hdr) return { sheet: sh, hdr: hdr };
  }
  throw new Error('ไม่พบชีตงานหลักที่มีหัวตาราง: ' + Object.values(CFG.HEADERS).join(', '));
}

/**
 * หาแถวหัวตาราง + ตำแหน่งคอลัมน์
 * - ถ้าชื่อหัวคอลัมน์ซ้ำกันหลายคอลัมน์ (เช่นมีคอลัมน์ ETA/TRANSPORT ที่ซ่อนอยู่) จะเลือกคอลัมน์ที่ "ไม่ได้ซ่อน" ก่อน
 * - ถ้ายังได้คอลัมน์ผิด ให้กำหนดตรงๆ ใน CFG.COLUMN_OVERRIDE เช่น { eta: 'C', transport: 'G' }
 */
function findHeader_(sheet) {
  const n = Math.min(CFG.HEADER_SEARCH_ROWS, sheet.getLastRow());
  const lastCol = sheet.getLastColumn();
  if (n < 1 || lastCol < 1) return null;
  const data = sheet.getRange(1, 1, n, lastCol).getDisplayValues();
  const hidden = {};
  const isHidden = function (i) {
    if (!(i in hidden)) hidden[i] = sheet.isColumnHiddenByUser(i + 1);
    return hidden[i];
  };
  for (let r = 0; r < data.length; r++) {
    const row = data[r].map(norm_);
    const cols = {};
    let ok = true;
    Object.keys(CFG.HEADERS).forEach(function (k) {
      const ov = CFG.COLUMN_OVERRIDE[k];
      if (ov) { cols[k] = colIndex_(ov); return; }
      const want = norm_(CFG.HEADERS[k]);
      const hits = [];
      row.forEach(function (h, i) { if (h === want) hits.push(i); });
      if (!hits.length) { ok = false; return; }
      const visible = hits.filter(function (i) { return !isHidden(i); });
      cols[k] = (visible.length ? visible : hits)[0];
    });
    if (ok) return { row: r + 1, cols: cols };
  }
  return null;
}

function colIndex_(letter) {
  let n = 0;
  String(letter).toUpperCase().replace(/[^A-Z]/g, '').split('').forEach(function (ch) { n = n * 26 + ch.charCodeAt(0) - 64; });
  return n - 1;
}

function colLetter_(idx) {
  let s = '', n = idx + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function readJob_(v, c) {
  return {
    eta: v[c.eta],
    transport: v[c.transport],
    shipper: String(v[c.shipper] || '').trim(),
    conQty: Number(v[c.con]) || 0,
    bl: String(v[c.bl] || '').trim(),
    containers: parseContainers_(v[c.containers]),
    shipline: String(v[c.shipline] || '').trim(),
    vessel: String(v[c.vessel] || '').trim(),
    port: String(v[c.port] || '').trim(),
  };
}

function parseContainers_(s) {
  return String(s || '').toUpperCase().split(/[,;\/\n\s]+/)
    .map(function (x) { return x.replace(/[^A-Z0-9]/g, ''); })
    .filter(function (x) { return x; });
}

function splitVesselVoyage_(s) {
  const m = String(s || '').match(/^(.*?)\s+V\.?\s*([A-Z0-9\-\/]+)\s*$/i);
  return m ? { vessel: m[1].trim(), voyage: m[2].trim() } : { vessel: String(s || '').trim(), voyage: '' };
}

/** ISO 6346: 4 ตัวอักษร + 6 ตัวเลข + check digit */
function isValidContainer_(c) {
  if (!/^[A-Z]{3}[UJZ][0-9]{7}$/.test(c)) return false;
  const map = {};
  let val = 10;
  for (let i = 0; i < 26; i++) {
    if (val % 11 === 0) val++;
    map[String.fromCharCode(65 + i)] = val++;
  }
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const ch = c[i];
    sum += (/[A-Z]/.test(ch) ? map[ch] : Number(ch)) * Math.pow(2, i);
  }
  return (sum % 11) % 10 === Number(c[10]);
}

function fmtDate_(d) {
  if (d instanceof Date && !isNaN(d)) return Utilities.formatDate(d, tz_(), CFG.DATE_FMT);
  return String(d || '').trim();
}

/** BL|ตู้ ที่เตรียมไว้แล้ว (ไม่นับที่ยกเลิก/ผิดพลาด) -> batchId */
function loadHistory_(erp2) {
  const h = {};
  readSheetObjs_(erp2, ERP2_COLS).forEach(function (r) {
    if (r.STATUS === STATUS.CANCELLED || r.STATUS === STATUS.ERROR) return;
    h[r.BL_NO + '|' + r.CONTAINER_NO] = r.BATCH_ID;
  });
  return h;
}

/** อ่านชีตเป็น object (ใช้ค่าที่แสดงผล เพื่อให้วันที่ส่งกลับหน้าเว็บได้) */
function readSheetObjs_(sh, cols) {
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, cols.length).getDisplayValues()
    .map(function (r) { return toObj_(cols, r); });
}

function toObj_(cols, row) {
  const o = {};
  cols.forEach(function (c, i) { o[c] = row[i]; });
  return o;
}

function batchStatus_(s) {
  const keys = Object.keys(s);
  if (keys.length === 1) return keys[0];
  if (s[STATUS.ERROR]) return STATUS.ERROR;
  return 'MIXED';
}

function ensureOutputSheets() {
  const ss = ss_();
  return {
    erp1: ensureSheet_(ss, CFG.ERP1_SHEET, ERP1_COLS),
    erp2: ensureSheet_(ss, CFG.ERP2_SHEET, ERP2_COLS),
  };
}

function ensureSheet_(ss, name, cols) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, cols.length).setValues([cols])
      .setFontWeight('bold').setBackground('#37474f').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

function appendAndFormat_(sh, rows, cols) {
  const start = sh.getLastRow() + 1;
  const rng = sh.getRange(start, 1, rows.length, cols.length);
  rng.setNumberFormat('@').setValues(rows);   // เก็บเป็นข้อความ กันวันที่/เลขเพี้ยน
  const vCol = cols.indexOf('VALIDATION'), sCol = cols.indexOf('STATUS');
  rng.setBackgrounds(rows.map(function (r) {
    const color = r[sCol] === STATUS.ERROR ? '#f8d7da' : '#d4edda';
    return cols.map(function (_, i) { return (i === vCol || i === sCol) ? color : null; });
  }));
}

/* ------------------------- อนาคต: เชื่อมระบบภายนอก ------------------------ *
 * ส่ง PAYLOAD_JSON ของแถว STATUS = PENDING_REVIEW ไปยัง ERP ด้วย
 *   UrlFetchApp.fetch(url, {method:'post', contentType:'application/json', payload})
 * แล้วอัปเดต STATUS เป็น SENT  (ERP1 ส่งรายชุด, ERP2 ส่งรายตู้)
 * --------------------------------------------------------------------------- */

/** timezone ที่ใช้แปลงวันที่ = timezone ของไฟล์ Sheet (กันวันที่เลื่อน 1 วันเมื่อ timezone ของโปรเจกต์สคริปต์ไม่ตรงกับ Sheet) */
let TZ_CACHE_ = null;
function tz_() {
  if (!TZ_CACHE_) TZ_CACHE_ = CFG.TZ || ss_().getSpreadsheetTimeZone() || 'Asia/Bangkok';
  return TZ_CACHE_;
}
