import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { drivers, lineWebhookEvents } from '@/db/schema';
import { webhookAccount, withLineAccount } from '@/lib/line-accounts';
import { handleShipAskPostback, handleShipAskText, rememberLineGroup } from '@/lib/ship-ask';
import { handleReleaseGroupEvent, handleReleasePostback } from '@/lib/release-cards';
import { nowIso } from '@/lib/utils';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = ['sin1'];

/**
 * Webhook ของ LINE OA — ตรวจลายเซ็นกับ body ดิบก่อน parse เสมอ (ลายเซ็นผิด = ไม่ทำอะไรเลย)
 * follow / unfollow (คนขับเพิ่ม/บล็อก OA) เพื่อรู้ว่าส่งข้อความหาได้ไหม
 * postback = ปุ่มสถานะในการ์ดงานปล่อยตู้ของกลุ่มชิปปิ้ง (release-cards.ts) / ชิปปิ้งตอบคำถามผู้จัดการ (ship-ask.ts)
 * ข้อความ = ชิปปิ้งตอบคำถามผู้จัดการ "งานตรวจปล่อยเสร็จครบหรือยัง" (ship-ask.ts)
 * join / leave / ข้อความในกลุ่ม = จำกลุ่ม LINE ไว้ส่งคำตอบเข้ากลุ่ม
 * LINE ส่งซ้ำได้ — webhookEventId ที่เคยประมวลผลแล้วข้าม
 * รับได้จากทุก LINE OA ในระบบ (OA หลัก + ที่เพิ่มใน ตั้งค่าระบบ → LINE OA) — ตอบกลับด้วย token ของ OA ที่ลงลายเซ็นมา
 */
export async function POST(request: Request) {
  const raw = await request.text();
  const account = await webhookAccount(raw, request.headers.get('x-line-signature'));
  if (!account) return new Response('invalid signature', { status: 401 });
  let events: any[] = [];
  try { events = JSON.parse(raw).events || []; } catch { return new Response('bad request', { status: 400 }); }

  const origin = new URL(request.url).origin;
  return withLineAccount(account, () => handle(events, origin));
}

async function handle(events: any[], origin: string) {
  for (const ev of events) {
    const eventId = String(ev?.webhookEventId || '');
    if (eventId) {
      const done = await db.insert(lineWebhookEvents).values({ eventId, type: String(ev?.type || ''), receivedAt: nowIso() })
        .onConflictDoNothing().returning({ eventId: lineWebhookEvents.eventId });
      if (!done.length) continue;
    }
    // กลุ่ม LINE: เชิญ OA เข้ากลุ่ม / ออก / มีข้อความในกลุ่ม → จำไว้ให้ผู้จัดการเลือกเป็นกลุ่มรับคำตอบ
    if (ev?.source?.type === 'group' || ev?.source?.type === 'room') {
      await rememberLineGroup(ev).catch((e) => console.error('[line webhook] group', e));
      // เชิญบอทเข้ากลุ่ม = ตอบยืนยัน · "เช็คบอท" = บอกว่าผูกกับชิปปิ้งคนไหน (release-cards.ts)
      if (await handleReleaseGroupEvent(ev).catch((e) => { console.error('[line webhook] release group', e); return false; })) continue;
    }
    const userId = String(ev?.source?.userId || '');
    if (!userId) continue;
    if (ev.type === 'follow' || ev.type === 'unfollow') {
      await db.update(drivers).set({ lineFriend: ev.type === 'follow', updatedAt: nowIso() }).where(eq(drivers.lineUserId, userId));
    } else if (ev.type === 'postback') {
      // การ์ดงานปล่อยตู้ในกลุ่มของชิปปิ้ง (release-cards.ts) ก่อน — ไม่ใช่ของมัน ค่อยให้ถามชิปปิ้ง
      const mine = await handleReleasePostback(ev, origin).catch((e) => { console.error('[line webhook] release', e); return true; });
      if (!mine) await handleShipAskPostback(ev, origin).catch((e) => console.error('[line webhook] postback', e));
    } else if (ev.type === 'message' && ev.message?.type === 'text') {
      await handleShipAskText(ev, origin).catch((e) => console.error('[line webhook] text', e));
    }
  }
  return new Response('ok');
}
