import type { ApiResult } from './types';

/**
 * ลิงก์หน้า "แพลนลากตู้ KOLA" (แพลนรวมรายวันของ ERP-KOLA — /tr/plan/<key>) สำหรับปุ่มบนขวาของหน้าแพลนงาน (ผู้ใช้ขอ 8 ธ.ค. 69)
 * ลิงก์นี้เปิดได้โดยไม่ต้องล็อกอิน = เป็นกุญแจในตัว จึงอยู่ใน env KOLA_PLAN_BOARD_URL เท่านั้น ไม่ใส่ในโค้ด / หน้าเว็บ (repo เปิดสาธารณะ)
 * ส่งให้เฉพาะผู้จัดการ / admin ที่ล็อกอินแล้ว (dispatch: PLAN_ROLES) · ไม่ตั้ง หรือไม่ใช่ https = ไม่มีปุ่ม
 */
export function kolaBoardLink(): ApiResult {
  const url = (process.env.KOLA_PLAN_BOARD_URL || '').trim();
  return { ok: true, url: /^https:\/\/[^\s"'<>]+$/.test(url) ? url : '' };
}
