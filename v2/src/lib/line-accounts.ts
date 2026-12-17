import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { appOptions, users } from '@/db/schema';
import { guard } from './auth';
import { env } from './env';
import type { ApiBody, ApiResult } from './types';
import { id, nowIso } from './utils';

/**
 * LINE OA หลายตัว — ADMIN เลือกตัวที่ใช้ "ส่งเข้ากลุ่ม LINE" ได้จาก ตั้งค่าระบบ → LINE OA (แบบเดียวกับ ERP-KOLA)
 *
 * แผนฟรีของ LINE มีโควตาข้อความต่อเดือน และข้อความเข้ากลุ่มนับ "ทุกคนในกลุ่ม" (กลุ่ม 6 คน = 6 ข้อความ)
 * การ์ดงานปล่อยตู้หลายกลุ่มต่อวันจึงใช้โควตาหมดเร็ว (ธ.ค. 69 หมดวันที่ 16) — เดิมต้องแก้ Vercel แล้ว deploy ใหม่
 *
 * - OA ใน env (LINE_CHANNEL_ACCESS_TOKEN / LINE_CHANNEL_SECRET) = ตัวหลัก id 'env' และเป็นค่าตั้งต้น
 * - OA ที่เพิ่มจากหน้าเว็บเก็บใน app_options 'lineAccounts' — token + channel secret เข้ารหัส (AES-256-GCM) ก่อนเก็บ
 * - ตัวที่เลือกเก็บที่ app_options 'lineActiveAccount'
 *
 * ตัวที่เลือกใช้กับ "ข้อความเข้ากลุ่ม / ห้อง" เท่านั้น (การ์ดงานปล่อยตู้ · คำตอบถามชิปปิ้งเข้ากลุ่ม)
 * ข้อความหาคนขับ / ชิปปิ้งรายคน · LIFF · Rich Menu ยังใช้ OA หลักเสมอ
 *   เพราะ userId ของ LINE ผูกกับ Provider และคนขับต้องเป็นเพื่อนกับ OA ที่ส่ง — สลับ OA แล้วข้อความหาคนขับจะหาย
 * webhook รับได้จากทุก OA ที่เพิ่มไว้ (ตรวจลายเซ็นกับ secret ทีละตัว) แล้วตอบกลับด้วย token ของ OA ที่รับ event นั้น
 *
 * ไม่สลับ OA ให้เองเมื่อโควตาหมด — กลุ่มหนึ่งมี OA ได้ทีละตัว ต้องมีคนเอา OA ใหม่เข้ากลุ่มเองอยู่ดี
 */

export const ENV_LINE_ACCOUNT = 'env';
const ACCOUNTS_KEY = 'lineAccounts', ACTIVE_KEY = 'lineActiveAccount';
/** ชื่อ option เดียวกับ release-cards.ts (MAP_KEY) / ship-ask.ts (GROUPS_KEY, TARGET_KEY) */
const RELEASE_MAP_KEY = 'releaseCardGroups', GROUPS_KEY = 'lineGroups', SHIP_ASK_KEY = 'shipAskGroup';

type Stored = { id: string; name: string; basicId: string; botUserId: string; sealed: string; addedAt: string; addedBy: string };
export type LineAccount = {
  id: string; name: string; basicId: string; botUserId: string;
  token: string; secret: string; fromEnv: boolean;
  /** ถอดรหัสไม่ได้ (กุญแจเปลี่ยน) — ต้องลบแล้วเพิ่มใหม่ */
  unreadable: boolean;
};

// ---------------- เข้ารหัสค่าลับ ----------------

/**
 * กุญแจมาจาก DRIVER_SESSION_SECRET (ไม่ตั้ง = DATABASE_URL) ซึ่งไม่ได้อยู่ในฐานข้อมูล
 * คนที่เห็นแถวใน Supabase / ไฟล์ backup จึงเอา token ไปส่งข้อความในนาม OA ไม่ได้
 * เปลี่ยนค่านั้นแล้ว token ที่เก็บไว้ถอดไม่ได้ — หน้าจอบอกให้ลบแล้วเพิ่มใหม่
 */
function boxKey() {
  const base = env.driverSessionSecret || process.env.DATABASE_URL || 'dev';
  return crypto.createHash('sha256').update(`shipme-line-box:${base}`).digest();
}

