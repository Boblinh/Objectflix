// Objectflix: server-side OAAK chat provider. The API key never leaves the Worker.
import { Hono } from 'hono';
import { z } from 'zod';
import { HttpError, apiError, assertOrigin, jsonBody, rateLimit } from './membership/http.js';
import { requireIdentity } from './membership/identity.js';
import { OAAK_CHAT_COMPLETIONS_URL, OAAK_MODELS_URL, OAAK_MODELS, OAAK_MODEL_IDS } from '../../src/oaak-models.js';

const allowedModels = new Set(OAAK_MODEL_IDS);

const schema = z.object({
  // Only catalogue ids are accepted; a browser cannot choose an arbitrary model.
  model: z.string().min(1).max(120).refine((id) => allowedModels.has(id)),
  messages: z.array(z.object({
    role: z.enum(['system', 'user', 'assistant']),
    content: z.string().min(1).max(30000),
  }).strict()).min(1).max(24),
  stream: z.boolean().default(true),
}).strict().refine((body) =>
  body.messages.reduce((total, message) => total + message.content.length, 0) <= 60000 &&
  body.messages.some((message) => message.role === 'user')
);

// Maps provider errors to stable, user-safe messages. Upstream diagnostics are never returned.
async function upstreamFailure(response) {
  let payload = null;
  try { payload = await response.json(); } catch {}
  await response.body?.cancel().catch(() => {});
  const code = payload?.error?.code || payload?.code || '';
  const detail = typeof payload?.error?.message === 'string' ? payload.error.message : '';

  if (response.status === 429) {
    if (code === 'daily_limit_free' || /daily.?limit.?free/i.test(detail)) {
      throw new HttpError(429, 'OAAK’s free requests are used up for today. Try again after the daily reset.', 'oaak_free_quota_exhausted');
    }
    throw new HttpError(429, 'The AI provider is rate-limiting requests. Try again shortly.', 'oaak_rate_limited');
  }
  if (response.status === 404) {
    throw new HttpError(404, 'That model does not exist. Choose one from the model list.', 'oaak_model_not_found');
  }
  // OAAK uses 503 with model_not_found when a model exists but is unavailable to this account.
  if (response.status === 503) {
    throw new HttpError(503, 'That model is not available to this account right now. Choose another model or try again later.', 'oaak_model_not_available');
  }
  if (code === 'model_not_found') {
    throw new HttpError(404, 'That model does not exist. Choose one from the model list.', 'oaak_model_not_found');
  }
  if (response.status === 403) {
    throw new HttpError(403, 'This key does not have access to that model. Choose another model.', 'oaak_model_forbidden');
  }
  if (response.status === 400 && code === 'model_price_error') {
    throw new HttpError(400, 'That model is listed but not open for requests yet. Choose another model.', 'oaak_model_not_ready');
  }
  if (response.status === 401 || response.status === 402) {
    throw new HttpError(502, 'The AI provider rejected the server configuration. Contact the site owner.', 'oaak_auth_failed');
  }
  throw new HttpError(502, 'The AI provider could not complete this request. Try again.', 'oaak_request_failed');
}

// Converts OAAK chat-completion SSE into the Responses SSE the browser already consumes.
function oaakStreamTransform() {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let completed = false;

  const send = (controller, event) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));

  function handleBlock(block, controller) {
    const data = block.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).replace(/^ /, '')).join('\n');
    if (!data) return;
    if (data === '[DONE]') {
      if (!completed) {
        send(controller, { type: 'response.completed', response: { status: 'completed', output_text: text } });
        completed = true;
      }
      return;
    }
    let event;
    try { event = JSON.parse(data); } catch { return; }
    if (event.error) {
      send(controller, { type: 'error' });
      completed = true;
      return;
    }
    const delta = event.choices?.[0]?.delta?.content;
    if (typeof delta === 'string' && delta) {
      text += delta;
      if (text.length > 100000) {
        send(controller, { type: 'error' });
        completed = true;
        return;
      }
      send(controller, { type: 'response.output_text.delta', delta });
    }
  }

  return new TransformStream({
    transform(chunk, controller) {
      if (completed) return;
      buffer += decoder.decode(chunk, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        handleBlock(block, controller);
        if (completed) return;
      }
      if (buffer.length > 262144) {
        send(controller, { type: 'error' });
        completed = true;
      }
    },
    flush(controller) {
      // A stream that ends without [DONE] is invalid; the browser rejects partial replies.
      if (!completed) {
        if (buffer.trim()) handleBlock(buffer, controller);
        if (!completed) send(controller, { type: 'error' });
      }
    },
  });
}

