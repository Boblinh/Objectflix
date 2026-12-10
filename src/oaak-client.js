// Objectflix: minimal browser client for the server-side OAAK route.
import { consumeResponsesStream } from './responses-stream.js';

// Calls the Objectflix backend, which forwards to OAAK. No provider key is used or sent here.
// Failures are surfaced to the caller with `userMessage`; nothing silently switches model.
export async function tryOAAK({ apiBaseUrl, accessToken, provider, apiMessages, onText = null, model, signal } = {}) {
  if (!accessToken) throw Object.assign(new Error('Sign in required'), { userMessage: 'Sign in to use OAAK models.' });
  const endpoint = provider?.endpoint || '/api/ai/oaak/chat';
  let response;
  try {
    response = await fetch(`${apiBaseUrl}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ model, messages: apiMessages.slice(-24), stream: true }),
      signal: signal || AbortSignal.timeout(95000),
    });
  } catch {
    throw Object.assign(new Error('OAAK unavailable'), { userMessage: 'OAAK could not be reached. Try again in a moment.' });
  }
  if (!response.ok) {
    let data = null;
    try { data = await response.json(); } catch {}
    await response.body?.cancel().catch(() => {});
    const error = new Error(data?.error || `HTTP ${response.status}`);
    error.code = data?.code;
    error.userMessage = data?.error || 'OAAK could not complete that request. Choose another model or try again.';
    throw error;
  }
  return await consumeResponsesStream(response.body, onText);
}
