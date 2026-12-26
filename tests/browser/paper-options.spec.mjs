import { test, expect } from '@playwright/test';
import Database from 'better-sqlite3';
import path from 'node:path';

test.use({ extraHTTPHeaders: { 'oai-authenticated-user-id': 'paper-options-browser' }, deviceScaleFactor: 2 });

function seedChoices() {
  const db = new Database(path.join(process.env.JIANTI_E2E_DATA_DIR, 'teacher-question-bank.sqlite3'));
  const doc = crypto.randomUUID(), stamp = new Date().toISOString();
  db.prepare("INSERT INTO documents (id,owner_id,name,mime_type,status,subject,grade,created_at,updated_at) VALUES (?,'paper-options-browser','选项排版','application/pdf','complete','数学','九年级',?,?)").run(doc, stamp, stamp);
  const insert = db.prepare("INSERT INTO questions (id,document_id,number,type,stem,options_json,status,needs_human_review,page_number,bbox_json,created_at,updated_at) VALUES (?,?,?,'single',?,?,'approved',0,1,'{}',?,?)");
  const choices = [
    ['若二次根式 $\\sqrt{3-2x}$ 有意义，则 $x$ 的取值范围是（　　）。', ['$x\\ge\\frac{3}{2}$', '$x\\le\\frac{3}{2}$', '$x>\\frac{3}{2}$', '$x<\\frac{3}{2}$']],
    ['小星定点投篮，估计投中的概率为 0.4，下列说法正确的是（　　）', ['小星定点投篮1次，不一定能投中', '小星定点投篮1次，一定可以投中', '小星定点投篮10次，一定投中4次', '小星定点投篮4次，一定投中1次']],
    ['下列计算正确的是（　　）', ['$\\sqrt{2}+\\sqrt{3}=\\sqrt{5}$', '$2+\\sqrt{2}=2\\sqrt{2}$', '$\\sqrt{49-36}=\\sqrt{49}-\\sqrt{36}=1$', '$\\sqrt{2}\\div\\sqrt{3}=\\frac{\\sqrt{6}}{3}$']],
    ['下列说法正确的是（　　）', ['在相同条件下大量重复进行随机试验时，可以用频率估计概率', '一定发生', '一定不发生', '无法判断']],
  ];
  const ids = choices.map(([stem, values], index) => {
    const id = crypto.randomUUID();
    const options = values.map((content, i) => ({ key: 'ABCD'[i], content }));
    insert.run(id, doc, String(index + 1), stem, JSON.stringify(options), stamp, stamp);
    return id;
  });
  db.close();
  return ids;
}

function columnCounts(container) {
  return container.locator('.paper-options').evaluateAll(grids =>
    grids.map(grid => new Set(Array.from(grid.children, option => option.getBoundingClientRect().left)).size));
}

test('按每道题的选项实际宽度排成四列、两列或一列，公式与选项号同行', async ({ page }) => {
  const ids = seedChoices();
  await page.goto('/papers/new?ids=' + ids.join(','));
  const paper = page.locator('.paper-preview-wrap .printable-paper');
  await expect(paper).toHaveAttribute('data-pagination-ready', 'true');
  const expected = [4, 2, 2, 1];
  expect(await columnCounts(paper)).toEqual(expected);
  expect(await columnCounts(page.locator('.paper-preview-wrap .paper-measure'))).toEqual(expected);
  await paper.locator('.paper-question-content').nth(2).screenshot({ path: 'tmp/options-question-3.png' });
  const formulaOption = paper.locator('.paper-options').nth(2).locator(':scope > span').nth(2);
  await expect(formulaOption.locator('.katex')).toHaveCount(1);
  expect(await formulaOption.evaluate(option => {
    const label = option.querySelector('b').getBoundingClientRect();
    const parts = option.querySelector('.katex').getClientRects();
    return parts.length === 1 && parts[0].top < label.bottom && parts[0].bottom > label.top
      && parts[0].left >= label.right && parts[0].right <= option.getBoundingClientRect().right;
  })).toBe(true);

  await page.getByRole('button', { name: /模板排版设置/ }).click();
  const studio = page.getByRole('dialog');
  await studio.getByRole('button', { name: '题目样式' }).click();
  for (const [limit, counts] of [['1', [1, 1, 1, 1]], ['2', [2, 2, 2, 1]], ['4', expected]]) {
    await studio.getByLabel('选项排列').selectOption(limit);
    await expect.poll(() => columnCounts(paper)).toEqual(counts);
    await expect.poll(() => columnCounts(studio.locator('.printable-paper'))).toEqual(counts);
  }
  await studio.getByRole('button', { name: '页面布局' }).click();
  const layout = studio.getByRole('combobox', { name: '分栏' });
  await layout.selectOption('2');
  await expect.poll(async () => (await columnCounts(paper)).slice(1)).toEqual([1, 1, 1]);
  await layout.selectOption('1');
  await expect.poll(() => columnCounts(paper)).toEqual(expected);
  await studio.getByRole('button', { name: '关闭模板编辑器' }).click();
  await page.getByRole('button', { name: '保存试卷' }).click();
  await page.waitForURL(/\/papers\/[\w-]+$/);
  await page.emulateMedia({ media: 'print' });
  await page.goto(page.url() + '/preview');
  const print = page.locator('.printable-paper');
  await expect(print).toHaveAttribute('data-pagination-ready', 'true');
  expect(await columnCounts(print)).toEqual(expected);
});
