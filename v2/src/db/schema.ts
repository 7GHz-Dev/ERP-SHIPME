import { sql } from 'drizzle-orm';
import {
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex
} from 'drizzle-orm/pg-core';

/**
 * ชื่อผู้ใช้เดิมใน SQLite เป็น `TEXT COLLATE NOCASE` — เทียบแบบไม่สนตัวพิมพ์
 * Postgres ไม่มี NOCASE จึงใช้ citext (ต้องเปิด extension ก่อน ดู drizzle/0000_extensions.sql)
 * ทำแบบนี้แทนการเติม `lower()` ทุกจุด เพราะโค้ดเดิมพึ่ง COLLATE ไว้ 37 จุด
 */
const citext = customType<{ data: string }>({ dataType: () => 'citext' });

/**
 * วันที่/เวลาทั้งระบบเก็บเป็น TEXT ('YYYY-MM-DD' และ ISO string) เหมือนเดิมโดยตั้งใจ
 * โค้ดทั้งระบบเทียบวันที่แบบ string (BETWEEN, <, >) ถ้าเปลี่ยนเป็น timestamp
 * จะเจอปัญหา timezone ทันที เพราะเซิร์ฟเวอร์อยู่ UTC แต่ผู้ใช้ทำงานตามเวลาไทย
 */

export const users = pgTable('users', {
  username: citext('username').primaryKey(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  role: text('role').notNull(),
  active: boolean('active').notNull().default(true),
  shippingCode: text('shipping_code').notNull().default(''),
  phone: text('phone').notNull().default(''),          // เบอร์มือถือ — คนขับกดโทรหาชิปปิ้งจากหน้า /driver
  // LINE ของชิปปิ้ง (แจ้งเตือนงานประสานคนขับ + Rich Menu "งานชิปปิ้ง")
  lineUserId: text('line_user_id').notNull().default(''),
  lineName: text('line_name').notNull().default(''),
  lineNotify: text('line_notify').notNull().default('important'),   // important | all | off
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
});

export const sessions = pgTable('sessions', {
  token: text('token').primaryKey(),
  username: citext('username').notNull()
    .references(() => users.username, { onUpdate: 'cascade', onDelete: 'cascade' }),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  device: text('device').notNull().default('')
}, (t) => [index('sessions_user_idx').on(t.username, t.expiresAt)]);

export const checkins = pgTable('checkins', {
  id: text('id').primaryKey(),
  serverTime: text('server_time').notNull(),
  localDate: text('local_date').notNull(),
  deviceTime: text('device_time').notNull().default(''),
  username: citext('username').notNull()
    .references(() => users.username, { onUpdate: 'cascade' }),
  name: text('name').notNull(),
  type: text('type').notNull(),
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  accuracyM: doublePrecision('accuracy_m').notNull().default(0),
  address: text('address').notNull().default(''),
  mapLink: text('map_link').notNull().default(''),
  photoUrl: text('photo_url').notNull().default(''),
  photoId: text('photo_id').notNull().default('')
}, (t) => [
  // เช็กอินได้วันละครั้งต่อคน — กันกดซ้ำระดับฐานข้อมูล ไม่ใช่แค่เช็กในโค้ด
  uniqueIndex('checkins_user_date_idx').on(t.username, t.localDate),
  index('checkins_time_idx').on(t.serverTime.desc())
]);

export const leaves = pgTable('leaves', {
  id: text('id').primaryKey(),
  createdAt: text('created_at').notNull(),
  username: citext('username').notNull()
    .references(() => users.username, { onUpdate: 'cascade' }),
  name: text('name').notNull(),
  leaveType: text('leave_type').notNull(),
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
  days: integer('days').notNull(),
  reason: text('reason').notNull().default(''),
  status: text('status').notNull().default('pending'),
  decidedBy: text('decided_by').notNull().default(''),
  decidedAt: text('decided_at').notNull().default(''),
  note: text('note').notNull().default('')
}, (t) => [index('leaves_user_idx').on(t.username, t.createdAt.desc())]);

export const appOptions = pgTable('app_options', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull()
});

export const claimRates = pgTable('claim_rates', {
  key: text('key').primaryKey(),
  rate: doublePrecision('rate').notNull().default(0),
  reasonsJson: text('reasons_json').notNull().default('[]'),
  updatedAt: text('updated_at').notNull()
});

