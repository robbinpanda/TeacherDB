import type { AssetCandidate, PixelBox } from "./asset-candidates.ts";
import type { InkComponent } from "./ink-components.ts";

const right = (c: PixelBox) => c.x + c.width;
const bottom = (c: PixelBox) => c.y + c.height;
const center = (c: PixelBox) => c.x + c.width / 2;

/** Finish math figures once, after the general pass. Never grow from an added label. */
export function completeMathLabels(box: AssetCandidate, ink: InkComponent[], width: number, height: number, scale: number, pad: number) {
  const top = box.y + pad, base = bottom(box), end = right(box);
  const band = (a: number, b: number) => ink.filter(c => right(c) > box.x && c.x < end && bottom(c) > a && c.y < b);

  // A compact counter strip above a dense square grid is part of the screenshot.
  if (Math.abs(box.width - box.height) <= 3 * scale) {
    const grid = ink.find(c => c.y === top && c.x === box.x + pad
      && Math.abs(c.width - box.width + 2 * pad) <= 2 * scale && Math.abs(c.height - box.height + 2 * pad) <= 2 * scale
      && c.area > c.width * c.height * 0.5);
    if (grid) {
      const strip = ink.find(c => Math.abs(c.x - grid.x) <= 3 * scale && Math.abs(right(c) - right(grid)) <= 3 * scale
        && bottom(c) <= top && bottom(c) >= top - 6 * scale && c.height >= 10 * scale
        && c.height <= Math.min(36 * scale, 0.3 * grid.height) && c.area > c.width * c.height * 0.25);
      if (strip && band(strip.y - pad, top).every(c => c.x >= strip.x && right(c) <= right(strip)
        && c.y >= strip.y && bottom(c) <= bottom(strip))) {
        const y = Math.max(0, strip.y - pad);
        return { ...box, y, height: base - y };
      }
    }
  }

  // A second line of category names must match several separate columns above.
  const lower = band(base, base + 14 * scale);
  const label = (c: InkComponent) => c.x >= box.x + pad && right(c) <= end - pad
    && c.height >= 8 * scale && c.height <= 22 * scale && c.width >= 6 * scale && c.width <= 42 * scale;
  if (lower.length >= 2 && lower.length <= 8 && lower.every(c => label(c) && c.y >= base - 2 * scale
    && c.y <= base + 5 * scale && Math.abs(c.y - lower[0].y) <= 2 * scale)) {
    const upper = band(base - 10 * scale, base - 3 * scale).filter(label);
    const aligned = lower.every(c => upper.some(p => Math.abs(center(p) - center(c)) <= 2 * scale
      && Math.abs(p.width - c.width) <= 3 * scale && Math.abs(p.height - c.height) <= 3 * scale
      && c.y - bottom(p) >= scale && c.y - bottom(p) <= 7 * scale));
    const edge = Math.min(height, Math.max(...lower.map(bottom)) + pad);
    if (aligned && Math.max(...lower.map(right)) - Math.min(...lower.map(c => c.x)) >= 0.45 * box.width
      && band(base, edge).every(c => lower.includes(c))) return { ...box, height: edge - box.y };
  }

  // An axis unit may end with a clipped second glyph. Refuse an isolated letter or a line of text.
  const cut = ink.filter(c => c.x < end && right(c) > end && c.y >= box.y && bottom(c) <= base);
  const glyph = (c: InkComponent) => c.width >= 9 * scale && c.width <= 22 * scale && Math.abs(c.width - c.height) <= 3 * scale;
  if (cut.length !== 1 || !glyph(cut[0]) || cut[0].y < box.y + 0.55 * box.height) return box;
  const last = cut[0];
  const pair = ink.filter(c => glyph(c) && Math.abs(c.y - last.y) <= 2 * scale && Math.abs(c.height - last.height) <= 2 * scale
    && right(c) <= last.x && right(c) >= last.x - 5 * scale);
  const edge = Math.min(width, right(last) + pad);
  if (pair.length !== 1 || ink.some(c => c !== last && right(c) > end && c.x < edge && c.y < base && bottom(c) > box.y)) return box;
  return { ...box, width: edge - box.x };
}

// A single vertical leader (solid or dashed) may stop just below its label.
// Require a compact, centered row. Never follow a line of text beyond the box.
function labelTop(box: PixelBox, ink: InkComponent[], scale: number, pad: number) {
  const inside = (c: PixelBox) => c.x >= box.x + pad && right(c) <= right(box) - pad;
  const tips = ink.filter(c => c.y === box.y + pad && inside(c) && c.width <= 4 * scale
    && c.height >= Math.max(2 * c.width, 5 * scale));
  if (tips.length !== 1) return box.y;
  const tip = tips[0];
  if (tip.height < 14 * scale && !ink.some(c => c.y >= bottom(tip) && c.y <= bottom(tip) + 6 * scale
    && Math.abs(center(tip) - center(c)) <= scale && c.width <= 4 * scale && c.height >= 5 * scale)) return box.y;
  const row = ink.filter(c => right(c) > box.x - pad && c.x < right(box) + pad
    && bottom(c) > tip.y - 27 * scale && c.y < tip.y);
  if (!row.length || row.length > 8) return box.y;
  row.sort((a, b) => a.x - b.x);
  if (row.some((c, i) => !inside(c) || c.height < 7 * scale || c.height > 21 * scale
    || bottom(c) > tip.y || bottom(c) < tip.y - 9 * scale
    || (i > 0 && c.x - right(row[i - 1]) > 6 * scale))) return box.y;
  const left = row[0].x, end = Math.max(...row.map(right)), top = Math.min(...row.map(c => c.y));
  if (end - left < 16 * scale || end - left > Math.min(90 * scale, box.width * 0.55)
    || Math.abs((left + end) / 2 - center(tip)) > 5 * scale
    || ink.some(c => right(c) > box.x && c.x < right(box) && c.y < top && bottom(c) > top - pad)) return box.y;
  return Math.max(0, top - pad);
}

/** Restore detached labels and partially cut terminals without changing candidate ownership. */
export function completeEdgeLabels(box: AssetCandidate, ink: InkComponent[], width: number, height: number, scale: number, pad: number) {
  const y = labelTop(box, ink, scale, pad);
  const result = { ...box, y, height: bottom(box) - y };
  const end = right(box), base = bottom(box);
  const cuts = ink.filter(c => c.y >= box.y && c.x >= box.x && c.x < end && c.y < base
    && (right(c) > end || bottom(c) > base));
  // Demand separated terminals, not a single clipped word or a figure number.
  if (cuts.length < 2 || cuts.length > 12 || cuts.some(c => c.width > 22 * scale || c.height > 22 * scale
    || right(c) - end > Math.min(4 * scale, c.width * 0.45) || bottom(c) < base - 9 * scale
    || bottom(c) - base > Math.min(4 * scale, c.height * 0.45))) return result;
  const terminals = cuts.filter(c => bottom(c) > base);
  if (terminals.length < 2 || Math.max(...terminals.map(right)) - Math.min(...terminals.map(c => c.x))
    < Math.max(36 * scale, box.width * 0.25)) return result;
  const last = Math.max(...cuts.map(right));
  const x1 = last > end ? Math.min(width, last + pad) : end;
  const y1 = Math.min(height, Math.max(...terminals.map(bottom)) + pad);
  if (ink.some(c => !cuts.includes(c) && c.x < x1 && c.y < y1 && right(c) > box.x
    && bottom(c) > y && (right(c) > end || bottom(c) > base))) return result;
  return { ...result, width: x1 - box.x, height: y1 - y };
}
