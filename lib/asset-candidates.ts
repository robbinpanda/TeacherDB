import sharp from "sharp";
import { findInkComponents } from "./ink-components.ts";
import { normalizePageInkLuminance } from "./page-background.ts";
import type { PdfFigurePage } from "./pdf-figure-boxes.ts";
import { assetBadges } from "./asset-badges.ts";
import { chemistryFigures } from "./chemistry-figures.ts";
import { completeEdgeLabels, completeMathLabels } from "./asset-edge-labels.ts";
import { geographyFigures } from "./geography-figures.ts";

export type PixelBox = { x: number; y: number; width: number; height: number };
export type AssetCandidate = PixelBox & {
  id: string;
  /** Pixel evidence from two aligned map captions, never supplied by the model. */
  pairedPanel?: PixelBox;
};

/** Connected ink gives real pixel boundaries; the model only chooses semantic ownership. */
export async function detectAssetCandidates(bytes: Buffer, options?: { subject?: string; pdf?: PdfFigurePage }): Promise<{ width: number; height: number; candidates: AssetCandidate[] }> {
  const { data: rawData, info } = await sharp(bytes, { limitInputPixels: 12_000_000 }).flatten({ background: "white" }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const { data, normalized } = normalizePageInkLuminance(rawData, width, height);
  const rawComponents = findInkComponents(data, width, height);
  const scale = width / 982;
  // On photographed pages, drop full-page/margin shadow artifacts and thin full-column divider rules
  // before core selection and nearby-label merging so they never swallow adjacent figures.
  const components = normalized
    ? rawComponents.filter((c) => !(
      c.width > width * 0.92 || c.height > height * 0.92
      || (c.width > width * 0.85 && c.height > height * 0.5)
      || (c.height > height * 0.85 && c.width > width * 0.5)
      || (c.height > height * 0.45 && (c.width < 40 * scale || (c.width < width * 0.15 && c.area / (c.width * c.height) < 0.08)))
      || (c.width > width * 0.65 && (c.height < 30 * scale || (c.height < height * 0.15 && c.area / (c.width * c.height) < 0.08)))
    ))
    : rawComponents;
  const cores = components.filter((c) => c.width >= 60 * scale && c.height >= 45 * scale && c.area >= 160 * scale * scale);
  // Stem-and-leaf plots have one thin divider and disconnected digits, not an outer frame.
  for (const divider of components.filter((c) => c.width <= 5 * scale && c.height >= 60 * scale)) {
    const digits = components.filter((c) => c !== divider && c.width <= 35 * scale && c.height <= 30 * scale
      && c.x >= divider.x - 30 * scale && c.x + c.width <= divider.x + 190 * scale
      && c.y >= divider.y - 4 * scale && c.y + c.height <= divider.y + divider.height + 4 * scale);
    if (digits.length < 8) continue;
    const x = Math.min(divider.x, ...digits.map((c) => c.x));
    const right = Math.max(divider.x + divider.width, ...digits.map((c) => c.x + c.width));
    cores.push({ x, y: divider.y, width: right - x, height: divider.height,
      area: divider.area + digits.reduce((sum, c) => sum + c.area, 0) });
  }
  const candidates: Array<AssetCandidate & { framedTable: boolean }> = [];
  const pad = Math.max(3, Math.round(4 * scale));
  for (const core of cores) {
    const horizontalEdge = (y: number) => {
      let count = 0;
      for (let x = core.x; x < core.x + core.width; x++) if (data[y * width + x] <= 220) count++;
      return count >= core.width * 0.9;
    };
    const framedTable = [0, 1, 2].some((offset) => horizontalEdge(core.y + offset))
      && [0, 1, 2].some((offset) => horizontalEdge(core.y + core.height - 1 - offset));
    // Do not cascade through nearby letters: that can absorb a whole text line.
    // A closed table already contains its labels; nearby headers must stay outside.
    const margin = framedTable ? 0 : 8 * scale;
    const nearby = components.filter((c) => c.x < core.x + core.width + margin && c.x + c.width > core.x - margin
      && c.y < core.y + core.height + margin && c.y + c.height > core.y - margin);
    const x = Math.max(0, Math.min(...nearby.map((c) => c.x)) - pad);
    const y = Math.max(0, Math.min(...nearby.map((c) => c.y)) - pad);
    const right = Math.min(width, Math.max(...nearby.map((c) => c.x + c.width)) + pad);
    const bottom = Math.min(height, Math.max(...nearby.map((c) => c.y + c.height)) + pad);
    if (candidates.some((c) => Math.abs(c.x - x) + Math.abs(c.y - y) + Math.abs(c.width - (right - x)) + Math.abs(c.height - (bottom - y)) < 12 * scale)) continue;
    candidates.push({ id: String(candidates.length + 1), x, y, width: right - x, height: bottom - y, framedTable });
  }
  // Finish automatic crops after deduplication so nearby labels cannot shift candidate IDs.
  const completed = candidates.map(({ framedTable, ...box }) =>
    framedTable ? box : completeEdgeLabels(box, components, width, height, scale, pad));
  // Bound optional layout searches on unusually noisy scans, reusing the same connected ink.
  if (components.length <= 4_000 && completed.length <= 96 && components.length * completed.length <= 100_000) {
    if (options?.subject === "数学") return { width, height,
      candidates: completed.map(box => completeMathLabels(box, components, width, height, scale, pad)) };
    if (options?.subject === "地理") return { width, height,
      candidates: geographyFigures(completed, components, width, height, scale, pad) };
  }
  if (options?.subject !== "化学") return { width, height, candidates: completed };
  const ink = findInkComponents(data, width, height, 1);
  const pdf = options.pdf;
  let embedded: PixelBox[] = [];
  if (pdf && Math.abs(width / pdf.width - height / pdf.height) < 0.01) {
    const sx = width / pdf.width, sy = height / pdf.height;
    embedded = pdf.boxes.map(b => ({ x: b.x * sx, y: b.y * sy, width: b.width * sx, height: b.height * sy }));
  }
  return { width, height, candidates: chemistryFigures({ width, height, coarse: components, ink,
    candidates: completed, embedded }) };
}

export async function annotateAssetCandidates(bytes: Buffer, candidates: Array<AssetCandidate & { displayLabel?: string }>) {
  const { data: rawData, info: { width, height } } = await sharp(bytes, { limitInputPixels: 12_000_000 })
    .flatten({ background: "white" }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { data } = normalizePageInkLuminance(rawData, width, height);
  const badges = assetBadges(data, width, height, candidates);
  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${candidates.map((c, i) => {
    const color = c.displayLabel ? "#007c69" : "#d000a0";
    const b = badges[i];
    const label = (c.displayLabel ?? c.id).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return `<rect x="${c.x}" y="${c.y}" width="${c.width}" height="${c.height}" fill="none" stroke="${color}" stroke-width="2"/><rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" fill="white" fill-opacity="0.86"/><text x="${b.x + 2}" y="${b.y + 16}" font-size="16" fill="${color}">${label}</text>`;
  }).join("")}</svg>`;
  return sharp(bytes).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 92 }).toBuffer();
}