export const claims = pgTable('claims', {
  id: text('id').primaryKey(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  username: citext('username').notNull()
    .references(() => users.username, { onUpdate: 'cascade' }),
  name: text('name').notNull(),
  inspectDate: text('inspect_date').notNull(),
  containers: integer('containers').notNull(),
  total: doublePrecision('total').notNull(),
  editCount: integer('edit_count').notNull().default(0),
  itemsJson: text('items_json').notNull(),
  detail: text('detail').notNull(),
  detailAll: text('detail_all').notNull(),
  detailFirst: text('detail_first').notNull(),
  editDetailsJson: text('edit_details_json').notNull().default('[]')
}, (t) => [
  // เบิกได้วันละ 1 ใบต่อคน
  uniqueIndex('claims_user_date_idx').on(t.username, t.inspectDate),
  index('claims_user_idx').on(t.username, t.inspectDate.desc())
]);

export const settleRates = pgTable('settle_rates', {
  key: text('key').primaryKey(),
  rate: doublePrecision('rate').notNull().default(0),
  updatedAt: text('updated_at').notNull()
});

export const slips = pgTable('slips', {
  id: text('id').primaryKey(),
  username: citext('username').notNull()
    .references(() => users.username, { onUpdate: 'cascade' }),
  uploadedAt: text('uploaded_at').notNull(),
  fileName: text('file_name').notNull(),
  url: text('url').notNull(),
  infoJson: text('info_json').notNull()
});

export const settlements = pgTable('settlements', {
  id: text('id').primaryKey(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  username: citext('username').notNull()
    .references(() => users.username, { onUpdate: 'cascade' }),
  name: text('name').notNull(),
  inspectDate: text('inspect_date').notNull(),
  claimTotal: doublePrecision('claim_total').notNull(),
  totalExpense: doublePrecision('total_expense').notNull(),
  balance: doublePrecision('balance').notNull(),
  editCount: integer('edit_count').notNull().default(0),
  returnedDate: text('returned_date').notNull().default(''),
  companyReturnedDate: text('company_returned_date').notNull().default(''),
  rowsJson: text('rows_json').notNull(),
  detail: text('detail').notNull(),
  imageUrl: text('image_url').notNull().default(''),
  slipUrl: text('slip_url').notNull().default(''),
  slipTxn: text('slip_txn').notNull().default(''),
  slipAmount: doublePrecision('slip_amount').notNull().default(0),
  slipDate: text('slip_date').notNull().default(''),
  slipStatus: text('slip_status').notNull().default(''),
  slipBank: text('slip_bank').notNull().default(''),
  // สลิปโอนเพิ่มตอนแก้ใบ — ยอดเพิ่มหลังโอนไปแล้ว พนักงานโอนแค่ส่วนต่าง จึงเป็นสลิปอีกใบ
  // [{ url, txn, amount, date, status, bank }] สลิปหลักยังอยู่ที่ slip_* เหมือนเดิม
  extraSlipsJson: text('extra_slips_json').notNull().default('[]'),
  // สลิปบริษัทโอนคืนชิปปิ้ง — พนักงานโอนคืนไปแล้ว ภายหลังค่าใช้จ่ายจริงเพิ่ม (หรือคงเหลือติดลบ)
  // ฝ่ายบัญชีโอนส่วนต่างคืนพนักงานแล้วแนบสลิป [{ url, txn, amount, date, status, bank, by, at }]
  companySlipsJson: text('company_slips_json').notNull().default('[]'),
  // ข้อมูลที่ย้ายมาจากชีตเดิมมีบางวันที่ปิดบัญชีซ้ำคนละใบ ต้องเก็บไว้ทั้งหมด
  // ใบที่สร้างใหม่ยังถูกกันซ้ำด้วย partial unique index ด้านล่างตามเดิม
  legacyDuplicate: boolean('legacy_duplicate').notNull().default(false)
}, (t) => [
  // ปิดบัญชีได้วันละ 1 ใบต่อคน — ยกเว้นใบที่ย้ายมาจากชีตเดิมซึ่งมีซ้ำอยู่ก่อนแล้ว
  uniqueIndex('settlements_new_date_idx')
    .on(t.username, t.inspectDate)
    .where(sql`${t.legacyDuplicate} = false`),
  // เลขที่รายการสลิปห้ามซ้ำทั้งระบบ กันเอาสลิปใบเดียวไปใช้ปิดหลายวัน
  uniqueIndex('settlements_slip_txn_idx')
    .on(sql`upper(${t.slipTxn})`)
    .where(sql`${t.slipTxn} <> ''`)
]);

/**
 * หลักฐานการตรวจปล่อย (PDF จาก DocScan หรือไฟล์ที่แนบเอง) — ผูกกับพนักงาน + วันที่ตรวจปล่อย
 * ไม่ผูกกับ id ใบปิดบัญชี เพราะต้องแนบได้ก่อนกดบันทึกใบปิดบัญชีครั้งแรก
 */
export const inspectionFiles = pgTable('inspection_files', {
  id: text('id').primaryKey(),
  username: citext('username').notNull()
    .references(() => users.username, { onUpdate: 'cascade', onDelete: 'cascade' }),
  inspectDate: text('inspect_date').notNull(),
  fileName: text('file_name').notNull(),
  storageKey: text('storage_key').notNull(),
  url: text('url').notNull(),
  pages: integer('pages').notNull().default(0),
  size: integer('size').notNull().default(0),
  source: text('source').notNull().default('docscan'),
  createdAt: text('created_at').notNull(),
  createdBy: citext('created_by').notNull().default('')
}, (t) => [index('inspection_files_user_date_idx').on(t.username, t.inspectDate)]);

export const receipts = pgTable('receipts', {
  id: text('id').primaryKey(),
  serverTime: text('server_time').notNull(),
  deviceTime: text('device_time').notNull().default(''),
  username: citext('username').notNull()
    .references(() => users.username, { onUpdate: 'cascade' }),
  name: text('name').notNull(),
  note: text('note').notNull().default(''),
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  accuracyM: doublePrecision('accuracy_m').notNull().default(0),
  address: text('address').notNull().default(''),
  mapLink: text('map_link').notNull().default(''),
  photoUrl: text('photo_url').notNull(),
  photoId: text('photo_id').notNull(),
  inspectDate: text('inspect_date').notNull(),
  retakeCount: integer('retake_count').notNull().default(0)
}, (t) => [
  uniqueIndex('receipts_user_date_idx').on(t.username, t.inspectDate),
  index('receipts_time_idx').on(t.serverTime.desc())
]);

export const transportJobs = pgTable('transport_jobs', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  transportDate: text('transport_date').notNull(),
  shipping: text('shipping').notNull().default(''),
  bl: text('bl').notNull().default(''),
  containerNo: text('container_no').notNull().default(''),
  quantity: doublePrecision('quantity').notNull().default(0),
  port: text('port').notNull().default(''),
  customer: text('customer').notNull().default(''),
  // ---- คอลัมน์ที่เหลือจากชีตงานขนส่ง ----
  // ดึงมาทั้งแผ่นเพื่อให้ v2 มีข้อมูลชุดเดียวกับชีต ไม่ต้องเปิดชีตควบไปมา
  // ตัวเลขทั้งหมดเก็บเป็น double ตัดลูกน้ำออกแล้ว ช่องที่เป็น #REF!/ว่าง = 0
  vessel: text('vessel').notNull().default(''),
  // ค่าแลก DO อยู่ในชีตงานขนส่ง ไม่ได้อยู่ในใบปิดบัญชี — ใบแจ้งหนี้แบบ No VAT ใช้ยอดนี้
  doFee: doublePrecision('do_fee').notNull().default(0),
  dem: doublePrecision('dem').notNull().default(0),
  extraMovement: doublePrecision('extra_movement').notNull().default(0),
  storage: doublePrecision('storage').notNull().default(0),
  liftOn: doublePrecision('lift_on').notNull().default(0),
  liftOff: doublePrecision('lift_off').notNull().default(0),
  orderForm: doublePrecision('order_form').notNull().default(0),
  inspectorFee: doublePrecision('inspector_fee').notNull().default(0),
  overtime: doublePrecision('overtime').notNull().default(0),
  sealFee: doublePrecision('seal_fee').notNull().default(0),
  otherFee: doublePrecision('other_fee').notNull().default(0),
  detention: doublePrecision('detention').notNull().default(0),
  repairFee: doublePrecision('repair_fee').notNull().default(0),
  note: text('note').notNull().default(''),
  driver: text('driver').notNull().default(''),
  // ชีตติ๊ก TRUE ไว้เมื่อปิดบัญชีแล้ว (มีเฉพาะไฟล์ TRANSIT)
  settled: boolean('settled').notNull().default(false),
  // วันที่ส่งเอกสารไปแม่สอด — ชื่อคอลัมน์ต่างกันสองไฟล์ แต่ความหมายเดียวกัน
  docSentDate: text('doc_sent_date').notNull().default(''),
  // เลขที่ใบแจ้งหนี้ที่ทีมบัญชีเคยกรอกไว้ในชีตเอง (ของเดิมก่อนมีเมนูใบแจ้งหนี้ใน v2)
  invoiceNo: text('invoice_no').notNull().default(''),
  sourceFile: text('source_file').notNull().default(''),
  sourceSheet: text('source_sheet').notNull().default(''),
  sourceName: text('source_name').notNull().default(''),
  importedAt: text('imported_at').notNull()
}, (t) => [index('transport_lookup_idx').on(t.transportDate, t.shipping)]);

/**
 * ประวัติการ sync ชีตงานขนส่ง — หน้า dashboard ใช้ดูว่ารอบไหนเพิ่ม/ลบอะไรบ้าง
 *
 * transport_jobs เก็บได้แค่สถานะปัจจุบัน เพราะทุกรอบ sync จะลบทั้งแท็บแล้วใส่ใหม่
 * ทุกแถวเลยมี imported_at เดียวกันหมด ดูย้อนหลังไม่ได้ว่าแถวไหนเพิ่งเข้ามา
 * ตารางนี้จึงบันทึกผลของแต่ละรอบไว้แยก พร้อมตัวอย่าง BL ที่เปลี่ยน
 */
export const transportSyncLogs = pgTable('transport_sync_logs', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  syncedAt: text('synced_at').notNull(),
  sourceFile: text('source_file').notNull().default(''),
  sourceSheet: text('source_sheet').notNull().default(''),
  rowsBefore: integer('rows_before').notNull().default(0),
  rowsAfter: integer('rows_after').notNull().default(0),
  added: integer('added').notNull().default(0),
  removed: integer('removed').notNull().default(0),
  // ตัวอย่าง BL ที่เพิ่ม/หายไปในรอบนั้น เก็บเป็น JSON สั้น ๆ ไม่เกิน 20 รายการ
  addedBls: text('added_bls').notNull().default('[]'),
  removedBls: text('removed_bls').notNull().default('[]'),
  // จำนวนแถวที่ "แก้ค่าเดิม" (BL+ตู้ เดิม แต่คอลัมน์อื่นเปลี่ยน)
  changed: integer('changed').notNull().default(0),
  /**
   * รายละเอียดว่าคอลัมน์ไหนเปลี่ยนเป็นค่าอะไร — JSON ไม่เกิน 30 รายการ
   * [{ bl, container, kind:'added'|'changed', fields:[{ column, label, from, to }] }]
   * เก็บไว้ให้หน้า dashboard แสดงชื่อคอลัมน์กับค่าที่เพิ่งเข้ามาได้
   */
  details: text('details').notNull().default('[]')
}, (t) => [index('transport_sync_logs_idx').on(t.syncedAt)]);

export const geocodeCache = pgTable('geocode_cache', {
  point: text('point').primaryKey(),
  address: text('address').notNull(),
  updatedAt: text('updated_at').notNull()
});

/**
 * ใบแจ้งหนี้ที่ฝ่ายบัญชีออกให้ลูกค้า
 *
 * เลขที่ใบแจ้งหนี้เป็น primary key ตรง ๆ (V/NV + yyyymm + เลขรัน 2 หลัก) เพราะเป็นเลข
 * ที่ต้องไม่ซ้ำอยู่แล้วตามกฎหมาย และเป็นสิ่งที่คนอ้างถึงเวลาคุยกัน — ไม่ต้องมี id ซ้อนอีกชั้น
 *
 * itemsJson เก็บรายการในตารางทั้งชุด (เหมือน settlements.rows_json) เพราะจำนวนบรรทัด
 * ไม่คงที่และไม่เคยต้อง query รายบรรทัด — ดึงทั้งใบมาแสดงเสมอ
 */
