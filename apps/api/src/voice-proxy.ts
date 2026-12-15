import { connect, type Socket } from 'node:net';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import type { FastifyBaseLogger } from 'fastify';

export const VOICE_PATH = '/api/voice/ws';

/**
 * The voice engine has no authentication and listens only on its own host, so
 * tablets reach it through this server instead. The pass-through works at the
 * byte level after the HTTP upgrade: the engine and the satellite speak their
 * own protocol and nothing here needs to understand it.
 */
export function voiceEngineTarget(value: string | undefined): URL | null {
  if (!value?.trim()) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(`VOICE_ENGINE_URL is not a URL: ${value}`);
  }
  if (url.protocol !== 'ws:') throw new Error('VOICE_ENGINE_URL must be a ws:// address');
  return url;
}

/**
 * A page on any other site can open a WebSocket to a LAN address, and the
 * engine can act on the household's behalf. Browsers always send Origin, so a
 * cross-site page is refused; clients that are not browsers send none.
 */
export function isAllowedOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (origin === undefined) return true;
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function attachVoiceProxy(server: Server, target: URL, log: FastifyBaseLogger): void {
  server.on('upgrade', (request: IncomingMessage, client: Duplex, head: Buffer) => {
    const path = (request.url ?? '').split('?')[0];
    // Nothing else here speaks WebSocket; an unanswered upgrade would hang.
    if (path !== VOICE_PATH) {
      client.destroy();
      return;
    }

    if (!isAllowedOrigin(request.headers.origin, request.headers.host)) {
      log.warn({ origin: request.headers.origin }, 'voice: refused a cross-site connection');
      client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }

    const upstream: Socket = connect(Number(target.port || 80), target.hostname);
    const close = () => {
      client.destroy();
      upstream.destroy();
    };
    upstream.on('error', (error) => {
      log.warn({ err: error }, 'voice: engine unreachable');
      if (client.writable) client.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
      close();
    });
    client.on('error', close);
    upstream.on('close', close);
    client.on('close', close);

    upstream.on('connect', () => {
      upstream.write(upgradeRequest(request, target));
      if (head.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
  });
}

function upgradeRequest(request: IncomingMessage, target: URL): string {
  const lines = [`GET ${target.pathname}${target.search} HTTP/1.1`];
  const raw = request.rawHeaders;
  for (let i = 0; i < raw.length; i += 2) {
    const name = raw[i] ?? '';
    const lower = name.toLowerCase();
    // The engine sees itself addressed directly; forwarding the tablet's Host
    // or Origin would describe this server instead.
    if (lower === 'host' || lower === 'origin' || lower === 'cookie') continue;
    lines.push(`${name}: ${raw[i + 1] ?? ''}`);
  }
  lines.push(`Host: ${target.host}`);
  return `${lines.join('\r\n')}\r\n\r\n`;
}
