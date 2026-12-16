import type { FastifyInstance } from 'fastify';
import { requireParent } from '../auth.js';
import { recordActivity } from '../store/activity.js';
import {
  cleanVoiceEngineUrl,
  clearVoiceEngineUrl,
  connectedDisplays,
  probeVoiceEngine,
  saveVoiceEngineUrl,
  voiceEngineUrl,
} from '../voice-proxy.js';

export interface VoiceStatus {
  url: string | null;
  state: 'not-configured' | 'connected' | 'unreachable';
  error: string | null;
  displays: number;
}

async function status(): Promise<VoiceStatus> {
  const url = voiceEngineUrl();
  if (!url) return { url: null, state: 'not-configured', error: null, displays: 0 };
  const probe = await probeVoiceEngine(url);
  return { url, state: probe.ok ? 'connected' : 'unreachable', error: probe.ok ? null : probe.error, displays: connectedDisplays() };
}

export async function voiceRoutes(app: FastifyInstance): Promise<void> {
  /** Whether displays should listen for the wake word at all. */
  app.get('/api/voice', async () => ({ available: voiceEngineUrl() !== null }));

  app.get('/api/voice/config', { preHandler: requireParent }, status);

  app.put<{ Body: { url?: string } }>('/api/voice/config', {
    preHandler: requireParent,
    schema: {
      body: {
        type: 'object', additionalProperties: false, required: ['url'],
        properties: { url: { type: 'string', minLength: 1, maxLength: 2048 } },
      },
    },
  }, async (request, reply) => {
    const url = cleanVoiceEngineUrl(request.body?.url ?? '');
    if (!url) return reply.code(400).send({ error: 'Enter the voice engine address, starting with ws://' });
    const probe = await probeVoiceEngine(url);
    if (!probe.ok) return reply.code(502).send({ error: probe.error });
    saveVoiceEngineUrl(url);
    recordActivity('voice.connected');
    return status();
  });

  app.delete('/api/voice/config', { preHandler: requireParent }, async () => {
    clearVoiceEngineUrl();
    recordActivity('voice.disconnected');
    return { ok: true };
  });
}
