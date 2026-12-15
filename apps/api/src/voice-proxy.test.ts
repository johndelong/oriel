import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, type AddressInfo, type Server as NetServer, type Socket } from 'node:net';
import { after, before, test } from 'node:test';
import Fastify from 'fastify';
import { VOICE_PATH, attachVoiceProxy, isAllowedOrigin, voiceEngineTarget } from './voice-proxy.js';

/**
 * A stand-in engine: completes the WebSocket handshake, records the request it
 * was sent, and echoes every byte back, so a message round-trips unchanged only
 * if the pass-through carries both directions.
 */
let engine: NetServer;
let engineRequests: string[] = [];
const engineSockets = new Set<Socket>();
const app = Fastify();
let base: string;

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
      socket.on('data', (frame: Buffer) => socket.write(unmask(frame)));
    };
    socket.on('data', onData);
  });
  await new Promise<void>((resolve) => engine.listen(0, '127.0.0.1', resolve));
  const port = (engine.address() as AddressInfo).port;
  attachVoiceProxy(app.server, voiceEngineTarget(`ws://127.0.0.1:${port}/ws`)!, app.log);
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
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

function open(url: string): Promise<WebSocket> {
  // Node's WebSocket sends no Origin, like any client that is not a browser.
  const socket = new WebSocket(url);
  return new Promise((resolve, reject) => {
    socket.onopen = () => resolve(socket);
    socket.onerror = () => reject(new Error('connection failed'));
  });
}

test('carries messages both ways and addresses the engine directly', async () => {
  engineRequests = [];
  const socket = await open(`${base}${VOICE_PATH}`);
  const echoed = new Promise<string>((resolve) => {
    socket.onmessage = (event) => resolve(String(event.data));
  });
  socket.send('{"type":"audio","pcm16":"AAA="}');
  assert.equal(await echoed, '{"type":"audio","pcm16":"AAA="}');
  socket.close();

  const request = engineRequests[0] ?? '';
  assert.match(request, /^GET \/ws HTTP\/1\.1/);
  assert.match(request, /^Host: 127\.0\.0\.1:\d+$/m);
  assert.doesNotMatch(request, /^cookie:/im);
});

test('refuses other paths instead of leaving them hanging', async () => {
  await assert.rejects(open(`${base}/api/other`));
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
  assert.equal(voiceEngineTarget(undefined), null);
  assert.equal(voiceEngineTarget('  '), null);
  assert.equal(voiceEngineTarget('ws://host.docker.internal:8899/ws')?.port, '8899');
  assert.throws(() => voiceEngineTarget('http://host:8899/ws'));
  assert.throws(() => voiceEngineTarget('not a url'));
});
