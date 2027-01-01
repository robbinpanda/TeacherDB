import assert from 'node:assert/strict';
import test from 'node:test';
import { geographyFigures } from '../lib/geography-figures.ts';
import { collapseGeographyPanels } from '../lib/geography-panels.ts';
import { parseCandidateSelection } from '../lib/asset-review.ts';

function detect(side = 'right', variation = '') {
  const outer = { id: '1', x: 100, y: 60, width: 600, height: 280 };
  const inner = { id: '2', x: side === 'left' ? 100 : 400, y: 60, width: 300, height: 280 };
  const captions = [160, 460].map(x => ({ x, y: 352, width: 180, height: 18, area: 1600 }));
  if (variation === 'one') captions.pop();
  if (variation === 'uneven') captions[0].y += 9;
  if (variation === 'off-center') captions[0].x = 235;
  if (variation === 'inset') Object.assign(inner, { x: 370, y: 92, height: 230 });
  if (variation === 'nearby') captions.push({ x: 310, y: 372, width: 280, height: 20, area: 1800 });
  return geographyFigures([outer, inner], captions, 982, 1200, 1, 4).map(c => ({
    ...c, page: 1, pageWidth: 982, pageHeight: 1200, id: 'p1-' + c.id,
  }));
}

function setup(side = 'right', reversed = false) {
  const candidates = detect(side);
  const assets = candidates.map((c, i) => ({ id: c.id, kind: 'figure', role: 'question', throughNumber: null,
    label: (side === 'left' ? 1 - i : i) ? '右侧区域分布图' : '左侧地形分布图' }));
  if (reversed) assets.reverse();
  const raw = { number: '3', type: 'answer', sharedMaterial: null, options: [], sourcePages: [1], assets,
    selectedImageCount: 2, uniqueImageCount: 2, missingImages: [], needsHumanReview: false, unlocatedImages: false,
    uncertainties: [{ field: 'answer', kind: 'absent' }] };
  const selection = parseCandidateSelection(JSON.stringify(raw), candidates);
  const question = { number: raw.number, type: raw.type, page: 1, stem: '读图说明地形特征。', options: [],
    assets: selection.assets, missingImages: [], status: 'pending' };
  return { candidates, raw, question, subject: '地理' };
}

function apply({ candidates, raw, question, subject }) {
  collapseGeographyPanels(question, raw, candidates, subject);
}

test('地理双联图保留原候选，仅在本题同时选中完整图和其中一侧时合并展示', () => {
  for (const side of ['left', 'right']) for (const reversed of [true, false]) {
    const data = setup(side, reversed);
    const { question, raw, candidates } = data;
    if (reversed) raw.number = Number(raw.number);
    const before = structuredClone({ raw, candidates });
    const original = question.assets[reversed ? 1 : 0];
    assert.equal(candidates.length, 2);
    assert.equal(candidates[0].pairedPanel.x, candidates[1].x);
    assert.equal(candidates[0].y + candidates[0].height, 374);
    apply(data);
    apply(data);
    assert.deepEqual(question.assets, [{ ...original, label: '左侧地形分布图、右侧区域分布图' }]);
    assert.deepEqual({ raw, candidates }, before);
  }
});

test('单个、错位或被正文干扰的标题和局部放大图均不能建立双图证据', () => {
  for (const variation of ['one', 'uneven', 'off-center', 'inset', 'nearby']) {
    const result = detect('right', variation);
    assert.equal(result.length, 2);
    assert.equal(result[0].pairedPanel, undefined, variation);
  }
});

test('保留同页独立图、跨页或裁切后变动的子图，无法校验来源时不合并', () => {
  for (const change of [
    d => { d.subject = '数学'; },
    d => { delete d.candidates[0].pairedPanel; },
    d => { d.candidates[0].pairedPanel.x++; },
    d => { d.candidates[1].page = 2; },
    d => { d.candidates[1].pageWidth++; },
    d => { d.candidates[0].width--; },
    d => { d.candidates.push(d.candidates[1]); },
    d => { d.question.assets[1].bbox.width -= 0.01; },
    d => { d.question.assets[1].page = 2; },
    d => { d.question.assets[1].cropKey = 'saved.jpg'; },
    d => { d.question.regions = [{ page: 1, bbox: d.question.assets[1].bbox }]; },
    d => { d.raw.assets[1].bbox = d.question.assets[1].bbox; },
    d => { d.question.updatedAt = 'saved'; },
    d => { d.question.status = 'approved'; },
    d => { d.raw.assets[1].id = 'existing:manual'; },
    d => { d.raw.assets[0].id = 'p1-2'; },
    d => { d.raw.assets[0].id = 'p2-1'; },
    d => { d.raw.number = '4'; },
    d => { d.raw.assets.splice(0, 1); d.question.assets.splice(0, 1); },
    d => { d.raw.selectedImageCount = 1; },
    d => { d.raw.sourcePages = [2]; },
    d => { d.raw.missingImages.push({ page: 1 }); },
    d => { d.raw.needsHumanReview = true; },
    d => { d.raw.uncertainties.push({ field: 'stem', kind: 'unreadable' }); },
    d => { d.question.extractionIssues = [{ code: 'parts_unaligned' }]; },
  ]) {
    const data = setup();
    change(data);
    const original = structuredClone(data);
    apply(data);
    assert.deepEqual(data, original, String(change));
  }
});

test('答案图、选项、题中选择小问、共用或有范围的材料图均原样保留', () => {
  for (const change of [
    d => { d.question.type = d.raw.type = 'single'; },
    d => { d.question.options.push({ key: 'A', content: '见图' }); },
    d => { d.raw.parts = [{ key: '2', type: 'multiple' }]; },
    d => { d.question.parts = [{ key: '2', type: 'single' }]; },
    d => { d.raw.assets[1].role = d.question.assets[1].role = 'answer'; },
    d => { d.raw.assets[0].kind = d.question.assets[0].kind = 'graph'; },
    d => { d.raw.sharedMaterial = { firstNumber: '3', figureIds: ['p1-2'] }; },
    d => { d.raw.supplement = { throughNumber: '5' }; },
    d => { d.raw.assets[1].throughNumber = '4'; },
    d => { d.raw.figureRanges = [{ id: 'p1-1', throughNumber: '4' }]; },
    d => { d.question.stem = '【共用材料·原题3起】地图'; },
    ...['选项A', 'Ａ．图', '手工框选', '【材料图·卷内至4】原图', '第2问图', '参考答案', '局部放大图', '图'.repeat(80)]
      .map(text => d => { d.raw.assets[1].label = d.question.assets[1].label = text; }),
  ]) {
    const data = setup();
    change(data);
    const before = structuredClone(data);
    apply(data);
    assert.deepEqual(data, before, String(change));
  }
});
