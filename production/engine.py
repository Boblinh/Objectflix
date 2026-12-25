#!/usr/bin/env python3
"""Objectflix — 60s cinematic introduction trailer: 1920x1080@60 frame engine.

Renders each of the 10 storyboard scenes to an intermediate H.264 file
(scenes/sceneNN.mp4) by streaming raw RGB frames into ffmpeg.
Every scene carries a 0.5s tail/pad consumed by the xfade overlaps in assemble.py;
see assemble.py for the exact timeline.

Usage:
    python engine.py              # render all scenes
    python engine.py 3 7          # render selected scenes
    python engine.py still 3 4.5  # dump one PNG frame (scene, seconds) for QA
"""
import math, os, subprocess, sys, functools, textwrap
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = os.path.dirname(os.path.abspath(__file__))
CAP = os.path.join(ROOT, 'capture-dark')
BRAND = os.path.join(ROOT, 'capture')
ICONS = os.path.join(ROOT, 'icons')
OUT = os.path.join(ROOT, 'scenes')
REPO = os.path.abspath(os.path.join(ROOT, '..'))

W, H, FPS = 1920, 1080, 60

# Brand palette (styles.css / streaming.css / voice-mode.css)
BG = (11, 11, 15)
TEXT = (245, 245, 247)
MUTED = (157, 159, 168)
RED = (229, 9, 20)
CORAL = (239, 106, 70)
DARK_CARD = (20, 20, 24)

FONT_FILES = {
    'display': os.path.join(ROOT, 'fonts', 'Shag-Lounge.ttf'),
    'label': r'C:\Windows\Fonts\bahnschrift.ttf',
    'bold': r'C:\Windows\Fonts\segoeuib.ttf',
    'light': r'C:\Windows\Fonts\segoeuil.ttf',
    'mono': r'C:\Windows\Fonts\consola.ttf',
}

# Scene durations = storyboard slot + 0.5s tail consumed by the xfade overlaps
# in assemble.py. Act IV (scene 7) was lengthened from 10.5s to 15.5s so the
# recorded Fish-Audio character lines fit uncut; the other acts tightened.
# Slots (final timeline): 0–4.5–8.5–16–21.5–27–32.5–47.5–53–57–60
DURATIONS = {1: 5.0, 2: 4.5, 3: 8.0, 4: 6.0, 5: 6.0, 6: 6.0, 7: 15.5, 8: 6.0, 9: 4.5, 10: 3.0}
CHAPTERS = {1: 'THE FANDOM', 2: 'THE CLUBHOUSE', 3: 'THE REVEAL', 4: 'DISCOVER & BROWSE', 5: 'WATCH',
            6: 'MOVIE NIGHT & COMMUNITY', 7: 'SEVEN ASSISTANTS', 8: 'BEHIND THE PLATFORM',
            9: 'MADE BY A FAN', 10: 'LIVE DEMONSTRATION'}

# ----------------------------------------------------------------------------- math
def clamp(x, a=0.0, b=1.0):
    return a if x < a else b if x > b else x

def prog(t, start, dur):
    if dur <= 0:
        return 1.0 if t >= start else 0.0
    return clamp((t - start) / dur)

def eo(t):      # ease-out cubic
    return 1 - (1 - t) ** 3

def eio(t):     # ease-in-out cubic
    return 4 * t * t * t if t < 0.5 else 1 - ((-2 * t + 2) ** 3) / 2

def eoback(t, s=1.70158):
    t -= 1
    return t * t * ((s + 1) * t + s) + 1

def lerp(a, b, t):
    return a + (b - a) * t

# ----------------------------------------------------------------------------- fonts / text
@functools.lru_cache(maxsize=64)
def F(fname, size):
    return ImageFont.truetype(FONT_FILES[fname], size)

@functools.lru_cache(maxsize=1024)
def text_mask(txt, fname, size, tracking=0):
    f = F(fname, size)
    asc, desc = f.getmetrics()
    pad = 4
    if tracking:
        widths = [f.getlength(ch) for ch in txt]
        total = sum(widths) + tracking * max(0, len(txt) - 1)
    else:
        widths = None
        total = f.getlength(txt)
    m = Image.new('L', (int(math.ceil(total)) + pad * 2 + 2, asc + desc + pad * 2), 0)
    d = ImageDraw.Draw(m)
    if tracking:
        x = pad
        for ch, w in zip(txt, widths):
            d.text((x, pad), ch, font=f, fill=255)
            x += w + tracking
    else:
        d.text((pad, pad), txt, font=f, fill=255)
    return m

def text_w(txt, fname, size, tracking=0):
    return text_mask(txt, fname, size, tracking).size[0]

def paste(base, layer, x, y):
    """alpha_composite with clipping."""
    x = int(round(x)); y = int(round(y))
    lw, lh = layer.size
    x0 = max(0, x); y0 = max(0, y)
    x1 = min(base.width, x + lw); y1 = min(base.height, y + lh)
    if x1 <= x0 or y1 <= y0:
        return
    if (x0, y0, x1, y1) != (x, y, x + lw, y + lh):
        layer = layer.crop((x0 - x, y0 - y, x1 - x, y1 - y))
    base.alpha_composite(layer, (x0, y0))

def draw_text(base, txt, fname, size, x, y, color=TEXT, alpha=1.0, tracking=0, anchor='lt'):
    if alpha <= 0.004 or not txt:
        return 0, 0
    m = text_mask(txt, fname, size, tracking)
    w, h = m.size
    if anchor[0] == 'c':
        x -= w / 2
    elif anchor[0] == 'r':
        x -= w
    if anchor[1] == 'm':
        y -= h / 2
    elif anchor[1] == 'b':
        y -= h
    layer = Image.new('RGBA', (w, h), tuple(color) + (0,))
    if alpha >= 0.997:
        layer.putalpha(m)
    else:
        a = alpha
        layer.putalpha(m.point(lambda v: int(v * a)))
    paste(base, layer, x, y)
    return w, h

