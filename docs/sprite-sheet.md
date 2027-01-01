# Sprite sheets — one model call, then measured repair

An image model draws a *picture* of a sprite sheet, not a sheet. Told "a 3x3 walk cycle, transparent
background, here is a knight", `qwen-image-3.5` answers a grid whose cells are a few pixels off, whose
"transparent" background is a near-zero veil, and whose frames each sit on their own baseline. On
2027-01-01, on the live endpoint, the same 3x3 sheet measured:

| What was asked | What came back |
|---|---|
| `alpha 0` outside the subject | **83%** of the canvas at alpha **4–7**; **0.00%** at alpha 0 (11 pixels) |
| one ground line | frame bottoms spread **27px** over a 341px cell |
| frames of equal size | heights 242–261px, widths 109–140px |
| nine cells of one character | nine drawings of it: silhouettes 0.33–0.44 overlap |

So the pipeline measures and repairs, in this order, all deterministic:

1. **`buildSheetPrompt`** — the ask plus the constraints a sheet needs stated mechanically: the exact
   `cols x rows`, one character/camera/scale, feet on the cell's bottom edge, character height ≈65% of
   the cell, alpha 0 everywhere else, and an explicit list of what not to draw (separators, labels,
   numbers, borders, ground shadows). When a pose script applies, every cell's pose is named in order —
   that is what turns a grid of drawings into a cycle.
2. **`planSheetSize`** — the request size whose cells are as large as the endpoint allows. A 3x3 on
   qwen is `2016x2016` (672px cells), not the endpoint's default `1024x1024` (341px cells). Sides are
   multiples of 32, within the endpoint's 512–2048 range.
3. **`cleanAlpha`** — floor alpha below `alphaFloor` (default 16) to 0 and zero its colour. `defringe`
   additionally drops near-white, near-transparent edge pixels; it is **off by default and its count is
   always reported**, because a light-coloured sprite has those pixels too.
4. **`sliceSheet`** — cut the grid, and for every cell measure the ink box, coverage, and whether the ink
   runs into the cell border (a frame the grid cut, or a character wider than a cell).
5. **`composeFrames`** — crop each frame to its ink, scale with `nearest` (the only resample that keeps
   pixel art readable), and put every frame on one canvas: same bottom line, anchored horizontally by the
   ink centroid of the frame's lowest rows (`bottom-centroid`, the default: the foot it stands on, which
   is what stops a walk from wobbling), the whole silhouette (`bbox-center`) or the model's own position
   (`none`).
   Scale: one factor for all frames, snapped to 1, 3/4, 2/3, 1/2, 1/3 … or 1/n below a quarter. With
   `normalize: height` (the default) each frame is additionally scaled toward the sheet's *median* frame
   height, bounded to 0.85–1.15 so a crouch still looks like a crouch, and bounded again by the canvas so
   nothing is clipped silently.
6. **`packAtlas` / `contactSheet`** — a one-row atlas, its JSON rect table, and a checkerboard contact
   sheet so transparency and poses can be judged by eye.

## Files written

Everything lands in one folder, `<outputDir>/<name>/`:

| File | What it is |
|---|---|
| `<name>-sheet.png` (`qwen-xxxx-1.png` etc.) | the raw answer, exactly as received (whatever the provider named it) |
| `<name>-clean.png` | the same canvas with the background floored to alpha 0 |
| `frames/<name>-f01.png` … | one PNG per frame, at the export canvas size |
| `<name>-atlas.png` | all frames side by side in one row — or one row per facing for a four-way set |
| `<name>-atlas.json` | the rect table below |
| `<name>-phaser.json` | the same rects as a TexturePacker (JSON Hash) table, one `frameTags` entry per facing |
| `<name>-anim.gif` (or `-anim-<facing>.gif`) | the cycle as an animated GIF, one palette, one transparent index |
| `<name>-report.md` | every measured number, per facing, as a page a person can read |
| `<name>-contact.png` | the checkerboard preview |

