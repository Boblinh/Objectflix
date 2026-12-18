// Objectflix: server-side voice pipeline. Groq Whisper + Fish Audio keys stay in Worker secrets.
import { Hono } from 'hono';
import { z } from 'zod';
import { HttpError, apiError, assertOrigin, jsonBody, rateLimit } from './membership/http.js';
import { requireIdentity } from './membership/identity.js';
import { applyFishEmotions } from '../../src/fish-emotions.js';

const GROQ_TRANSCRIPTION_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const GROQ_WHISPER_MODEL = 'whisper-large-v3';
const FISH_TTS_URL = 'https://api.fish.audio/v1/tts';
const FISH_MODEL = 's3-pro';

// Reasonable limits for a single push-to-talk turn.
const MAX_AUDIO_BYTES = 15 * 1024 * 1024; // 15 MiB
const MAX_DURATION_MS = 120_000; // 120 seconds
const MAX_TTS_CHARS = 8000;
const AUDIO_TYPES = new Set(['audio/webm', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp4', 'audio/mp4a-latm', 'audio/aac', 'audio/flac', 'application/octet-stream']);

const speakSchema = z.object({
  text: z.string().min(1).max(MAX_TTS_CHARS),
  // The client picks the assistant, never a raw voice reference id; ids come from Worker secrets.
  assistant: z.enum(['firey', 'leafy', 'book', 'four', 'x', 'two', 'one']).default('leafy'),
}).strict();

// Maps which Fish Audio reference id secret applies to each assistant. Never returned to the browser.
function fishVoiceId(env, assistant) {
  const ids = {
    firey: env.FISH_VOICE_ID_FIREY,
    book: env.FISH_VOICE_ID_BOOK,
    four: env.FISH_VOICE_ID_FOUR,
    x: env.FISH_VOICE_ID_X,
    two: env.FISH_VOICE_ID_TWO,
    one: env.FISH_VOICE_ID_ONE,
  };
  return ids[assistant] ?? env.FISH_VOICE_ID_LEAFY;
}

export const voiceAI = new Hono();
voiceAI.onError(apiError);
voiceAI.use('*', requireIdentity);

// Groq Whisper Large v3 transcription. Multipart audio in; { text } out. No key is returned.
voiceAI.post('/transcribe', async (c) => {
  assertOrigin(c);
  if (!c.env.GROQ_API_KEY) throw new HttpError(503, 'Voice transcription is not configured yet.', 'provider_not_configured');
  await rateLimit(c.env, `voice-transcribe-minute:${c.get('user').id}`, 10);
  await rateLimit(c.env, `voice-transcribe-day:${c.get('user').id}`, 200, 86400);

  if (Number(c.req.header('content-length')) > MAX_AUDIO_BYTES) throw new HttpError(413, 'Audio is too large.', 'audio_too_large');

  let form;
  try { form = await c.req.parseBody(); }
  catch { throw new HttpError(400, 'Upload a valid audio file.', 'invalid_audio'); }

  const file = form.file;
  if (!file || typeof file === 'string') throw new HttpError(400, 'An audio file is required.', 'audio_required');
  const audio = file instanceof File ? file : null;
  if (!audio) throw new HttpError(400, 'An audio file is required.', 'audio_required');
  if (audio.size === 0) throw new HttpError(400, 'Audio is empty.', 'audio_empty');
  if (audio.size > MAX_AUDIO_BYTES) throw new HttpError(413, 'Audio is too large.', 'audio_too_large');

  const declaredType = (audio.type || '').split(';')[0].toLowerCase();
  if (declaredType && !AUDIO_TYPES.has(declaredType)) throw new HttpError(415, 'Unsupported audio type.', 'audio_type_unsupported');

  // Optional client-reported duration; size is always enforced server-side.
  const durationMs = Number(form.durationMs);
  if (form.durationMs !== undefined && (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > MAX_DURATION_MS)) {
    throw new HttpError(413, 'Recording is too long.', 'audio_too_long');
  }

  const groqForm = new FormData();
  groqForm.set('file', audio, audio.name || 'recording.webm');
  groqForm.set('model', GROQ_WHISPER_MODEL);
  if (typeof form.language === 'string' && form.language.length <= 8) groqForm.set('language', form.language);
  groqForm.set('response_format', 'json');

  let upstream;
  try {
    upstream = await fetch(GROQ_TRANSCRIPTION_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${c.env.GROQ_API_KEY}` },
      body: groqForm,
      signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(60000)]),
    });
  } catch {
    throw new HttpError(502, 'Transcription service could not be reached.', 'transcription_unavailable');
  }
  if (!upstream.ok) {
    await upstream.body?.cancel().catch(() => {});
    // Never return provider diagnostics; a failed transcription is not passed to OAAK.
    throw new HttpError(upstream.status === 429 ? 429 : 502, 'Transcription failed. Try again.', upstream.status === 429 ? 'transcription_rate_limited' : 'transcription_failed');
  }

  let result;
  try { result = await upstream.json(); } catch { throw new HttpError(502, 'Transcription failed.', 'transcription_failed'); }
  const text = typeof result?.text === 'string' ? result.text.trim() : '';
  if (!text) throw new HttpError(422, 'No speech was detected.', 'transcription_empty');
  return c.json({ success: true, text, model: GROQ_WHISPER_MODEL });
});

// Fish Audio S3 Pro TTS. { text, assistant } in; audio out. TTS failure never hides the text.
voiceAI.post('/speak', async (c) => {
  assertOrigin(c);
  if (!c.env.FISH_API_KEY) throw new HttpError(503, 'Speech synthesis is not configured yet.', 'provider_not_configured');
  await rateLimit(c.env, `voice-speak-minute:${c.get('user').id}`, 10);
  await rateLimit(c.env, `voice-speak-day:${c.get('user').id}`, 200, 86400);

  const body = await jsonBody(c, speakSchema, 32768);
  const referenceId = fishVoiceId(c.env, body.assistant);
  if (!referenceId) throw new HttpError(503, 'No Fish Audio voice is configured for this assistant.', 'voice_not_configured');

  // Voice-only: keep supported model cues, strip invented ones, add character defaults where missing.
  const speechText = applyFishEmotions(body.text, body.assistant);
  let upstream;
  try {
    upstream = await fetch(FISH_TTS_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${c.env.FISH_API_KEY}`, 'Content-Type': 'application/json', model: FISH_MODEL },
      body: JSON.stringify({ text: speechText, reference_id: referenceId, model: FISH_MODEL, format: 'mp3' }),
      signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(60000)]),
    });
  } catch {
    throw new HttpError(502, 'Speech synthesis could not be reached.', 'tts_unavailable');
  }
  if (!upstream.ok || !upstream.body) {
    await upstream.body?.cancel().catch(() => {});
    throw new HttpError(upstream.status === 429 ? 429 : 502, 'Speech synthesis failed.', upstream.status === 429 ? 'tts_rate_limited' : 'tts_failed');
  }

  // Stream audio through; playback can start on first chunk. No WebSocket Realtime TTS.
  return new Response(upstream.body, { headers: { 'Content-Type': upstream.headers.get('content-type') || 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
});