# ----------------------------------------------------------------------------- shared surfaces
@functools.lru_cache(maxsize=4)
def bg_grid():
    """Matte dark surface with the voice-mode-style dot grid + center lift."""
    yy, xx = np.mgrid[0:H, 0:W]
    base = np.zeros((H, W, 3), np.float32) + np.array(BG, np.float32)
    mask = ((xx % 26 == 0) & (yy % 26 == 0))
    base[mask] += 24
    dx = (xx - W / 2) / (W / 2)
    dy = (yy - H / 2) / (H / 2)
    r = np.sqrt(dx * dx + dy * dy)
    lift = np.clip(1 - r, 0, 1) ** 2.2
    base += lift[..., None] * np.array([9, 9, 13], np.float32)
    return Image.fromarray(np.clip(base, 0, 255).astype(np.uint8), 'RGB')

@functools.lru_cache(maxsize=1)
def vignette():
    yy, xx = np.mgrid[0:H, 0:W]
    dx = (xx - W / 2) / (W / 2)
    dy = (yy - H / 2) / (H / 2)
    r = np.sqrt(dx * dx * 0.82 + dy * dy)
    a = (np.clip((r - 0.55) / 0.75, 0, 1) ** 1.7 * 195).astype(np.uint8)
    arr = np.zeros((H, W, 4), np.uint8)
    arr[..., 3] = a
    return Image.fromarray(arr, 'RGBA')

@functools.lru_cache(maxsize=1)
def scrim_bottom():
    a = np.zeros((H, W, 4), np.uint8)
    y0 = H - 320
    ramp = np.linspace(0, 1, 320) ** 1.4 * 175
    a[y0:, :, 3] = ramp[:, None].astype(np.uint8)
    return Image.fromarray(a, 'RGBA')

@functools.lru_cache(maxsize=1)
def scrim_top():
    a = np.zeros((H, W, 4), np.uint8)
    ramp = np.linspace(1, 0, 150) ** 1.5 * 120
    a[:150, :, 3] = ramp[:, None].astype(np.uint8)
    return Image.fromarray(a, 'RGBA')

@functools.lru_cache(maxsize=1)
def hud_corners():
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    c = (255, 255, 255, 58)
    m, L = 44, 26
    for x, y, sx, sy in ((m, m, 1, 1), (W - m, m, -1, 1), (m, H - m, 1, -1), (W - m, H - m, -1, -1)):
        d.line([(x, y), (x + sx * L, y)], fill=c, width=2)
        d.line([(x, y), (x, y + sy * L)], fill=c, width=2)
    return img

@functools.lru_cache(maxsize=8)
def glow_mask(cx, cy, radius, power=2.0):
    """L mask: radial falloff (0..255)."""
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    r = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / radius
    v = np.clip(1 - r, 0, 1) ** power * 255
    return Image.fromarray(v.astype(np.uint8), 'L')

def add_glow(base, color, strength, cx=W / 2, cy=H / 2, radius=900, power=2.0):
    if strength <= 0.004:
        return
    m = glow_mask(cx, cy, radius, power)
    a = strength
    layer = Image.new('RGBA', m.size, tuple(color) + (0,))
    layer.putalpha(m.point(lambda v: int(v * a)))
    base.alpha_composite(layer)

def chapter(base, idx, alpha=1.0):
    """Consistent bottom-left chapter stamp: red square + tracked label."""
    d = ImageDraw.Draw(base)
    y = H - 66
    d.rectangle((62, y + 4, 74, y + 16), fill=tuple(RED) + (int(235 * alpha),))
    draw_text(base, f'{idx:02d} — {CHAPTERS[idx]}', 'label', 22, 90, y, MUTED, alpha * 0.95, tracking=6)

def caption(base, tag, alpha=1.0):
    if not tag or alpha <= 0.004:
        return
    d = ImageDraw.Draw(base)
    y = 64
    d.rectangle((84, y + 8, 96, y + 20), fill=tuple(RED) + (int(235 * alpha),))
    draw_text(base, tag, 'label', 30, 114, y, TEXT, alpha, tracking=9)

# ----------------------------------------------------------------------------- footage camera
@functools.lru_cache(maxsize=16)
def load_cap(name):
    return Image.open(os.path.join(CAP, name + '.png')).convert('RGB')  # 2560x1440

def cam(img, cx, cy, zoom):
    w, h = img.size
    vw = w / zoom
    vh = vw * H / W
    if vh > h:
        vh = h
        vw = vh * W / H
    hw, hh = vw / 2, vh / 2
    cxpx = clamp(cx, hw / w, 1 - hw / w) * w
    cypx = clamp(cy, hh / h, 1 - hh / h) * h
    s = vw / W
    c = cxpx - s * W / 2
    f = cypx - s * H / 2
    return img.transform((W, H), Image.AFFINE, (s, 0, c, 0, s, f), resample=Image.BICUBIC)

class Footage:
    """Sequence of camera shots over real screenshots with short dissolves."""
    def __init__(self, shots):
        self.shots = shots

    def frame(self, t, xf=0.16):
        i = 0
        for j, s in enumerate(self.shots):
            if t >= s['t0']:
                i = j
        cur = self.shots[i]
        p = clamp((t - cur['t0']) / max(1e-6, cur['t1'] - cur['t0']))
        b = cam(load_cap(cur['img']), *cur['cam'](p))
        if i > 0 and t < cur['t0'] + xf:
            prev = self.shots[i - 1]
            a = cam(load_cap(prev['img']), *prev['cam'](1.0))
            k = eo(clamp((t - cur['t0']) / xf))
            b = Image.blend(a, b, k)
        return b, cur.get('tag', ''), t - cur['t0']

