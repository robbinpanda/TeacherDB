import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { detectAssetCandidates } from '../lib/asset-candidates.ts';
import { geographyFigures } from '../lib/geography-figures.ts';

const rect = (x, y, width, height) => `<rect x="${x}" y="${y}" width="${width}" height="${height}"/>`;
const axes = '<path d="M100 100V200H300" stroke="black" stroke-width="2" fill="none"/>';
const bottom = box => box.y + box.height;
const right = box => box.x + box.width;

async function find(drawing, subject) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="982" height="480"><rect width="982" height="480" fill="white"/>${drawing}</svg>`;
  const bytes = await sharp(Buffer.from(svg)).png().toBuffer();
  return (await detectAssetCandidates(bytes, { subject })).candidates;
}

test('数学方格图保留等宽计数栏，短标题和相隔较远的数字不纳入', async () => {
  const grid = rect(130, 100, 124, 124);
  const top = rect(130, 74, 124, 21);
  const plain = await find(grid, '数学');
  assert.deepEqual(await find(grid + top, '数学'), [{ id: '1', x: 126, y: 70, width: 132, height: 158 }]);
  assert.deepEqual(await find(grid + top, '语文'), plain);
  // Leave three blank rows to separate the text from the strip at the detector's connectivity radius.
  for (const other of [rect(145, 74, 96, 21), rect(130, 54, 124, 21), top + rect(145, 65, 20, 6)]) {
    assert.deepEqual(await find(grid + other, '数学'), plain);
  }
});

test('数学统计图下两排类目须多列对齐，不能越过标签吸收下一行', async () => {
  const row = (y, offset = 0) => [120, 180, 240].map(x => rect(x + offset, y, 24, 16)).join('');
  const first = axes + row(205);
  const next = row(226);
  const baseline = await find(first, '数学');
  const [complete] = await find(first + next + rect(130, 258, 100, 15), '数学');
  assert.equal(bottom(complete), 246);
  assert.equal(complete.id, baseline[0].id);
  assert.equal(bottom(baseline[0]), 225);
  for (const extra of [row(226, 9), rect(120, 226, 24, 16), next + rect(160, 228, 7, 12)]) {
    assert.deepEqual(await find(first + extra, '数学'), baseline);
  }
});

test('数学横轴末端两字单位补全，拒绝吸收不齐的字或连续正文', async () => {
  const first = axes + rect(304, 175, 15, 15);
  const last = rect(322, 175, 15, 15);
  const [prior] = await find(first, '数学');
  assert.equal(right(prior), 323);
  assert.equal(right((await find(first + last, '数学'))[0]), 341);
  for (const other of [rect(322, 166, 15, 15), last + rect(340, 175, 15, 15)]) {
    assert.deepEqual(await find(first + other, '数学'), [prior]);
  }
});

test('地理并排图要求两个居中的同排图注，题干和孤立图号留在外面', async () => {
  const panels = rect(100, 130, 180, 130) + rect(304, 130, 180, 130);
  const left = rect(145, 269, 90, 16);
  const other = rect(349, 269, 90, 16);
  const plain = await find(panels, '地理');
  const titled = await find(panels + left + other + rect(120, 310, 340, 18), '地理');
  assert.deepEqual(titled.map(c => [c.id, bottom(c)]), [['1', 289], ['2', 289]]);
  assert.deepEqual(await find(panels + left, '地理'), plain);
  assert.deepEqual(await find(panels + left + rect(349, 277, 90, 16), '地理'), plain);
  assert.deepEqual(await find(panels + left + other, '物理'), plain);
});

test('地理气候图补齐横轴刻度和独立右轴图例，保留左边的选项字母间隔', async () => {
  const body = rect(100, 100, 150, 190);
  const ticks = [110, 144, 178, 212, 247].map(x => rect(x, 296, 9, 13)).join('');
  const side = [104, 134, 164, 194].map(y => rect(256, y, 26, 14)).join('');
  const labels = side + rect(293, 100, 18, 54);
  const option = rect(68, 177, 12, 14);
  const [complete] = await find(body + ticks + labels + option, '地理');
  assert.equal(complete.x, 96);
  assert.equal(right(complete), 315);
  assert.equal(bottom(complete), 313);
  const plain = await find(body, '地理');
  assert.deepEqual(await find(body + labels + option, '地理'), plain);
  assert.deepEqual(await find(body + ticks.replace(rect(144, 296, 9, 13), '') + labels, '地理'), plain);
});

test('地理断开环流图只在四边匹配时追加，保留已有候选编号和地面标记', async () => {
  const photo = rect(500, 60, 180, 90);
  const edges = [rect(120, 100, 130, 10), rect(100, 111, 11, 120), rect(265, 111, 12, 120), rect(122, 214, 127, 11)];
  const ground = rect(95, 236, 186, 17) + rect(287, 232, 24, 16);
  const full = photo + edges.join('') + ground;
  const plain = await find(photo, '地理');
  assert.deepEqual(await find(full, '地理'), [...plain, { id: '2', x: 91, y: 96, width: 224, height: 161 }]);
  for (const edge of edges) assert.deepEqual(await find(full.replace(edge, ''), '地理'), plain);
  assert.deepEqual(await find(full, '英语'), plain);
  assert.deepEqual(await find(full + rect(132, 91, 14, 6), '地理'), plain);
});

test('密集竖条避免组合搜索，地理候选数组和输入框保持原样', () => {
  const ink = Array.from({ length: 65 }, (_, i) => ({ x: i * 14, y: 100, width: 6, height: 120, area: 720 }));
  ink.push({ x: 10, y: 92, width: 120, height: 8, area: 960 }, { x: 10, y: 210, width: 120, height: 8, area: 960 });
  const boxes = Object.freeze([Object.freeze({ id: '1', x: 100, y: 300, width: 400, height: 140 })]);
  assert.deepEqual(geographyFigures(boxes, ink, 982, 480, 1, 4), boxes);
});
