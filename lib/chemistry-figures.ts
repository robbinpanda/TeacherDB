import type { AssetCandidate, PixelBox } from "./asset-candidates.ts";
import type { InkComponent } from "./ink-components.ts";

const right = (a: PixelBox) => a.x + a.width;
const bottom = (a: PixelBox) => a.y + a.height;
const area = (a: PixelBox) => a.width * a.height;
const overlap = (a: PixelBox, b: PixelBox) =>
  Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y));

function bounds(items: PixelBox[]) {
  let x = Infinity, y = Infinity, end = 0, base = 0;
  for (const item of items) {
    x = Math.min(x, item.x);
    y = Math.min(y, item.y);
    end = Math.max(end, right(item));
    base = Math.max(base, bottom(item));
  }
  return { x, y, width: end - x, height: base - y };
}

function inkBands(ink: InkComponent[], scale: number) {
  const bands: { y: number; base: number; items: InkComponent[] }[] = [];
  for (const item of ink) {
    const prior = bands.at(-1);
    if (prior && item.y <= prior.base + scale * 3) {
      prior.base = Math.max(prior.base, bottom(item));
      prior.items.push(item);
    } else bands.push({ y: item.y, base: bottom(item), items: [item] });
  }
  return bands;
}

// Small structural formulae often share a baseline with adjacent words.
// Use the exact connected strokes to separate the text, then include raised
// charges and short terminal bonds beside the body of the structure.
function inlineStructure(seed: PixelBox, ink: InkComponent[], scale: number) {
  const tall = seed.height > 65 * scale;
  const cutoff = bottom(seed) - 22 * scale;
  const row = ink.filter(c => c.y >= seed.y - 2 * scale && bottom(c) <= bottom(seed) + 2 * scale);
  const inside = row.filter(c => overlap(c, seed) && (!tall || c.y < cutoff || c.height > 22 * scale));
  if (!inside.length) return seed;
  let box = bounds(inside);
  for (let pass = 0; pass < 4; pass++) {
    const neighbours = row.filter(c => !overlap(c, box) && c.x <= right(box) + scale * 9 &&
      right(c) >= box.x - scale * 9 && (tall ? c.y < cutoff && c.height < 22 * scale :
        c.height <= scale * 6 && c.width <= scale * 15));
    if (!neighbours.length) break;
    box = bounds([box, ...neighbours]);
  }
  return box;
}

// A typeset axis unit can straddle the native image boundary. Start with
// a clipped glyph and follow just its short baseline, never an adjacent line.
function completeSideUnit(box: PixelBox, ink: InkComponent[], scale: number): PixelBox {
  if (box.height < 90 * scale || box.width < 80 * scale) return box;
  let result = box;
  for (const left of [true, false]) {
    const edge = left ? box.x : right(box);
    const insideHeight = (c: PixelBox) => c.y > box.y && bottom(c) < bottom(box);
    const clipped = ink.filter(c => c.x < edge && right(c) > edge && insideHeight(c));
    if (clipped.length !== 1) continue;
    const glyph = clipped[0];
    if (glyph.width > 32 * scale || glyph.height > 22 * scale || glyph.height < 5 * scale) continue;
    const row = [glyph];
    for (let i = 0; i < 3; i++) {
      const run = bounds(row);
      const next = ink.filter(c => !row.includes(c) && insideHeight(c) &&
        c.width < 23 * scale && c.height < 22 * scale && Math.abs(bottom(c) - bottom(glyph)) < 4 * scale &&
        (left ? right(c) <= run.x && run.x - right(c) <= 8 * scale : c.x >= right(run) && c.x - right(run) <= 8 * scale));
      if (next.length !== 1) break;
      row.push(next[0]);
    }
    const expanded = bounds([result, ...row]);
    if (expanded.width - result.width > 50 * scale || ink.some(c => !row.includes(c) &&
        c.y < bottom(box) && bottom(c) > box.y &&
        (left ? c.x < edge && right(c) > expanded.x - scale * 9 : right(c) > edge && c.x < right(expanded) + scale * 9))) continue;
    result = expanded;
  }
  return result;
}

