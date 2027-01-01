import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';

process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), 'oriel-google-')), 'test.db');
process.env.GOOGLE_CLIENT_ID = 'web-client';
process.env.GOOGLE_CLIENT_SECRET = 'web-secret';

// Google's client picks `window.fetch` over its own at import time, which is the
// one seam that keeps every request of these tests off the network.
type FakeFetch = (url: string | URL, init?: { body?: unknown }) => Promise<Response>;
let answer: FakeFetch;
(globalThis as { window?: unknown }).window = { fetch: ((url, init) => answer(url, init)) satisfies FakeFetch };

const { db } = await import('./db/index.js');
const { clearPin, setPin } = await import('./auth.js');
const { listAccounts } = await import('./store/calendars.js');
const { calendarRoutes } = await import('./routes/calendar.js');

const app = Fastify();
await app.register(cookie, { secret: 'test-secret' });
await app.register(calendarRoutes);
await app.ready();

let tokenRequests: URLSearchParams[] = [];
let tokenAnswer: { status: number; body: Record<string, unknown> };
let email: string;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  db.exec('DELETE FROM calendars; DELETE FROM google_accounts;');
  clearPin();
  tokenRequests = [];
  tokenAnswer = { status: 200, body: { access_token: 'at', refresh_token: 'rt', expires_in: 3600 } };
  email = 'parent@example.com';
  answer = async (input, init) => {
    const url = String(input);
    if (url.includes('/token')) {
      tokenRequests.push(new URLSearchParams(String(init?.body)));
      return json(tokenAnswer.status, tokenAnswer.body);
    }
    if (url.includes('/userinfo')) return json(200, { email });
    return json(200, { items: [] });
  };
});

const send = (payload: unknown) => app.inject({ method: 'POST', url: '/api/google/code', payload: payload as object });

test('a code from the app connects the account, with no redirect address', async () => {
  const response = await send({ code: 'one-time' });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { email: 'parent@example.com' });
  assert.equal(tokenRequests[0]?.get('code'), 'one-time');
  assert.equal(tokenRequests[0]?.get('redirect_uri'), '');
  assert.deepEqual(listAccounts().map((a) => a.email), ['parent@example.com']);
});

test('several accounts can be added, and adding one again does not duplicate it', async () => {
  await send({ code: 'a' });
  email = 'other@example.com';
  await send({ code: 'b' });
  await send({ code: 'c' });
  assert.deepEqual(listAccounts().map((a) => a.email).sort(), ['other@example.com', 'parent@example.com']);
});

test('a refused code or a missing refresh token stores nothing and leaks nothing', async () => {
  tokenAnswer = { status: 400, body: { error: 'invalid_grant' } };
  const refused = await send({ code: 'stale' });
  assert.equal(refused.statusCode, 502);
  assert.doesNotMatch(refused.body, /web-secret|stale/);

  tokenAnswer = { status: 200, body: { access_token: 'at', expires_in: 3600 } };
  assert.equal((await send({ code: 'x' })).statusCode, 502);
  assert.deepEqual(listAccounts(), []);
});

test('an account whose calendars cannot be read is connected, with the error on it', async () => {
  const google = answer;
  answer = async (input, init) =>
    String(input).includes('/calendarList')
      ? json(403, { error: { code: 403, message: 'Insufficient scopes' } })
      : google(input, init);
  const response = await send({ code: 'no-calendar-access' });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(listAccounts().map((a) => [a.email, a.error]), [['parent@example.com', 'Insufficient scopes']]);
});

test('the parent PIN guards it, and the body is validated', async () => {
  assert.equal((await send({})).statusCode, 400);
  setPin('123456');
  assert.equal((await send({ code: 'x' })).statusCode, 401);
  assert.equal(tokenRequests.length, 0);
});