def finish_footage(img, tag, dt):
    base = img.convert('RGBA')
    base.alpha_composite(scrim_bottom())
    base.alpha_composite(scrim_top())
    base.alpha_composite(vignette())
    base.alpha_composite(hud_corners())
    caption(base, tag, alpha=clamp((dt - 0.02) / 0.14) if tag else 0)
    return base

# ----------------------------------------------------------------------------- scene 1
S1_TILES = [
    # file, cx, cy, scale, rot, depth(0 back / 1 front)
    ('posters/tpot.png', 0.10, 0.30, 0.52, -7, 0),
    ('posters/bfb.png', 0.905, 0.25, 0.50, 7, 0),
    ('posters/bfdi.png', 0.13, 0.80, 0.50, 5, 0),
    ('posters/bfdie.png', 0.88, 0.82, 0.52, -6, 0),
    ('posters/bfdia.png', 0.225, 0.45, 0.80, -9, 1),
    ('logos/BFDI.png', 0.34, 0.72, 0.58, 7, 1),
    ('logos/BFB.png', 0.475, 0.22, 0.62, -5, 1),
    ('posters/bfb.png', 0.605, 0.80, 0.74, -7, 1),
    ('logos/TPOT.png', 0.725, 0.245, 0.60, 6, 1),
    ('posters/tpot.png', 0.82, 0.55, 0.82, 8, 1),
    ('logos/IDFB.webp', 0.53, 0.50, 0.48, 4, 1),
    ('logos/BFDIA.png', 0.225, 0.13, 0.44, -11, 1),
    ('logos/BFDIE.png', 0.77, 0.86, 0.42, 5, 1),
]

def cover_crop(src, w, h):
    sw, sh = src.size
    s = max(w / sw, h / sh)
    nw, nh = int(sw * s + 0.5), int(sh * s + 0.5)
    r = src.resize((nw, nh), Image.LANCZOS)
    x = (nw - w) // 2
    y = (nh - h) // 2
    return r.crop((x, y, x + w, y + h))

def make_card(relpath, cw, ch, radius=24, dim=1.0, blur=0.0):
    src = Image.open(os.path.join(REPO, 'assets', relpath)).convert('RGBA')
    card = Image.new('RGBA', (cw, ch), DARK_CARD + (255,))
    card.alpha_composite(cover_crop(src, cw, ch))
    mask = Image.new('L', (cw, ch), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, cw - 1, ch - 1), radius=radius, fill=255)
    if dim < 1.0:
        mask = mask.point(lambda v: int(v * dim))
    card.putalpha(mask)
    # hairline edge
    edge = Image.new('RGBA', (cw, ch), (0, 0, 0, 0))
    ImageDraw.Draw(edge).rounded_rectangle((0, 0, cw - 1, ch - 1), radius=radius, outline=(255, 255, 255, 46), width=2)
    card.alpha_composite(edge)
    if blur > 0:
        card = card.filter(ImageFilter.GaussianBlur(blur))
    return card

@functools.lru_cache(maxsize=1)
def s1_worlds():
    ww, wh = 2200, 1240
    back = Image.new('RGBA', (ww, wh), (0, 0, 0, 0))
    front = Image.new('RGBA', (ww, wh), (0, 0, 0, 0))
    cache = {}
    for rel, cx, cy, scale, rot, depth in S1_TILES:
        kw = 'posters' in rel.split('/')[0] and 'posters' in rel
        if rel not in cache:
            if 'posters/' in rel:
                cache[rel] = make_card(rel, 300, 400, dim=0.78 if depth == 0 else 1.0, blur=4.5 if depth == 0 else 0.0)
            else:
                cache[rel] = make_card(rel, 300, 300, dim=0.78 if depth == 0 else 1.0, blur=4.5 if depth == 0 else 0.0)
        card = cache[rel]
        cw, ch = int(300 * scale), int(card.size[1] * scale)
        t = card.resize((cw, ch), Image.LANCZOS).rotate(rot, expand=True, resample=Image.BICUBIC)
        px = cx * W + 140
        py = cy * H + 140
        (front if depth else back).alpha_composite(t, (int(px - t.width / 2), int(py - t.height / 2)))
    return back, front

def view_layer(layer, cx, cy, zoom):
    s = 1.0 / zoom
    c = cx - s * W / 2
    f = cy - s * H / 2
    return layer.transform((W, H), Image.AFFINE, (s, 0, c, 0, s, f), resample=Image.BICUBIC)

