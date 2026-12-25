#!/usr/bin/env python3
"""Objectflix trailer — audio build.

Creates:
    audio/music.wav          original 120 BPM cinematic score (numpy synthesis, fully original)
    audio/sfx.wav            impacts / risers / whooshes / UI ticks, timed to every cut
    audio/narr/*.mp3|wav     trailer VO lines (edge-tts en-US-AndrewNeural)
    audio/narr_track.wav     VO placed on the 60s timeline
    audio/char_track.wav     recorded Fish-Audio assistant lines trimmed + placed on the timeline

Timeline (seconds, final 60s cut):
    S1 0–4.5   S2 4.5–8.5   S3 8.5–16   S4 16–21.5   S5 21.5–27   S6 27–32.5
    S7 32.5–47.5 (assistants)   S8 47.5–53   S9 53–57   S10 57–60
"""
import asyncio, math, os, subprocess, sys, wave
import numpy as np

ROOT = os.path.dirname(os.path.abspath(__file__))
AUDIO = os.path.join(ROOT, 'audio')
NARR_DIR = os.path.join(AUDIO, 'narr')
CHAR_DIR = os.path.join(AUDIO, 'char')
SR = 48000
DUR = 60.0
N = int(DUR * SR)
rng = np.random.default_rng(7)

os.makedirs(NARR_DIR, exist_ok=True)

# ----------------------------------------------------------------------------- io
def decode(path, channels=1):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', str(channels), '-ar', str(SR), '-f', 'f32le', '-'],
                         capture_output=True).stdout
    x = np.frombuffer(raw, np.float32).astype(np.float32)
    return x.reshape(-1, channels) if channels > 1 else x

def save_wav(path, x, sr=SR):
    x = np.clip(x, -1.0, 1.0)
    d = (x * 32767).astype('<i2')
    ch = 2 if x.ndim == 2 else 1
    tmp = path + '.tmp.wav'
    w = wave.open(tmp, 'wb'); w.setnchannels(ch); w.setsampwidth(2); w.setframerate(sr)
    w.writeframes(d.tobytes()); w.close()
    os.replace(tmp, path)

def trim_bounds(x, rel=0.035, pad=0.03):
    win = int(0.02 * SR)
    env = np.sqrt(np.convolve(x * x, np.ones(win) / win, mode='same') + 1e-12)
    idx = np.where(env > env.max() * rel)[0]
    a = max(0, idx[0] - int(pad * SR))
    b = min(len(x), idx[-1] + int(pad * SR))
    return a, b

def fade_edges(x, ms=8):
    n = int(SR * ms / 1000)
    if len(x) > 2 * n:
        x[:n] *= np.linspace(0, 1, n)
        x[-n:] *= np.linspace(1, 0, n)
    return x

def add_stereo(buf, t, sig, gain=1.0, pan=0.0):
    """Place a mono or stereo signal at time t (seconds) in a stereo buffer."""
    i = int(round(t * SR))
    if i >= len(buf) or i < 0:
        return
    if sig.ndim == 1:
        th = (pan + 1) * math.pi / 4
        seg = np.stack([sig * math.cos(th) * gain, sig * math.sin(th) * gain], axis=1)
    else:
        seg = sig * gain
    n = min(len(seg), len(buf) - i)
    if n > 0:
        buf[i:i + n] += seg[:n].astype(np.float32)

# ----------------------------------------------------------------------------- synthesis helpers
def fft_filter(x, fn):
    X = np.fft.rfft(x, axis=0)
    f = np.fft.rfftfreq(x.shape[0], 1.0 / SR)
    if X.ndim == 2:
        X *= fn(f)[:, None]
    else:
        X *= fn(f)
    return np.fft.irfft(X, n=x.shape[0], axis=0).astype(np.float32)

def lp(cut, order=4):
    return lambda f: 1.0 / (1.0 + (f / cut) ** order)

def hp(cut, order=4):
    return lambda f: 1.0 - 1.0 / (1.0 + (f / cut) ** order)

def bp(lo, hi):
    return lambda f: (1.0 / (1.0 + (lo / np.maximum(f, 1e-3)) ** 4)) * (1.0 / (1.0 + (f / hi) ** 4))

