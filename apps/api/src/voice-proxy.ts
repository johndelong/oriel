import { connect, type Socket } from 'node:net';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import type { FastifyBaseLogger } from 'fastify';
import { deleteRaw, getRaw, setRaw } from './store/settings.js';

export const VOICE_PATH = '/api/voice/ws';
const URL_KEY = '_voiceEngineUrl';
const PROBE_TIMEOUT = 5_000;

/**
 * The voice engine has no authentication and usually listens only on its own
 * host, so displays reach it through this server. Only plain ws:// is carried:
 * the pass-through works at the byte level after the HTTP upgrade, and the
 * engine and the satellite speak their own protocol.
 */
export function cleanVoiceEngineUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'ws:' || url.username || url.password || url.hash) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function voiceEngineUrl(): string | null {
  return getRaw(URL_KEY);
}

export function saveVoiceEngineUrl(url: string): void {
  setRaw(URL_KEY, url);
}

export function clearVoiceEngineUrl(): void {
  deleteRaw(URL_KEY);
}

/** Connects as a satellite would and waits for the engine's greeting. */
export function probeVoiceEngine(url: string): Promise<{ ok: true } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    let socket: WebSocket;
    const finish = (result: { ok: true } | { ok: false; error: string }) => {
      clearTimeout(timer);
      socket.onmessage = socket.onerror = socket.onclose = null;
      socket.close();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, error: 'The voice engine did not answer' }), PROBE_TIMEOUT);
    socket = new WebSocket(url);
    socket.onmessage = (event) => {
      let type: unknown;
      try {
        type = (JSON.parse(String(event.data)) as { type?: unknown }).type;
      } catch {
        /* not the engine */
      }
      finish(type === 'hello' ? { ok: true } : { ok: false, error: 'That address is not a voice engine' });
    };
    socket.onerror = () => finish({ ok: false, error: 'Could not reach the voice engine' });
    socket.onclose = () => finish({ ok: false, error: 'The voice engine closed the connection' });
  });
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

let displays = 0;

/** Displays connected to the engine through this server right now. */
export function connectedDisplays(): number {
  return displays;
}

/** Reads the engine's address on every connection, so a change in Settings applies without a restart. */
export function attachVoiceProxy(server: Server, log: FastifyBaseLogger, target: () => string | null = voiceEngineUrl): void {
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

    const address = target();
    if (!address) {
      client.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    const engine = new URL(address);
    const upstream: Socket = connect(Number(engine.port || 80), engine.hostname);
    let counted = false;
    const close = () => {
      if (counted) displays -= 1;
      counted = false;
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
      displays += 1;
      counted = true;
      upstream.write(upgradeRequest(request, engine));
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
