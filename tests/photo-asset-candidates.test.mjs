import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { detectAssetCandidates } from "../lib/asset-candidates.ts";
import { normalizePageInkLuminance } from "../lib/page-background.ts";

test("clean white-background page bypasses photographed normalization", () => {
  const width = 200, height = 200;
  const data = new Uint8Array(width * height).fill(255);
  for (let y = 40; y < 80; y++) for (let x = 40; x < 80; x++) data[y * width + x] = 30;
  const result = normalizePageInkLuminance(data, width, height);
  assert.equal(result.normalized, false);
  assert.equal(result.data, data);
});

test("photographed uneven-lighting page detects individual geometry diagrams instead of one full-page box", async () => {
  // Simulate a phone photo of a book page with uneven beige lighting (luminance 150-200) and two triangles.
  const width = 982, height = 1300;
  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="paper" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#c4beae"/>
        <stop offset="50%" stop-color="#b4ae9e"/>
        <stop offset="100%" stop-color="#9e9888"/>
      </linearGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#paper)"/>
    <polygon points="150,260 320,260 220,120" fill="none" stroke="#222" stroke-width="3"/>
    <line x1="220" y1="120" x2="220" y2="260" stroke="#222" stroke-width="2" stroke-dasharray="6,4"/>
    <polygon points="560,720 790,720 680,540" fill="none" stroke="#1f1f1f" stroke-width="3"/>
    <circle cx="675" cy="655" r="55" fill="none" stroke="#1f1f1f" stroke-width="2"/>
  </svg>`;
  const bytes = await sharp(Buffer.from(svg)).png().toBuffer();
  const { candidates } = await detectAssetCandidates(bytes, { subject: "数学" });
  assert.equal(candidates.length, 2, `Expected 2 distinct figure candidates, got ${JSON.stringify(candidates)}`);
  assert.ok(candidates.every(c => c.width < width * 0.5 && c.height < height * 0.5), "No candidate should swallow the whole page");
  assert.ok(candidates[0].x >= 130 && candidates[0].x <= 165);
  assert.ok(candidates[1].x >= 540 && candidates[1].x <= 580);
});