def sawish(freq, dur, harmonics=6, detune=0.0):
    t = np.arange(int(dur * SR)) / SR
    y = np.zeros_like(t)
    for h in range(1, harmonics + 1):
        y += np.sin(2 * np.pi * freq * h * (1 + detune) * t + rng.uniform(0, 2 * np.pi)) / h
    return y.astype(np.float32)

def pad_chord(notes, dur, attack=0.6, release=0.8, gain=0.1, cutoff=1200):
    n = int(dur * SR)
    out = np.zeros((n, 2), np.float32)
    for f in notes:
        out[:, 0] += sawish(f, dur, 6, -0.004)
        out[:, 1] += sawish(f, dur, 6, +0.004)
    env = np.ones(n, np.float32)
    a = min(int(attack * SR), n); r = min(int(release * SR), n)
    env[:a] = np.linspace(0, 1, a) ** 1.5
    env[n - r:] = np.linspace(1, 0, r) ** 1.2
    out *= env[:, None]
    out = fft_filter(out, lp(cutoff))
    return (out * gain / max(1, len(notes))).astype(np.float32)

def bass_note(f, dur=0.24, gain=0.2):
    t = np.arange(int(dur * SR)) / SR
    y = np.sin(2 * np.pi * f * t) + 0.35 * np.sin(2 * np.pi * 2 * f * t) + 0.12 * np.sin(2 * np.pi * 3 * f * t)
    env = np.minimum(1, t / 0.008) * np.exp(-t / (dur * 0.95))
    return (np.tanh(y * env * 1.2) * gain).astype(np.float32)

def kick(gain=0.8, dur=0.32):
    t = np.arange(int(dur * SR)) / SR
    f = 42 + 95 * np.exp(-t * 38)
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.sin(ph) * np.exp(-t * 9)
    click = rng.standard_normal(len(t)) * np.exp(-t * 300) * 0.12
    return ((y + click) * gain).astype(np.float32)

def hat(gain=0.1, dur=0.06):
    t = np.arange(int(dur * SR)) / SR
    y = fft_filter(rng.standard_normal(len(t)).astype(np.float32), hp(7000))
    return (y * np.exp(-t * 75) * gain).astype(np.float32)

def clap(gain=0.22, dur=0.24):
    t = np.arange(int(dur * SR)) / SR
    y = fft_filter(rng.standard_normal(len(t)).astype(np.float32), bp(900, 4200))
    e = np.zeros_like(t)
    for dly in (0.0, 0.012, 0.024):
        idx = int(dly * SR)
        e[idx:] += np.exp(-(t[:len(t) - idx]) * 75) * 0.5
    e += np.exp(-t * 16) * 0.28
    return (y * e * gain).astype(np.float32)

def pluck(f, dur=0.30, gain=0.10):
    t = np.arange(int(dur * SR)) / SR
    y = np.sin(2 * np.pi * f * t) + 0.4 * np.sin(2 * np.pi * 2 * f * t) * np.exp(-t * 8) + 0.18 * np.sin(2 * np.pi * 3 * f * t) * np.exp(-t * 12)
    return (y * np.exp(-t * 9) * gain).astype(np.float32)

def impact(gain=1.0, dur=1.7):
    t = np.arange(int(dur * SR)) / SR
    f = 32 + 62 * np.exp(-t * 13)
    sub = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 3.0)
    crash = fft_filter(rng.standard_normal(len(t)).astype(np.float32), bp(1200, 7500)) * np.exp(-t * 4.2) * 0.5
    return ((sub + crash) * gain).astype(np.float32)

def riser(dur=1.6, gain=0.3):
    t = np.arange(int(dur * SR)) / SR
    n = rng.standard_normal(len(t)).astype(np.float32)
    hi = fft_filter(n, bp(1500, 9000)); lo = fft_filter(n, bp(300, 2500))
    k = (t / dur) ** 2
    sweep = np.sin(2 * np.pi * np.cumsum(180 * (1 + 6 * (t / dur) ** 2)) / SR) * 0.22
    y = (lo * (1 - k) + hi * k + sweep) * k
    fade = np.minimum(1, (len(t) - np.arange(len(t))) / (0.03 * SR))
    return (y * fade * gain).astype(np.float32)

