# Objectflix trailer — character dialogue lines (for Fish Audio / Voice Mode)

Record each line in the Objectflix voice system (Voice Mode with that assistant selected,
or the admin default-assistant speaker). The Worker applies Fish emotion cues
automatically (applyFishEmotions), so speak the plain text below — no markup needed.

Save each clip as `production/audio/char/<name>.wav` (or .mp3 — any format works).
Names must match exactly. One line per clip. Trim leading/trailing silence if easy.

All lines stay inside Scene 7 ("Seven AI Assistants", 36.0–46.5s of the 60s trailer).

---

## Roll call — tiles pop in one by one (36.5s–40.3s)

| file | assistant | line | tile pops at |
|---|---|---|---|
| `firey_1` | Firey | "Hey! I'm Firey!" | 36.55s |
| `leafy_1` | Leafy | "Hi there! I'm Leafy!" | 36.97s |
| `book_1` | Book | "I'm Book!" | 37.39s |
| `four_1` | Four | "FOUR IS HERE!" | 37.81s |
| `x_1` | X | "H-hi! I'm X!" | 38.23s |
| `two_1` | Two | "Hey hey! Two here!" | 38.65s |
| `one_1` | One | "Hello." | 39.07s |

Keep these short (about 0.8–1.2s each) — they arrive 0.42s apart and may overlap a little.
Lean into the configured personalities: Firey explosive and loud, Leafy warm and kind,
Book composed, Four booming/dramatic, X nervous (stammer matters), Two upbeat and silly,
One calm, low, quietly ominous.

## Assistant panel — chat UI cuts (40.4s–44.3s)

| file | assistant | line | shown at |
|---|---|---|---|
| `firey_2` | Firey | "What are we watching today?" | 40.45s |
| `book_2` | Book | "I'm your voice of reason." | 41.65s |

(The third cut shows Four's panel with no dialogue; the fourth shows One's panel briefly,
leading into the voice-mode hero shot.)

## Voice Mode hero — One's orb, listening state (44.3s–46.5s)

| file | assistant | line | starts at |
|---|---|---|---|
| `one_2` | One | "I've been... watching." | 44.55s (let the pause hang) |

---

## Notes

- Every assistant speaks at least once: Firey ×2, Leafy ×1, Book ×2, Four ×1, X ×1, Two ×1, One ×2.
- Lines are drawn from the actual configured welcomes in `src/assistant.js`
  (e.g. One: "Hello. I've been... watching. What brings you here today?" → trimmed).
- Speed matters more than perfection here: anything within ~0.3s of these lengths is fine,
  the edit timeline will be conformed to the real clip durations.
- If you get a bad take or a clip is much longer, just redo it — the mix aligns to whatever
  lengths the files turn out to be.
- The narrator voice (trailer VO) is separate and is already handled (Edge neural, not used
  for any assistant).