`<name>-atlas.json`:

```json
{
  "image": "knight-atlas.png",
  "sheet": { "width": 1024, "height": 128, "cols": 4, "rows": 2, "frames": 8,
             "source": { "file": "qwen-xxxx-1.png", "width": 2048, "height": 1024 } },
  "frame": { "width": 128, "height": 128, "margin": 0, "scale": 0.333, "align": "bottom-centroid", "alphaFloor": 16 },
  "frames": [
    { "name": "f01", "index": 1, "x": 0, "y": 0, "width": 128, "height": 128,
      "cell": { "row": 0, "col": 0 }, "ok": true, "clipped": false, "coverage": 0.175 }
  ],
  "generator": { "provider": "qwen", "model": "qwen-image-3.5", "prompt": "…" }
}
```

`ok: false` is an empty cell — reported, never filled in.

## Four facings in one call: `directions`

A walk cycle that only faces the camera is half a game asset. `directions: ["down","left","right","up"]` (or
`"4"`) draws **one sheet per facing** and keeps the results in one atlas, one rect table and one texture:

- **`right` is mirrored from `left`, not drawn.** It is the same silhouette; a second call buys a
  slightly different character, not a better sprite. Pass `mirrorRight: false` only for a character whose
  right side really differs (a one-handed weapon, readable text).
- **Each drawn facing is its own billed call.** Four facings therefore cost three calls, and the result
  says `calls` out loud so nobody has to infer it.
- **The atlas becomes a stack**: one row per facing, one column per frame. `atlas.json` gains `rows` and a
  `direction` field per frame; `-phaser.json` gains one `frameTags` entry per facing
  (`walk_down`, `walk_left`, `walk_right`, `walk_up`).
- **The prompt states the camera**: each facing adds one line (`7. 视角：…；N 格必须是这同一个朝向，任何一格都不得转身`),
  which is what turns "a knight's walk" into four different views of the same knight.

Measured on the live endpoint, 2027-01-01, `--frames 8 --frameSize 128 --action walk --directions down,left,right,up`:
3 billed calls, 32 frames, 8/8 cells per facing, one ground line per facing, loop closure 76% / 73% / 73%
(mirrored) / 84%. The four rows of the atlas are visibly a front view, a left profile, its mirror, and a
back view — the facing line is what did that, not luck.

## One set, one size: `harmonize`, and the frames that measure as outliers

Two numbers turned out to matter more than any prompt tweak once four facings are drawn:

**`harmonize` (on by default for multi-facing runs).** Each facing comes back from the model at its own
size — measured across runs, the front view landed 109px tall, the profile 101px, the back view 93px, all
against a 512px cell. Normalizing each facing to *its own* median keeps every facing internally consistent
and leaves the set looking like four different characters. So the run now measures the first drawn facing,
takes its median ink height in export pixels (e.g. 101px in a 128px canvas), and composes **every** facing
toward that same height: `composeFrames(..., { targetHeight })`. Turn it off with `harmonize: false` when
the facings really are different sizes on purpose.

**Outlier frames.** Inside one facing, a cell drawn as a thin sliver is not a scaling problem — it is
another drawing, and a `walk` row with one profile cell in it flickers mid-cycle. `frameOutliers()` compares
each frame's ink `width`/`height` against the facing's own medians (`width < 78%` → `narrow`,
`height` out by more than 12% → `tall`/`short`), and the run reports them by number, with both sizes:

```
- 离群帧：第 3 帧 42×100（本方向中位 58×100，narrow）；第 7 帧 45×100（本方向中位 58×100，narrow）
```

`repairOutliers: true` then swaps a flagged frame for the frame closest to those medians (a held frame,
which is what a hand-animated walk does anyway — no pixels are invented) and writes every replacement into
the report. It is off by default: the measurement is reported either way, and a run that silently replaced
frames would make its own report a lie.