export const invoices = pgTable('invoices', {
  number: text('number').primaryKey(),
  kind: text('kind').notNull(),                       // 'V' = มี VAT | 'NV' = ไม่มี VAT
  period: text('period').notNull(),                   // yyyymm — ใช้หาเลขรันถัดไปของเดือนนั้น
  seq: integer('seq').notNull(),                      // เลขรันในเดือน (1-999)
  issueDate: text('issue_date').notNull(),            // yyyy-MM-dd
  customerName: text('customer_name').notNull().default(''),
  customerAddress: text('customer_address').notNull().default(''),
  customerTaxId: text('customer_tax_id').notNull().default(''),
  bl: text('bl').notNull().default(''),
  itemsJson: text('items_json').notNull(),
  subtotal: doublePrecision('subtotal').notNull().default(0),
  vat: doublePrecision('vat').notNull().default(0),
  total: doublePrecision('total').notNull().default(0),
  withholding: doublePrecision('withholding').notNull().default(0),
  netTotal: doublePrecision('net_total').notNull().default(0),
  note: text('note').notNull().default(''),
  preparedBy: text('prepared_by').notNull().default(''),
  status: text('status').notNull().default('draft'),  // draft | approved | cancelled
  approvedBy: text('approved_by').notNull().default(''),
  approvedAt: text('approved_at').notNull().default(''),
  // ---- ชุดเอกสารที่ฝากส่ง KOLA ----
  // batchNo = เลขชุดในเดือนนั้น (นับใหม่ทุกเดือน) เช่น 1 → "ชุดที่ 01/09"
  batchNo: integer('batch_no'),
  batchPeriod: text('batch_period').notNull().default(''),   // yyyymm ของชุด
  batchSentDate: text('batch_sent_date').notNull().default(''), // วันที่ฝากส่ง yyyy-MM-dd
  // ชื่อชุดที่แสดง — ปกติเป็น "ชุดที่ 03/09" ที่ระบบออกให้ แก้เองได้ถ้าต้องใช้ชื่ออื่น
  batchName: text('batch_name').notNull().default(''),
  sentToKola: boolean('sent_to_kola').notNull().default(false),
  // ---- รอลูกค้ารับเอกสาร ----
  // ส่ง KOLA แล้วจะมาอยู่สถานะ 'waiting' จนกว่าลูกค้าจะตอบกลับ
  //   waiting  = รอลูกค้ารับเอกสาร
  //   accepted = เอกสารถูกต้อง → ไปโผล่ที่ลูกหนี้สำรองจ่ายคงค้าง
  // ใบที่ต้องแก้ยังค้างอยู่ที่ waiting แต่ติดธง needsFix ไว้พร้อมเหตุผล
  docStatus: text('doc_status').notNull().default(''),
  needsFix: boolean('needs_fix').notNull().default(false),
  fixNote: text('fix_note').notNull().default(''),
  fixedBy: citext('fixed_by').notNull().default(''),
  fixedAt: text('fixed_at').notNull().default(''),
  // ---- ลูกหนี้สำรองจ่ายคงค้าง ----
  paidAmount: doublePrecision('paid_amount').notNull().default(0),
  paidAt: text('paid_at').notNull().default(''),
  receiptNo: text('receipt_no').notNull().default(''),
  // ใบปิดบัญชีที่เอามาออกใบนี้ — กันออกซ้ำและตามกลับไปดูที่มาได้
  settlementId: text('settlement_id').notNull().default(''),
  createdBy: citext('created_by').notNull()
    .references(() => users.username, { onUpdate: 'cascade' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
}, (t) => [
  // หาเลขรันถัดไปของเดือน + ไล่ดูใบตามช่วงเวลา
  index('invoices_period_idx').on(t.kind, t.period, t.seq),
  index('invoices_created_idx').on(t.createdBy, t.issueDate)
]);

/**
 * ตารางขนส่งของระบบ — 1 แถว = 1 BL (แทนชีตงานขนส่งตั้งแต่งาน ธ.ค. 69)
 * ข้อมูลมาจากหลายส่วน:
 *   ส่วน 1 Transport Request (Import ที่เมนูแพลนงาน / ต่อไปรับจาก ERP KOLA): วันที่ ชิปเปอร์ สายเรือ BL ตู้ ท่า ชิปปิ้ง
 *   ส่วน 2 DO / DEM จาก ERP KOLA (MAY → รอแลก DO) — ยังไม่เชื่อม
 *   ส่วน 3 เมนูบันทึกและตรวจข้อมูลปิดบัญชี: EXTRA MOVEMENT … ค่าซ่อมตู้ — ยังไม่ทำ (คอลัมน์เตรียมไว้)
 *   ส่วน 4 ค่านายตรวจ / ER / น็อคตู้ / ยางเกิน / สำแดงเท็จ — อ่านสดจากใบปิดบัญชีชิปปิ้ง (ไม่เก็บซ้ำ)
 *   ส่วน 5 เลขที่ใบแจ้งหนี้ — อ่านสดจากใบแจ้งหนี้ (ไม่เก็บซ้ำ)
 */
export const transportRecords = pgTable('transport_records', {
  id: text('id').primaryKey(),
  transportDate: text('transport_date').notNull(),         // yyyy-MM-dd (คอลัมน์ TRANSPORT ใน Transport Request — วันลากตู้)
  eta: text('eta').notNull().default(''),                  // yyyy-MM-dd วันเรือเข้า (คอลัมน์ ETA) — แสดงในแพลนงาน/ตารางขนส่ง
  source: text('source').notNull().default('MAESOT FREEZONE'),  // MAESOT FREEZONE | TRANSIT
  customer: text('customer').notNull().default(''),        // ชิปเปอร์
  vessel: text('vessel').notNull().default(''),            // สายเรือ (SHIPLINE) — ช่อง VESSEL ของชีตเดิม
  vesselName: text('vessel_name').notNull().default(''),   // ชื่อเรือจริง (VESSEL ใน Transport Request)
  bl: text('bl').notNull(),
  blKey: text('bl_key').notNull(),                         // BL ตัวใหญ่ ไม่มีช่องว่าง — กันนำเข้าซ้ำ
  containersJson: text('containers_json').notNull().default('[]'),
  quantity: integer('quantity').notNull().default(0),
  port: text('port').notNull().default(''),
  username: citext('username').notNull().default(''),       // ชิปปิ้ง (จากชิปปิ้งประจำท่าของเดือนนั้น)
  // ---- ส่วน 2 ----
  doFee: doublePrecision('do_fee').notNull().default(0),
  dem: doublePrecision('dem').notNull().default(0),
  // ---- ส่วน 3 ----
  extraMovement: doublePrecision('extra_movement').notNull().default(0),
  storage: doublePrecision('storage').notNull().default(0),
  // RELOCATION — คอลัมน์ต่อจาก STORAGE (ผู้ใช้กำหนด 14 ธ.ค. 69) · ฐานเดียวกับ STORAGE: ใบ ADV (V) = ยอดนี้ ÷ 1.04
  relocation: doublePrecision('relocation').notNull().default(0),
  liftOn: doublePrecision('lift_on').notNull().default(0),
  liftOff: doublePrecision('lift_off').notNull().default(0),
  overtime: doublePrecision('overtime').notNull().default(0),
  sealFee: doublePrecision('seal_fee').notNull().default(0),
  prb: doublePrecision('prb').notNull().default(0),
  prbService: doublePrecision('prb_service').notNull().default(0),
  detention: doublePrecision('detention').notNull().default(0),
  repairFee: doublePrecision('repair_fee').notNull().default(0),
  orderForm: doublePrecision('order_form').notNull().default(0),   // ค่า ORDER FORM — เขียนจากใบแจ้งหนี้ ADV (NV)
  // ค่าใช้จ่ายอื่น ๆ ที่ ADMIN เพิ่มเอง (ผู้ใช้กำหนด 9 ธ.ค. 69) [{ topic, items:[{ label, amount }] }] — รวมเข้าช่อง คชจ. อื่นๆ
  otherCostsJson: text('other_costs_json').notNull().default('[]'),
  note: text('note').notNull().default(''),
  docSentDate: text('doc_sent_date').notNull().default(''),
  importedFrom: text('imported_from').notNull().default(''),  // import | kola
  tableSavedAt: text('table_saved_at').notNull().default(''),  // กด "บันทึกตารางขนส่ง" ที่แพลนงานแล้ว = แสดงในตารางขนส่ง ('' = ยังไม่ลง / เอาออกจากแพลนแล้ว)
  createdBy: citext('created_by').notNull().default(''),
  createdAt: text('created_at').notNull(),
  updatedBy: citext('updated_by').notNull().default(''),
  updatedAt: text('updated_at').notNull()
}, (t) => [
  uniqueIndex('transport_records_bl_date_idx').on(t.blKey, t.transportDate),
  index('transport_records_date_idx').on(t.transportDate)
]);

/**
 * ไฟล์ใบขน / E-Office ที่ ERP-KOLA (MAY) ส่งมา — ชั่วคราวระหว่างที่ KOLA ยังส่งเองไม่ได้ (kola-transport.ts)
 * ไม่ผูกกับ transport_records เพราะไฟล์มาก่อนแถวได้ — จับคู่ด้วย bl_key ตอนแสดงในแพลนงาน
 * อัปทับ BL + ประเภทเดิม = ไฟล์ใหม่เป็น current ไฟล์เก่ายังเก็บไว้
 */
/**
 * ประวัติการเลื่อนวัน TRANSPORT ของ BL จากหน้าแพลนงาน (เช่น ตรวจปล่อยไม่สำเร็จ) — เลื่อนทั้ง BL ต้องใส่เหตุผล
 * แพลนของวันใหม่แสดงป้าย "เลื่อนมาจาก …" · แพลนของวันเดิมแสดงรายการที่เลื่อนออก
 */
export const transportReschedules = pgTable('transport_reschedules', {
  id: text('id').primaryKey(),
  bl: text('bl').notNull(),
  blKey: text('bl_key').notNull(),
  fromDate: text('from_date').notNull(),                   // yyyy-MM-dd วัน TRANSPORT เดิม (วันของแพลน)
  toDate: text('to_date').notNull(),                       // yyyy-MM-dd วันใหม่
  reason: text('reason').notNull(),
  containersJson: text('containers_json').notNull().default('[]'),
  createdBy: citext('created_by').notNull().default(''),
  createdAt: text('created_at').notNull(),
  // ตู้ตกค้าง (plan-carry.ts · ผู้ใช้กำหนด 23 ธ.ค. 69) — แถวเลื่อนวันทั่วไปเว้นว่างทั้งหมด
  kind: text('kind').notNull().default(''),                // '' เลื่อนวันทั่วไป | carry ตกค้าง | undo ยกเลิกตกค้าง
  state: text('state').notNull().default(''),              // carry: open ยังนับอยู่ | undone ยกเลิกแล้ว | closed BL ถูกยกเลิก
  refId: text('ref_id').notNull().default(''),             // undo: แถว carry ที่ยกเลิก
  rowJson: text('row_json').notNull().default(''),         // carry: ค่าของ BL + แถวแพลนที่วันเดิม (แถวทึบ · คืนค่าเมื่อยกเลิก)
  carryJson: text('carry_json').notNull().default(''),     // สถานะตกค้างหลังเหตุการณ์ (ส่งต่อ KOLA / TTN)
  destJson: text('dest_json').notNull().default('')        // การรับทราบของ KOLA / TTN · '' = KOLA ยังไม่ได้รับเหตุการณ์
}, (t) => [
  index('transport_reschedules_from_idx').on(t.fromDate),
  index('transport_reschedules_to_idx').on(t.toDate),
  index('transport_reschedules_bl_idx').on(t.blKey)
]);

/**
 * รอบการส่งแพลนลากตู้จาก ERP-KOLA ที่รอทีม SHIPME กด "รับทราบ" (kola-rounds.ts) — ผู้ใช้กำหนด 7 ธ.ค. 69
 * KOLA เป็นหลัก: กดส่ง 1 ครั้ง = 1 รอบ (เพิ่ม · แก้ · ย้ายวัน · ลด) · ตารางขนส่ง / แพลนงานยังไม่เปลี่ยนจนกว่าจะรับทราบ
 * รับทราบแล้วระบบปรับตามรายการของรอบ เรียงตามเวลาที่ KOLA ส่ง (เก่าก่อน) · KOLA ถามสถานะกลับด้วย id เดิม
 */
export const kolaPlanRounds = pgTable('kola_plan_rounds', {
  id: text('id').primaryKey(),                                // batchId ของ KOLA (TRB-…)
  sentAt: text('sent_at').notNull(),                          // เวลาที่ KOLA กดส่ง (ISO) — ลำดับการปรับ
  sentBy: text('sent_by').notNull().default(''),
  opsJson: text('ops_json').notNull().default('[]'),
  status: text('status').notNull().default('pending'),        // pending | acked
  receivedAt: text('received_at').notNull(),
  ackedAt: text('acked_at').notNull().default(''),
  ackedBy: text('acked_by').notNull().default(''),
  resultJson: text('result_json').notNull().default(''),
}, (t) => [
  index('kola_plan_rounds_status_idx').on(t.status, t.sentAt)
]);

/**
 * สถานะเอกสารที่ติ๊กเอง ราย BL (คีย์ = BL ตัวใหญ่เหลือแค่ A-Z0-9 เหมือน transport_docs) — ผู้ใช้กำหนด 2 ธ.ค. 69
 * ใบขน: เลิกดูจากไฟล์ที่ ERP-KOLA ส่งมา → ติ๊ก "มีใบขน" เองที่แพลนงาน / ตารางขนส่ง
 */
export const transportDocFlags = pgTable('transport_doc_flags', {
  blKey: text('bl_key').primaryKey(),
  bl: text('bl').notNull().default(''),
  decl: boolean('decl').notNull().default(false),
  updatedBy: citext('updated_by').notNull().default(''),
  updatedAt: text('updated_at').notNull()
});

export const transportDocs = pgTable('transport_docs', {
  id: text('id').primaryKey(),
  bl: text('bl').notNull(),
  blKey: text('bl_key').notNull(),                  // ตัวใหญ่ เหลือแค่ A-Z0-9 (docKey)
  kind: text('kind').notNull(),                     // DECL (ใบขน) | EOFFICE
  fileName: text('file_name').notNull(),
  storageKey: text('storage_key').notNull(),
  size: integer('size').notNull().default(0),
  mime: text('mime').notNull().default('application/pdf'),
  current: boolean('current').notNull().default(true),
  kolaJobId: text('kola_job_id').notNull().default(''),
  declarationNo: text('declaration_no').notNull().default(''),
  uploadedBy: text('uploaded_by').notNull().default(''),   // ชื่อผู้ใช้ฝั่ง KOLA
  uploadedAt: text('uploaded_at').notNull()
}, (t) => [
  index('transport_docs_bl_idx').on(t.blKey, t.kind, t.current),
  index('transport_docs_at_idx').on(t.uploadedAt)
]);

/**
 * ใบหัก ณ ที่จ่าย 3% กระทำการแทนลูกค้า — กรอกตอนออกใบแจ้งหนี้ ADV (บันทึกอย่างเดียว ไม่กระทบยอดใบแจ้งหนี้)
 * 1 แถว = 1 ใบหัก ซึ่งรวมได้หลายหัวข้อ (DO (VAT) / LIFT ON / LIFT OFF / EXTRA MOVEMENT / STORAGE / เพิ่มเอง)
 * ฐาน = ยอดก่อน VAT ในใบ V (ค่าใช้จ่ายในใบปิดบัญชี ÷ 1.04 = ฐาน × (1 + VAT 7% − หัก 3%))
 * ผูกกับใบแจ้งหนี้ของ BL — ยกเลิกใบ (ลบแถว invoices) ใบหักหายตาม
 */
export const invoiceWht = pgTable('invoice_wht', {
  id: text('id').primaryKey(),
  invoiceNumber: text('invoice_number').notNull()
    .references(() => invoices.number, { onUpdate: 'cascade', onDelete: 'cascade' }),
  bl: text('bl').notNull(),
  settlementId: text('settlement_id').notNull().default(''),
  inspectDate: text('inspect_date').notNull().default(''),
  seq: integer('seq').notNull(),                       // ใบที่ 1, 2, … ของ BL นี้
  certNo: text('cert_no').notNull().default(''),       // เลขที่ใบหัก ณ ที่จ่าย
  certDate: text('cert_date').notNull(),               // yyyy-MM-dd (ตั้งต้น = วันที่ตรวจปล่อย)
  itemsJson: text('items_json').notNull(),             // [{label, base, amount}]
  base: doublePrecision('base').notNull().default(0),
  amount: doublePrecision('amount').notNull().default(0), // ยอดหัก 3%
  createdBy: citext('created_by').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
}, (t) => [
  index('invoice_wht_invoice_idx').on(t.invoiceNumber),
  index('invoice_wht_date_idx').on(t.certDate)
]);

// ============ แพลนงานตรวจปล่อย + SMS คนขับรถ ============

/**
 * ชิปปิ้งประจำท่า รายเดือน — ผู้จัดการตั้งไว้ในเมนูตั้งค่าระบบ แพลนงานใช้เลือกชิปปิ้งให้อัตโนมัติ
 * 1 ท่าต่อเดือน = ชิปปิ้ง 1 คน (เลือกให้อัตโนมัติได้ไม่กำกวม) — แถวที่ต้องแยกคนค่อยเปลี่ยนในแพลน
 */
export const portAssignments = pgTable('port_assignments', {
  period: text('period').notNull(),                   // yyyymm
  portKey: text('port_key').notNull(),                // ชื่อท่าแบบตัดช่องว่าง/ขีด ตัวใหญ่ (KERRY, D1D2)
  port: text('port').notNull(),                       // ชื่อท่าตามที่ตั้งไว้ (แสดงผล)
  username: citext('username').notNull()
    .references(() => users.username, { onUpdate: 'cascade', onDelete: 'cascade' }),
  updatedBy: citext('updated_by').notNull().default(''),
  updatedAt: text('updated_at').notNull()
}, (t) => [primaryKey({ columns: [t.period, t.portKey] })]);

/** แพลนงานของวันที่ตรวจปล่อย 1 วัน = 1 แพลน — ชิปปิ้งเห็นงานเมื่อผู้จัดการกด Confirm Plan แล้วเท่านั้น */
export const jobPlans = pgTable('job_plans', {
  inspectDate: text('inspect_date').primaryKey(),
  status: text('status').notNull().default('draft'),  // draft | confirmed
  driverFile: text('driver_file').notNull().default(''),  // ชื่อไฟล์ข้อมูลคนขับรถที่ใช้ล่าสุด
  confirmCount: integer('confirm_count').notNull().default(0),
  createdBy: citext('created_by').notNull().default(''),
  createdAt: text('created_at').notNull(),
  updatedBy: citext('updated_by').notNull().default(''),
  updatedAt: text('updated_at').notNull(),
  confirmedBy: citext('confirmed_by').notNull().default(''),
  confirmedAt: text('confirmed_at').notNull().default('')
});

/**
 * งานในแพลน 1 แถว = 1 ตู้ — งานจากตาราง MAESOT FREEZONE / TRANSIT จับคู่กับไฟล์คนขับรถด้วยเลขตู้
 * เก็บสำเนาค่าไว้ทั้งแถว (ไม่อ้าง transport_jobs) เพราะ sync ชีตลบแล้วใส่ใหม่ทั้งแท็บทุกรอบ id เปลี่ยนตลอด
 */
export const jobPlanItems = pgTable('job_plan_items', {
  id: text('id').primaryKey(),
  inspectDate: text('inspect_date').notNull()
    .references(() => jobPlans.inspectDate, { onDelete: 'cascade' }),
  seq: integer('seq').notNull().default(0),
  bl: text('bl').notNull().default(''),
  containerNo: text('container_no').notNull().default(''),
  port: text('port').notNull().default(''),
  destination: text('destination').notNull().default(''),
  customer: text('customer').notNull().default(''),
  source: text('source').notNull().default(''),       // MAESOT FREEZONE | TRANSIT | DRIVER FILE (มีในไฟล์คนขับ แต่ไม่มีในตาราง)
  sheetShipping: text('sheet_shipping').notNull().default(''),
  driverName: text('driver_name').notNull().default(''),
  plate: text('plate').notNull().default(''),
  phone: text('phone').notNull().default(''),
  username: citext('username').notNull().default(''),  // ชิปปิ้งที่รับผิดชอบ ('' = ยังไม่กำหนด)
  assignedBy: text('assigned_by').notNull().default(''),  // port | sheet | manual
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
}, (t) => [
  index('job_plan_items_date_idx').on(t.inspectDate, t.seq),
  index('job_plan_items_user_idx').on(t.username, t.inspectDate)
]);

/**
 * เวรขอล่วงเวลา (ไม่รวมปิดบัญชี) — ผู้จัดการเลือกชุดงาน (BL) จากแพลนของวันตรวจปล่อย + ชิปปิ้งที่ไปขอล่วงเวลา
 * 1 ชุด = 2 ใบ ใบละ 200 บาท (เก็บยอดไว้ในรายการ ราคาเปลี่ยนภายหลังไม่กระทบรายการเก่า) — overtime-requests.ts
 * BL + วันตรวจปล่อยเดียวกันอยู่ได้รายการเดียว
 */
export const overtimeRequests = pgTable('overtime_requests', {
  id: text('id').primaryKey(),
  // วันที่ไปขอล่วงเวลา (ครอบคลุมได้หลายวันตรวจปล่อย — items_json[].date) · คอลัมน์ชื่อเดิม inspect_date
  requestDate: text('inspect_date').notNull(),
  username: citext('username').notNull(),                       // ชิปปิ้งที่ไปขอล่วงเวลา
  shipperName: text('shipper_name').notNull().default(''),
  itemsJson: text('items_json').notNull().default('[]'),       // [{ bl, date (วันตรวจปล่อย), source, group, slips, amount, owner, ownerName }]
  sets: integer('sets').notNull().default(0),
  slips: integer('slips').notNull().default(0),
  amount: doublePrecision('amount').notNull().default(0),
  createdBy: citext('created_by').notNull().default(''),
  createdAt: text('created_at').notNull(),
  updatedBy: citext('updated_by').notNull().default(''),
  updatedAt: text('updated_at').notNull()
}, (t) => [index('overtime_requests_date_idx').on(t.requestDate)]);

/** รูปแผนที่นัดหมายคนขับรถ (แผนที่ + รูปหน้างานจริง รวมเป็นไฟล์เดียว) — ผูกท่าไว้เพื่อเลือกให้อัตโนมัติ */
export const meetingMaps = pgTable('meeting_maps', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  port: text('port').notNull().default(''),
  portKey: text('port_key').notNull().default(''),
  storageKey: text('storage_key').notNull(),
  url: text('url').notNull(),
  width: integer('width').notNull().default(0),
  height: integer('height').notNull().default(0),
  size: integer('size').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdBy: citext('created_by').notNull().default(''),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
});

/**
 * SMS ที่ชิปปิ้งส่งหาคนขับรถ — 1 แถว = 1 เบอร์ต่อการกดส่ง 1 ครั้ง (คนขับคนเดียวลากหลายตู้ = SMS เดียว)
 * SMS ไม่มีสถานะ "อ่านแล้ว" จริง ๆ จึงนับจากการกดลิงก์ในข้อความ (/d/<code>) แทน
 */
export const smsMessages = pgTable('sms_messages', {
  id: text('id').primaryKey(),
  code: text('code').notNull().default(''),           // รหัสลิงก์สั้น ('' = ข้อความไม่มีลิงก์)
  inspectDate: text('inspect_date').notNull(),
  itemIdsJson: text('item_ids_json').notNull().default('[]'),
  username: citext('username').notNull().default(''),  // ชิปปิ้งเจ้าของงาน
  sentBy: citext('sent_by').notNull().default(''),     // คนที่กดส่งจริง (ผู้จัดการส่งแทนได้)
  phone: text('phone').notNull(),
  driverName: text('driver_name').notNull().default(''),
  plate: text('plate').notNull().default(''),
  containers: text('containers').notNull().default(''),
  kind: text('kind').notNull().default('appoint'),     // appoint | ask | custom
  body: text('body').notNull().default(''),            // ข้อความที่พิมพ์ (ไม่รวมลิงก์) — หน้าลิงก์แสดงข้อความนี้
  message: text('message').notNull().default(''),      // ข้อความที่ส่งจริงทั้งก้อน
  withLocation: boolean('with_location').notNull().default(false),
  mapId: text('map_id').notNull().default(''),
  mapKey: text('map_key').notNull().default(''),       // storage key ของรูปแผนที่ ณ ตอนส่ง
  provider: text('provider').notNull().default('thaibulksms'),  // thaibulksms | device | dry-run
  status: text('status').notNull().default('queued'),  // queued | sent | failed
  providerId: text('provider_id').notNull().default(''),
  credit: doublePrecision('credit').notNull().default(0),
  error: text('error').notNull().default(''),
  sentAt: text('sent_at').notNull().default(''),
  previewAt: text('preview_at').notNull().default(''),  // แอปข้อความของคนขับโหลดตัวอย่างลิงก์ (thumbnail)
  openedAt: text('opened_at').notNull().default(''),
  lastOpenedAt: text('last_opened_at').notNull().default(''),
  openCount: integer('open_count').notNull().default(0),
  locationStatus: text('location_status').notNull().default(''),  // shared | denied | unavailable
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  accuracyM: doublePrecision('accuracy_m'),
  locationAt: text('location_at').notNull().default(''),
  createdAt: text('created_at').notNull()
}, (t) => [
  uniqueIndex('sms_messages_code_idx').on(t.code).where(sql`${t.code} <> ''`),
  index('sms_messages_date_idx').on(t.inspectDate, t.username)
]);

/** ตำแหน่งคนขับรถทุกครั้งที่กดลิงก์แล้วอนุญาต — เก็บประวัติไว้ใช้งานส่วนอื่นต่อ (sms_messages เก็บแค่ล่าสุด) */
export const driverLocations = pgTable('driver_locations', {
  id: text('id').primaryKey(),
  smsId: text('sms_id').notNull().references(() => smsMessages.id, { onDelete: 'cascade' }),
  inspectDate: text('inspect_date').notNull(),
  phone: text('phone').notNull(),
  driverName: text('driver_name').notNull().default(''),
  plate: text('plate').notNull().default(''),
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  accuracyM: doublePrecision('accuracy_m').notNull().default(0),
  userAgent: text('user_agent').notNull().default(''),
  createdAt: text('created_at').notNull()
}, (t) => [index('driver_locations_phone_idx').on(t.phone, t.createdAt)]);

/**
 * ใบแจ้งหนี้ค่าบริการ (IN) — เดิมทำเป็น PDF อย่างเดียว ตอนนี้บันทึกลงระบบเพื่อตามลูกหนี้ค่าบริการและออกใบเสร็จ
 *
 * 1 แถว = ใบแจ้งหนี้ 1 ใบ (ค่าบริการตรวจปล่อยต่อไฟล์ชีต หรือค่าบริการเพิ่มเติม)
 * summaryJson เก็บใบสรุปที่แนบคู่กัน (ใบสรุปจำนวนตู้ / ใบสรุปค่าบริการเพิ่มเติม) ไว้พิมพ์ซ้ำได้หน้าตาเดิม
 * ลูกค้าจ่ายยอดหลังหัก ณ ที่จ่าย 3% — ลูกหนี้จึงนับจาก netTotal ไม่ใช่ total
 */
export const serviceInvoices = pgTable('service_invoices', {
  number: text('number').primaryKey(),                // IN + yyyymm + เลขรัน
  period: text('period').notNull(),
  seq: integer('seq').notNull(),
  issueDate: text('issue_date').notNull(),
  title: text('title').notNull(),
  category: text('category').notNull().default('inspect'),   // inspect | extra | manual (สร้างเองในระบบ)
  source: text('source').notNull().default(''),               // MAESOT FREEZONE | TRANSIT | '' (ค่าบริการเพิ่มเติมรวมทุกไฟล์)
  rangeFrom: text('range_from').notNull().default(''),        // ช่วงวันที่ตรวจปล่อยของงานในใบ
  rangeTo: text('range_to').notNull().default(''),
  customerName: text('customer_name').notNull().default(''),
  customerAddress: text('customer_address').notNull().default(''),
  customerTaxId: text('customer_tax_id').notNull().default(''),
  itemsJson: text('items_json').notNull(),
  summaryJson: text('summary_json').notNull().default(''),
  subtotal: doublePrecision('subtotal').notNull().default(0),
  vat: doublePrecision('vat').notNull().default(0),
  total: doublePrecision('total').notNull().default(0),
  withholding: doublePrecision('withholding').notNull().default(0),
  netTotal: doublePrecision('net_total').notNull().default(0),
  preparedBy: text('prepared_by').notNull().default(''),
  // ---- ลูกหนี้คงค้างค่าบริการ ----
  paidAmount: doublePrecision('paid_amount').notNull().default(0),
  paidAt: text('paid_at').notNull().default(''),
  // ---- ใบเสร็จรับเงิน / ใบกำกับภาษี (RE + yyyymm + เลขรัน แยกจากเลขใบแจ้งหนี้) ----
  receiptNo: text('receipt_no').notNull().default(''),
  receiptDate: text('receipt_date').notNull().default(''),
  createdBy: citext('created_by').notNull().default(''),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
}, (t) => [
  index('service_invoices_issue_idx').on(t.issueDate),
  uniqueIndex('service_invoices_receipt_idx').on(t.receiptNo).where(sql`${t.receiptNo} <> ''`)
]);

// ============ ประสานงานคนขับ (LINE OA) — การ์ดรับตู้ → X-Ray → EIR → รูปปิดงาน ============
// ชุดงานของชิปปิ้ง = แถวในแพลนที่ Confirm แล้ว (job_plan_items) ของชิปปิ้งคนนั้นในวันตรวจปล่อยนั้น
// ตารางด้านล่างเก็บ "สถานะงานจริง" แยกจากแพลน เพราะผู้จัดการบันทึกแพลนซ้ำได้ (id แถวคงเดิม)

/** ทะเบียนคนขับ — สร้างเองจากเบอร์โทรในแพลน ผูก LINE ได้ 1 บัญชีต่อคน */
export const drivers = pgTable('drivers', {
  id: text('id').primaryKey(),
  name: text('name').notNull().default(''),
  phone: text('phone').notNull(),                     // 0XXXXXXXXX
  plate: text('plate').notNull().default(''),
  lineUserId: text('line_user_id').notNull().default(''),
  lineName: text('line_name').notNull().default(''),
  linePicture: text('line_picture').notNull().default(''),
  lineLinkedAt: text('line_linked_at').notNull().default(''),
  lineFriend: boolean('line_friend').notNull().default(false),   // follow/unfollow จาก webhook
  source: text('source').notNull().default('plan'),   // plan = จากไฟล์คนขับในแพลน | partner = พาร์ทเนอร์เพิ่มเอง | signup = สมัครเองผ่าน QR
  createdBy: citext('created_by').notNull().default(''),
  note: text('note').notNull().default(''),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
}, (t) => [
  uniqueIndex('drivers_phone_idx').on(t.phone),
  uniqueIndex('drivers_line_idx').on(t.lineUserId).where(sql`${t.lineUserId} <> ''`)
]);

/** โค้ดผูก LINE ใช้ครั้งเดียว — ชิปปิ้งออกให้ ส่งทาง SMS หรือให้สแกน QR ต่อหน้า */
export const driverLinkInvites = pgTable('driver_link_invites', {
  code: text('code').primaryKey(),
  driverId: text('driver_id').notNull().references(() => drivers.id, { onDelete: 'cascade' }),
  createdBy: citext('created_by').notNull().default(''),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at').notNull().default(''),
  usedLineUserId: text('used_line_user_id').notNull().default('')
});

/** สถานะงานรายตู้ — แต่ละขั้นเป็นเวลาที่เกิดจริง ('' = ยังไม่เกิด) */
export const jobSteps = pgTable('job_steps', {
  itemId: text('item_id').primaryKey(),               // job_plan_items.id
  inspectDate: text('inspect_date').notNull(),
  username: citext('username').notNull(),             // ชิปปิ้งเจ้าของชุดงาน
  driverId: text('driver_id').notNull().default(''),
  acceptedAt: text('accepted_at').notNull().default(''),         // คนขับกด "รับงาน" (ก่อนนั้นส่งนัดรับการ์ดไม่ได้)
  cardHandedAt: text('card_handed_at').notNull().default(''),
  cardHandedBy: citext('card_handed_by').notNull().default(''),
  cardAckAt: text('card_ack_at').notNull().default(''),          // คนขับกด "รับการ์ดแล้ว"
  pickedUpAt: text('picked_up_at').notNull().default(''),
  xrayStatus: text('xray_status').notNull().default('pending'),  // pending | scanned (คนขับเข้าเครื่องแล้ว รอผล) | waiting (เดิม) | hold | passed (ชิปปิ้งบันทึกผล)
  xrayAt: text('xray_at').notNull().default(''),
  xrayNote: text('xray_note').notNull().default(''),
  eirHandedAt: text('eir_handed_at').notNull().default(''),
  eirHandedBy: citext('eir_handed_by').notNull().default(''),
  eirReceivedAt: text('eir_received_at').notNull().default(''),
  releasedAt: text('released_at').notNull().default(''),          // ตรวจปล่อยแล้ว (การ์ดในกลุ่ม LINE ของชิปปิ้ง — release-cards.ts)
  releasedBy: text('released_by').notNull().default(''),
  completedAt: text('completed_at').notNull().default(''),
  problem: text('problem').notNull().default(''),
  version: integer('version').notNull().default(0),
  updatedAt: text('updated_at').notNull()
}, (t) => [
  index('job_steps_batch_idx').on(t.inspectDate, t.username),
  index('job_steps_driver_idx').on(t.driverId, t.inspectDate)
]);

/**
 * การ์ดงานปล่อยตู้ที่ส่งเข้ากลุ่ม LINE ของชิปปิ้ง (release-cards.ts) — 1 แถว = 1 BL ที่ส่งแล้ว
 * signature = ข้อมูลรถ/เบอร์/เลขตู้ตอนส่ง → บันทึกแพลนแล้วข้อมูลเปลี่ยน = ส่งการ์ด BL นั้นใหม่
 */
export const releaseCards = pgTable('release_cards', {
  id: text('id').primaryKey(),
  inspectDate: text('inspect_date').notNull(),
  username: citext('username').notNull(),
  blKey: text('bl_key').notNull(),
  bl: text('bl').notNull().default(''),
  groupId: text('group_id').notNull().default(''),
  signature: text('signature').notNull().default(''),
  /** ตู้ที่กลุ่มรู้ตอนส่ง [{c เลขตู้, d คนขับ, p ทะเบียน, t เบอร์}] — รอบต่อไปบอกว่าเปลี่ยนจากอะไรเป็นอะไร ('' = รอบที่ส่งก่อนมีคอลัมน์นี้) */
  snapshot: text('snapshot').notNull().default(''),
  sentAt: text('sent_at').notNull(),
  sentBy: text('sent_by').notNull().default(''),
  state: text('state').notNull().default('')          // sent | demo | failed (ล่าสุด)
}, (t) => [
  uniqueIndex('release_cards_job_idx').on(t.inspectDate, t.username, t.blKey)
]);

/** ประวัติทุกเหตุการณ์ของงาน (ห้ามแก้/ลบ) — ใครทำ ทำอะไร เวลาเซิร์ฟเวอร์ */
export const jobEvents = pgTable('job_events', {
  id: text('id').primaryKey(),
  itemId: text('item_id').notNull(),
  inspectDate: text('inspect_date').notNull(),
  username: citext('username').notNull().default(''),
  actorType: text('actor_type').notNull(),            // staff | driver | system
  actorId: text('actor_id').notNull().default(''),
  event: text('event').notNull(),
  metaJson: text('meta_json').notNull().default('{}'),
  createdAt: text('created_at').notNull()
}, (t) => [index('job_events_item_idx').on(t.itemId, t.createdAt), index('job_events_batch_idx').on(t.inspectDate, t.username)]);

/** คำขอพิกัด — แยกรอบเด็ดขาด CARD_PICKUP / EIR_HANDOVER (ห้ามใช้คำตอบข้ามรอบ) */
export const locationRequests = pgTable('location_requests', {
  id: text('id').primaryKey(),
  code: text('code').notNull(),                       // รหัสในลิงก์ (สุ่ม)
  inspectDate: text('inspect_date').notNull(),
  username: citext('username').notNull(),
  driverId: text('driver_id').notNull().references(() => drivers.id, { onDelete: 'cascade' }),
  phase: text('phase').notNull(),                     // CARD_PICKUP | EIR_HANDOVER
  channel: text('channel').notNull(),                 // line | demo | sms | none
  status: text('status').notNull().default('queued'), // queued | sent | failed | received | denied
  itemIdsJson: text('item_ids_json').notNull().default('[]'),
  error: text('error').notNull().default(''),
  requestedBy: citext('requested_by').notNull().default(''),
  requestedAt: text('requested_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  respondedAt: text('responded_at').notNull().default('')
}, (t) => [
  uniqueIndex('location_requests_code_idx').on(t.code),
  index('location_requests_batch_idx').on(t.inspectDate, t.username, t.phase)
]);

export const locationReports = pgTable('location_reports', {
  id: text('id').primaryKey(),
  requestId: text('request_id').notNull().references(() => locationRequests.id, { onDelete: 'cascade' }),
  driverId: text('driver_id').notNull(),
  phase: text('phase').notNull(),
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  accuracyM: doublePrecision('accuracy_m').notNull().default(0),
  capturedAt: text('captured_at').notNull(),          // เวลาจากเครื่องคนขับ (อ้างอิง)
  receivedAt: text('received_at').notNull(),          // เวลาเซิร์ฟเวอร์ (ใช้จริง)
  userAgent: text('user_agent').notNull().default('')
}, (t) => [index('location_reports_req_idx').on(t.requestId, t.receivedAt)]);

/** จุดนัดพบที่อนุญาต — ผู้จัดการปักหมุดเองในตั้งค่าระบบ */
export const meetingPoints = pgTable('meeting_points', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  port: text('port').notNull().default(''),
  kind: text('kind').notNull().default('MEETING'),    // MEETING = จุดนัดพบ | XRAY = เครื่อง X-Ray (คนขับกดนำทางไป)
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  note: text('note').notNull().default(''),
  active: boolean('active').notNull().default(true),
  createdBy: citext('created_by').notNull().default(''),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
});

/** ลิงก์ / QR รับสมัครคนขับ (พาร์ทเนอร์ ttn-admin-driver) — สแกนใน LINE กรอกชื่อ เบอร์ ทะเบียน แล้วผูก LINE ทันที */
export const driverSignupLinks = pgTable('driver_signup_links', {
  code: text('code').primaryKey(),
  label: text('label').notNull().default(''),
  active: boolean('active').notNull().default(true),
  uses: integer('uses').notNull().default(0),
  createdBy: citext('created_by').notNull().default(''),
  createdAt: text('created_at').notNull()
});

/** รูปของคนขับ — ส่งงานรับตู้: หน้ารถ + หลังรถ + ซีลตู้ / ปิดงาน: การ์ด EIR + Seal (อย่างน้อยชนิดละ 1 ต่อตู้) */
export const evidenceFiles = pgTable('evidence_files', {
  id: text('id').primaryKey(),
  itemId: text('item_id').notNull(),
  driverId: text('driver_id').notNull(),
  inspectDate: text('inspect_date').notNull(),
  kind: text('kind').notNull(),                       // TRUCK_FRONT_PHOTO | TRUCK_REAR_PHOTO | PICKUP_SEAL_PHOTO | EIR_CARD_PHOTO | CONTAINER_SEAL_PHOTO
  storageKey: text('storage_key').notNull(),
  url: text('url').notNull(),
  size: integer('size').notNull().default(0),
  createdAt: text('created_at').notNull()
}, (t) => [uniqueIndex('evidence_files_key_idx').on(t.storageKey), index('evidence_files_item_idx').on(t.itemId)]);

/** ข้อความ LINE ทุกข้อความผ่านตารางนี้ก่อนส่ง (สถานะจริงตามผู้ให้บริการ ไม่มี "อ่านแล้ว") */
export const lineOutbox = pgTable('line_outbox', {
  id: text('id').primaryKey(),
  lineUserId: text('line_user_id').notNull(),
  driverId: text('driver_id').notNull().default(''),
  kind: text('kind').notNull(),
  payloadJson: text('payload_json').notNull(),
  retryKey: text('retry_key').notNull(),              // X-Line-Retry-Key กันส่งซ้ำ
  state: text('state').notNull().default('queued'),   // queued | sent | failed | demo
  attempts: integer('attempts').notNull().default(0),
  error: text('error').notNull().default(''),
  createdAt: text('created_at').notNull(),
  sentAt: text('sent_at').notNull().default('')
}, (t) => [uniqueIndex('line_outbox_retry_idx').on(t.retryKey), index('line_outbox_driver_idx').on(t.driverId, t.createdAt)]);

/** กันประมวลผล webhook ซ้ำ (LINE ส่งซ้ำได้) */
export const lineWebhookEvents = pgTable('line_webhook_events', {
  eventId: text('event_id').primaryKey(),
  type: text('type').notNull(),
  receivedAt: text('received_at').notNull()
});

/**
 * นัดหมายแจกการ์ดรับตู้ / ส่งมอบ EIR — 1 แถว = คนขับ 1 คนต่อ 1 นัด (หลายตู้ได้)
 * mode บอกว่าใครเดินทาง แต่เอกสารไปจากชิปปิ้งถึงคนขับเสมอ
 */
export const meetings = pgTable('meetings', {
  id: text('id').primaryKey(),
  inspectDate: text('inspect_date').notNull(),
  username: citext('username').notNull(),
  driverId: text('driver_id').notNull(),
  phase: text('phase').notNull(),                     // CARD_PICKUP | EIR_HANDOVER
  mode: text('mode').notNull(),                       // STAFF_TO_DRIVER | DRIVER_TO_STAFF
  meetingPointId: text('meeting_point_id').notNull().default(''),
  label: text('label').notNull().default(''),
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  scheduledAt: text('scheduled_at').notNull(),
  seq: integer('seq').notNull().default(0),
  status: text('status').notNull().default('PROPOSED'),  // PROPOSED | ACCEPTED | RESCHEDULE_REQUESTED | ARRIVED | MET | CANCELLED
  itemIdsJson: text('item_ids_json').notNull().default('[]'),
  note: text('note').notNull().default(''),
  responseNote: text('response_note').notNull().default(''),
  respondedAt: text('responded_at').notNull().default(''),
  routeRunId: text('route_run_id').notNull().default(''),
  // คนขับกด "ถึงจุดรับการ์ด/รับ ER แล้ว" — เวลา + ตำแหน่งจริงตอนกด (ใช้ต่อยอดภายหลัง เช่น เวลารอ / ความแม่นของจุดนัด)
  arrivedAt: text('arrived_at').notNull().default(''),
  arrivedLat: doublePrecision('arrived_lat'),
  arrivedLng: doublePrecision('arrived_lng'),
  arrivedAccuracyM: doublePrecision('arrived_accuracy_m'),
  arrivedDistanceM: doublePrecision('arrived_distance_m'),
  createdBy: citext('created_by').notNull().default(''),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
}, (t) => [index('meetings_batch_idx').on(t.inspectDate, t.username, t.phase), index('meetings_driver_idx').on(t.driverId, t.inspectDate)]);

/** ผลวางเส้นทางแต่ละครั้ง — เก็บที่มา (Google Routes / ประมาณการ) ไว้ตรวจย้อนหลัง */
export const routeRuns = pgTable('route_runs', {
  id: text('id').primaryKey(),
  inspectDate: text('inspect_date').notNull(),
  username: citext('username').notNull(),
  phase: text('phase').notNull(),
  source: text('source').notNull(),                   // GOOGLE_ROUTES_API | ESTIMATE
  status: text('status').notNull(),                   // FEASIBLE | INFEASIBLE | FAILED
  resultJson: text('result_json').notNull(),
  createdAt: text('created_at').notNull(),
  confirmedAt: text('confirmed_at').notNull().default('')
}, (t) => [index('route_runs_batch_idx').on(t.inspectDate, t.username)]);

/**
 * ผู้จัดการถามชิปปิ้งทาง LINE OA ว่างานตรวจปล่อยของวันนั้นเสร็จครบหรือยัง — 1 แถว = ถาม 1 ครั้งต่อชิปปิ้ง 1 คน
 * ชิปปิ้งกดปุ่มตอบในแชท (postback) → webhook บันทึกคำตอบ แล้วแจ้งผู้จัดการที่ถาม (ถ้าผูก LINE ไว้)
 */
export const shippingAsks = pgTable('shipping_asks', {
  id: text('id').primaryKey(),
  inspectDate: text('inspect_date').notNull(),
  username: citext('username').notNull(),             // ชิปปิ้งที่ถูกถาม
  askedBy: citext('asked_by').notNull(),
  askedAt: text('asked_at').notNull(),
  message: text('message').notNull().default(''),     // ข้อความเพิ่มเติมจากผู้จัดการ
  sendState: text('send_state').notNull(),            // sent | failed | demo
  sendError: text('send_error').notNull().default(''),
  answer: text('answer').notNull().default(''),       // '' = ยังไม่ตอบ | DONE | NOT_DONE
  answerNote: text('answer_note').notNull().default(''),  // ชิปปิ้งพิมพ์บอกว่ายังค้างอะไร (หลังตอบ "ยังไม่เสร็จ")
  answeredAt: text('answered_at').notNull().default('')
}, (t) => [index('shipping_asks_date_idx').on(t.inspectDate, t.username), index('shipping_asks_user_idx').on(t.username, t.askedAt)]);

// ============ บัญชีรับจ่ายบริษัท (ledger.ts) ============
/**
 * รายการรับ-จ่ายของบริษัท — 1 แถว = 1 รายการในสมุดรายรับ-รายจ่ายประจำเดือน
 * ยอดสุทธิ = ก่อนภาษี + VAT − หัก ณ ที่จ่าย (ภงด.3 หรือ ภงด.53 อย่างใดอย่างหนึ่ง)
 * ออกใบสำคัญแล้ว (voucherNo) = ล็อก แก้/ลบไม่ได้จนกว่าจะยกเลิกใบสำคัญ
 */
export const ledgerEntries = pgTable('ledger_entries', {
  id: text('id').primaryKey(),
  entryDate: text('entry_date').notNull(),            // yyyy-MM-dd
  direction: text('direction').notNull(),             // in = รายรับ | out = รายจ่าย
  description: text('description').notNull(),
  qty: doublePrecision('qty').notNull().default(1),   // จำนวน (ราคา/หน่วย = amount ÷ qty) — ใช้ในใบสำคัญ
  amount: doublePrecision('amount').notNull().default(0),   // จำนวนเงินก่อนหักภาษี
  vat: doublePrecision('vat').notNull().default(0),
  whtType: text('wht_type').notNull().default(''),    // '' | pnd3 | pnd53
  whtRate: doublePrecision('wht_rate').notNull().default(0),  // % (1 / 2 / 3 / 5)
  wht: doublePrecision('wht').notNull().default(0),
  net: doublePrecision('net').notNull().default(0),
  payMethod: text('pay_method').notNull().default(''),  // cash | transfer | cheque
  payRef: text('pay_ref').notNull().default(''),        // ธนาคาร / เลขที่เช็ค
  party: text('party').notNull().default(''),           // จ่ายให้แก่ / รับจาก
  note: text('note').notNull().default(''),
  voucherNo: text('voucher_no').notNull().default(''),
  // ใบกำกับภาษี (รายงานภาษีซื้อ / ภาษีขาย) — แก้ได้แม้ออกใบสำคัญแล้ว เพราะไม่กระทบยอดเงิน
  taxInvoiceNo: text('tax_invoice_no').notNull().default(''),
  partyTaxId: text('party_tax_id').notNull().default(''),     // เลขประจำตัวผู้เสียภาษีของผู้ขาย/ผู้ซื้อ (13 หลัก)
  partyBranch: text('party_branch').notNull().default(''),    // สำนักงานใหญ่ / สาขาที่ 00001
  createdBy: citext('created_by').notNull().default(''),
  createdAt: text('created_at').notNull(),
  updatedBy: citext('updated_by').notNull().default(''),
  updatedAt: text('updated_at').notNull()
}, (t) => [index('ledger_entries_date_idx').on(t.entryDate), index('ledger_entries_voucher_idx').on(t.voucherNo)]);

/**
 * ใบสำคัญจ่าย (PV) / ใบสำคัญรับ (RV) — เลขที่ PV|RV + yyyymm + เลขรัน แยกชุดกัน
 * รายการในใบ = ledger_entries ที่ voucherNo ตรงกัน (ล็อกไว้ ยอดในใบจึงไม่เปลี่ยน) ยอดรวมเก็บซ้ำไว้แสดงในรายการ
 */
export const ledgerVouchers = pgTable('ledger_vouchers', {
  number: text('number').primaryKey(),
  kind: text('kind').notNull(),                       // PV | RV
  period: text('period').notNull(),
  seq: integer('seq').notNull(),
  voucherDate: text('voucher_date').notNull(),
  party: text('party').notNull().default(''),
  payMethod: text('pay_method').notNull().default(''),
  payRef: text('pay_ref').notNull().default(''),
  amount: doublePrecision('amount').notNull().default(0),
  vat: doublePrecision('vat').notNull().default(0),
  wht: doublePrecision('wht').notNull().default(0),
  net: doublePrecision('net').notNull().default(0),
  preparedBy: text('prepared_by').notNull().default(''),
  createdBy: citext('created_by').notNull().default(''),
  createdAt: text('created_at').notNull()
}, (t) => [uniqueIndex('ledger_vouchers_seq_idx').on(t.kind, t.period, t.seq)]);
