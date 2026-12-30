import { test, expect } from '@playwright/test';
import Database from 'better-sqlite3';
import path from 'node:path';

test.use({ extraHTTPHeaders: { 'oai-authenticated-user-id': 'education-scope-browser' } });

test('switching subjects and stages isolates all three libraries and survives reload', async ({ page }) => {
  test.setTimeout(90000);
  const db = new Database(path.join(process.env.JIANTI_E2E_DATA_DIR, 'teacher-question-bank.sqlite3'));
  const stamp = new Date().toISOString();
  const scopes = [
    { subject: '数学', stage: 'middle', label: '初中', grade: '九年级' },
    { subject: '英语', stage: 'middle', label: '初中', grade: '九年级' },
    { subject: '英语', stage: 'primary', label: '小学', grade: '六年级' },
    { subject: '信息技术', stage: 'high', label: '高中', grade: '高三' },
  ];
  for (const [i, scope] of scopes.entries()) {
    const id = `scope-ui-${i}`;
    db.prepare("INSERT INTO documents (id,owner_id,name,mime_type,status,page_count,subject,grade,created_at,updated_at) VALUES (?,'education-scope-browser',?,'application/pdf','complete',0,?,?,?,?)").run(id, `${scope.label}${scope.subject}原卷`, scope.subject, scope.grade, stamp, stamp);
    db.prepare("INSERT INTO questions (id,document_id,number,type,stem,answer,page_number,bbox_json,status,needs_human_review,created_at,updated_at) VALUES (?,?,1,'fill',?,'1',1,'{}','approved',0,?,?)").run(`${id}-q`, id, `${scope.label}${scope.subject}独立题目`, stamp, stamp);
    db.prepare("INSERT INTO papers (id,owner_id,title,settings_json,created_at,updated_at) VALUES (?,'education-scope-browser',?,?,?,?)").run(`${id}-paper`, `${scope.label}${scope.subject}组卷`, JSON.stringify(scope), stamp, stamp);
  }
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  async function check(scope) {
    await expect(page.locator('.scope-trigger')).toContainText(`${scope.label} · ${scope.subject}`);
    await expect(page.locator('.wb-table tbody tr')).toHaveCount(1);
    await expect(page.locator('.wb-table')).toContainText(`${scope.label}${scope.subject}原卷`);
    await page.getByRole('button', {name:'导入试卷',exact:true}).click();
    const dialog = page.getByRole('dialog',{name:'导入试卷'});
    await expect(dialog.getByRole('region',{name:'目标题库'})).toContainText(`${scope.label} · ${scope.subject}`);
    await expect(dialog.getByLabel('学段',{exact:true})).toHaveCount(0);
    await expect(dialog.getByLabel('学科',{exact:true})).toHaveCount(0);
    await expect(dialog.getByLabel('年级',{exact:true})).toHaveValue(scope.grade);
    await dialog.getByRole('button',{name:'关闭导入',exact:true}).click();
    await page.getByRole('link', { name: '题库', exact: true }).click();
    await expect(page.locator('.question-card')).toHaveCount(1);
    await expect(page.locator('.question-card')).toContainText(`${scope.label}${scope.subject}独立题目`);
    await page.getByRole('link', { name: '试卷库', exact: true }).click();
    await expect(page.locator('.asset-table tbody tr')).toHaveCount(2);
    await expect(page.locator('.asset-table')).toContainText(`${scope.label}${scope.subject}原卷`);
    await expect(page.locator('.asset-table')).toContainText(`${scope.label}${scope.subject}组卷`);
    await page.getByRole('link', { name: '工作台', exact: true }).click();
    await expect(page).toHaveURL('http://127.0.0.1:3189/');
    await expect(page.locator('.wb-table tbody tr')).toHaveCount(1);
  }
  try {
    await page.goto('/');
    await check(scopes[0]);
    await page.locator('.scope-trigger').click();
    await page.locator('.subject-trigger').click();
    await page.getByRole('option', {name:'英语',exact:true}).click();
    await check(scopes[1]);
    if (!(await page.locator('.stage-switch').isVisible())) await page.locator('.scope-trigger').click();
    await page.locator('.stage-switch').getByRole('button',{name:'小学',exact:true}).click();
    await check(scopes[2]);
    await page.reload();
    await check(scopes[2]);
    await page.getByRole('link', {name:'题库',exact:true}).click();
    await page.locator('.scope-trigger').click();
    await page.locator('.subject-trigger').click();
    await page.getByRole('option',{name:'数学',exact:true}).click();
    await expect(page.locator('.scope-trigger')).toContainText('小学 · 数学');
    await expect(page.locator('.question-card')).toHaveCount(0);
    await page.locator('.scope-trigger').click();
    await page.locator('.stage-switch').getByRole('button',{name:'初中',exact:true}).click();
    await expect(page.locator('.question-card')).toHaveCount(1);
    await expect(page.locator('.question-card')).toContainText('初中数学独立题目');
    await page.getByRole('link', {name:'工作台',exact:true}).click();
    await page.locator('.scope-trigger').click();
    await page.locator('.subject-trigger').click();
    await page.getByRole('option',{name:'信息技术',exact:true}).click();
    if (!(await page.locator('.stage-switch').isVisible())) await page.locator('.scope-trigger').click();
    await page.locator('.stage-switch').getByRole('button',{name:'高中',exact:true}).click();
    await check(scopes[3]);
    await page.reload();
    await check(scopes[3]);
    await page.screenshot({path:'tmp/education-scope-browser.png',fullPage:true});
    expect(errors).toEqual([]);
  } finally { db.close(); }
});

