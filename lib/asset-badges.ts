import type { AssetCandidate, PixelBox } from "./asset-candidates.ts";

/** Prefer nearby whitespace. An opaque ID over the next word can invalidate
 * the entire exercise even when the stored image crop itself is perfect. */
export function assetBadges(
  data: Uint8Array, width: number, height: number, candidates: Array<AssetCandidate & { displayLabel?: string }>,
) {
  const placed: PixelBox[] = [];
  for (const c of candidates) {
    const w = Math.min(width, Math.max(46, (c.displayLabel ?? c.id).length * 10 + 5));
    const h = Math.min(height, 21);
    const points = [
      [c.x + c.width + 2, c.y], [c.x - w - 2, c.y], [c.x, c.y - h - 2],
      [c.x + c.width - w, c.y - h - 2], [c.x, c.y + c.height + 2],
      [c.x + c.width - w, c.y + c.height + 2], [c.x + c.width + 2, c.y + c.height - h],
      [c.x - w - 2, c.y + c.height - h],
    ];
    let best = Infinity;
    let position: PixelBox = { x: 0, y: 0, width: w, height: h };
    for (const [left, top] of points) {
      const x = Math.min(width - w, Math.max(0, Math.round(left)));
      const y = Math.min(height - h, Math.max(0, Math.round(top)));
      const overlap = (b: PixelBox) => Math.max(0, Math.min(x + w, b.x + b.width) - Math.max(x, b.x))
        * Math.max(0, Math.min(y + h, b.y + b.height) - Math.max(y, b.y));
      let score = candidates.reduce((n, box) => n + overlap(box), 0) + placed.reduce((n, box) => n + overlap(box) * 3, 0);
      for (let j = y; j < y + h && score < best; j++) {
        for (let i = x; i < x + w; i++) if (data[j * width + i] < 220) score++;
      }
      if (score < best) { best = score; position = { x, y, width: w, height: h }; }
      if (!score) break;
    }
    placed.push(position);
  }
  return placed;
}
