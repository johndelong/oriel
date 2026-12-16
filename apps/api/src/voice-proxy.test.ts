import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { createServer, type AddressInfo, type Server as NetServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';

process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), 'oriel-voice-')), 'test.db');

const { VOICE_PATH, attachVoiceProxy, cleanVoiceEngineUrl, clearVoiceEngineUrl, isAllowedOrigin, saveVoiceEngineUrl } = await import('./voice-proxy.js');
const { voiceRoutes } = await import('./routes/voice.js');
const { settingsRoutes } = await import('./routes/settings.js');
const { clearPin, setPin } = await import('./auth.js');

/**
 * A stand-in engine: completes the WebSocket handshake, greets like the real
 * engine, records the request it was sent, and echoes every byte back, so a
 * message round-trips unchanged only if the pass-through carries both
 * directions.
 */
let engine: NetServer;
let engineUrl: string;
let engineRequests: string[] = [];
const engineSockets = new Set<Socket>();
const app = Fastify();
let base: string;

const HELLO = '{"type":"hello","protocol_version":8}';

before(async () => {
  engine = createServer((socket: Socket) => {
    engineSockets.add(socket);
    socket.on('close', () => engineSockets.delete(socket));
    let buffered = '';
    const onData = (chunk: Buffer) => {
      buffered += chunk.toString('latin1');
      const end = buffered.indexOf('\r\n\r\n');
      if (end < 0) return;
      socket.off('data', onData);
      const request = buffered.slice(0, end);
      engineRequests.push(request);
      const key = /sec-websocket-key: (.+)/i.exec(request)?.[1]?.trim() ?? '';
      const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      socket.write(Buffer.concat([Buffer.from([0x81, HELLO.length]), Buffer.from(HELLO)]));
      socket.on('data', (frame: Buffer) => socket.write(unmask(frame)));
    };
    socket.on('data', onData);
  });
  await new Promise<void>((resolve) => engine.listen(0, '127.0.0.1', resolve));
  engineUrl = `ws://127.0.0.1:${(engine.address() as AddressInfo).port}/ws`;
  await app.register(cookie, { secret: 'test-secret' });
  await app.register(voiceRoutes);
  await app.register(settingsRoutes);
  attachVoiceProxy(app.server, app.log);
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

beforeEach(() => {
  clearPin();
  saveVoiceEngineUrl(engineUrl);
});

after(async () => {
  for (const socket of engineSockets) socket.destroy();
  engine.close();
  app.server.closeAllConnections();
  await app.close();
});

/** Client frames are masked and server frames are not; small text frames only. */
function unmask(frame: Buffer): Buffer {
  const length = (frame[1] ?? 0) & 0x7f;
  const mask = frame.subarray(2, 6);
  const payload = Buffer.from(frame.subarray(6, 6 + length));
  for (let i = 0; i < payload.length; i += 1) payload[i] = (payload[i] ?? 0) ^ (mask[i % 4] ?? 0);
  return Buffer.concat([Buffer.from([frame[0] ?? 0, length]), payload]);
}

function open(url: string): Promise<{ socket: WebSocket; messages: string[] }> {
  // Node's WebSocket sends no Origin, like any client that is not a browser.
  const socket = new WebSocket(url);
  const messages: string[] = [];
  socket.onmessage = (event) => messages.push(String(event.data));
  return new Promise((resolve, reject) => {
    socket.onopen = () => resolve({ socket, messages });
    socket.onerror = () => reject(new Error('connection failed'));
  });
}

async function parentCookie(): Promise<Record<string, string>> {
  setPin('123456');
  const login = await app.inject({ method: 'POST', url: '/api/session', payload: { pin: '123456' } });
  const session = login.cookies[0]!;
  return { [session.name]: session.value };
}

test('carries messages both ways and addresses the engine directly', async () => {
  engineRequests = [];
  const { socket, messages } = await open(`${base}${VOICE_PATH}`);
  socket.send('{"type":"audio","pcm16":"AAA="}');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(messages, [HELLO, '{"type":"audio","pcm16":"AAA="}']);
  socket.close();

  const request = engineRequests[0] ?? '';
  assert.match(request, /^GET \/ws HTTP\/1\.1/);
  assert.match(request, /^Host: 127\.0\.0\.1:\d+$/m);
  assert.doesNotMatch(request, /^cookie:/im);
});

test('refuses other paths instead of leaving them hanging', async () => {
  await assert.rejects(open(`${base}/api/other`));
});

test('refuses displays while no voice engine is set up, and tells them voice is off', async () => {
  clearVoiceEngineUrl();
  await assert.rejects(open(`${base}${VOICE_PATH}`));
  const available = await app.inject({ method: 'GET', url: '/api/voice' });
  assert.deepEqual(available.json(), { available: false });
});

test('allows same-origin and non-browser clients, refuses other sites', () => {
  assert.equal(isAllowedOrigin(undefined, 'oriel.local:8080'), true);
  assert.equal(isAllowedOrigin('http://oriel.local:8080', 'oriel.local:8080'), true);
  assert.equal(isAllowedOrigin('https://evil.example', 'oriel.local:8080'), false);
  assert.equal(isAllowedOrigin('http://oriel.local:9999', 'oriel.local:8080'), false);
  assert.equal(isAllowedOrigin('null', 'oriel.local:8080'), false);
  assert.equal(isAllowedOrigin('http://oriel.local:8080', undefined), false);
});

test('only plain ws:// engine addresses are accepted', () => {
  assert.equal(cleanVoiceEngineUrl('  ws://host.docker.internal:8899/ws '), 'ws://host.docker.internal:8899/ws');
  assert.equal(cleanVoiceEngineUrl('http://host:8899/ws'), null);
  assert.equal(cleanVoiceEngineUrl('wss://host:8899/ws'), null);
  assert.equal(cleanVoiceEngineUrl('ws://user:pass@host:8899/ws'), null);
  assert.equal(cleanVoiceEngineUrl('not a url'), null);
});

test('only a parent can see or change the voice engine', async () => {
  setPin('123456');
  assert.equal((await app.inject({ method: 'GET', url: '/api/voice/config' })).statusCode, 401);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/voice/config', payload: { url: engineUrl } })).statusCode, 401);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/voice/config' })).statusCode, 401);
});

test('saving checks that the engine answers before keeping the address', async () => {
  const cookies = await parentCookie();
  clearVoiceEngineUrl();
  const unreachable = await app.inject({ method: 'PUT', url: '/api/voice/config', payload: { url: 'ws://127.0.0.1:1/ws' }, cookies });
  assert.equal(unreachable.statusCode, 502);
  assert.equal((await app.inject({ method: 'GET', url: '/api/voice' })).json().available, false);

  const saved = await app.inject({ method: 'PUT', url: '/api/voice/config', payload: { url: engineUrl }, cookies });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(saved.json().state, 'connected');
  assert.equal((await app.inject({ method: 'GET', url: '/api/voice' })).json().available, true);
});

test('status reports an engine that has gone away, and no engine at all', async () => {
  const cookies = await parentCookie();
  saveVoiceEngineUrl('ws://127.0.0.1:1/ws');
  const down = (await app.inject({ method: 'GET', url: '/api/voice/config', cookies })).json();
  assert.equal(down.state, 'unreachable');
  assert.ok(down.error);

  await app.inject({ method: 'DELETE', url: '/api/voice/config', cookies });
  const none = (await app.inject({ method: 'GET', url: '/api/voice/config', cookies })).json();
  assert.deepEqual(none, { url: null, state: 'not-configured', error: null, displays: 0 });
});