// An image rectangle alone is not proof of a diagram. Ignore short runs
// of uniform text printed over an empty image, without dropping long bonds,
// arrows or a genuine table.
function isPlainText(inside: InkComponent[], image: PixelBox, scale: number) {
  if (inside.length < 5 || image.height > 68 * scale || image.width < 70 * scale ||
      inside.some(c => c.width >= 29 * scale || c.height >= 23 * scale)) return false;
  const lines = inkBands(inside, scale);
  if (lines.length > 2) return false;
  return lines.every(line => {
    const body = line.items.filter(c => c.height > 6 * scale);
    if (line.base - line.y > 22 * scale || body.length < 5) return false;
    const box = bounds(body);
    if (box.width >= 10 * box.height) return true;
    const sizes = body.map(c => c.height);
    return box.width >= 5 * box.height && Math.max(...sizes) <= 1.4 * Math.min(...sizes)
      && body.every(c => line.base - bottom(c) <= 3 * scale && c.width < c.height * 1.5);
  });
}

/** Chemistry-specific additions for inline structures, orbital choices and
 * multi-step reaction schemes. Candidates still require semantic selection.
 * Native PDF image boundaries take priority over fragments of the same figure. */
export function chemistryFigures(input: {
  width: number; height: number; coarse: InkComponent[]; ink: InkComponent[];
  candidates: AssetCandidate[]; embedded?: PixelBox[];
}): AssetCandidate[] {
  const { width, height, coarse, ink, candidates } = input;
  const scale = width / 982;
  const bands = inkBands(ink, scale);
  const accepted: PixelBox[] = [];
  function add(box: PixelBox) {
    if (box.width <= 0 || box.height <= 0 || accepted.some(c => overlap(c, box) > .8 * Math.min(area(c), area(box)))) return;
    accepted.push(box);
  }
  for (const box of input.embedded ?? []) {
    const inside = ink.filter(c => overlap(c, box) > .75 * area(c));
    if (!inside.length) continue;
    // One bitmap may contain adjacent, independently labelled panels. A
    // full-height gutter must separate two substantial drawing components.
    const image = bounds(inside);
    // Transparent/blank decorations can sit underneath a line of ordinary text.
    if (isPlainText(inside, image, scale)) continue;
    const panels = candidates.filter(c => overlap(c, image) > .8 * area(c) &&
      c.width > image.width * .25 && c.height > image.height * .3 && c.height > 100 * scale);
    const divide = panels.find(a => panels.some(b => b.x - right(a) > 18 * scale));
    const split = divide && right(divide);
    if (split && !inside.some(c => right(c) > split && c.x < split + 12 * scale)) {
      const left = inside.filter(c => right(c) <= split);
      const rightSide = inside.filter(c => c.x > split);
      if (left.length && rightSide.length) {
        add(bounds(left));
        add(bounds(rightSide));
        continue;
      }
    }
    add(completeSideUnit(image, ink, scale));
  }
  const seeds = coarse.filter(c => c.width >= 18 * scale && c.height >= 31 * scale && c.area >= 65 * scale * scale);
  const large = candidates.filter(c => c.width >= 160 * scale && c.height >= 110 * scale || c.width >= 300 * scale);
  const schemes: PixelBox[] = [];
  for (const row of bands) {
    const members = seeds.filter(c => c.y >= row.y - scale && bottom(c) <= row.base + scale);
    const arrows = row.items.filter(c => c.width >= 34 * scale && c.height <= 9 * scale);
    if (!members.length || !arrows.length) continue;
    const body = bounds(members);
    const within = arrows.filter(c => c.x > body.x - (members.length > 1 ? scale * 100 : 0) && c.x < right(body) + scale * 12);
    if (!within.length || (members.length === 1 && body.width < 60 * scale)) continue;
    const cut = row.base - 21 * scale;
    // A printed question number may be separated vertically from a scheme
    // by just a few pixels. Keep it out of the drawing and break the run.
    const isNumber = (c: PixelBox) => c.x < 100 * scale && right(c) < body.x - 28 * scale &&
      c.height < 23 * scale && c.width < 35 * scale && bottom(c) <= body.y + 4 * scale;
    const parts = row.items.filter(c => !isNumber(c) && (c.y < cut || right(c) >= body.x && c.x <= right(body)) &&
      (members.length > 1 || c.x >= body.x));
    if (!parts.length) continue;
    const scheme = bounds(parts);
    if (scheme.width < scale * 180 || scheme.height > scale * 165 ||
        (members.length > 1 && scheme.width > body.width * 2.2)) continue;
    const prior = schemes.at(-1);
    if (prior && !row.items.some(isNumber) && scheme.y > bottom(prior) && scheme.y - bottom(prior) < 38 * scale &&
        scheme.height > 65 * scale && prior.height > 65 * scale &&
        !ink.some(c => c.y >= bottom(prior) && bottom(c) <= scheme.y && c.x < 100 * scale)) {
      schemes[schemes.length - 1] = bounds([prior, scheme]);
    } else schemes.push(scheme);
  }
  for (const scheme of schemes) {
    const labels = ink.filter(c => c.y >= bottom(scheme) && c.y < bottom(scheme) + 8 * scale &&
      c.x >= scheme.x && right(c) < right(scheme) && c.height <= 22 * scale);
    add(labels.length <= 8 ? bounds([scheme, ...labels]) : scheme);
  }

  // Isolated graphics can have disconnected legends, ticks or axis titles.
  for (const box of large) {
    const i = bands.findIndex(row => row.base > box.y + box.height / 2 && row.y < box.y + box.height / 2);
    const row = bands[i];
    if (!row) { add(box); continue; }
    const rowBox = bounds(row.items);
    const isolated = rowBox.width <= box.width * 1.6 && rowBox.height <= box.height * 1.5 &&
      overlap(rowBox, box) > .7 * area(box);
    const diagram = isolated ? bounds([box, rowBox]) : box;
    const next = bands[i + 1];
    if (next && next.y - row.base <= 9 * scale && next.items.length <= 12) {
      const label = bounds(next.items);
      if (label.height <= 23 * scale && label.width < .6 * box.width &&
          label.x > box.x && right(label) < right(box) && Math.abs(next.y - bottom(box)) < 12 * scale) {
        add(bounds([diagram, label]));
        continue;
      }
    }
    add(diagram);
  }

  // Form s/p orbital pairs before accepting either component on its own.
  // Otherwise a small left-hand box can suppress the entire paired option.
  const cells = coarse.filter(c => c.height >= 18 * scale && c.height <= 43 * scale && c.width >= 18 * scale);
  for (const seed of cells) {
    if (seed.width < 48 * scale || seed.width > Math.min(180 * scale, 5.5 * seed.height) || seed.height < 24 * scale) continue;
    const orbital = cells.find(c => c !== seed && c.width < .65 * seed.width &&
      Math.abs(bottom(c) - bottom(seed)) <= 4 * scale && seed.x > right(c) && seed.x - right(c) < 18 * scale);
    if (!orbital) continue;
    const pair = bounds([orbital, seed]);
    const marks = ink.filter(c => c.y >= pair.y - scale * 3 && bottom(c) <= bottom(pair) && c.x >= pair.x && right(c) <= right(pair));
    add(bounds([pair, ...marks]));
  }
  for (const seed of seeds) {
    if (accepted.some(c => overlap(c, seed) > .7 * area(seed))) continue;
    if (seed.height > 155 * scale || seed.width > 205 * scale) continue;
    add(inlineStructure(seed, ink, scale));
  }
  for (const c of candidates) add(c);
  const pad = Math.max(1, Math.round(2 * scale));
  return accepted.sort((a, b) => a.y - b.y || a.x - b.x).map((box, index) => {
    // Leave a narrow white border; never bring a word across an ink-free gap.
    let x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad);
    let end = Math.min(width, right(box) + pad), base = Math.min(height, bottom(box) + pad);
    for (const c of ink) {
      if (c.x >= end || c.y >= base || right(c) <= x || bottom(c) <= y) continue;
      if (right(c) <= box.x) x = Math.max(x, right(c));
      if (c.x >= right(box)) end = Math.min(c.x, end);
      if (bottom(c) <= box.y) y = Math.max(y, bottom(c));
      if (c.y >= bottom(box)) base = Math.min(c.y, base);
    }
    return { x, y, width: end - x, height: base - y, id: String(index + 1) };
  });
}
