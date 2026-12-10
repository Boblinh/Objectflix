import test from 'node:test';
import assert from 'node:assert/strict';
import { tryOAAK } from '../../src/oaak-client.js';

const apiMessages = [{ role: 'system', content: 'You are an Objectflix assistant.' }, { role: 'user', content: 'Hello' }];

function responsesStream(events) {
  const bytes = new TextEncoder().encode(events.join(''));
  return new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } });
}

test('frontend OAAK client communicates with the backend route and streams text', async (t) => {
  let received;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    received = { url, init, body: JSON.parse(init.body) };
    const stream = responsesStream([
      'data: {"type":"response.output_text.delta","delta":"Hello, "}\n\n',
      'data: {"type":"response.output_text.delta","delta":"Leafy"}\n\n',
      'data: {"type":"response.completed","response":{"status":"completed","output_text":"Hello, Leafy"}}\n\n',
    ]);
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const updates = [];
  const text = await tryOAAK({
    apiBaseUrl: 'https://api.example',
    accessToken: 'session-token',
    provider: { endpoint: '/api/ai/oaak/chat' },
    apiMessages,
    onText: (partial) => updates.push(partial),
    model: 'gpt-6-luna:free',
  });
  assert.equal(text, 'Hello, Leafy');
  assert.deepEqual(updates, ['Hello, ', 'Hello, Leafy']);
  assert.equal(received.url, 'https://api.example/api/ai/oaak/chat');
  assert.equal(received.init.method, 'POST');
  assert.equal(received.init.headers.Authorization, 'Bearer session-token');
  assert.equal(received.init.headers['Content-Type'], 'application/json');
  assert.equal(received.body.model, 'gpt-6-luna:free');
  assert.equal(received.body.stream, true);
  assert.deepEqual(received.body.messages, apiMessages);
  // No provider key is ever sent from the browser.
  assert.ok(!JSON.stringify(received.body).includes('OAAK_API_KEY'));
  assert.ok(!JSON.stringify(received.init.headers).includes('oaak_'));
});

test('frontend OAAK client requires auth and surfaces backend errors without switching model', async (t) => {
  await assert.rejects(
    tryOAAK({ apiBaseUrl: 'https://api.example', accessToken: '', apiMessages, model: 'gpt-6-luna:free' }),
    (error) => error.userMessage === 'Sign in to use OAAK models.',
  );
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'That model is not available to this account right now. Choose another model or try again later.', code: 'oaak_model_not_available' }, { status: 503 }));
  await assert.rejects(
    tryOAAK({ apiBaseUrl: 'https://api.example', accessToken: 'session-token', apiMessages, model: 'gemini-4-neon:free' }),
    (error) => error.code === 'oaak_model_not_available' && /not available/i.test(error.userMessage),
  );
});
