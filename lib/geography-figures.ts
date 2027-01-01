import type { AssetCandidate, PixelBox } from "./asset-candidates.ts";
import type { InkComponent } from "./ink-components.ts";

const right = (c: PixelBox) => c.x + c.width;
const bottom = (c: PixelBox) => c.y + c.height;
const center = (c: PixelBox) => c.x + c.width / 2;
const contains = (box: PixelBox, c: PixelBox) => box.x <= c.x && right(c) <= right(box) && box.y <= c.y && bottom(c) <= bottom(box);
const overlaps = (a: PixelBox, b: PixelBox) => a.x < right(b) && right(a) > b.x && a.y < bottom(b) && bottom(a) > b.y;

function bounds(items: PixelBox[]): PixelBox {
  const x = Math.min(...items.map(c => c.x)), y = Math.min(...items.map(c => c.y));
  return { x, y, width: Math.max(...items.map(right)) - x, height: Math.max(...items.map(bottom)) - y };
}

/** Recover aligned captions, chart scales and disconnected circulation diagrams from existing ink runs. */
export function geographyFigures(boxes: AssetCandidate[], ink: InkComponent[], width: number, height: number, scale: number, pad: number) {
  const close = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance * scale + 1;
  const padded = (c: PixelBox) => {
    const x = Math.max(0, c.x - pad), y = Math.max(0, c.y - pad);
    return { x, y, width: Math.min(width, right(c) + pad) - x, height: Math.min(height, bottom(c) + pad) - y };
  };
  const expand = (box: AssetCandidate, items: InkComponent[]) => {
    const target = bounds([box, padded(bounds(items))]);
    if (contains(box, target) || ink.some(c => !overlaps(box, c) && overlaps(target, c) && !items.includes(c))) return box;
    return { ...target, id: box.id };
  };

  // Require two aligned captions, either under neighbouring panels or inside a single paired map.
  function captions(box: AssetCandidate) {
    const peers = boxes.filter(other => other !== box && !contains(other, box) && !contains(box, other)
      && Math.min(Math.abs(other.x - right(box)), Math.abs(right(other) - box.x)) < 35 * scale
      && close(bottom(box), bottom(other), 25) && Math.min(other.width, box.width) > 0.65 * Math.max(other.width, box.width));
    const inner = boxes.filter(c => c !== box && contains(box, c) && c.width > 0.25 * box.width && c.height > 0.7 * box.height);
    const paired = inner.length > 0;
    if (!peers.length && !paired) return box;
    const span = bounds([box, ...peers]);
    const row = ink.filter(c => c.x >= span.x && right(c) <= right(span) && c.y >= bottom(box) - 5 * scale
      && c.y <= bottom(span) + 18 * scale && c.height > 9 * scale && c.height <= 23 * scale
      && c.width > 8 * scale && c.width < 0.7 * span.width);
    if (row.length < 2 || row.length > 8) return box;
    const aligned = row.filter(c => row.some(other => other !== c && close(c.y, other.y, 3)
      && close(c.height, other.height, 4) && Math.abs(center(c) - center(other)) > 0.22 * span.width));
    if (aligned.length < 2 || aligned.length > 4) return box;
    const labels = aligned.filter(c => c.x > box.x && right(c) < right(box)
      && c.y >= bottom(box) - 3 * scale && c.y <= bottom(box) + 18 * scale);
    if (paired) {
      if (labels.length !== 2 || labels.some(c => c.width < 0.12 * box.width)
        || Math.abs(center(labels[1]) - center(labels[0])) < 0.35 * box.width) return box;
    } else if (labels.length !== 1 || Math.abs(center(labels[0]) - center(box)) > 0.12 * box.width) return box;
    const expanded = expand(box, labels);
    // Keep both candidates. Only an edge-to-edge panel matching one of two complete
    // captioned halves can later be redundant when the model selects both.
    if (expanded === box || inner.length !== 1 || row.length !== 2 || peers.length) return expanded;
    const panel = inner[0];
    if (panel.width < 0.3 * box.width || panel.width > 0.6 * box.width
      || !close(panel.y, box.y, 4) || !close(bottom(panel), bottom(box), 4)) return expanded;
    const left = close(panel.x, box.x, 4);
    if (!left && !close(right(panel), right(box), 4)) return expanded;
    const [a, b] = labels.sort((first, second) => first.x - second.x);
    const split = left ? right(panel) : panel.x;
    if (right(a) >= b.x || Math.abs(center(a) - (box.x + split) / 2) > (split - box.x) * 0.22
      || Math.abs(center(b) - (split + right(box)) / 2) > (right(box) - split) * 0.22) return expanded;
    const { x, y, width, height } = panel;
    return { ...expanded, pairedPanel: { x, y, width, height } };
  }

  // A regularly spaced row of ticks anchors the x-axis. Extend to the side only for a repeated y-axis scale.
  function chart(box: AssetCandidate) {
    const core = ink.filter(c => contains(box, c) && c.width >= 80 * scale && c.height >= 100 * scale
      && c.width >= 0.65 * box.width && c.height >= 0.8 * box.height);
    if (core.length !== 1) return box;
    const plot = core[0];
    const ticks = ink.filter(c => c.x >= plot.x && c.x <= right(plot) + 18 * scale + 1 && c.y >= bottom(plot)
      && c.y <= bottom(plot) + 8 * scale + 1 && c.height >= 8 * scale && c.height <= 20 * scale && c.width <= 25 * scale);
    if (ticks.length < 4 || ticks.length > 10) return box;
    ticks.sort((a, b) => a.x - b.x);
    if (ticks[0].x - plot.x > 0.3 * plot.width + 1 || right(ticks[ticks.length - 1]) < right(plot) - 8 * scale
      || ticks.slice(0, 3).some(c => c.width > 12 * scale) || ticks[2].x - ticks[1].x < 15 * scale
      || !close(ticks[2].x - ticks[1].x, ticks[1].x - ticks[0].x, 5)) return box;
    const sideTicks = ink.filter(c => c.x >= right(plot) && c.x <= right(plot) + 10 * scale
      && c.y >= plot.y - 7 * scale && c.y <= bottom(plot) - 5 * scale && c.width <= 40 * scale
      && c.height >= 8 * scale && c.height <= 18 * scale);
    if (sideTicks.length >= 4 && sideTicks.length <= 20 && sideTicks.every((c, i) => !i ||
      (c.y - sideTicks[i - 1].y >= 18 * scale && c.y - sideTicks[i - 1].y <= 36 * scale))) {
      const labels = ink.filter(c => c.x >= right(plot) && c.x <= right(plot) + 60 * scale + 1
        && c.y >= plot.y - 10 * scale - 1 && c.y <= bottom(plot) - 5 * scale && c.width <= 40 * scale && c.height <= 60 * scale);
      if (labels.length <= 32) ticks.push(...labels);
    }
    return expand(box, ticks);
  }

  const result = boxes.map(box => {
    const withCaptions = captions(box);
    return withCaptions === box ? chart(box) : withCaptions;
  });

  // Four separated arrows do not form a connected core. Append only unambiguous closed loops.
  const walls = ink.filter(c => c.height >= 60 * scale && c.height >= 4 * c.width && c.width >= 4 * scale);
  const bars = ink.filter(c => c.width >= 60 * scale && c.width >= 4 * c.height && c.height >= 4 * scale);
  if (walls.length > 48 || bars.length > 128 || bars.length < 2) return result;
  for (const left of walls) for (const rightWall of walls) {
    if (rightWall.x - right(left) < 65 * scale || !close(left.y, rightWall.y, 6) || !close(bottom(left), bottom(rightWall), 6)) continue;
    const between = bars.filter(c => c.x > right(left) && c.x - right(left) < 22 * scale
      && right(c) < rightWall.x && rightWall.x - right(c) < 22 * scale);
    const top = between.filter(c => close(bottom(c), left.y, 8));
    const base = between.filter(c => close(bottom(c), bottom(left), 10));
    if (top.length !== 1 || base.length !== 1 || !close(top[0].width, base[0].width, 8)) continue;
    const parts = [left, rightWall, top[0], base[0]];
    const frame = bounds(parts);
    if (result.some(c => overlaps(c, frame))) continue;
    const ground = ink.find(c => c.y >= bottom(frame) && c.y <= bottom(frame) + 9 * scale
      && c.height < 35 * scale && close(c.x, frame.x, 16) && close(right(c), right(frame), 16));
    if (ground) {
      const units = ink.filter(c => c.x >= right(ground) && c.x <= right(ground) + 7 * scale
        && close(c.y, ground.y, 8) && c.height <= 25 * scale && c.width < 50 * scale);
      if (units.length <= 2) parts.push(ground, ...units);
    }
    const area = padded(bounds(parts));
    if (ink.some(c => !parts.includes(c) && overlaps(c, area) && !contains(frame, c))) continue;
    result.push({ ...area, id: String(result.length + 1) });
  }
  return result;
}
