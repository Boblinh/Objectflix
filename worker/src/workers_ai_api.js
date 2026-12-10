// Objectflix: server-side Cloudflare Workers AI provider. No external API key.
import { Hono } from 'hono';
import { z } from 'zod';
import { HttpError, apiError, assertOrigin, jsonBody, rateLimit } from './membership/http.js';
import { requireIdentity } from './membership/identity.js';

// Cheapest model in the current Workers AI pricing table that still handles instruct chat.
export const DEFAULT_WORKERS_AI_MODEL = '@cf/ibm-granite/granite-4.0-h-micro';

const schema = z.object({
  messages: z.array(z.object({
    role: z.enum(['system', 'user', 'assistant']),
    content: z.string().min(1).max(30000),
  }).strict()).min(1).max(24),
  // Streaming stays a server decision; the shared browser stream parser is for OAAK/Azure.
  stream: z.literal(false).default(false),
}).strict().refine((body) =>
  body.messages.reduce((total, message) => total + message.content.length, 0) <= 60000 &&
  body.messages.some((message) => message.role === 'user')
);

// Model is configurable through the Worker var; no browser input can select it.
export function workersAIModel(env) {
  const model = env.WORKERS_AI_MODEL || DEFAULT_WORKERS_AI_MODEL;
  return typeof model === 'string' && /^@cf\/[a-z0-9._-]+\/[a-z0-9._-]+$/i.test(model) ? model : DEFAULT_WORKERS_AI_MODEL;
}

// Preserves system prompt, context string, and prior turns in one bounded prompt.
export function buildWorkersAIPrompt(messages) {
  return `${messages.map((message) => `${message.role === 'system' ? 'System' : message.role === 'user' ? 'User' : 'Assistant'}: ${message.content}`).join('\n\n')}\n\nAssistant:`;
}

export const workersAI = new Hono();
workersAI.onError(apiError);
workersAI.use('*', requireIdentity);

// Reports configuration without exposing anything sensitive.
workersAI.get('/models', (c) => c.json({
  success: true,
  configured: Boolean(c.env.AI),
  model: workersAIModel(c.env),
}));

workersAI.post('/chat', async (c) => {
  assertOrigin(c);
  if (!c.env.AI) throw new HttpError(503, 'Workers AI is not configured yet.', 'provider_not_configured');
  const body = await jsonBody(c, schema, 65536);
  await rateLimit(c.env, `workers-ai-minute:${c.get('user').id}`, 6);
  await rateLimit(c.env, `workers-ai-day:${c.get('user').id}`, 100, 86400);

  const model = workersAIModel(c.env);
  let result;
  try {
    result = await c.env.AI.run(model, { prompt: buildWorkersAIPrompt(body.messages), max_tokens: 4096 });
  } catch {
    throw new HttpError(502, 'Workers AI could not complete this request. Try again.', 'workers_ai_unavailable');
  }
  const outputText = result?.response_text || result?.response || result?.output_text || result?.result;
  if (typeof outputText !== 'string' || !outputText.trim()) {
    throw new HttpError(502, 'Workers AI did not finish this response.', 'workers_ai_incomplete_response');
  }
  return c.json({ success: true, outputText, model });
});