def whoosh(dur=0.34, gain=0.12):
    t = np.arange(int(dur * SR)) / SR
    n = fft_filter(rng.standard_normal(len(t)).astype(np.float32), bp(700, 5000))
    e = np.sin(np.pi * t / dur) ** 2
    return (n * e * gain).astype(np.float32)

# ----------------------------------------------------------------------------- music
NOTE = {k: 440.0 * 2 ** ((i - 9) / 12) for i, k in enumerate(['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'])}
def hz(name, octave):
    return NOTE[name] * 2 ** (octave - 4)

def compose_music():
    buf = np.zeros((N, 2), np.float32)
    A1, C2, D2, E2, F2, G2, A2 = hz('A', 1), hz('C', 2), hz('D', 2), hz('E', 2), hz('F', 2), hz('G', 2), hz('A', 2)
    F1, G1 = hz('F', 1), hz('G', 1)

    # ---- A (0–4.5): dark ambient drone, scattered
    add_stereo(buf, 0.0, pad_chord([A1, A2, E3 := hz('E', 3), A3 := hz('A', 3), C4 := hz('C', 4), E4 := hz('E', 4)], 4.6, attack=1.7, release=1.3, gain=0.55, cutoff=750), 1.0)
    add_stereo(buf, 0.4, bass_note(A1, 3.8, 0.14), 1.0)
    for tt, f in ((2.1, hz('A', 4)), (3.0, hz('E', 5)), (3.7, hz('C', 5))):
        add_stereo(buf, tt, pluck(f, 0.5, 0.045), 1.0, pan=rng.uniform(-0.4, 0.4))

    # ---- B (4.5–8.5): clubhouse warmth, build
    add_stereo(buf, 4.4, pad_chord([F2, hz('C', 3), hz('F', 3), hz('A', 3), C4, hz('E', 4)], 4.3, attack=0.8, release=1.1, gain=0.55, cutoff=1100), 1.0)
    add_stereo(buf, 4.5, bass_note(F1, 2.0, 0.12), 1.0)
    add_stereo(buf, 6.5, bass_note(F1, 1.8, 0.14), 1.0)
    for k, f in enumerate([hz('F', 4), hz('A', 4), C5 := hz('C', 5), hz('E', 5), hz('F', 5), hz('E', 5), C5, hz('A', 4)]):
        add_stereo(buf, 6.0 + k * 0.25, pluck(f, 0.3, 0.05), 1.0, pan=0.35 * math.sin(k * 1.7))
    for k in range(4):
        add_stereo(buf, 6.0 + k * 0.5, kick(0.28), 1.0)

    # ---- C (8.5–16): reveal — impact, then driving light groove
    add_stereo(buf, 8.5, pad_chord([A2, E2 * 2, hz('A', 3), C4, E4, hz('A', 4)], 3.9, attack=0.08, release=0.9, gain=0.6, cutoff=1500), 1.0)
    add_stereo(buf, 12.4, pad_chord([F2, hz('C', 3), hz('F', 3), hz('A', 3), C4, hz('F', 4)], 3.8, attack=0.25, release=0.9, gain=0.58, cutoff=1700), 1.0)
    for i in range(int((16 - 8.5) / 0.5)):
        tt = 8.5 + i * 0.5
        add_stereo(buf, tt, kick(0.46), 1.0)
    for i in range(int((16 - 8.5) / 0.25)):
        tt = 8.5 + i * 0.25
        root = A1 if tt < 12.4 else F1
        add_stereo(buf, tt, bass_note(root, 0.22, 0.14), 1.0)
    for i in range(int((16 - 9.25) / 0.5)):
        add_stereo(buf, 9.25 + i * 0.5, hat(0.045), 1.0, pan=0.3)
    arp_notes = [hz('A', 5), hz('E', 5), C5, hz('E', 5), hz('A', 5), C5, hz('E', 5), hz('A', 4)]
    for i in range(int((16 - 9.5) / 0.125)):
        f = arp_notes[i % len(arp_notes)] * (1.0 if (9.5 + i * 0.125) < 12.4 else 1.0)
        add_stereo(buf, 9.5 + i * 0.125, pluck(f, 0.22, 0.035), 1.0, pan=0.5 * math.sin(i * 2.1))
    for i in range(10):   # snare-ish roll into 16
        tt = 14.75 + i * 0.125
        add_stereo(buf, tt, clap(0.035 + 0.012 * i, 0.12), 1.0)

    # ---- D (16–32.5) + E (32.5–47.5): main groove
    chords = [(16.0, 4.0, 'A'), (20.0, 4.0, 'F'), (24.0, 4.0, 'C'), (28.0, 4.0, 'G'),
              (32.5, 4.0, 'A'), (36.5, 4.0, 'F'), (40.5, 4.0, 'C'), (44.5, 3.0, 'G')]
    voicings = {
        'A': ([A2, hz('E', 3), hz('A', 3), C4, E4], A1),
        'F': ([F2, hz('C', 3), hz('F', 3), hz('A', 3), C4], F1),
        'C': ([hz('C', 3), hz('G', 3), C4, E4, hz('G', 4)], C2),
        'G': ([G2, hz('D', 3), hz('G', 3), hz('B', 3), hz('D', 4)], G1),
    }
    arps = {
        'A': [hz('A', 4), C5, hz('E', 5), hz('A', 5), hz('E', 5), C5],
        'F': [hz('F', 4), hz('A', 4), C5, hz('F', 5), C5, hz('A', 4)],
        'C': [hz('E', 4), hz('G', 4), C5, hz('E', 5), C5, hz('G', 4)],
        'G': [hz('D', 4), hz('G', 4), hz('B', 4), hz('D', 5), hz('B', 4), hz('G', 4)],
    }
    for t0, cdur, name in chords:
        notes, root = voicings[name]
        add_stereo(buf, t0, pad_chord(notes, cdur + 0.15, attack=0.35, release=0.4, gain=0.42, cutoff=1500), 1.0)
        t = t0
        while t < t0 + cdur - 0.01:
            add_stereo(buf, t, kick(0.68), 1.0)
            add_stereo(buf, t, bass_note(root, 0.23, 0.16), 1.0)
            add_stereo(buf, t + 0.25, bass_note(root, 0.2, 0.11), 1.0)
            if t + 0.25 < t0 + cdur:
                add_stereo(buf, t + 0.25, hat(0.07), 1.0, pan=0.25)
            if abs((t - t0) % 1.0 - 0.5) < 0.01:
                add_stereo(buf, t, clap(0.19), 1.0)
            t += 0.5
        a = arps[name]
        # silence the arp during One's line window (44.5–47.5) to let the voice breathe
        i = 0
        t = t0
        while t < t0 + cdur - 0.01:
            if not (44.5 <= t < 46.9):
                add_stereo(buf, t, pluck(a[i % len(a)], 0.2, 0.05), 1.0, pan=0.45 * math.sin(i * 1.9))
            t += 0.125; i += 1
    # lead hook over the groove (section E, 33.5–44.5)
    lead = [hz('E', 5), C5, hz('A', 4), C5, hz('E', 5), hz('A', 5), hz('E', 5), C5,
            hz('F', 5), C5, hz('A', 4), C5, hz('F', 5), hz('A', 5), hz('F', 5), C5,
            hz('E', 5), hz('G', 5), hz('C', 5), hz('G', 4), hz('E', 5), hz('G', 5), C5, hz('E', 5)]
    for i, f in enumerate(lead):
        tt = 33.25 + i * 0.25
        if tt < 44.3:
            add_stereo(buf, tt, pluck(f, 0.26, 0.075), 1.0, pan=0.2 * math.sin(i))

    # ---- F (47.5–53): tech pulse, stripped
    add_stereo(buf, 47.5, pad_chord([A1, A2, hz('E', 3), C4, E4], 2.8, attack=0.15, release=0.4, gain=0.42, cutoff=1200), 1.0)
    add_stereo(buf, 50.3, pad_chord([F2, hz('C', 3), hz('A', 3), C4], 2.8, attack=0.15, release=0.5, gain=0.42, cutoff=1300), 1.0)
    for tt in (47.5, 49.5, 51.5):
        add_stereo(buf, tt, kick(0.5), 1.0)
    blips = [hz('A', 5), hz('E', 5), hz('A', 4), hz('E', 5), C5, hz('E', 5), hz('A', 4), C5]
    t = 47.5
    i = 0
    while t < 52.9:
        add_stereo(buf, t, hat(0.055), 1.0, pan=0.35 * math.sin(i * 0.9))
        if i % 2 == 0:
            add_stereo(buf, t, bass_note(A1 if t < 50.3 else F1, 0.2, 0.13), 1.0)
        add_stereo(buf, t, pluck(blips[i % len(blips)], 0.18, 0.07), 1.0, pan=0.5 * math.sin(i * 1.3))
        t += 0.125; i += 1

    # ---- G (53–57): lockup — big warm C major swell
    add_stereo(buf, 53.0, pad_chord([C2, hz('G', 2), hz('C', 3), hz('G', 3), C4, E4, hz('G', 4), C5], 4.2, attack=0.25, release=1.1, gain=0.68, cutoff=2300), 1.0)
    add_stereo(buf, 53.0, bass_note(C2, 1.9, 0.2), 1.0)
    add_stereo(buf, 55.0, bass_note(C2, 1.8, 0.16), 1.0)
    for tt in (53.0, 55.0):
        add_stereo(buf, tt, kick(0.5), 1.0)
    chimes = [hz('C', 5), hz('E', 5), hz('G', 5), hz('C', 6), hz('G', 5), hz('E', 5), hz('G', 5), hz('C', 6)]
    for i, f in enumerate(chimes):
        add_stereo(buf, 53.25 + i * 0.25, pluck(f, 0.34, 0.075), 1.0, pan=0.5 * math.sin(i * 1.1))

    # ---- H (57–60): handoff tail
    add_stereo(buf, 57.0, pad_chord([F1, F2, hz('C', 3), hz('A', 3), C4, hz('E', 4)], 3.2, attack=0.2, release=1.5, gain=0.5, cutoff=1400), 1.0)
    add_stereo(buf, 57.3, pluck(hz('C', 5), 0.5, 0.06), 1.0, pan=-0.2)
    add_stereo(buf, 57.8, pluck(hz('E', 5), 0.5, 0.055), 1.0, pan=0.2)

    # master fades + gentle normalize
    fade_in = np.linspace(0, 1, int(0.5 * SR)) ** 1.2
    buf[:len(fade_in)] *= fade_in[:, None]
    fo = int(1.4 * SR)
    buf[-fo:] *= np.linspace(1, 0, fo)[:, None] ** 1.3
    peak = float(np.abs(buf).max())
    if peak > 0:
        buf *= 0.82 / peak
    return buf