export const oaakAI = new Hono();
oaakAI.onError(apiError);
oaakAI.use('*', requireIdentity);

// Reports configuration, the shared catalogue, and the ids actually available to this key.
oaakAI.get('/models', async (c) => {
  const configured = Boolean(c.env.OAAK_API_KEY);
  if (!configured) return c.json({ success: true, configured: false, catalogue: OAAK_MODELS, available: null });
  let upstream;
  try {
    upstream = await fetch(OAAK_MODELS_URL, {
      headers: { Authorization: `Bearer ${c.env.OAAK_API_KEY}` },
      signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(15000)]),
    });
  } catch {
    return c.json({ success: true, configured: true, catalogue: OAAK_MODELS, available: null, code: 'oaak_models_unavailable' });
  }
  if (!upstream.ok) {
    await upstream.body?.cancel().catch(() => {});
    return c.json({ success: true, configured: true, catalogue: OAAK_MODELS, available: null, code: 'oaak_models_unavailable' });
  }
  try {
    const result = await upstream.json();
    const available = Array.isArray(result?.data)
      ? result.data.map((entry) => entry?.id).filter((id) => typeof id === 'string')
      : [];
    return c.json({ success: true, configured: true, catalogue: OAAK_MODELS, available });
  } catch {
    return c.json({ success: true, configured: true, catalogue: OAAK_MODELS, available: null, code: 'oaak_models_unavailable' });
  }
});

// Proxies a validated conversation to OAAK. Never falls back to a different model.
oaakAI.post('/chat', async (c) => {
  assertOrigin(c);
  if (!c.env.OAAK_API_KEY) throw new HttpError(503, 'OAAK is not configured yet.', 'provider_not_configured');
  const body = await jsonBody(c, schema, 65536);
  await rateLimit(c.env, `oaak-minute:${c.get('user').id}`, 6);
  await rateLimit(c.env, `oaak-day:${c.get('user').id}`, 20, 86400);

  let upstream;
  try {
    upstream = await fetch(OAAK_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.env.OAAK_API_KEY}` },
      body: JSON.stringify({ model: body.model, messages: body.messages, stream: body.stream, max_tokens: 4096 }),
      signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(90000)]),
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, 'OAAK could not be reached. Please try again.', 'oaak_unavailable');
  }
  if (!upstream.ok) await upstreamFailure(upstream);

  if (body.stream) {
    if (!upstream.headers.get('content-type')?.includes('text/event-stream') || !upstream.body) {
      await upstream.body?.cancel().catch(() => {});
      throw new HttpError(502, 'OAAK did not return a response stream.', 'oaak_invalid_response');
    }
    return new Response(upstream.body.pipeThrough(oaakStreamTransform()), {
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  }

  let result;
  try { result = await upstream.json(); } catch { throw new HttpError(502, 'OAAK returned an unreadable response.', 'oaak_invalid_response'); }
  const outputText = result?.choices?.[0]?.message?.content;
  if (typeof outputText !== 'string' || !outputText.trim()) {
    throw new HttpError(502, 'OAAK did not finish this response.', 'oaak_incomplete_response');
  }
  return c.json({ success: true, outputText, model: body.model });
});