export function seal(plain: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', boxKey(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), body].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
}

export function unseal(sealed: string | null | undefined): string | null {
  const [v, iv, tag, body] = String(sealed || '').split('.');
  if (v !== 'v1' || !iv || !tag || !body) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', boxKey(), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8');
  } catch { return null; }
}

// ---------------- อ่าน / เขียน ----------------

async function readOption<T>(key: string, fallback: T): Promise<T> {
  const [row] = await db.select({ v: appOptions.valueJson }).from(appOptions).where(eq(appOptions.key, key)).limit(1);
  try { return row ? JSON.parse(row.v) as T : fallback; } catch { return fallback; }
}
async function writeOption(key: string, value: unknown) {
  const valueJson = JSON.stringify(value), updatedAt = nowIso();
  await db.insert(appOptions).values({ key, valueJson, updatedAt }).onConflictDoUpdate({ target: appOptions.key, set: { valueJson, updatedAt } });
}

function envAccount(): LineAccount | null {
  if (!env.lineAccessToken) return null;
  return { id: ENV_LINE_ACCOUNT, name: 'LINE OA หลัก (ตั้งใน Vercel)', basicId: '', botUserId: '', token: env.lineAccessToken, secret: env.lineChannelSecret, fromEnv: true, unreadable: false };
}

async function storedAccounts(): Promise<LineAccount[]> {
  const rows = await readOption<Stored[]>(ACCOUNTS_KEY, []);
  return rows.map((r) => {
    let data: { token?: string; secret?: string } | null = null;
    try { data = JSON.parse(unseal(r.sealed) ?? 'null'); } catch { data = null; }
    return { id: r.id, name: r.name, basicId: r.basicId, botUserId: r.botUserId, token: data?.token || '', secret: data?.secret || '', fromEnv: false, unreadable: !data?.token };
  });
}

export async function lineAccounts(): Promise<LineAccount[]> {
  const e = envAccount();
  return [...(e ? [e] : []), ...(await storedAccounts())];
}

export async function activeLineAccountId(): Promise<string> {
  return (await readOption<{ id?: string }>(ACTIVE_KEY, {})).id || ENV_LINE_ACCOUNT;
}

/** ตัวที่ใช้ส่งจริง — ตัวที่เลือกถูกลบ / ถอดรหัสไม่ได้ = ถอยกลับไปตัวหลัก */
export function pickActive(accounts: LineAccount[], activeId: string) {
  const usable = (a?: LineAccount) => (a && a.token && !a.unreadable ? a : undefined);
  return usable(accounts.find((a) => a.id === activeId)) ?? usable(accounts.find((a) => a.fromEnv));
}

// ---------------- token ที่ใช้ส่ง ----------------

/** webhook ตั้งค่านี้ระหว่างประมวลผล event — ตอบกลับ / ดูชื่อกลุ่ม / ชื่อสมาชิก ต้องใช้ token ของ OA ที่รับ event */
const lineCtx = new AsyncLocalStorage<{ token: string; accountId: string }>();
export const withLineAccount = <T>(a: { token: string; id: string }, fn: () => Promise<T>) => lineCtx.run({ token: a.token, accountId: a.id }, fn);
/** token ของ OA ที่รับ event อยู่ (นอก webhook = OA หลัก) */
export const contextToken = () => lineCtx.getStore()?.token || env.lineAccessToken;

/** token สำหรับ push เข้ากลุ่ม / ห้อง (C… / R…) = OA ที่เลือกไว้ · หาคนรายคน (U…) = OA หลักเสมอ */
export async function pushToken(to: string): Promise<string> {
  if (!/^[CR]/.test(to)) return env.lineAccessToken;
  try {
    const [accounts, activeId] = await Promise.all([lineAccounts(), activeLineAccountId()]);
    return pickActive(accounts, activeId)?.token || env.lineAccessToken;
  } catch {
    return env.lineAccessToken; // อ่านฐานข้อมูลไม่ได้ก็ยังส่งด้วยตัวหลักได้
  }
}