# ----------------------------------------------------------------------------- sfx
def compose_sfx():
    buf = np.zeros((N, 2), np.float32)
    # impacts on major boundaries
    for tt, g in ((8.5, 1.0), (16.0, 0.5), (21.5, 0.32), (27.0, 0.32), (32.5, 0.55), (45.05, 0.3),
                  (47.5, 0.5), (53.0, 0.75), (57.0, 0.4)):
        add_stereo(buf, tt, impact(g), 1.0)
    # risers into reveals
    for tt, d, g in ((7.0, 1.5, 0.3), (14.4, 1.6, 0.28), (31.2, 1.3, 0.26), (51.3, 1.7, 0.28)):
        add_stereo(buf, tt, riser(d, g), 1.0)
    # whooshes on internal cuts
    for tt in (18.0, 20.0, 23.9, 25.7, 28.6, 30.1, 31.7, 41.5, 42.92, 44.2, 45.05):
        add_stereo(buf, tt - 0.17, whoosh(0.34, 0.11), 1.0, pan=0.15)
    # UI ticks: assistant tile pops + tech nodes
    for i, tt in enumerate((32.97, 33.87, 34.97, 36.17, 37.67, 39.37, 40.87)):
        add_stereo(buf, tt, pluck(1320 * (1 + 0.06 * (i % 3)), 0.09, 0.10), 1.0, pan=-0.3 + 0.1 * i)
    for i, tt in enumerate((48.0, 48.45, 48.9, 49.35)):
        add_stereo(buf, tt, pluck(990 * (1 + 0.08 * i), 0.1, 0.09), 1.0, pan=-0.25 + 0.15 * i)
    for tt in (53.55, 57.5, 58.0):
        add_stereo(buf, tt, pluck(1568, 0.12, 0.07), 1.0)
    peak = float(np.abs(buf).max())
    if peak > 0:
        buf *= 0.9 / peak
    return buf

