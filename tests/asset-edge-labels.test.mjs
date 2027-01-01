import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { detectAssetCandidates } from '../lib/asset-candidates.ts';

// Draw strokes instead of text to keep the pixel boundaries independent of installed fonts.
const mark = (x, y, width, height) => `<rect x="${x}" y="${y}" width="${width}" height="${height}"/>`;
const line = d => `<path d="${d}" stroke="black" stroke-width="2" fill="none"/>`;
async function page(drawing) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="982" height="440"><rect width="982" height="440" fill="white"/>${drawing}</svg>`;
  const bytes = await sharp(Buffer.from(svg)).png().toBuffer();
  const { candidates } = await detectAssetCandidates(bytes);
  assert.equal(candidates.length, 1);
  return candidates[0];
}

const diagram = line('M100 220V300H300V220');
const stem = mark(199, 206, 2, 34);
const dash = mark(199, 206, 2, 7);
const title = mark(184, 181, 32, 17);

test('对齐实线与虚线的短标注均完整保留，图形下边界不动', async () => {
  const solid = diagram + stem + mark(164, 181, 52, 17) + mark(220, 182, 16, 16);
  const dashed = diagram + dash + mark(199, 217, 2, 7) + title;
  for (const drawing of [solid, dashed]) {
    assert.deepEqual(await page(drawing), { id: '1', x: 95, y: 177, width: 210, height: 128 });
  }
});

test('孤立短划、邻行正文、分离词和其他引线均不足以补框', async () => {
  for (const drawing of [
    dash + title,
    stem + mark(135, 181, 130, 17),
    stem + mark(158, 181, 16, 17) + mark(226, 181, 16, 17),
    stem + title + mark(125, 164, 30, 15),
    stem + title + mark(154, 206, 2, 34),
    stem + mark(148, 181, 32, 17),
  ]) assert.equal((await page(diagram + drawing)).y, 202);
});

test('封闭表格上方紧邻的短标题与竖划不进入表内', async () => {
  const table = line('M100 220V300H300V220Z');
  assert.equal((await page(table + dash + title)).y, 215);
});

const meter = line('M120 80V189H296V80 M100 234V195H300');
const terminals = [140, 184, 228].map(x => mark(x, 231, 8, 9)).join('');
const letter = mark(300, 224, 7, 9);
test('补全多个已被截断的接线端和同排的右压边字母，保留下方空白', async () => {
  const drawing = meter + terminals + letter + mark(174, 250, 30, 14);
  assert.deepEqual(await page(drawing), { id: '1', x: 95, y: 76, width: 216, height: 168 });
});

test('紧邻图号、单个符号、右侧或下方有邻题时不扩大表盘框', async () => {
  const baseline = await page(meter);
  assert.deepEqual(baseline, { id: '1', x: 95, y: 76, width: 209, height: 162 });
  for (const drawing of [
    mark(181, 224, 15, 16) + mark(201, 226, 8, 14),
    mark(140, 231, 8, 9) + letter,
    terminals + letter + mark(308, 200, 80, 14),
    terminals + letter + mark(102, 242, 38, 17),
    terminals + mark(303, 224, 7, 9),
  ]) assert.deepEqual(await page(meter + drawing), baseline);
});