function signatureMatches(raw: string, signature: string, secret: string) {
  if (!secret) return false;
  const a = Buffer.from(crypto.createHmac('sha256', secret).update(raw, 'utf8').digest('base64')), b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** OA ที่ลงลายเซ็น webhook นี้ (ตัวหลักก่อน ไม่ต้องอ่านฐานข้อมูล) — ไม่ตรงตัวไหนเลย = null */
export async function webhookAccount(raw: string, signature: string | null): Promise<{ id: string; token: string } | null> {
  if (!signature) return null;
  if (signatureMatches(raw, signature, env.lineChannelSecret)) return { id: ENV_LINE_ACCOUNT, token: env.lineAccessToken };
  const hit = (await storedAccounts().catch(() => [])).find((a) => !a.unreadable && signatureMatches(raw, signature, a.secret));
  return hit ? { id: hit.id, token: hit.token } : null;
}

// ---------------- ถาม LINE (ไม่กินโควตาข้อความ) ----------------

async function lineCall(token: string, path: string, init: RequestInit = {}) {
  try {
    const res = await fetch(`https://api.line.me${path}`, {
      ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers || {}) },
      cache: 'no-store', signal: AbortSignal.timeout(10000)
    });
    return { status: res.status, data: await res.json().catch(() => ({})) as any };
  } catch (e) {
    return { status: 0, data: { message: (e as Error)?.name === 'TimeoutError' ? 'LINE ไม่ตอบกลับ' : 'เชื่อมต่อ LINE ไม่ได้' } };
  }
}

export async function lineBotInfo(token: string) {
  const r = await lineCall(token, '/v2/bot/info');
  if (r.status === 200) return { ok: true as const, userId: String(r.data.userId || ''), basicId: String(r.data.basicId || ''), name: String(r.data.displayName || '-') };
  return { ok: false as const, error: r.status === 401 ? 'token ไม่ถูกต้อง หรือถูกออกใหม่แล้ว' : r.status ? `LINE ตอบ ${r.status}` : String(r.data.message) };
}

async function lineQuota(token: string) {
  const [q, u] = await Promise.all([lineCall(token, '/v2/bot/message/quota'), lineCall(token, '/v2/bot/message/quota/consumption')]);
  if (q.status !== 200 || u.status !== 200) return { ok: false, error: `LINE ตอบ ${q.status || u.status}` };
  const limit = q.data.type === 'limited' && typeof q.data.value === 'number' ? q.data.value : null;
  const used = typeof u.data.totalUsage === 'number' ? u.data.totalUsage : null;
  return { ok: true, type: String(q.data.type || ''), limit, used, left: limit != null && used != null ? Math.max(0, limit - used) : null };
}

async function lineWebhook(token: string, expected: string) {
  const r = await lineCall(token, '/v2/bot/channel/webhook/endpoint');
  const endpoint = String(r.data?.endpoint || ''), matches = endpoint === expected;
  // ให้ LINE ยิง webhook ทดสอบ (ลงลายเซ็นจริง) — ผ่าน = channel secret ที่เก็บไว้ถูก · ไม่กินโควตา
  const test = matches ? await lineCall(token, '/v2/bot/channel/webhook/test', { method: 'POST', body: JSON.stringify({ endpoint: expected }) }) : null;
  return {
    endpoint, matches, active: Boolean(r.data?.active),
    test: test ? { ok: Boolean(test.data?.success), statusCode: test.data?.statusCode ?? null, reason: String(test.data?.reason || test.data?.message || '') } : null
  };
}

/** bot ของ OA นี้อยู่ในกลุ่มไหม (ห้องแชท R… ตรวจล่วงหน้าไม่ได้) */
async function inGroup(token: string, groupId: string) {
  if (!groupId.startsWith('C')) return { ok: true, members: null as number | null };
  const base = `/v2/bot/group/${encodeURIComponent(groupId)}`;
  const [s, c] = await Promise.all([lineCall(token, `${base}/summary`), lineCall(token, `${base}/members/count`)]);
  return { ok: s.status === 200, members: typeof c.data?.count === 'number' ? c.data.count as number : null };
}

// ---------------- หน้าตั้งค่า (ADMIN) ----------------

const ADMIN = ['admin'];
const webhookUrl = (origin: string) => `${String(origin || '').replace(/\/+$/, '')}/api/line/webhook`;
const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, '').slice(0, max);