# ----------------------------------------------------------------------------- narrator
VOICE = 'en-US-AndrewNeural'
NARR = [
    # key, text, timeline start (s)
    ('n01', 'Every fandom starts out scattered.', 0.55),
    ('n02', 'Until one place brought them home.', 4.95),
    ('n03', 'Objectflix.', 9.55),
    ('n04', 'Small objects.', 10.95),
    ('n05', 'Big stories.', 12.15),
    ('n06', 'Discover shows, seasons, and episodes across the entire object universe.', 16.45),
    ('n07', 'Press play. Styled subtitles. Every episode, right where you left off.', 21.85),
    ('n08', 'Gather the gang for Movie Night. Memberships, profiles, community reviews.', 27.3),
    ('n09', 'Cloudflare Workers. Hono. Cloudflare D1. Backblaze B2.', 48.28),
    ('n10', 'Objectflix. Made by a fan, for the whole fandom.', 53.42),
    ('n11', 'The live demonstration starts now.', 57.2),
]

async def tts_all():
    import edge_tts
    for key, text, _ in NARR:
        mp3 = os.path.join(NARR_DIR, key + '.mp3')
        if os.path.exists(mp3) and os.path.getsize(mp3) > 2000:
            continue
        for attempt in range(3):
            try:
                c = edge_tts.Communicate(text, VOICE, rate='-4%')
                await c.save(mp3)
                break
            except Exception as e:
                print('tts retry', key, e)
                await asyncio.sleep(1.5)

