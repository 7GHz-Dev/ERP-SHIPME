import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../src/db';
import { appOptions } from '../src/db/schema';
import { env } from '../src/lib/env';
import {
  ENV_LINE_ACCOUNT, contextToken, pickActive, pushToken, seal, unseal, webhookAccount, withLineAccount, type LineAccount
} from '../src/lib/line-accounts';

const KEYS = ['lineAccounts', 'lineActiveAccount'];
const sign = (raw: string, secret: string) => crypto.createHmac('sha256', secret).update(raw, 'utf8').digest('base64');
const acc = (o: Partial<LineAccount>): LineAccount => ({ id: 'x', name: 'x', basicId: '', botUserId: '', token: 't', secret: 's', fromEnv: false, unreadable: false, ...o });

async function put(key: string, value: unknown) {
  const valueJson = JSON.stringify(value), updatedAt = new Date().toISOString();
  await db.insert(appOptions).values({ key, valueJson, updatedAt }).onConflictDoUpdate({ target: appOptions.key, set: { valueJson, updatedAt } });
}

test('seal / unseal: round trip, tampering and garbage give null', () => {
  const box = seal('{"token":"abc"}');
  assert.match(box, /^v1\./);
  assert.notEqual(box, seal('{"token":"abc"}'), 'random IV');
  assert.equal(unseal(box), '{"token":"abc"}');
  const parts = box.split('.');
  parts[3] = Buffer.from('zzzz').toString('base64url');
  assert.equal(unseal(parts.join('.')), null);
  assert.equal(unseal(''), null);
  assert.equal(unseal('plain-token'), null);
});

test('pickActive: chosen account, else the main one when missing or unreadable', () => {
  const main = acc({ id: ENV_LINE_ACCOUNT, fromEnv: true, token: 'main' });
  const b = acc({ id: 'b', token: 'bt' }), bad = acc({ id: 'c', token: '', unreadable: true });
  assert.equal(pickActive([main, b], 'b')?.id, 'b');
  assert.equal(pickActive([main, b], 'gone')?.id, ENV_LINE_ACCOUNT);
  assert.equal(pickActive([main, bad], 'c')?.id, ENV_LINE_ACCOUNT);
  assert.equal(pickActive([], 'b'), undefined);
});

test('pushToken / webhookAccount: groups use the chosen OA, people stay on the main OA', async () => {
  const saved = { token: env.lineAccessToken, secret: env.lineChannelSecret };
  (env as any).lineAccessToken = 'MAIN-TOKEN'; (env as any).lineChannelSecret = 'a'.repeat(32);
  try {
    const secretB = 'b'.repeat(32);
    await put('lineAccounts', [{ id: 'loa_b', name: 'OA B', basicId: '@b', botUserId: 'Ub', sealed: seal(JSON.stringify({ token: 'B-TOKEN', secret: secretB })), addedAt: '', addedBy: 't' }]);
    await put('lineActiveAccount', { id: ENV_LINE_ACCOUNT });
    assert.equal(await pushToken('C123'), 'MAIN-TOKEN');

    await put('lineActiveAccount', { id: 'loa_b' });
    assert.equal(await pushToken('C123'), 'B-TOKEN', 'group');
    assert.equal(await pushToken('R123'), 'B-TOKEN', 'room');
    assert.equal(await pushToken('U123'), 'MAIN-TOKEN', 'driver / shipper stays on main OA');

    await put('lineActiveAccount', { id: 'loa_deleted' });
    assert.equal(await pushToken('C123'), 'MAIN-TOKEN', 'falls back when chosen OA is gone');

    const raw = '{"destination":"Ub","events":[]}';
    assert.deepEqual(await webhookAccount(raw, sign(raw, 'a'.repeat(32))), { id: ENV_LINE_ACCOUNT, token: 'MAIN-TOKEN' });
    assert.deepEqual(await webhookAccount(raw, sign(raw, secretB)), { id: 'loa_b', token: 'B-TOKEN' });
    assert.equal(await webhookAccount(raw, sign(raw, 'c'.repeat(32))), null);
    assert.equal(await webhookAccount(raw, null), null);
    assert.equal(await webhookAccount(raw + ' ', sign(raw, secretB)), null, 'body changed');

    assert.equal(contextToken(), 'MAIN-TOKEN');
    assert.equal(await withLineAccount({ id: 'loa_b', token: 'B-TOKEN' }, async () => contextToken()), 'B-TOKEN', 'reply with the OA that got the event');
  } finally {
    (env as any).lineAccessToken = saved.token; (env as any).lineChannelSecret = saved.secret;
    await db.delete(appOptions).where(inArray(appOptions.key, KEYS));
  }
});

test('pushToken: no stored accounts = main OA', async () => {
  await db.delete(appOptions).where(eq(appOptions.key, 'lineAccounts'));
  assert.equal(await pushToken('C1'), env.lineAccessToken);
});

test('kolaLineQuota: needs KOLA_SYNC_TOKEN', async () => {
  const { kolaLineQuota } = await import('../src/lib/line-accounts');
  const saved = process.env.KOLA_SYNC_TOKEN;
  try {
    delete process.env.KOLA_SYNC_TOKEN;
    assert.equal((await kolaLineQuota({ token: 'x' })).error, 'sync_not_configured');
    process.env.KOLA_SYNC_TOKEN = 'k'.repeat(40);
    assert.equal((await kolaLineQuota({ token: 'wrong' })).error, 'invalid_token');
    const ok = await kolaLineQuota({ token: 'k'.repeat(40) });
    assert.equal(ok.ok, true);
    assert.ok(Array.isArray(ok.accounts));
    assert.ok(!JSON.stringify(ok).includes('MAIN-TOKEN'));
  } finally {
    if (saved === undefined) delete process.env.KOLA_SYNC_TOKEN; else process.env.KOLA_SYNC_TOKEN = saved;
  }
});
