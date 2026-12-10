// Objectflix fullscreen voice mode. User → Groq Whisper Large v3 → OAAK → Fish Audio S3 Pro → User.
// No provider key touches the browser; only a verified session bearer is sent to Objectflix.

const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const MAX_DURATION_MS = 120_000;

const VOICE_STYLES = `
/* Objectflix voice mode: cinematic, character-driven, purposefully dense. */
.assistant-voice-mode{position:fixed;inset:0;z-index:2000;display:flex;flex-direction:column;color:#e9eef3;background:radial-gradient(120% 120% at 50% 0%,#0c1016 0%,#05070a 70%);font-family:inherit;overflow:hidden;opacity:0;transform:scale(1.035);filter:blur(10px);transition:opacity .42s ease,transform .42s ease,filter .42s ease}
.assistant-voice-mode.is-open{opacity:1;transform:scale(1);filter:blur(0)}
.assistant-voice-mode.is-closing{opacity:0;transform:scale(1.03);filter:blur(10px)}
.assistant-voice-mode::before{content:"";position:absolute;inset:-20%;z-index:-1;background:radial-gradient(40% 40% at 50% 45%,var(--voice-glow) 0%,transparent 70%);opacity:.22;animation:avmAmbient 14s ease-in-out infinite;pointer-events:none}
.assistant-voice-mode::after{content:"";position:absolute;left:0;right:0;top:0;height:1px;background:linear-gradient(90deg,transparent,var(--voice-accent),transparent);opacity:.55;pointer-events:none}
.assistant-voice-mode.voice--firey{--voice-accent:#ff7a3c;--voice-accent-2:#e5481f;--voice-glow:rgba(255,122,60,.45)}
.assistant-voice-mode.voice--leafy{--voice-accent:#46d6b0;--voice-accent-2:#2aa887;--voice-glow:rgba(70,214,176,.42)}
.assistant-voice-mode.voice--leafy{transition:opacity .55s ease,transform .55s ease,filter .55s ease}
.assistant-voice-mode.voice--leafy::before{animation-duration:22s;opacity:.16}
@keyframes avmAmbient{0%,100%{transform:translate3d(0,0,0) scale(1)}50%{transform:translate3d(2%,-2%,0) scale(1.08)}}
.avm-topbar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:18px clamp(16px,4vw,40px)}
.avm-identity{display:flex;align-items:center;gap:10px;font-weight:700;letter-spacing:.02em}
.avm-dot{width:10px;height:10px;border-radius:50%;background:var(--voice-accent);box-shadow:0 0 14px var(--voice-glow)}
.avm-state{font-size:12px;text-transform:uppercase;letter-spacing:.18em;color:var(--voice-accent);opacity:.9}
.avm-controls{display:flex;align-items:center;gap:8px}
.avm-iconbtn{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);color:#e9eef3;border-radius:999px;width:42px;height:42px;display:grid;place-items:center;cursor:pointer;font-size:18px;transition:transform .18s ease,background .18s ease}
.assistant-voice-mode.voice--leafy .avm-iconbtn{transition:transform .32s ease,background .32s ease}
.avm-iconbtn:hover{background:rgba(255,255,255,.12);transform:translateY(-1px)}
.avm-end{width:auto;padding:0 16px;font-size:13px;font-weight:600}
.avm-stage{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;padding:16px;min-height:0}
.avm-visual{position:relative;width:min(52vmin,420px);height:min(52vmin,420px);display:grid;place-items:center}
.avm-visual canvas{position:absolute;inset:0;width:100%;height:100%}
.avm-core{position:relative;width:46%;height:46%;border-radius:50%;background:radial-gradient(circle at 35% 30%,var(--voice-accent) 0%,var(--voice-accent-2) 70%);box-shadow:0 0 80px var(--voice-glow);transform:scale(1);transition:transform .22s ease}
.assistant-voice-mode.voice--firey .avm-core{animation:avmPulseFirey 1.1s ease-in-out infinite}
.assistant-voice-mode.voice--leafy .avm-core{animation:avmPulseLeafy 1.8s ease-in-out infinite;transition:transform .4s ease}
.assistant-voice-mode[data-state="idle"] .avm-core{animation-duration:3s;opacity:.85}
.assistant-voice-mode[data-state="listening"] .avm-core{transform:scale(1.08)}
.assistant-voice-mode[data-state="speaking"] .avm-core{transform:scale(1.12)}
.assistant-voice-mode[data-state="thinking"] .avm-core{animation-duration:.7s}
.assistant-voice-mode[data-speech="paused"] .avm-core,.assistant-voice-mode[data-speech="interrupted"] .avm-core{animation-play-state:paused;opacity:.8}
@keyframes avmPulseFirey{0%,100%{transform:scale(1)}50%{transform:scale(1.12)}}
@keyframes avmPulseLeafy{0%,100%{transform:scale(1)}50%{transform:scale(1.06)}}
.avm-caption{min-height:1.6em;font-size:15px;color:#aeb8c4;text-align:center;max-width:min(90vw,640px)}
.avm-error{margin:0;max-width:min(90vw,640px);padding:12px 16px;border-radius:12px;background:rgba(255,80,80,.12);border:1px solid rgba(255,80,80,.35);color:#ffb4b4;text-align:center}
.avm-retry{margin-left:8px;width:auto;padding:0 14px;font-size:13px}
.avm-transcript{width:min(92vw,760px);padding:14px clamp(16px,4vw,40px) 18px;border-top:1px solid rgba(255,255,255,.08);background:rgba(255,255,255,.02);border-radius:16px 16px 0 0;display:grid;gap:10px;max-height:30vh;overflow-y:auto}
.assistant-voice-mode.is-open .avm-transcript{animation:avmRise .5s ease both}
@keyframes avmRise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
.avm-line{display:grid;grid-template-columns:auto 1fr;gap:10px;align-items:start}
.avm-label{font-size:11px;text-transform:uppercase;letter-spacing:.12em;font-weight:700;padding:3px 8px;border-radius:999px;white-space:nowrap}
.avm-label-user{color:#cdd6e2;background:rgba(255,255,255,.07)}
.avm-label-assistant{color:var(--voice-accent);background:rgba(255,255,255,.05)}
.avm-text{font-size:15px;line-height:1.55;color:#e9eef3;white-space:pre-wrap}
.avm-actions{display:flex;align-items:center;justify-content:center;gap:14px;flex-wrap:wrap;padding:14px}
.avm-ptt{position:relative;width:72px;height:72px;border-radius:50%;border:none;cursor:pointer;background:var(--voice-accent);color:#0a0c0f;font-size:26px;display:grid;place-items:center;box-shadow:0 8px 30px var(--voice-glow);transition:transform .18s ease,box-shadow .18s ease}
.assistant-voice-mode.voice--leafy .avm-ptt{transition:transform .34s ease,box-shadow .34s ease}
.avm-ptt:hover{transform:translateY(-2px)}
.avm-ptt[aria-pressed="true"]{animation:avmRecPulse .9s ease-in-out infinite;background:#ff5a5a}
.assistant-voice-mode.voice--leafy .avm-ptt[aria-pressed="true"]{animation-duration:1.4s}
@keyframes avmRecPulse{0%,100%{box-shadow:0 0 0 0 rgba(255,90,90,.5)}50%{box-shadow:0 0 0 16px rgba(255,90,90,0)}}
.avm-audio{display:block;margin:6px auto 0;max-width:min(90vw,420px);height:36px}
.assistant-voice-mode :focus-visible{outline:2px solid var(--voice-accent);outline-offset:3px}
@media (max-width:640px){.avm-visual{width:min(70vmin,320px);height:min(70vmin,320px)}.avm-transcript{max-height:26vh}.avm-topbar{padding:12px 16px}}
@media (prefers-reduced-motion:reduce){.assistant-voice-mode,.assistant-voice-mode.is-open,.assistant-voice-mode.is-closing,.assistant-voice-mode::before,.avm-core,.avm-ptt,.avm-transcript{animation:none!important;transition:none!important;transform:none!important;filter:none!important}.assistant-voice-mode.is-closing{opacity:0}}
`;