# assistant lines: recorded Fish-Audio clips -> global start times (speech start)
CHAR_TIMES = {
    'firey_1': 33.05, 'leafy_1': 33.95, 'book_1': 35.05, 'four_1': 36.25,
    'x_1': 37.75, 'two_1': 39.45, 'one_1': 40.95,
    'firey_2': 41.55, 'book_2': 42.95, 'one_2': 44.35,
}

def build_char_track():
    buf = np.zeros((N, 2), np.float32)
    for key, t0 in CHAR_TIMES.items():
        path = os.path.join(CHAR_DIR, key + '.mp3')
        if not os.path.exists(path):
            print('MISSING char clip:', key)
            continue
        x = decode(path)
        a, b = trim_bounds(x, rel=0.035, pad=0.035)
        seg = fade_edges(x[a:b].copy(), 6)
        seg = seg / (np.abs(seg).max() + 1e-9) * 0.72   # consistent clip level
        print(f'{key}: {len(seg)/SR:.2f}s @ {t0:.2f}s -> ends {t0+len(seg)/SR:.2f}s')
        add_stereo(buf, t0, seg, 1.0, pan=0.0)
    return buf

def build_narr_track():
    buf = np.zeros((N, 2), np.float32)
    total_end = 0
    for key, text, t0 in NARR:
        mp3 = os.path.join(NARR_DIR, key + '.mp3')
        if not os.path.exists(mp3):
            print('MISSING narr clip:', key)
            continue
        x = decode(mp3)
        a, b = trim_bounds(x, rel=0.03, pad=0.03)
        seg = fade_edges(x[a:b].copy(), 6)
        seg = seg / (np.abs(seg).max() + 1e-9) * 0.72
        print(f'{key}: {len(seg)/SR:.2f}s @ {t0:.2f}s -> ends {t0+len(seg)/SR:.2f}s')
        add_stereo(buf, t0, seg, 1.0, pan=0.0)
        total_end = max(total_end, t0 + len(seg) / SR)
    print(f'narrator track ends {total_end:.2f}s')
    return buf

if __name__ == '__main__':
    print('--- narration (edge-tts', VOICE, ') ---')
    asyncio.run(tts_all())
    narr = build_narr_track()
    char = build_char_track()
    save_wav(os.path.join(AUDIO, 'narr_track.wav'), narr)
    save_wav(os.path.join(AUDIO, 'char_track.wav'), char)
    print('--- music ---')
    music = compose_music()
    save_wav(os.path.join(AUDIO, 'music.wav'), music)
    print('--- sfx ---')
    sfx = compose_sfx()
    save_wav(os.path.join(AUDIO, 'sfx.wav'), sfx)
    print('audio build done')