test('import request retains the displayed destination when another tab changes the scope cookie', async ({page,context}) => {
  await context.addCookies([{name:'teacher-db-scope',value:encodeURIComponent(JSON.stringify({subject:'英语',stage:'primary'})),url:'http://127.0.0.1:3189'}]);
  await page.goto('/');
  await page.getByRole('button',{name:'导入试卷',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'导入试卷'});
  await expect(dialog.getByRole('region',{name:'目标题库'})).toContainText('小学 · 英语');
  await expect(dialog.getByLabel('年级',{exact:true}).locator('option')).toHaveText(['一年级','二年级','三年级','四年级','五年级','六年级']);
  await dialog.getByLabel('年级',{exact:true}).selectOption('三年级');
  await dialog.getByLabel('选择 PDF 或 Word 文件').setInputFiles({name:'scope-target.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nfixture')});
  await context.addCookies([{name:'teacher-db-scope',value:encodeURIComponent(JSON.stringify({subject:'数学',stage:'high'})),url:'http://127.0.0.1:3189'}]);
  let destination;
  await page.route(/\/api\/documents(?:\?.*)?$/,async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const incoming = route.request();
    const form = await new Request(incoming.url(),{method:'POST',headers:incoming.headers(),body:incoming.postDataBuffer()}).formData();
    destination = {subject:new URL(incoming.url()).searchParams.get('subject'),stage:new URL(incoming.url()).searchParams.get('stage'),grade:form.get('grade'),formSubject:form.get('subject')};
    await route.fulfill({json:{id:'target-fixture',status:'complete',pageCount:1,originalKey:'fixture.pdf',duplicate:true}});
  });
  await dialog.getByRole('button',{name:'开始导入',exact:true}).click();
  await expect.poll(()=>destination).toEqual({subject:'英语',stage:'primary',grade:'三年级',formSubject:'英语'});

});

test('rapid scope choices preserve the new subject before server refresh returns', async ({page,context}) => {
  const source = {subject:'数学',stage:'middle'};
  await context.addCookies([{name:'teacher-db-scope',value:encodeURIComponent(JSON.stringify(source)),url:'http://127.0.0.1:3189'}]);
  await page.goto('/');
  await expect(page.locator('.scope-trigger')).toContainText('初中 · 数学');
  let unblock;
  const held = new Promise(resolve => { unblock = resolve; });
  await page.route(request => request.searchParams.has('_rsc'), async route => {
    await held;
    await route.continue().catch(()=>undefined);
  });
  try {
    await page.locator('.scope-trigger').click();
    await page.locator('.subject-trigger').click();
    await page.getByRole('option',{name:'信息技术',exact:true}).click();
    await page.locator('.scope-trigger').click();
    await page.locator('.stage-switch').getByRole('button',{name:'高中',exact:true}).click();
    const cookie = (await context.cookies()).find(item => item.name === 'teacher-db-scope');
    expect(JSON.parse(decodeURIComponent(cookie.value))).toEqual({subject:'信息技术',stage:'high'});
  } finally {
    unblock();
    await page.unrouteAll({behavior:'wait'});
  }
  await expect(page.locator('.scope-trigger')).toContainText('高中 · 信息技术');
  await page.reload();
  await expect(page.locator('.scope-trigger')).toContainText('高中 · 信息技术');
});

