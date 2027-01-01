import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { detectAssetCandidates } from "../lib/asset-candidates.ts";
import { assetBadges } from "../lib/asset-badges.ts";

// All coordinates describe one vector page. Rasterise independently at each
// resolution, with no dependency on installed fonts, scanned papers or OCR.
const W = 982, H = 620;
const scales = [0.5, 1, 1.5, 2];
const line = d => '<path d="' + d + '" fill="none" stroke="black" stroke-width="2"/>';
const mark = (x, y, w, h) => '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"/>';
const glyphs = (x, y, n) => Array.from({ length: n }, (_, i) => mark(x + i * 19, y, 11, 15)).join("");
const frame = (x, y, w, h) => line(`M${x} ${y}h${w}v${h}h-${w}Z`);
function ring(x, y, radius = 22) {
  return `<g transform="translate(${x} ${y}) scale(${radius / 22})">` +
    line("M0 12L22 0L44 12V36L22 48L0 36Z M6 15L22 6 M39 16V32 M22 42L6 33") + "</g>";
}
function orbital(x, y, h) {
  const cell = start => frame(start, y, 28, h) + line(`M${start + 14} ${y + h - 4}V${y + 5}l-4 5m4 -5l4 5`);
  return [x, x + 40, x + 68, x + 96].map(cell).join("");
}
function scheme(y) {
  return [180, 360, 540].map(x => ring(x, y, 35)).join("") +
    [270, 450].map(x => line(`M${x} ${y + 40}h70l-6 -3m6 3l-6 3`)).join("");
}

async function raster(drawing, scale) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W * scale}" height="${H * scale}" viewBox="0 0 ${W} ${H}">
    <rect width="100%" height="100%" fill="white"/>${drawing}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function locate(drawing, scale, boxes = []) {
  const page = await raster(drawing, scale);
  const { width, height, candidates } = await detectAssetCandidates(page, {
    subject: "化学", pdf: { width: W, height: H, boxes },
  });
  assert.deepEqual([width, height], [W * scale, H * scale]);
  assert.equal(new Set(candidates.map(c => c.id)).size, candidates.length);
  return candidates.map(c => {
    assert.ok(c.width > 0 && c.height > 0 && c.x >= 0 && c.y >= 0 && c.x + c.width <= width && c.y + c.height <= height);
    return { left: c.x / scale, top: c.y / scale, right: (c.x + c.width) / scale, bottom: (c.y + c.height) / scale };
  });
}

// Assert inclusion of the actual strokes, not a particular padding heuristic.
function contains(box, x, y, right, bottom) {
  assert.ok(box.left <= x && box.top <= y && box.right >= right && box.bottom >= bottom,
    JSON.stringify({ box, expectedInk: [x, y, right, bottom] }));
}

test("行内结构式保留上标和末端键，左右正文不进入候选框", async () => {
  const inline = glyphs(90, 128, 6) + ring(205, 95) + mark(255, 98, 10, 3) + glyphs(271, 128, 6);
  const tall = glyphs(105, 157, 5) + ring(200, 90, 38) + glyphs(280, 157, 8);
  for (const scale of scales) {
    const boxes = await locate(inline, scale);
    assert.equal(boxes.length, 1);
    contains(boxes[0], 205, 95, 265, 143);
    assert.ok(boxes[0].left >= 196 && boxes[0].right <= 271);
    const large = await locate(tall, scale);
    assert.equal(large.length, 1);
    contains(large[0], 200, 90, 276, 172);
    assert.ok(large[0].left >= 192 && large[0].right <= 280);
  }
  const ordinary = await detectAssetCandidates(await raster(inline, 1), { subject: "语文" });
  assert.deepEqual(ordinary.candidates, []);
});

test("并排的两个轨道选项各保留单格和三联格，不遗漏小图、不跨选项拼接", async () => {
  for (const scale of scales) for (const height of [28, 32]) {
    const boxes = await locate(orbital(180, 95, height) + orbital(420, 95, height), scale);
    assert.equal(boxes.length, 2, "scale=" + scale + ", height=" + height);
    contains(boxes[0], 180, 95, 304, 95 + height);
    contains(boxes[1], 420, 95, 544, 95 + height);
    assert.ok(boxes[0].right < boxes[1].left);
  }
});

test("连续多行反应箭头保留两行和短标注，下方正文另起", async () => {
  const drawing = scheme(100) + scheme(198) + glyphs(240, 282, 2) + glyphs(210, 320, 18);
  for (const scale of scales) {
    const boxes = await locate(drawing, scale);
    assert.equal(boxes.length, 1);
    contains(boxes[0], 180, 100, 610, 297);
    assert.ok(boxes[0].bottom <= 320);
  }
});