def build_s1():
    back, front = s1_worlds()
    shade = glow_mask(W // 2, int(H * 0.76), 560, 2.2)

    def frame(t):
        p = clamp(t / 5.0)
        z = 1.0 + 0.085 * eio(p)
        cx = 1100 + 22 * math.sin(t * 0.55)
        cy = 620 - 14 * eio(p) + 8 * math.sin(t * 0.8 + 1.0)
        base = bg_grid().convert('RGBA')
        base.alpha_composite(view_layer(back, cx, cy, 1 + (z - 1) * 0.6))
        base.alpha_composite(view_layer(front, cx, cy, z))
        base.alpha_composite(vignette())
        # dark shading behind the word stack
        layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        layer.putalpha(shade.point(lambda v: int(v * 0.62)))
        base.alpha_composite(layer)
        # word stack
        for word, ta, tb in (('SHOWS.', 0.75, 1.85), ('SCREENS.', 1.55, 2.65), ('WORLDS.', 2.35, 3.45)):
            a_in = eo(prog(t, ta, 0.28))
            a_out = 1 - prog(t, tb - 0.3, 0.3)
            a = a_in * a_out
            yoff = (1 - eo(prog(t, ta, 0.35))) * 20
            draw_text(base, word, 'bold', 132, W / 2, H * 0.76 + yoff, TEXT, a, tracking=26, anchor='cm')
        # kicker
        ka = eo(prog(t, 3.3, 0.5)) * (1 - prog(t, 4.7, 0.3))
        if ka > 0:
            draw_text(base, 'EVERY STORY HAS A HOME', 'label', 46, W / 2, H * 0.76, TEXT, ka, tracking=16, anchor='cm')
        base.alpha_composite(hud_corners())
        chapter(base, 1)
        return base
    return frame

# ----------------------------------------------------------------------------- scene 2
@functools.lru_cache(maxsize=1)
def clubhouse_img():
    return Image.open(os.path.join(BRAND, 'clubhouse.png')).convert('RGBA')

def build_s2():
    club = clubhouse_img()

    def frame(t):
        base = bg_grid().convert('RGBA')
        p_in = eo(prog(t, 0.1, 0.8))
        add_glow(base, (70, 214, 176), 0.20 * p_in + 0.05 * math.sin(t * 1.4) * p_in, W / 2, 560, 980, 2.4)
        # clubhouse slide-up + settle + bob
        p = prog(t, 0.08, 0.72)
        y_center = lerp(H + 380, 545, eo(p)) + 9 * math.sin(t * 1.7 + 0.4)
        scale = lerp(0.86, 1.0, eoback(p, 1.2))
        target_h = int(660 * scale)
        if p > 0 and target_h > 10:
            w = int(club.width * target_h / club.height)
            c = club.resize((w, target_h), Image.LANCZOS)
            a = clamp(p * 2.4)
            if a < 0.997:
                c.putalpha(c.getchannel('A').point(lambda v: int(v * a)))
            paste(base, c, W / 2 - w / 2, y_center - target_h / 2)
        # kicker
        draw_text(base, 'THEN ONE PLACE BROUGHT THEM HOME', 'label', 28, W / 2, 104, MUTED, eo(prog(t, 0.35, 0.45)), tracking=10, anchor='cm')
        # big line
        a = eo(prog(t, 1.1, 0.5))
        yoff = (1 - eo(prog(t, 1.1, 0.55))) * 24
        draw_text(base, 'ENTER THE CLUBHOUSE.', 'display', 86, W / 2, 902 + yoff, TEXT, a, tracking=2, anchor='cm')
        draw_text(base, 'ONE HOME FOR EVERY OBJECT SHOW', 'label', 26, W / 2, 975, MUTED, eo(prog(t, 1.5, 0.45)), tracking=12, anchor='cm')
        base.alpha_composite(vignette())
        base.alpha_composite(hud_corners())
        chapter(base, 2)
        return base
    return frame

# ----------------------------------------------------------------------------- scene 3
@functools.lru_cache(maxsize=1)
def brand_mark():
    return Image.open(os.path.join(BRAND, 'brand-mark.png')).convert('RGBA')

def build_s3():
    mark = brand_mark()

    def frame(t):
        base = bg_grid().convert('RGBA')
        add_glow(base, RED, 0.10 + 0.04 * math.sin(t * 0.9), W / 2, H / 2, 1050, 2.2)
        # opening flash
        fl = (1 - prog(t, 0, 0.42)) ** 2 * 0.95
        if fl > 0.004:
            base.alpha_composite(Image.new('RGBA', (W, H), (255, 255, 255, int(255 * fl))))
        # mark
        s = eoback(prog(t, 0.22, 0.6), 1.5)
        a_mark = clamp(prog(t, 0.22, 0.3))
        if s > 0.02 and a_mark > 0:
            ms = max(8, int(196 * s))
            m = mark.resize((ms, ms), Image.LANCZOS)
            if a_mark < 0.997:
                m.putalpha(m.getchannel('A').point(lambda v: int(v * a_mark)))
            paste(base, m, W / 2 - ms / 2, 300 - ms / 2)
        # expanding rings around mark
        for off in (0.0, 0.35):
            rp = prog(t, 0.45 + off, 1.0)
            if 0 < rp < 1:
                r = 108 + 420 * eo(rp)
                ra = (1 - rp) * 110
                ov = Image.new('RGBA', (W, H), (0, 0, 0, 0))
                ImageDraw.Draw(ov).ellipse((W / 2 - r, 300 - r, W / 2 + r, 300 + r), outline=(255, 60, 60, int(ra)), width=2)
                base.alpha_composite(ov)
        # wordmark
        wa = eo(prog(t, 0.85, 0.5))
        wy = 405 + (1 - eo(prog(t, 0.85, 0.55))) * 26
        if wa > 0:
            w1 = text_w('objectflix', 'display', 168, 0)
            w2 = text_w('.', 'display', 168, 0)
            x0 = W / 2 - (w1 + w2) / 2
            draw_text(base, 'objectflix', 'display', 168, x0, wy, TEXT, wa)
            draw_text(base, '.', 'display', 168, x0 + w1, wy, CORAL, wa)
        # hairline
        lw = 560 * eo(prog(t, 1.42, 0.65))
        if lw > 2:
            d = ImageDraw.Draw(base)
            d.rectangle((W / 2 - lw / 2, 630, W / 2 + lw / 2, 633), fill=RED + (255,))
            lw2 = 880 * eo(prog(t, 1.55, 0.65))
            d.rectangle((W / 2 - lw2 / 2, 640, W / 2 + lw2 / 2, 641), fill=(255, 255, 255, 70))
        # tagline
        a1 = eo(prog(t, 2.45, 0.5))
        y1 = 676 + (1 - eo(prog(t, 2.45, 0.55))) * 22
        draw_text(base, 'SMALL OBJECTS.', 'display', 116, W / 2, y1, TEXT, a1, tracking=1, anchor='ct')
        a2 = eo(prog(t, 2.8, 0.5))
        y2 = 800 + (1 - eo(prog(t, 2.8, 0.55))) * 22
        if a2 > 0:
            w_a = text_w('BIG ', 'display', 116, 1)
            w_b = text_w('STORIES.', 'display', 116, 1)
            x0 = W / 2 - (w_a + w_b) / 2
            draw_text(base, 'BIG ', 'display', 116, x0, y2, TEXT, a2, tracking=1)
            draw_text(base, 'STORIES.', 'display', 116, x0 + w_a, y2, CORAL, a2, tracking=1)
        base.alpha_composite(vignette())
        base.alpha_composite(hud_corners())
        chapter(base, 3)
        return base
    return frame

# ----------------------------------------------------------------------------- scenes 4-6 (footage)
def build_s4():
    ft = Footage([
        dict(img='01-home', t0=0.0, t1=2.0, tag='HOME',
             cam=lambda p: (lerp(0.50, 0.405, eo(p)), lerp(0.46, 0.40, eo(p)), lerp(1.02, 1.30, eo(p)))),
        dict(img='02-browse', t0=2.0, t1=4.0, tag='CATALOGUE',
             cam=lambda p: (0.50, lerp(0.30, 0.62, eio(p)), lerp(1.16, 1.33, eio(p)))),
        dict(img='02-browse-search', t0=4.0, t1=6.0, tag='SEARCH',
             cam=lambda p: (0.50, lerp(0.30, 0.37, eo(p)), lerp(1.03, 1.22, eo(p)))),
    ])

    def frame(t):
        img, tag, dt = ft.frame(t)
        base = finish_footage(img, tag, dt)
        chapter(base, 4)
        return base
    return frame

def build_s5():
    ft = Footage([
        dict(img='03-watch', t0=0.0, t1=2.4, tag='PLAYER',
             cam=lambda p: (lerp(0.50, 0.40, eo(p)), lerp(0.42, 0.235, eo(p)), lerp(1.00, 1.75, eo(p)))),
        dict(img='03-watch', t0=2.4, t1=4.2, tag='STYLED SUBTITLES',
             cam=lambda p: (lerp(0.40, 0.395, p), lerp(0.235, 0.25, p), lerp(1.75, 1.95, p))),
        dict(img='03-watch', t0=4.2, t1=6.0, tag='UP NEXT · EPISODES',
             cam=lambda p: (lerp(0.44, 0.46, eio(p)), lerp(0.30, 0.40, eio(p)), lerp(1.55, 1.02, eio(p)))),
    ])

    def frame(t):
        img, tag, dt = ft.frame(t)
        base = finish_footage(img, tag, dt)
        chapter(base, 5)
        return base
    return frame

def build_s6():
    ft = Footage([
        dict(img='05-movie-night', t0=0.0, t1=1.6, tag='MOVIE NIGHT',
             cam=lambda p: (0.50, lerp(0.45, 0.43, eo(p)), lerp(1.00, 1.16, eo(p)))),
        dict(img='06-membership', t0=1.6, t1=3.1, tag='MEMBERSHIP',
             cam=lambda p: (0.50, lerp(0.50, 0.58, eo(p)), lerp(1.22, 1.38, eo(p)))),
        dict(img='03-watch-reviews', t0=3.1, t1=4.7, tag='COMMUNITY REVIEWS',
             cam=lambda p: (lerp(0.64, 0.665, eo(p)), lerp(0.36, 0.40, eo(p)), lerp(1.50, 1.68, eo(p)))),
        dict(img='07-auth', t0=4.7, t1=6.0, tag='PROFILES & ACCOUNTS',
             cam=lambda p: (0.50, 0.46, lerp(1.00, 1.10, eo(p)))),
    ])

    def frame(t):
        img, tag, dt = ft.frame(t)
        base = finish_footage(img, tag, dt)
        chapter(base, 6)
        return base
    return frame

# ----------------------------------------------------------------------------- scene 7 (assistants)
ASSISTANTS = [
    ('firey', 'Firey', 'flame', ((255, 122, 60), (229, 72, 31)), 'Competitive, energetic & loyal'),
    ('leafy', 'Leafy', 'leaf', ((70, 214, 176), (42, 168, 135)), 'Kind, empathetic & helpful'),
    ('book', 'Book', 'book', ((76, 194, 176), (35, 110, 99)), 'Knowledgeable, organized & caring'),
    ('four', 'Four', 'four', ((90, 168, 255), (43, 111, 224)), 'Surreal, dramatic & powerful'),
    ('x', 'X', 'x', ((255, 211, 77), (217, 165, 33)), 'Nervous, friendly & variable'),
    ('two', 'Two', 'two', ((126, 224, 106), (67, 168, 50)), 'Cheerful, easygoing & silly'),
    ('one', 'One', 'one', ((179, 136, 255), (109, 63, 212)), 'Mysterious, calm & calculating'),
]
S7_TW, S7_TH, S7_GAP, S7_Y0 = 206, 252, 26, 254

@functools.lru_cache(maxsize=8)
def s7_assets():
    tiles, descs = [], []
    tw, th = S7_TW, S7_TH
    for aid, name, icon, (c1, c2), desc in ASSISTANTS:
        # vertical gradient
        tt = np.linspace(0, 1, th)[:, None]
        arr = (np.array(c1, np.float32)[None, None, :] * (1 - tt[..., None]) + np.array(c2, np.float32)[None, None, :] * tt[..., None])
        arr = np.broadcast_to(arr, (th, tw, 3)).astype(np.uint8)
        tile = Image.fromarray(arr, 'RGB').convert('RGBA')
        # bottom shade for the name
        shade = np.zeros((th, tw, 4), np.uint8)
        ramp = (np.linspace(0, 1, 90) ** 1.3 * 120).astype(np.uint8)
        shade[th - 90:, :, 3] = ramp[:, None]
        tile.alpha_composite(Image.fromarray(shade, 'RGBA'))
        mask = Image.new('L', (tw, th), 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, tw - 1, th - 1), radius=28, fill=255)
        tile.putalpha(mask)
        edge = Image.new('RGBA', (tw, th), (0, 0, 0, 0))
        ImageDraw.Draw(edge).rounded_rectangle((0, 0, tw - 1, th - 1), radius=28, outline=(255, 255, 255, 70), width=2)
        tile.alpha_composite(edge)
        ic = Image.open(os.path.join(ICONS, icon + '.png')).convert('RGBA').resize((128, 128), Image.LANCZOS)
        ic.putalpha(ic.getchannel('A').point(lambda v: int(v * 0.96)))
        paste(tile, ic, tw / 2 - 64, 36)
        draw_text(tile, name, 'bold', 30, tw / 2, 190, (255, 255, 255), 0.98, anchor='ct')
        tiles.append(tile)
        # wrapped description (2 lines, centred)
        words = desc.split()
        lines, cur = [], ''
        for wd in words:
            trial = (cur + ' ' + wd).strip()
            if text_w(trial, 'label', 16) <= tw + 4:
                cur = trial
            else:
                lines.append(cur)
                cur = wd
        if cur:
            lines.append(cur)
        dimg = Image.new('RGBA', (tw, 26 * len(lines) + 6), (0, 0, 0, 0))
        for i, ln in enumerate(lines):
            draw_text(dimg, ln, 'label', 16, tw / 2, 3 + i * 24, MUTED, 1.0, anchor='ct')
        descs.append(dimg)
    return tiles, descs