The report gains a **`## 跨方向一致性`** table so the set can be checked at a glance — median frame height,
median width, median coverage, closure and flagged frames, one row per facing — which is where a 109px row
next to a 93px row is obvious instead of a feeling.

## One palette for the run, and the grid that was actually drawn

Two more measured facts, both of them about what a model really returns rather than what it was asked for.

**`palette: N` — one palette for the whole run.** A model draws in gradients: one 4-way run measured
**35,585 distinct colours** in 32 frames, and each facing had invented its own slightly different blues,
so the set read as four characters in four shades. Quantizing per frame is worse — the palette then changes
frame to frame and the colour shimmers across the cycle. So `palette: 24` collects every opaque pixel of
every drawn frame of every facing into one buffer, quantizes it **once**, and maps every frame onto that
palette (nearest neighbour in RGB). Alpha is never touched: pixels at 0 stay 0, so the silhouettes, the
alignment and the frame count are the same before and after. Measured on that run: 24 colours out,
99.9% of opaque pixels moved, worst single-channel shift 58/255.

Read it as a quality dial, not a compression trick: 16–32 is what a pixel-art sheet wants, and a
`generate_image`-style gradient portrait wants it off (the default `0` leaves the model's colours alone).
It is a per-call argument **and** a panel default: 设置 → 出图默认值 → `颜色数上限（palette）`, so a model
that says nothing inherits the cap and a call that passes `palette` overrides it for that run.

**The grid is counted, not assumed.** Asked for a `4×2` sheet, qwen-image-3.5 answered **five figures per
row** on a 2048×1024 canvas on one facing and four on the others. A 4-column slice then cut one figure plus
a slice of its neighbour: frames measured `128×71` against a `74×104` median and were reported as "short"
outliers, while the atlas showed a knight next to half a knight. `detectColumns()` now counts ink runs per
row band (a gap wider than 0.8% of the sheet width separates figures; a run narrower than 1% is a speck)
and, when the count differs from the request, slices by what was drawn:

```
grid: the sheet holds 5 figures per row (5/5), not the 4 asked for — sliced by what is drawn, so 10 frames rather than 8
```

Rows are taken as given: a model gets the number of rows right far more often than the columns, and
detecting both at once multiplies the ways the two can disagree. The measurement carries the event as
`regrid` (`direction`, `requested`, `detected` per row), so a run never silently reinterprets the request.

## The loop numbers

A cycle is judged by three measured things, all reported per facing:

| Number | What it says | What a person does about it |
|---|---|---|
| `closure` | overlap between the **last** frame and the **first** — the seam the animation jumps across | under 25% it pops on every wrap: reorder poses or reroll that facing |
| `steps` (min–max) | overlap between each frame and the next | a max/min ratio over 4 means one gap is much bigger than the rest — a hitch, not a cycle |
| `repeats` | adjacent pairs at ≥ 97% overlap | that limb freezes for a frame; usually a duplicated cell |

`-anim.gif` is where these numbers become visible: it exists so the cycle can be judged by eye without
opening eight PNGs. It is one palette for the whole cycle (per-frame palettes shimmer) and one transparent
index taken from the quantizer, because GIF has one-bit alpha and a sprite sheet's background is already
floored to 0. Do not ship the GIF as the game asset — it is a preview.

## What the result reports, and why

| Number | Meaning |
|---|---|
| `cellsWithArt`, `emptyCells` | the sheet is missing frames |
| `clippedCells` | the grid cut those frames, or the character is wider than a cell |
| `baselineSpread` | frame bottoms' spread **before** alignment, measured as each frame's gap to its own cell's bottom (an absolute y would report one cell height of "drift" on a perfect sheet) |
| `bottoms` | each frame's bottom ink row **after** alignment: one distinct value means one ground line |
| `scales` | each frame's own factor; uneven values mean the frames came back at different sizes |
| `veil` | the alpha histogram: `median`, `fraction`, `zeroFraction` (a genuinely cut-out sheet has most pixels at 0), `floored` |
| `regrid` | facings where the sheet held a different number of figures per row than the prompt asked for, and were sliced by what was drawn |
| `palette` | `requested` / `colors` / `before` (distinct colours going in) / `movedFraction` / `maxShift`, when `palette` was set |
| `consistency` | pairwise silhouette overlap: `min`/`mean` over the whole frame (a *pose* number — a walk moves its legs), `bodyMin`/`bodyMean` over each frame's top 55% (an *identity* number) |

A low whole-frame overlap is normal for a cycle and is **not** treated as a failure; the warning line
fires only when frames barely resemble each other at all (< 0.32), and the honest verdict on poses is the
contact sheet, which the model is told to look at.

## Command line

```
DASHSCOPE_API_KEY=sk-... npm run verify:sheet -- --frames 8 --frameSize 128 --action walk --name knight
```

Flags: `--frames`, `--frameSize`, `--provider`, `--size`, `--action`, `--anchor`, `--normalize none|height`,
`--palette N`, `--directions down,left,right,up|4`, `--name`, `--prompt`. Each run is one billed call per drawn facing
(three for a four-way set, since `right` is mirrored), two with `--anchor`.

Measured on the live endpoint, 2027-01-01, `--frames 8 --frameSize 128`:

| Run | Size | Cells | Veil | Drift before | Scale | Overlap (pose / body) |
|---|---|---|---|---|---|---|
| free prompt, 8 frames | 2048x1024 | 8/8 | 70.8% @ α4 | 6px | 0.333 | 0.40 / — |
| `--action walk` | 2048x1024 | 8/8 | 83.4% @ α5 | 32px | 0.333 | 0.41 / — |
| `--action walk` | 1536x1024 | 8/8 | 82.8% @ α6 | 27px | 0.333 | 0.44 / 0.34 |
| `--action walk --anchor` | 1536x1024 | 8/8 | 60.3% @ α1 | 21px | 0.300 | 0.33 / 0.22 |

Every run landed 8/8 cells with art, none clipped, and one ground line after alignment.

Two four-way runs on 2027-01-02, both `--directions 4 --action walk --palette 24`, 3 billed calls each:

| Run | Frames | Colours out | Identity overlap (bodyMin / bodyMean) | Facing closure (down / left / up) |
|---|---|---|---|---|
| `knight-pal24` | 32 (left facing sliced 4 across while it drew 5) | 24 of 38,549 | 0.00 on `left` (two frames read as different drawings) | 54% / 77% / 66% |
| `knight-regrid` | 32, every facing 4 across | 24 of 35,585 | 0.301 / 0.711 | 69% / 90% / 73% |

The second run is what the two fixes above bought: no slivers, one palette across four facings, a `left`
row that closes at 90% instead of 77%, and still one outlier (`left_7` narrow) rather than four. `--anchor`
(one extra call: draw the character once, then use it as the sheet's reference) is what keeps the
character identical across cells — in the contact sheets the anchored run is the same helmeted knight
with a plume in all eight cells, while the text-only runs drift in helmet shape and body proportion.
`2048x1024` also answered `HTTP 503` twice in a row at one point; the request retried and the sheet
arrived, which is why the HTTP default is three retries with 1s/4s/12s backoff — a 0.7s/2.1s window was
measured to be too short: two four-way runs in a row died on the second facing and the same request would
have cleared inside a minute.

## Offline check

`npm run check:sheet` — 93 checks, no key, no network. Synthetic sheets are drawn here with known
rectangles: the veil at alpha 5, one cell knowingly empty, one figure knowingly wider than its cell,
frames knowingly 33% apart in height; plus an asymmetric mark to prove the mirror flips the right way, a
two-row stack to prove the atlas bands, and a GIF that has to come out as real GIF89a bytes. The pipeline has to find all of it, floor the veil, align the
baselines, keep the frames on a pixel grid, and round-trip PNG without touching a pixel.
