"""Analyze character clips: speech bounds, leading/trailing silence, internal gaps."""
import subprocess, os, numpy as np

ROOT = os.path.dirname(os.path.abspath(__file__))
CHAR = os.path.join(ROOT, 'audio', 'char')
SR = 48000

def decode(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                         capture_output=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float32)

def analyze(name):
    x = decode(os.path.join(CHAR, name))
    win = int(0.02 * SR)
    env = np.sqrt(np.convolve(x * x, np.ones(win) / win, mode='same') + 1e-12)
    peak = env.max()
    thr = peak * 0.035  # ~ -29 dB of peak
    idx = np.where(env > thr)[0]
    a, b = idx[0], idx[-1]
    # find internal gaps > 0.18 s
    gaps = []
    inside = np.where(env[a:b] < thr)[0]
    if len(inside):
        groups = np.split(inside, np.where(np.diff(inside) > 1)[0] + 1)
        for g in groups:
            if len(g) / SR > 0.18:
                gaps.append((round((a + g[0]) / SR, 2), round((a + g[-1]) / SR, 2)))
    print(f'{name}: total {len(x)/SR:.2f}s | speech {a/SR:.2f}–{b/SR:.2f} (len {(b-a)/SR:.2f}s) | lead {a/SR:.2f}s tail {(len(x)-b)/SR:.2f}s | gaps {gaps}')

for n in sorted(os.listdir(CHAR)):
    if n.endswith('.mp3'):
        analyze(n)