# Conformed to the recorded Fish-Audio clips (speech-trimmed lengths):
#   firey_1 1.37  leafy_1 2.58  book_1 0.98  four_1 1.87  x_1 2.28  two_1 1.64  one_1 0.64
#   firey_2 1.45  book_2 1.56  one_2 3.66
# Each tile pops 0.08s before its assistant speaks. Never more than two voices overlap.
S7_TILE_T = [0.47, 1.37, 2.47, 3.67, 5.17, 6.87, 8.37]   # tile pop times (local)
S7_SHOTS_AT = 9.00                                         # roster -> interface cuts

def build_s7():
    tiles, descs = s7_assets()
    tw, th, gap, y0 = S7_TW, S7_TH, S7_GAP, S7_Y0
    x0 = (W - (7 * tw + 6 * gap)) / 2
    ft = Footage([
        dict(img='10b-assistant-over-watch', t0=9.00, t1=10.42, tag='ASK ANYTHING',
             cam=lambda p: (lerp(0.78, 0.845, eo(p)), lerp(0.62, 0.70, eo(p)), lerp(1.22, 1.42, eo(p)))),
        dict(img='11-assistant-book', t0=10.42, t1=11.70, tag='BOOK · YOUR VOICE OF REASON',
             cam=lambda p: (0.905, 0.745, lerp(1.30, 1.48, eo(p)))),
        dict(img='11-assistant-one', t0=11.70, t1=12.55, tag='ONE · MYSTERIOUS & CALM',
             cam=lambda p: (0.905, 0.745, lerp(1.30, 1.44, eo(p)))),
        dict(img='13-voice-listening', t0=12.55, t1=15.5, tag='',
             cam=lambda p: (0.50, lerp(0.43, 0.42, eo(p)), lerp(1.00, 1.14, eo(p)))),
    ])

    def roster(t):
        base = bg_grid().convert('RGBA')
        add_glow(base, CORAL, 0.05, W / 2, 380, 1100, 2.2)
        draw_text(base, 'THE INTELLIGENCE', 'label', 24, W / 2, 52, RED, eo(prog(t, 0.1, 0.4)), tracking=12, anchor='ct')
        draw_text(base, 'SEVEN ASSISTANTS.', 'display', 92, W / 2, 84, TEXT, eo(prog(t, 0.15, 0.5)), tracking=1, anchor='ct')
        for k, (aid, name, *_rest) in enumerate(ASSISTANTS):
            start = S7_TILE_T[k]
            p = prog(t, start, 0.42)
            if p <= 0:
                continue
            s = eoback(p, 1.6) if p < 1 else 1.0
            a = clamp(p * 2.2)
            cx = x0 + k * (tw + gap) + tw / 2
            cyc = y0 + th / 2
            tile = tiles[k]
            if s != 1.0:
                w, h = max(4, int(tw * s)), max(4, int(th * s))
                tl = tile.resize((w, h), Image.LANCZOS)
                if a < 0.997:
                    tl.putalpha(tl.getchannel('A').point(lambda v: int(v * a)))
                paste(base, tl, cx - w / 2, cyc - h / 2)
            else:
                paste(base, tile, cx - tw / 2, y0)
            da = eo(prog(t, start + 0.18, 0.3))
            if da > 0:
                d = descs[k]
                dl = d
                if da < 0.997:
                    dl = d.copy()
                    dl.putalpha(dl.getchannel('A').point(lambda v: int(v * da)))
                paste(base, dl, cx - tw / 2, y0 + th + 14)
        a2 = eo(prog(t, 7.75, 0.4))
        draw_text(base, 'ONE CLUBHOUSE. SEVEN VOICES.', 'label', 30, W / 2, 700, TEXT, a2, tracking=12, anchor='ct')
        draw_text(base, 'ASK ANYTHING — TYPE OR SPEAK', 'label', 22, W / 2, 752, MUTED, eo(prog(t, 8.0, 0.4)), tracking=9, anchor='ct')
        base.alpha_composite(vignette())
        base.alpha_composite(hud_corners())
        chapter(base, 7)
        return base

    def frame(t):
        if t < S7_SHOTS_AT:
            return roster(t)
        img, tag, dt = ft.frame(t)
        base = finish_footage(img, tag, dt)
        if t < S7_SHOTS_AT + 0.30:
            k = eo(prog(t, S7_SHOTS_AT, 0.30))
            base = Image.blend(roster(S7_SHOTS_AT).convert('RGB'), base.convert('RGB'), k).convert('RGBA')
            chapter(base, 7)
            return base
        # voice-mode badge (One's listening orb)
        va = eo(prog(t, 12.62, 0.30))
        if va > 0:
            d = ImageDraw.Draw(base)
            d.rectangle((62, H - 156, 74, H - 144), fill=RED + (255,))
            draw_text(base, 'VOICE MODE', 'label', 54, 92, H - 166, TEXT, va, tracking=16)
            draw_text(base, 'TAP · SPEAK · LISTEN', 'label', 22, 94, H - 96, MUTED, va, tracking=10)
        chapter(base, 7)
        return base
    return frame