test("两行之间出现靠左的下一题编号，即使紧挨第二行也要分开", async () => {
  for (const scale of scales) for (const y of [204, 208]) {
    const boxes = await locate(scheme(100) + glyphs(48, 184, 2) + scheme(y), scale);
    assert.equal(boxes.length, 2, "scale=" + scale + ", y=" + y);
    contains(boxes[0], 180, 100, 610, 176);
    contains(boxes[1], 180, y, 610, y + 76);
    assert.ok(boxes.every(box => box.left > 78));
    assert.ok(boxes[0].bottom < boxes[1].top);
  }
});

test("原生 PDF 图框优先整合离散结构，真正分栏的两幅图仍保留两个候选框", async () => {
  const native = { x: 150, y: 83, width: 440, height: 86 };
  const drawing = ring(170, 100) + ring(320, 100) + ring(485, 100);
  const panels = frame(100, 100, 180, 140) + frame(345, 100, 180, 140);
  for (const scale of scales) {
    assert.equal((await locate(drawing, scale)).length, 3);
    const whole = await locate(drawing, scale, [native]);
    assert.equal(whole.length, 1);
    contains(whole[0], 170, 100, 529, 148);
    const parts = await locate(panels, scale, [{ x: 95, y: 95, width: 435, height: 150 }]);
    assert.equal(parts.length, 2);
    contains(parts[0], 100, 100, 280, 240);
    contains(parts[1], 345, 100, 525, 240);
    assert.ok(parts[0].right < parts[1].left);
  }
});

test("图框左右跨界的单位沿基线补全，不能顺带吸收另一行正文", async () => {
  const axes = line("M300 240H500 M360 240V80 M365 210L420 140L470 105");
  const right = mark(496, 154, 10, 16) + mark(511, 154, 8, 16) + mark(524, 154, 8, 16);
  const left = mark(294, 122, 10, 16) + mark(281, 122, 8, 16) + mark(268, 122, 8, 16);
  const native = [{ x: 300, y: 80, width: 200, height: 160 }];
  for (const scale of scales) {
    const boxes = await locate(axes + left + right, scale, native);
    assert.equal(boxes.length, 1);
    contains(boxes[0], 268, 80, 532, 240);
    const crowded = await locate(axes + left + right + glyphs(135, 158, 7), scale, native);
    assert.equal(crowded.length, 1);
    assert.ok(crowded[0].left >= 260);
    contains(crowded[0], 300, 80, 532, 240);
  }
});

test("空白页、普通正文和文字下方的空白 PDF 装饰不产生题图", async () => {
  const lines = glyphs(100, 100, 20) + glyphs(100, 137, 18);
  for (const scale of scales) {
    assert.deepEqual(await locate("", scale, [{ x: 0, y: 0, width: W, height: H }]), []);
    assert.deepEqual(await locate(lines, scale), []);
    assert.deepEqual(await locate(lines, scale, [{ x: 80, y: 90, width: 430, height: 80 }]), []);
    assert.deepEqual(await locate(glyphs(100, 100, 6), scale, [{ x: 80, y: 90, width: 140, height: 38 }]), []);
  }
});

test("靠页边与相邻的候选编号落在空白处，不相互遮挡或覆盖正文、图形", async () => {
  const candidates = [
    { id: "1", x: 0, y: 0, width: 48, height: 52 },
    ...[138, 204, 270].map((x, i) => ({ id: String(i + 2), displayLabel: "p2-" + (i + 1), x, y: 122, width: 58, height: 46 })),
    { id: "5", displayLabel: "12-200", x: 927, y: 560, width: 54, height: 59 },
  ];
  const drawing = candidates.map(c => frame(c.x, c.y, c.width, c.height)).join("") +
    glyphs(60, 97, 18) + glyphs(60, 124, 4) + glyphs(335, 124, 5) + glyphs(60, 148, 4) + glyphs(335, 148, 5);
  const data = await sharp(await raster(drawing, 1)).greyscale().raw().toBuffer();
  const badges = assetBadges(data, W, H, candidates);
  assert.equal(badges.length, candidates.length);
  for (const [i, b] of badges.entries()) {
    assert.ok(b.x >= 0 && b.y >= 0 && b.width > 0 && b.height > 0 && b.x + b.width <= W && b.y + b.height <= H);
    for (const other of [...candidates, ...badges.slice(0, i)]) {
      assert.ok(b.x + b.width <= other.x || other.x + other.width <= b.x ||
        b.y + b.height <= other.y || other.y + other.height <= b.y);
    }
    for (let y = b.y; y < b.y + b.height; y++) {
      const pixels = data.subarray(y * W + b.x, y * W + b.x + b.width);
      assert.ok(pixels.every(value => value >= 220), "编号覆盖了原文笔画");
    }
  }
});
