/**
 * Adaptive local background normalization for photographed or shaded paper pages.
 * Clean digital white-background pages (60th percentile luminance >= 242) bypass
 * normalization untouched so digital PDF and Word renders keep identical ink masks.
 */
export function normalizePageInkLuminance(data: Uint8Array, width: number, height: number): {
  data: Uint8Array;
  normalized: boolean;
} {
  if (!width || !height || data.length !== width * height) {
    return { data, normalized: false };
  }
  const sampleStep = Math.max(1, Math.floor(data.length / 4096));
  const samples: number[] = [];
  for (let i = 0; i < data.length; i += sampleStep) samples.push(data[i]);
  samples.sort((a, b) => a - b);
  const p60 = samples[Math.floor(samples.length * 0.6)] ?? 255;
  if (p60 >= 242) return { data, normalized: false };

  const block = Math.max(32, Math.round(Math.min(width, height) / 24));
  const gx = Math.ceil(width / block);
  const gy = Math.ceil(height / block);
  const grid = new Float32Array(gx * gy);
  const cellValues: number[] = [];

  for (let by = 0; by < gy; by++) {
    const y0 = by * block;
    const y1 = Math.min(height, y0 + block);
    const sy = Math.max(1, Math.floor((y1 - y0) / 12));
    for (let bx = 0; bx < gx; bx++) {
      const x0 = bx * block;
      const x1 = Math.min(width, x0 + block);
      const sx = Math.max(1, Math.floor((x1 - x0) / 12));
      cellValues.length = 0;
      for (let y = y0; y < y1; y += sy) {
        const offset = y * width;
        for (let x = x0; x < x1; x += sx) cellValues.push(data[offset + x]);
      }
      cellValues.sort((a, b) => a - b);
      grid[by * gx + bx] = cellValues[Math.floor(cellValues.length * 0.85)] || 255;
    }
  }

  // Smooth the coarse paper-brightness surface so solid dark shapes inherit local paper tone.
  const smooth = new Float32Array(gx * gy);
  const neighbors: number[] = [];
  for (let by = 0; by < gy; by++) {
    for (let bx = 0; bx < gx; bx++) {
      neighbors.length = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = Math.max(0, Math.min(gy - 1, by + dy));
        for (let dx = -1; dx <= 1; dx++) {
          const nx = Math.max(0, Math.min(gx - 1, bx + dx));
          neighbors.push(grid[ny * gx + nx]);
        }
      }
      neighbors.sort((a, b) => a - b);
      smooth[by * gx + bx] = neighbors[Math.floor(neighbors.length * 0.65)] ?? 255;
    }
  }

  const out = new Uint8Array(data.length);
  for (let y = 0; y < height; y++) {
    const fy = (y + 0.5) / block - 0.5;
    const by0 = Math.max(0, Math.min(gy - 1, Math.floor(fy)));
    const by1 = Math.max(0, Math.min(gy - 1, by0 + 1));
    const ty = Math.max(0, Math.min(1, fy - by0));
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const fx = (x + 0.5) / block - 0.5;
      const bx0 = Math.max(0, Math.min(gx - 1, Math.floor(fx)));
      const bx1 = Math.max(0, Math.min(gx - 1, bx0 + 1));
      const tx = Math.max(0, Math.min(1, fx - bx0));
      const b00 = smooth[by0 * gx + bx0];
      const b10 = smooth[by0 * gx + bx1];
      const b01 = smooth[by1 * gx + bx0];
      const b11 = smooth[by1 * gx + bx1];
      const bg = (b00 * (1 - tx) + b10 * tx) * (1 - ty) + (b01 * (1 - tx) + b11 * tx) * ty;
      const px = data[rowOff + x];
      const diff = bg - px;
      const ratio = bg > 30 ? (px * 255) / bg : 255;
      out[rowOff + x] = diff >= 26 && ratio <= 205 ? Math.max(0, Math.min(220, Math.round(ratio))) : 255;
    }
  }
  return { data: out, normalized: true };
}