/** กลุ่มที่ระบบส่งเข้า: กลุ่มการ์ดของชิปปิ้งแต่ละคน + กลุ่มรับคำตอบถามชิปปิ้ง */
async function targetGroups() {
  const [map, known, ask] = await Promise.all([
    readOption<Record<string, string>>(RELEASE_MAP_KEY, {}),
    readOption<Array<{ id: string; name: string }>>(GROUPS_KEY, []),
    readOption<{ groupId?: string }>(SHIP_ASK_KEY, {})
  ]);
  const owners = Object.keys(map);
  const names = owners.length ? await db.select({ username: users.username, name: users.name }).from(users).where(inArray(users.username, owners)) : [];
  const nameOf = (u: string) => names.find((n) => String(n.username).toLowerCase() === u.toLowerCase())?.name || u;
  const out = new Map<string, { id: string; name: string; uses: string[] }>();
  const add = (gid: string, use: string) => {
    if (!gid) return;
    const g = out.get(gid) ?? { id: gid, name: known.find((k) => k.id === gid)?.name || '', uses: [] };
    g.uses.push(use); out.set(gid, g);
  };
  for (const [u, gid] of Object.entries(map)) add(gid, `การ์ด ${nameOf(u)}`);
  add(ask.groupId || '', 'คำตอบถามชิปปิ้ง');
  return [...out.values()];
}

export async function lineAccountsOverview(origin: string) {
  const [accounts, activeId, groups] = await Promise.all([lineAccounts(), activeLineAccountId(), targetGroups()]);
  const active = pickActive(accounts, activeId);
  const expected = webhookUrl(origin);
  const list = await Promise.all(accounts.map(async (a) => {
    const base = { id: a.id, name: a.name, basicId: a.basicId, fromEnv: a.fromEnv, active: active?.id === a.id, unreadable: a.unreadable, hasSecret: Boolean(a.secret) };
    if (a.unreadable) return { ...base, bot: { ok: false, error: 'ถอดรหัส token ไม่ได้ — ลบแล้วเพิ่มใหม่' }, quota: null, webhook: null, groups: [] };
    const [bot, quota, webhook, gs] = await Promise.all([
      lineBotInfo(a.token), lineQuota(a.token), lineWebhook(a.token, expected),
      Promise.all(groups.map(async (g) => ({ ...g, ...(await inGroup(a.token, g.id)) })))
    ]);
    return { ...base, name: bot.ok ? bot.name : a.name, basicId: bot.ok ? bot.basicId : a.basicId, bot, quota, webhook, groups: gs };
  }));
  return { ok: true, accounts: list, expectedWebhook: expected };
}

export async function lineAccountsList(body: ApiBody): Promise<ApiResult> {
  const s = await guard(body, ADMIN);
  if (s.error) return s.error;
  return lineAccountsOverview(String(body._origin || ''));
}

export async function lineAccountAdd(body: ApiBody): Promise<ApiResult> {
  const s = await guard(body, ADMIN);
  if (s.error) return s.error;
  const token = clean(body.accessToken, 1000), secret = clean(body.channelSecret, 100);
  if (!token || !secret) return { ok: false, error: 'line_account_missing' };
  if (!/^[0-9a-f]{32}$/i.test(secret)) return { ok: false, error: 'line_secret_format' };
  const bot = await lineBotInfo(token);
  if (!bot.ok) return { ok: false, error: 'line_token_invalid', detail: bot.error };
  if (env.lineAccessToken) {
    const main = await lineBotInfo(env.lineAccessToken);
    if (main.ok && main.userId === bot.userId) return { ok: false, error: 'line_account_is_main', detail: bot.name };
  }
  const rows = await readOption<Stored[]>(ACCOUNTS_KEY, []);
  if (rows.some((r) => r.botUserId === bot.userId)) return { ok: false, error: 'line_account_exists', detail: bot.name };
  const row: Stored = { id: id('loa_'), name: bot.name, basicId: bot.basicId, botUserId: bot.userId, sealed: seal(JSON.stringify({ token, secret })), addedAt: nowIso(), addedBy: s.user.username };
  await writeOption(ACCOUNTS_KEY, [...rows, row]);
  return { ok: true, id: row.id, name: bot.name };
}

