// Objectflix: server-side NVIDIA NIM provider (OpenAI-compatible chat completions).
import { Hono } from 'hono';
import { z } from 'zod';
import { HttpError, apiError, assertOrigin, jsonBody, rateLimit } from './membership/http.js';
import { requireIdentity } from './membership/identity.js';

export const NVIDIA_CHAT_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
export const NVIDIA_MODELS_URL = 'https://integrate.api.nvidia.com/v1/models';
export const DEFAULT_NVIDIA_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b';

const schema = z.object({
  messages: z.array(z.object({
    role: z.enum(['system', 'user', 'assistant']),
    content: z.string().min(1).max(30000),
  }).strict()).min(1).max(24),
  stream: z.literal(false).default(false),
}).strict().refine((body) =>
  body.messages.reduce((total, message) => total + message.content.length, 0) <= 60000 &&
  body.messages.some((message) => message.role === 'user')
);

// Model is a Worker var; the browser cannot choose or override it.
export function nvidiaModel(env) {
  const model = env.NVIDIA_MODEL || DEFAULT_NVIDIA_MODEL;
  return typeof model === 'string' && /^[a-z0-9][a-z0-9._/-]{0,119}$/i.test(model) ? model : DEFAULT_NVIDIA_MODEL;
}

function upstreamFailure(status) {
  if (status === 429) throw new HttpError(429, 'NVIDIA is rate-limiting requests. Try again shortly.', 'nvidia_rate_limited');
  if (status === 404 || status === 400) throw new HttpError(404, 'That NIM model is unavailable. Check the model list.', 'nvidia_model_unavailable');
  if (status === 401 || status === 403) throw new HttpError(502, 'NVIDIA rejected the server configuration. Contact the site owner.', 'nvidia_auth_failed');
  throw new HttpError(502, 'NVIDIA NIM could not complete this request. Try again.', 'nvidia_request_failed');
}

export const nvidiaAI = new Hono();
nvidiaAI.onError(apiError);
nvidiaAI.use('*', requireIdentity);

// Reports configuration plus the ids actually available to this key, never the key.
nvidiaAI.get('/models', async (c) => {
  if (!c.env.NVIDIA_API_KEY) return c.json({ success: true, configured: false, model: nvidiaModel(c.env), available: null });
  let upstream;
  try {
    upstream = await fetch(NVIDIA_MODELS_URL, { headers: { Authorization: `Bearer ${c.env.NVIDIA_API_KEY}` }, signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(15000)]) });
  } catch {
    return c.json({ success: true, configured: true, model: nvidiaModel(c.env), available: null, code: 'nvidia_models_unavailable' });
  }
  if (!upstream.ok) {
    await upstream.body?.cancel().catch(() => {});
    return c.json({ success: true, configured: true, model: nvidiaModel(c.env), available: null, code: 'nvidia_models_unavailable' });
  }
  try {
    const data = await upstream.json();
    const available = Array.isArray(data?.data) ? data.data.map((entry) => entry?.id).filter((id) => typeof id === 'string') : [];
    return c.json({ success: true, configured: true, model: nvidiaModel(c.env), available });
  } catch {
    return c.json({ success: true, configured: true, model: nvidiaModel(c.env), available: null, code: 'nvidia_models_unavailable' });
  }
});

nvidiaAI.post('/chat', async (c) => {
  assertOrigin(c);
  if (!c.env.NVIDIA_API_KEY) throw new HttpError(503, 'NVIDIA NIM is not configured yet.', 'provider_not_configured');
  const body = await jsonBody(c, schema, 65536);
  await rateLimit(c.env, `nvidia-minute:${c.get('user').id}`, 6);
  await rateLimit(c.env, `nvidia-day:${c.get('user').id}`, 100, 86400);

  let upstream;
  try {
    upstream = await fetch(NVIDIA_CHAT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.env.NVIDIA_API_KEY}` },
      body: JSON.stringify({ model: nvidiaModel(c.env), messages: body.messages, max_tokens: 4096, stream: false }),
      signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(90000)]),
    });
  } catch {
    throw new HttpError(502, 'NVIDIA NIM could not be reached. Try again.', 'nvidia_unavailable');
  }
  if (!upstream.ok) { await upstream.body?.cancel().catch(() => {}); upstreamFailure(upstream.status); }
  let result;
  try { result = await upstream.json(); } catch { throw new HttpError(502, 'NVIDIA NIM returned an unreadable response.', 'nvidia_invalid_response'); }
  const outputText = result?.choices?.[0]?.message?.content;
  if (typeof outputText !== 'string' || !outputText.trim()) throw new HttpError(502, 'NVIDIA NIM did not finish this response.', 'nvidia_incomplete_response');
  return c.json({ success: true, outputText, model: nvidiaModel(c.env) });
});