// Pure submission/interruption guard, tested without a DOM.
export function createSubmissionGuard() {
  let busy = false; let pushed = false; let id = 0;
  return {
    begin() { if (busy) return null; busy = true; id++; return id; },
    end() { busy = false; },
    markPushed() { if (pushed) return false; pushed = true; return true; },
    resetTurn() { pushed = false; },
    invalidate() { id++; busy = false; },
    current() { return id; },
    isBusy() { return busy; },
    isCurrent(token) { return token === id; },
  };
}

function injectStyles() {
  if (document.getElementById('voiceModeStyles')) return;
  const style = document.createElement('style');
  style.id = 'voiceModeStyles';
  style.textContent = VOICE_STYLES;
  document.head.appendChild(style);
}

const STATE_LABELS = { idle: 'Idle', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', error: 'Error' };
let openingOrClosing = false;

export function openVoiceMode(ctx) {
  injectStyles();
  if (openingOrClosing || document.querySelector('.assistant-voice-mode')) return;
  if (ctx.isGuest()) { alert('Sign in with Google or Discord to use voice mode.'); return; }

  openingOrClosing = true;
  const assistant = ctx.getCurrentAssistant() === 'firey' ? 'firey' : 'leafy';
  const name = assistant === 'firey' ? 'Firey' : 'Leafy';
  const previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';

  const overlay = document.createElement('div');
  overlay.className = `assistant-voice-mode voice--${assistant}`;
  overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', `${name} voice mode`);
  overlay.dataset.state = 'idle'; overlay.dataset.speech = 'idle';
  overlay.innerHTML = `
    <div class="avm-topbar">
      <div class="avm-identity"><span class="avm-dot"></span><span class="avm-name">${name}</span></div>
      <div class="avm-state" id="avmState">Idle</div>
      <div class="avm-controls">
        <button class="avm-iconbtn" id="avmMute" type="button" aria-label="Mute microphone" aria-pressed="false">🔊</button>
        <button class="avm-iconbtn" id="avmStop" type="button" aria-label="Interrupt assistant speech">⏹</button>
        <button class="avm-iconbtn avm-end" id="avmEnd" type="button" aria-label="End voice session">End session</button>
      </div>
    </div>
    <div class="avm-stage">
      <div class="avm-visual"><canvas id="avmCanvas" aria-hidden="true"></canvas><div class="avm-core"></div></div>
      <p class="avm-caption" id="avmCaption">Tap the mic, speak, then tap again to send.</p>
      <p class="avm-error is-hidden" id="avmError" role="alert"></p>
      <audio class="avm-audio" id="avmAudio" controls preload="auto" hidden></audio>
    </div>
    <div class="avm-transcript" id="avmTranscript" aria-live="polite"></div>
    <div class="avm-actions">
      <button class="avm-ptt" id="avmPtt" type="button" aria-pressed="false" aria-label="Push to talk">🎙</button>
    </div>`;
  document.body.appendChild(overlay);

  const els = {
    state: overlay.querySelector('#avmState'), caption: overlay.querySelector('#avmCaption'),
    error: overlay.querySelector('#avmError'), transcript: overlay.querySelector('#avmTranscript'),
    audio: overlay.querySelector('#avmAudio'), ptt: overlay.querySelector('#avmPtt'),
    stop: overlay.querySelector('#avmStop'), end: overlay.querySelector('#avmEnd'),
    mute: overlay.querySelector('#avmMute'), canvas: overlay.querySelector('#avmCanvas'),
  };
  const guard = createSubmissionGuard();
  const voice = { mediaStream: null, recorder: null, chunks: [], audioBlob: null, startedAt: 0, durationMs: 0, timer: null, lastCleanText: '', lastAudioUrl: null, recording: false, muted: false, audioCtx: null, analyser: null, source: null, raf: 0, micLevel: 0, speechToken: 0, closed: false, transitioning: true };

  const apiBaseUrl = ctx.apiBaseUrl || '';
  const session = () => ctx.session?.();
  const histories = ctx.histories;

  function setState(state) { voice.state = state; overlay.dataset.state = state; els.state.textContent = STATE_LABELS[state] || state; }
  function setSpeech(s) { overlay.dataset.speech = s; }
  function showError(message, retry) {
    guard.end(); setState('error'); setSpeech('failed');
    els.error.textContent = message || 'Something went wrong.'; els.error.classList.remove('is-hidden');
    els.caption.textContent = 'Tap the mic to try again.';
    if (retry) { const btn = document.createElement('button'); btn.className = 'avm-iconbtn avm-retry'; btn.type = 'button'; btn.textContent = 'Retry'; btn.addEventListener('click', retry); els.error.appendChild(btn); }
  }
  function clearError() { els.error.textContent = ''; els.error.classList.add('is-hidden'); }
  function addTranscriptLine(kind, text) {
    const row = document.createElement('div'); row.className = 'avm-line';
    const label = document.createElement('span'); label.className = `avm-label avm-label-${kind}`; label.textContent = kind === 'user' ? 'You' : name;
    const body = document.createElement('div'); body.className = 'avm-text'; body.textContent = text;
    row.appendChild(label); row.appendChild(body); els.transcript.appendChild(row);
    els.transcript.scrollTop = els.transcript.scrollHeight; return body;
  }

  // ---- waveform
  function ensureAudioCtx() { if (voice.audioCtx) return voice.audioCtx; const Ctx = window.AudioContext || window.webkitAudioContext; if (!Ctx) return null; voice.audioCtx = new Ctx(); return voice.audioCtx; }
  function setupMicAnalyser(stream) { const ac = ensureAudioCtx(); if (!ac) return; try { voice.source = ac.createMediaStreamSource(stream); voice.analyser = ac.createAnalyser(); voice.analyser.fftSize = 256; voice.source.connect(voice.analyser); } catch {} }
  function setupPlaybackAnalyser() { const ac = ensureAudioCtx(); if (!ac) return; try { const src = ac.createMediaElementSource(els.audio); voice.analyser = ac.createAnalyser(); voice.analyser.fftSize = 256; src.connect(voice.analyser); voice.analyser.connect(ac.destination); } catch {} }
  function startVisual() { cancelAnimationFrame(voice.raf); draw(); }
  function stopVisual() { cancelAnimationFrame(voice.raf); }
  function draw() {
    const canvas = els.canvas; if (!canvas || voice.closed) return;
    const dpr = window.devicePixelRatio || 1, rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr; canvas.height = rect.height * dpr;
    const c = canvas.getContext('2d'); if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = rect.width, h = rect.height, cx = w / 2, cy = h / 2;
    c.clearRect(0, 0, w, h);
    let amp = 0;
    if (voice.analyser) { const data = new Uint8Array(voice.analyser.frequencyBinCount); voice.analyser.getByteTimeDomainData(data); let sum = 0; for (let i = 0; i < data.length; i++) sum += Math.abs(data[i] - 128); amp = sum / data.length / 128; }
    voice.micLevel += (amp - voice.micLevel) * 0.2;
    const accent = getComputedStyle(overlay).getPropertyValue('--voice-accent').trim() || '#46d6b0';
    const t = performance.now() / 1000, active = voice.state === 'listening' || voice.state === 'speaking' || voice.state === 'thinking';
    const energy = active ? 1 : 0.35, speed = assistant === 'firey' ? 6 : 2.4, bars = 64, radius = Math.min(w, h) * 0.30;
    c.lineWidth = 2;
    for (let i = 0; i < bars; i++) {
      const ang = (i / bars) * Math.PI * 2, wave = Math.sin(ang * 3 + t * speed) * 0.5 + 0.5;
      const lift = (wave * 10 + voice.micLevel * 26 + (active ? 4 : 0)) * energy;
      c.strokeStyle = accent; c.globalAlpha = 0.35 + wave * 0.5;
      c.beginPath(); c.moveTo(cx + Math.cos(ang) * radius, cy + Math.sin(ang) * radius); c.lineTo(cx + Math.cos(ang) * (radius + lift), cy + Math.sin(ang) * (radius + lift)); c.stroke();
    }
    c.globalAlpha = 1; voice.raf = requestAnimationFrame(draw);
  }

  // ---- recording
  async function startRecording() {
    if (guard.isBusy() || voice.transitioning || voice.closed) return;
    stopSpeaking(); clearError(); guard.resetTurn();
    if (!navigator.mediaDevices?.getUserMedia) { showError('Microphone access is not available in this browser.'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voice.mediaStream = stream; voice.chunks = [];
      if (!voice.muted) setupMicAnalyser(stream);
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      voice.recorder = recorder;
      recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) voice.chunks.push(e.data); };
      recorder.onstop = () => { const blob = new Blob(voice.chunks, { type: recorder.mimeType || 'audio/webm' }); voice.audioBlob = blob; onRecordingStop(blob); };
      voice.startedAt = performance.now(); voice.recording = true;
      recorder.start(); setState('listening'); setSpeech('idle'); els.ptt.setAttribute('aria-pressed', 'true'); els.caption.textContent = 'Listening… tap again to send.';
      voice.timer = setInterval(() => { if (performance.now() - voice.startedAt > MAX_DURATION_MS) stopRecording(); }, 250);
    } catch (err) {
      showError(err?.name === 'NotAllowedError' || err?.name === 'SecurityError' ? 'Microphone access was denied. Enable it and try again.' : 'Microphone is unavailable. Check your device and permissions.');
    }
  }
  function stopRecording() {
    if (!voice.recording) return;
    voice.recording = false; clearInterval(voice.timer); voice.durationMs = performance.now() - voice.startedAt;
    els.ptt.setAttribute('aria-pressed', 'false');
    try { voice.recorder?.stop(); } catch {}
    voice.mediaStream?.getTracks().forEach((t) => t.stop()); voice.mediaStream = null;
    if (voice.source) { try { voice.source.disconnect(); } catch {} voice.source = null; }
  }
  function onRecordingStop(blob) {
    if (blob.size === 0) { showError('No audio was recorded.'); return; }
    if (blob.size > MAX_AUDIO_BYTES) { showError('Recording is too large.'); return; }
    sendVoiceTurn(blob, voice.durationMs);
  }

  // ---- transcribe → OAAK → Fish (text shown immediately, speech auto-started on first audio)
  async function sendVoiceTurn(blob, durationMs) {
    if (guard.isBusy() || voice.closed) return;
    const mySession = guard.begin(); if (mySession === null) return;
    stopSpeaking(); setState('thinking'); setSpeech('idle'); els.caption.textContent = 'Transcribing…';
    const auth = session(); if (!auth?.accessToken) { showError('Sign in to use voice mode.'); return; }
    let transcription;
    try {
      const fd = new FormData(); fd.set('file', blob, 'recording.webm'); fd.set('durationMs', String(Math.round(durationMs || 0)));
      const res = await fetch(`${apiBaseUrl}/api/ai/voice/transcribe`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}` }, body: fd });
      if (!guard.isCurrent(mySession)) return;
      if (!res.ok) { showError(await safeMsg(res, 'Transcription failed.'), () => sendVoiceTurn(blob, durationMs)); return; }
      transcription = ((await res.json()).text || '').trim();
    } catch { if (guard.isCurrent(mySession)) showError('Transcription failed. Try again.', () => sendVoiceTurn(blob, durationMs)); return; }
    // Never send empty speech downstream.
    if (!transcription) { if (guard.isCurrent(mySession)) showError('No speech was detected. Try again.'); return; }
    if (!guard.isCurrent(mySession)) return;

    addTranscriptLine('user', transcription); els.caption.textContent = 'Thinking…';
    const assistantLine = addTranscriptLine('assistant', ''); let streamed = '';
    let clean;
    try {
      // requestAI keeps SYSTEM_PROMPTS, contextStr, history, selected OAAK model; provider forced to OAAK.
      const reply = await ctx.requestAI(assistant, transcription, ctx.getAppContext(), (partial) => { streamed = partial; assistantLine.textContent = ctx.stripActionTags(partial).replace(/\[ACTION:[\s\S]*$/, ''); }, { providerOverride: 'oaak' });
      if (!guard.isCurrent(mySession)) return;
      clean = ctx.stripActionTags(reply || streamed); assistantLine.textContent = clean; // text visible before TTS
    } catch (err) {
      if (guard.isCurrent(mySession)) showError(err?.userMessage || err?.message || 'The assistant could not respond.', () => sendVoiceTurn(blob, durationMs));
      return;
    }
    // One user + one assistant message; no duplicate on retry/playback.
    if (!guard.isCurrent(mySession)) return;
    if (clean && guard.markPushed()) {
      histories[assistant].push({ role: 'user', content: transcription });
      histories[assistant].push({ role: 'assistant', content: clean });
      ctx.saveState(); ctx.renderMessages();
    }
    guard.end(); voice.lastCleanText = clean;
    await speak(clean, assistant, mySession);
  }

  async function speak(text, voiceAssistant, mySession) {
    const auth = session(); if (!auth?.accessToken || !text) { setState('idle'); return; }
    const token = ++voice.speechToken; // prevents duplicate playback from repeated events
    setState('speaking'); setSpeech('idle'); els.caption.textContent = 'Speaking…';
    try {
      const res = await fetch(`${apiBaseUrl}/api/ai/voice/speak`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text, assistant: voiceAssistant }) });
      if (!guard.isCurrent(mySession) || token !== voice.speechToken) return;
      if (!res.ok) { const msg = await safeMsg(res, 'Speech synthesis failed.'); els.caption.textContent = `Text is available; speech failed: ${msg}`; setSpeech('failed'); setState('error'); return; }
      await playAudioResponse(res, token, mySession);
    } catch { els.caption.textContent = 'Text is available; speech synthesis failed.'; setSpeech('failed'); setState('error'); }
  }

  // Streams Fish S3 Pro HTTP audio; playback begins on first chunk, no full-file wait.
  async function playAudioResponse(res, token, mySession) {
    const fallbackRes = res.clone ? res.clone() : res; // keep an untouched copy before streaming
    const mime = (res.headers.get('content-type') || 'audio/mpeg').split(';')[0].trim();
    revokeAudio(); setupPlaybackAnalyser();
    els.audio.onended = () => { if (token === voice.speechToken && voice.state === 'speaking') { setState('idle'); setSpeech('idle'); } };
    els.audio.onpause = () => { if (token === voice.speechToken && voice.state === 'speaking') setSpeech('paused'); };
    els.audio.onplay = () => { if (token === voice.speechToken) setSpeech('idle'); };
    const beginPlayback = async () => { if (token !== voice.speechToken || !guard.isCurrent(mySession)) return; els.audio.hidden = false; try { await els.audio.play(); } catch { els.caption.textContent = 'Press play to hear the response.'; setSpeech('paused'); } };

    if (window.MediaSource && MediaSource.isTypeSupported(mime) && res.body) {
      const ms = new MediaSource(); voice.lastAudioUrl = URL.createObjectURL(ms); els.audio.src = voice.lastAudioUrl;
      await new Promise((resolve, reject) => {
        ms.addEventListener('sourceopen', async () => {
          try {
            const sb = ms.addSourceBuffer(mime), reader = res.body.getReader(); let first = true;
            while (true) {
              const { done, value } = await reader.read();
              if (done) { if (ms.readyState === 'open') ms.endOfStream(); resolve(); return; }
              if (first) { first = false; beginPlayback(); }
              await new Promise((ok) => { sb.addEventListener('updateend', ok, { once: true }); sb.appendBuffer(value); });
            }
          } catch (e) { reject(e); }
        }, { once: true });
      }).catch(() => fallbackBlob(fallbackRes, token, mySession, beginPlayback));
      return;
    }
    await fallbackBlob(fallbackRes, token, mySession, beginPlayback);
  }
  async function fallbackBlob(res, token, mySession, beginPlayback) {
    const blob = await res.blob(); if (!guard.isCurrent(mySession) || token !== voice.speechToken) return;
    voice.lastAudioUrl = URL.createObjectURL(blob); els.audio.src = voice.lastAudioUrl; await beginPlayback();
  }

  function stopSpeaking() {
    voice.speechToken++;
    try { els.audio.pause(); } catch {}
    els.audio.removeAttribute('src'); try { els.audio.load(); } catch {} els.audio.hidden = true; revokeAudio();
    if (voice.state === 'speaking') { setState('idle'); setSpeech('interrupted'); }
  }
  function revokeAudio() { if (voice.lastAudioUrl) { URL.revokeObjectURL(voice.lastAudioUrl); voice.lastAudioUrl = null; } }
  async function safeMsg(res, fallback) { try { return (await res.json())?.error || fallback; } catch { return fallback; } }
  function retrySpeak() { if (voice.lastCleanText) speak(voice.lastCleanText, assistant, guard.current()); }

  function close() {
    if (voice.closed || voice.transitioning) return;
    voice.transitioning = true; guard.invalidate(); stopSpeaking();
    clearInterval(voice.timer);
    if (voice.recorder && voice.recording) { try { voice.recorder.stop(); } catch {} }
    voice.mediaStream?.getTracks().forEach((t) => t.stop()); voice.mediaStream = null;
    if (voice.source) { try { voice.source.disconnect(); } catch {} voice.source = null; }
    stopVisual(); if (voice.audioCtx) { try { voice.audioCtx.close(); } catch {} voice.audioCtx = null; }
    overlay.classList.remove('is-open'); overlay.classList.add('is-closing');
    const finish = () => {
      overlay.remove(); document.body.style.overflow = previousOverflow;
      voice.closed = true; voice.transitioning = false; openingOrClosing = false;
    };
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) finish(); else setTimeout(finish, 480);
  }

  // ---- events
  els.ptt.addEventListener('click', () => { if (voice.recording) stopRecording(); else startRecording(); });
  els.stop.addEventListener('click', stopSpeaking);
  els.end.addEventListener('click', close);
  els.mute.addEventListener('click', () => { voice.muted = !voice.muted; els.mute.setAttribute('aria-pressed', String(voice.muted)); els.mute.textContent = voice.muted ? '🔇' : '🔊'; if (voice.muted) voice.mediaStream?.getAudioTracks().forEach((t) => { t.enabled = false; }); else voice.mediaStream?.getAudioTracks().forEach((t) => { t.enabled = true; }); });
  overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  els.audio.addEventListener('error', () => { if (tokenIsCurrent()) { setSpeech('failed'); els.caption.textContent = 'Playback failed. Use the manual controls to retry.'; } });
  function tokenIsCurrent() { return true; }

  startVisual();
  setTimeout(() => { if (!voice.closed) { overlay.classList.add('is-open'); voice.transitioning = false; openingOrClosing = false; } }, 20);
  void retrySpeak;
}