export async function lineAccountSelect(body: ApiBody): Promise<ApiResult> {
  const s = await guard(body, ADMIN);
  if (s.error) return s.error;
  const want = String(body.id || '');
  const account = (await lineAccounts()).find((a) => a.id === want);
  if (!account) return { ok: false, error: 'not_found' };
  if (account.unreadable) return { ok: false, error: 'line_account_unreadable' };
  const bot = await lineBotInfo(account.token);
  if (!bot.ok) return { ok: false, error: 'line_token_invalid', detail: bot.error };
  await writeOption(ACTIVE_KEY, { id: account.id, at: nowIso(), by: s.user.username });
  return { ok: true, id: account.id, name: bot.name };
}

export async function lineAccountRemove(body: ApiBody): Promise<ApiResult> {
  const s = await guard(body, ADMIN);
  if (s.error) return s.error;
  const want = String(body.id || '');
  if (!want || want === ENV_LINE_ACCOUNT) return { ok: false, error: 'line_account_main' };
  const rows = await readOption<Stored[]>(ACCOUNTS_KEY, []);
  if (!rows.some((r) => r.id === want)) return { ok: false, error: 'not_found' };
  await writeOption(ACCOUNTS_KEY, rows.filter((r) => r.id !== want));
  // ลบตัวที่ใช้อยู่ = กลับไปใช้ตัวหลัก ไม่ปล่อยให้ชี้ไปตัวที่ไม่มีแล้ว
  const wasActive = (await activeLineAccountId()) === want;
  if (wasActive) await writeOption(ACTIVE_KEY, { id: ENV_LINE_ACCOUNT, at: nowIso(), by: s.user.username });
  return { ok: true, wasActive };
}

/** ตั้ง Webhook URL ของ OA นี้ให้ชี้มาที่ระบบ (กดเองเท่านั้น — OA อาจถูกใช้กับระบบอื่นอยู่) แล้วให้ LINE ยิงทดสอบ */
export async function lineAccountWebhook(body: ApiBody): Promise<ApiResult> {
  const s = await guard(body, ADMIN);
  if (s.error) return s.error;
  const account = (await lineAccounts()).find((a) => a.id === String(body.id || ''));
  if (!account) return { ok: false, error: 'not_found' };
  if (account.unreadable) return { ok: false, error: 'line_account_unreadable' };
  const expected = webhookUrl(String(body._origin || ''));
  const put = await lineCall(account.token, '/v2/bot/channel/webhook/endpoint', { method: 'PUT', body: JSON.stringify({ endpoint: expected }) });
  if (put.status !== 200) return { ok: false, error: 'line_webhook_set_failed', detail: String(put.data?.message || put.status) };
  return { ok: true, webhook: await lineWebhook(account.token, expected) };
}

// ---------------- ERP-KOLA ดูโควตา (อ่านอย่างเดียว) ----------------

/**
 * ERP-KOLA หน้าการใช้งานและค่าใช้จ่าย แสดงโควตา LINE ของ SHIPME — ยืนยันตัวด้วย KOLA_SYNC_TOKEN
 * ส่งแค่ชื่อ / โควตา / ตัวที่ใช้ส่งเข้ากลุ่ม ไม่มี token · กลุ่ม · webhook · ไม่กินโควตาข้อความ
 */
export async function kolaLineQuota(body: ApiBody): Promise<ApiResult> {
  const { kolaDenied } = await import('./kola-transport'); // import ตอนเรียก กันวงจร import (kola-transport → … → coord-line)
  const no = kolaDenied(body);
  if (no) return no;
  const [accounts, activeId] = await Promise.all([lineAccounts(), activeLineAccountId()]);
  const active = pickActive(accounts, activeId);
  const list = await Promise.all(accounts.map(async (a) => {
    const base = { name: a.name, basicId: a.basicId, fromEnv: a.fromEnv, active: active?.id === a.id };
    if (a.unreadable) return { ...base, quota: { ok: false, error: 'ถอดรหัส token ไม่ได้' } };
    const [bot, quota] = await Promise.all([lineBotInfo(a.token), lineQuota(a.token)]);
    return { ...base, name: bot.ok ? bot.name : a.name, basicId: bot.ok ? bot.basicId : a.basicId, quota: bot.ok ? quota : { ok: false, error: bot.error } };
  }));
  return { ok: true, accounts: list, at: nowIso() };
}