test('metadata and tag APIs keep information technology aliases in the same scope', async ({request}) => {
  const owner = 'education-scope-browser';
  const db = new Database(path.join(process.env.JIANTI_E2E_DATA_DIR, 'teacher-question-bank.sqlite3'));
  const stamp = new Date().toISOString(), id = 'scope-api-it-test';
  try {
    db.prepare("INSERT INTO documents (id,owner_id,name,mime_type,status,page_count,subject,grade,created_at,updated_at) VALUES (?,?,'测试原卷','application/pdf','complete',0,'数学','高二',?,?)").run(id,owner,stamp,stamp);
    const headers = {'oai-authenticated-user-id':owner};
    db.prepare("INSERT INTO tag_catalog (id,owner_id,subject,stage,name,created_at) VALUES ('legacy-alias-tag',?,'信息科技','high','历史别名标签',?)").run(owner,stamp);
    db.prepare("INSERT INTO tag_catalog (id,owner_id,subject,stage,name,created_at) VALUES ('another-owner-tag','scope-unrelated-owner','计算机','high','其他教师标签',?)").run(stamp);
    const metadata = await request.patch('/api/documents/'+id,{headers,data:{subject:'计算机'}});
    expect(metadata.ok()).toBeTruthy();
    expect(db.prepare('SELECT subject FROM documents WHERE id=?').get(id).subject).toBe('信息技术');
    const tag = await request.post('/api/tag-catalog',{headers,data:{subject:'计算机',stage:'high',name:'合成代码测试标签'}});
    expect(tag.status()).toBe(201);
    const canonical = await request.get('/api/tag-catalog?subject='+encodeURIComponent('信息技术')+'&stage=high',{headers});
    const tags = (await canonical.json()).tags;
    expect(tags).toContainEqual({name:'合成代码测试标签',isPreset:false});
    expect(tags).toContainEqual({name:'历史别名标签',isPreset:false});
    expect(tags).not.toContainEqual({name:'其他教师标签',isPreset:false});
    const legacy = await request.get('/api/tag-catalog?subject='+encodeURIComponent('信息科技')+'&stage=high',{headers});
    expect((await legacy.json()).tags).toEqual(tags);
    expect(db.prepare('SELECT subject FROM tag_catalog WHERE owner_id=? AND name=?').get(owner,'合成代码测试标签').subject).toBe('信息技术');
    expect((await metadata.json()).subject).toBe('信息技术');
  } finally {db.close();}
});

test('paper template aliases are saved and discovered in the canonical scope', async ({request}) => {
  const headers = {'oai-authenticated-user-id':'education-scope-browser'};
  const config = {notice:'', infoFields:[], compact:false, sections:[{id:'code',title:'程序设计',scoreDetail:'每题 5 分',acceptedTypes:['answer'],defaultScore:5}]};
  const created = await request.post('/api/paper-templates',{headers,data:{id:'scope-alias-template',subject:'信息科技',stage:'high',name:'合成模板',config}});
  expect(created.status()).toBe(201);
  const canonical = await request.get('/api/paper-templates?subject='+encodeURIComponent('信息技术')+'&stage=high',{headers});
  expect((await canonical.json()).templates).toEqual(expect.arrayContaining([expect.objectContaining({id:'scope-alias-template',subject:'信息技术'})]));
  const alias = await request.get('/api/paper-templates?subject='+encodeURIComponent('计算机')+'&stage=high',{headers});
  expect((await alias.json()).templates).toEqual(expect.arrayContaining([expect.objectContaining({id:'scope-alias-template',subject:'信息技术'})]));
});
