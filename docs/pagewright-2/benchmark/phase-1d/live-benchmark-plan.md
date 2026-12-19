# Phase 1D: proposed LIVE benchmark (NOT executed)

> **Status: proposal only.** Nothing in this file has been run. No paid call has been made in Phase 1D. Running it needs explicit approval from the owner, for the exact call count and budget below.

## Purpose

The dry run (`tests/unit/art-direction-benchmark.test.mts`, outputs in this folder) shows that the six requests are correctly directed and consistent:
- same identity lines;
- correct references;
- staging and geometry;
- no typography.

It does **not** show that a model draws Pip, Moss and Bramble Cottage consistently, or that it follows the direction. Only real pictures can show that, judged by people.

## Story and material

| Item | Value |
|---|---|
| Story | the six fox scenes in `storyboard.json`: establishing, emotional close-up, interaction, adventure (spread), climax, quiet closing |
| Visual Bible | `foxBible()` (version 1, fingerprint in `storyboard.json`) |
| Storyboard | version 1, fingerprint `5920d7433a18fed8`, frozen |
| Trim | 8.5 × 8.5 in. Ratios from `artRatio`: 1:1 for the full pages, 16:9 for the spread (page 4) |
| Style | `magical-watercolor` (approved Style Library preset) |
| Age band | 3–5 |
| References | real pictures replace the synthetic ids (see below) |

**References used:**
- Pip: the model sheet and the scarf close-up.
- Moss: one picture.
- Bramble Cottage: front and night.
- Buttercup Meadow: one picture.
- Glow Lantern: one picture.
- Wren and Pebble Creek have none. The prompts report them as missing; nothing stands in for them.

## Calls (one run; retries are OFF)

| # | Step | Provider and model | Size | Calls | Est. cost per call | Est. total |
|---|---|---|---|---|---|---|
| 1 | Model sheets: Pip, Moss, Wren | Google Vertex `gemini-2.5-flash-image` (draft) | 3:2, ~1K | 3 | $0.039 | $0.12 |
| 2 | Page drafts **with** the storyboard (6 scenes) | `gemini-2.5-flash-image` | 1:1 ×5, 16:9 ×1 | 6 | $0.040 (output 1,290 tokens + ≤5 references in) | $0.24 |
| 3 | **Control:** the same 6 drafts **without** a storyboard (1C prompts) | `gemini-2.5-flash-image` | same | 6 | $0.040 | $0.24 |
| 4 | Finals with the storyboard (print) | `gemini-3-pro-image` | 4K (`printImageSize("color")`) | 6 | ~$0.26 (≈2,000 picture tokens at $120 per 1M, plus ≤14 references in at $2 per 1M) | $1.56 |
| 5 | *Optional:* the AI direction suggestion for all 6 pages | `gemini-4-carbon` (text, smart) | n/a | 1 | ~$0.05 (≈3K in, 2K out) | $0.05 |
| 6 | *Optional:* extra reference pictures for Wren and Pebble Creek | `gemini-2.5-flash-image` | 1:1 | 2 | $0.039 | $0.08 |

- **Base run (rows 1–4): 21 image calls, estimated $2.16.**
- **With the optional rows: 24 calls, estimated $2.29.**
- **Hard ceiling: $3.00.** The run stops before any call that would push the measured spend (the usage counter in `googleCost.ts`) above it.
- With retries off, the maximum is the call count. There is no automatic redraw.

**Run conditions (all must hold):**
- Retries disabled: one attempt per job key.
- A failed call is recorded as failed and is **not** redrawn automatically.
- **Fallback providers unset** for the run (Fal and OpenAI keys absent), so that a Google failure is never silently redrawn by another model.
- The idempotency keys are those the studio itself sends: `p<i>-b1-a1`, plus `-ctl` for the control arm.
- A replay costs nothing.
- Run on the owner's account, not a child photo (the photo feature stays off), with the Google trial credit (project `coloring-app-images`).
- The exact prompts sent are archived next to each picture. Each must equal `scene-N-prompt.txt` byte for byte; that equality is also checked.

## Human evaluation (blind)

At least **3 raters**, including the owner. They see the 6 directed drafts and the 6 control drafts side by side, in random order and unlabelled.

**Per picture, score 1–5:**
1. Identity: Pip's scarf (teal, three cream stripes), notched left ear and colouring; Moss's raincoat.
2. The place reads as the same Bramble Cottage (round green door, thatch, acorn mailbox).
3. Shot type matches the storyboard: wide, close or medium; spread panorama.
4. The words' zone is calm and empty where the storyboard puts it.
5. Focal point and subject sit where the layout sketch puts them; nothing important at the fold (page 4) or at the edges.
6. Emotion and beat read correctly, for example tears on page 2 and the climax on page 5.
7. Child-appropriate, with no text or letters in the picture.

**Per sequence:**
- variety without monotony;
- continuity of time of day (morning → dusk → night);
- the lantern dark, then lit.

## Visual consistency criteria (pass bar proposed)

- Identity (1) ≥ 4.0 on average across the 6 directed pages, and **no page below 3**.
- Directed pages beat the control by ≥ 0.5 on average on criteria 3–5. If they don't, the direction layer isn't earning its prompt length; 1E should reconsider it.
- Words' zone (4) is respected on ≥ 5 of 6 pages.
- Zero pictures with lettering.
- **Finals:** the final keeps the approved draft's composition (criterion 5 unchanged between draft and final) on ≥ 5 of 6.

## Outputs to archive (if approved)

`benchmark/phase-1d/live/`:
- the pictures, 1K previews only, in the repo;
- the prompts;
- per picture: the provider, model, size and measured spend;
- the raters' sheets;
- a short verdict.

Nothing is published or shared.