# ----------------------------------------------------------------------------- scene 8 (technology)
NODE_W, NODE_H = 340, 232
NODES = [
    ('01', ['CLOUDFLARE', 'WORKERS'], 'API RUNTIME · EDGE'),
    ('02', ['HONO'], 'REQUEST ROUTER'),
    ('03', ['CLOUDFLARE', 'D1'], 'RELATIONAL DATABASE'),
    ('04', ['BACKBLAZE', 'B2'], 'MEDIA STORAGE'),
]
NODE_XS = [190, 590, 990, 1390]
NODE_Y = 420

@functools.lru_cache(maxsize=1)
def s8_nodes():
    imgs = []
    for idx, lines, cap in NODES:
        im = Image.new('RGBA', (NODE_W, NODE_H), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        d.rounded_rectangle((1, 1, NODE_W - 2, NODE_H - 2), radius=22, fill=(255, 255, 255, 13), outline=(255, 255, 255, 64), width=2)
        draw_text(im, idx, 'label', 20, 26, 20, MUTED, 1.0, tracking=6)
        y = 66
        for ln in lines:
            draw_text(im, ln, 'bold', 40, 26, y, TEXT, 1.0)
            y += 46
        draw_text(im, cap, 'label', 19, 26, NODE_H - 44, MUTED, 1.0, tracking=3)
        imgs.append(im)
    return imgs

def build_s8():
    nodes = s8_nodes()

    def frame(t):
        base = bg_grid().convert('RGBA')
        add_glow(base, (90, 168, 255), 0.07, W / 2, 500, 1100, 2.4)
        draw_text(base, 'THE TECHNOLOGY', 'label', 25, W / 2, 74, RED, eo(prog(t, 0.1, 0.4)), tracking=12, anchor='ct')
        draw_text(base, 'BEHIND THE PLATFORM', 'display', 92, W / 2, 108, TEXT, eo(prog(t, 0.15, 0.5)), tracking=1, anchor='ct')
        d = ImageDraw.Draw(base)
        mid = NODE_Y + NODE_H // 2
        for i in range(3):
            x_a = NODE_XS[i] + NODE_W
            pi = eo(prog(t, 0.85 + 0.45 * i, 0.28))
            if pi > 0:
                ln = 60 * pi
                d.rectangle((x_a, mid - 1, x_a + ln, mid + 1), fill=(255, 255, 255, 96))
            if t > 1.35 + 0.45 * i:
                cyc = ((t - (1.35 + 0.45 * i)) % 1.4) / 1.4
                xd = x_a + 60 * cyc
                d.ellipse((xd - 8, mid - 8, xd + 8, mid + 8), fill=(229, 9, 20, 50))
                d.ellipse((xd - 4, mid - 4, xd + 4, mid + 4), fill=(255, 80, 70, 240))
        for i, im in enumerate(nodes):
            p = prog(t, 0.5 + 0.45 * i, 0.42)
            if p <= 0:
                continue
            a = clamp(p * 1.7)
            dy = (1 - eo(p)) * 26
            node = im
            if a < 0.997:
                node = im.copy()
                node.putalpha(node.getchannel('A').point(lambda v: int(v * a)))
            paste(base, node, NODE_XS[i], NODE_Y + dy)
        a_f = eo(prog(t, 3.0, 0.5))
        y_f = 822 + (1 - eo(prog(t, 3.0, 0.55))) * 16
        draw_text(base, 'REAL INFRASTRUCTURE. ONE PLATFORM.', 'label', 30, W / 2, y_f, TEXT, a_f, tracking=12, anchor='ct')
        base.alpha_composite(vignette())
        base.alpha_composite(hud_corners())
        chapter(base, 8)
        return base
    return frame

# ----------------------------------------------------------------------------- scene 9 (lockup)
def build_s9():
    mark = brand_mark()

    def frame(t):
        base = bg_grid().convert('RGBA')
        add_glow(base, RED, 0.085 + 0.02 * math.sin(t * 0.8), W / 2, 420, 1000, 2.3)
        s = eoback(prog(t, 0.12, 0.45), 1.5)
        am = clamp(prog(t, 0.12, 0.28))
        if s > 0.02 and am > 0:
            ms = max(8, int(150 * s))
            m = mark.resize((ms, ms), Image.LANCZOS)
            if am < 0.997:
                m.putalpha(m.getchannel('A').point(lambda v: int(v * am)))
            paste(base, m, W / 2 - ms / 2, 238 - ms / 2)
        wa = eo(prog(t, 0.42, 0.45))
        wy = 338 + (1 - eo(prog(t, 0.42, 0.5))) * 20
        if wa > 0:
            w1 = text_w('objectflix', 'display', 132)
            w2 = text_w('.', 'display', 132)
            x0 = W / 2 - (w1 + w2) / 2
            draw_text(base, 'objectflix', 'display', 132, x0, wy, TEXT, wa)
            draw_text(base, '.', 'display', 132, x0 + w1, wy, CORAL, wa)
        lw = 440 * eo(prog(t, 0.8, 0.5))
        if lw > 2:
            d = ImageDraw.Draw(base)
            d.rectangle((W / 2 - lw / 2, 520, W / 2 + lw / 2, 523), fill=RED + (255,))
        a1 = eo(prog(t, 0.95, 0.45))
        y1 = 566 + (1 - eo(prog(t, 0.95, 0.5))) * 20
        draw_text(base, 'MADE BY A FAN.', 'display', 82, W / 2, y1, TEXT, a1, anchor='ct')
        a2 = eo(prog(t, 1.25, 0.45))
        y2 = 672 + (1 - eo(prog(t, 1.25, 0.5))) * 20
        if a2 > 0:
            w_a = text_w('FOR THE ', 'display', 82)
            w_b = text_w('WHOLE FANDOM.', 'display', 82)
            x0 = W / 2 - (w_a + w_b) / 2
            draw_text(base, 'FOR THE ', 'display', 82, x0, y2, TEXT, a2)
            draw_text(base, 'WHOLE FANDOM.', 'display', 82, x0 + w_a, y2, CORAL, a2)
        draw_text(base, 'A FAN-MADE STREAMING CLUBHOUSE', 'label', 22, W / 2, 846, MUTED, eo(prog(t, 1.85, 0.45)), tracking=10, anchor='ct')
        base.alpha_composite(vignette())
        base.alpha_composite(hud_corners())
        chapter(base, 9)
        return base
    return frame

# ----------------------------------------------------------------------------- scene 10 (handoff)
def build_s10():
    mark = brand_mark()
    url = 'boblinh.github.io/Objectflix/'

    def frame(t):
        base = bg_grid().convert('RGBA')
        add_glow(base, RED, 0.08, W / 2, 300, 950, 2.3)
        am = eo(prog(t, 0.04, 0.34))
        if am > 0:
            ms = int(118 * eoback(prog(t, 0.04, 0.42), 1.4))
            ms = max(8, ms)
            m = mark.resize((ms, ms), Image.LANCZOS)
            if am < 0.997:
                m.putalpha(m.getchannel('A').point(lambda v: int(v * am)))
            paste(base, m, W / 2 - ms / 2, 246 - ms / 2)
        # LIVE pill
        pa = eo(prog(t, 0.16, 0.3))
        if pa > 0:
            ov = Image.new('RGBA', (W, H), (0, 0, 0, 0))
            dd = ImageDraw.Draw(ov)
            dd.rounded_rectangle((W / 2 - 62, 120, W / 2 + 62, 164), radius=22, fill=tuple(RED) + (int(240 * pa),))
            dd.ellipse((W / 2 - 46, 137, W / 2 - 32, 151), fill=(255, 255, 255, int(235 * pa)))
            base.alpha_composite(ov)
            draw_text(base, 'LIVE', 'label', 24, W / 2 + 10, 131, TEXT, pa, tracking=8, anchor='ct')
        # headline (LIVE in coral, rest white)
        ha = eo(prog(t, 0.2, 0.45))
        hy = 386 + (1 - eo(prog(t, 0.2, 0.5))) * 24
        if ha > 0:
            w_a = text_w('LIVE ', 'display', 100, 1)
            w_b = text_w('DEMONSTRATION', 'display', 100, 1)
            x0 = W / 2 - (w_a + w_b) / 2
            draw_text(base, 'LIVE ', 'display', 100, x0, hy, CORAL, ha, tracking=1)
            draw_text(base, 'DEMONSTRATION', 'display', 100, x0 + w_a, hy, TEXT, ha, tracking=1)
        lw = 380 * eo(prog(t, 0.55, 0.5))
        if lw > 2:
            d = ImageDraw.Draw(base)
            d.rectangle((W / 2 - lw / 2, 546, W / 2 + lw / 2, 549), fill=RED + (255,))
        # URL type-on
        total_w = text_w(url, 'mono', 46, 1)
        x_url = W / 2 - total_w / 2
        n = int(len(url) * eio(prog(t, 0.75, 1.0)))
        if n > 0:
            draw_text(base, url[:n], 'mono', 46, x_url, 590, TEXT, 1.0, tracking=1)
        if t > 0.7 and t < 2.4 and (t * 4.2) % 1.0 < 0.55:
            cw = text_w(url[:n], 'mono', 46, 1) if n > 0 else 0
            d = ImageDraw.Draw(base)
            d.rectangle((x_url + cw - 4, 600, x_url + cw + 16, 648), fill=CORAL + (230,))
        draw_text(base, 'READY WHEN YOU ARE.', 'label', 24, W / 2, 692, MUTED, eo(prog(t, 1.6, 0.5)), tracking=10, anchor='ct')
        base.alpha_composite(vignette())
        base.alpha_composite(hud_corners())
        chapter(base, 10)
        # clean fade to black
        fade = prog(t, 2.5, 0.45)
        if fade > 0:
            base.alpha_composite(Image.new('RGBA', (W, H), (0, 0, 0, int(255 * fade))))
        return base
    return frame

# ----------------------------------------------------------------------------- render
BUILDERS = {1: build_s1, 2: build_s2, 3: build_s3, 4: build_s4, 5: build_s5, 6: build_s6,
            7: build_s7, 8: build_s8, 9: build_s9, 10: build_s10}

def render_scene(n):
    os.makedirs(OUT, exist_ok=True)
    dur = DURATIONS[n]
    nframes = int(round(dur * FPS))
    out = os.path.join(OUT, f'scene{n:02d}.mp4')
    frame_fn = BUILDERS[n]()
    cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
           '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
           '-c:v', 'libx264', '-preset', 'fast', '-crf', '11', '-pix_fmt', 'yuv420p', out]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    import time
    t0 = time.time()
    for i in range(nframes):
        img = frame_fn(i / FPS)
        p.stdin.write(img.convert('RGB').tobytes())
    p.stdin.close()
    p.wait()
    print(f'scene {n:02d} -> {out} ({nframes} frames, {time.time()-t0:.1f}s)')

if __name__ == '__main__':
    args = sys.argv[1:]
    if args and args[0] == 'still':
        n, t = int(args[1]), float(args[2])
        os.makedirs(OUT, exist_ok=True)
        fn = BUILDERS[n]()
        img = fn(t).convert('RGB')
        path = os.path.join(OUT, f'still_s{n:02d}_t{t:.1f}.png')
        img.save(path)
        print('still:', path)
    else:
        scenes = [int(a) for a in args] if args else sorted(BUILDERS)
        for n in scenes:
            render_scene(n)
