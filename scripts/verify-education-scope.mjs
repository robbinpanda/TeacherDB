// Run with: node --import ./server/register.mjs --import tsx scripts/verify-education-scope.mjs
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import path from 'node:path';
const directory = path.resolve('tmp', `education-scope-${crypto.randomUUID()}`);
Object.assign(process.env, {
  JIANTI_DATA_DIR: directory, JIANTI_DEPLOYMENT_MODE: 'local', JIANTI_DATABASE_PROVIDER: 'sqlite', DATABASE_URL: '',
});
const { ensureDatabase } = await import('../db/bootstrap.ts');
const { getSqlite } = await import('../db/index.ts');
const { readModel } = await import('../server/http/read-models.ts');
const documents = await import('../server/http/handlers/documents/route.ts');
const documentDetail = await import('../server/http/handlers/documents/[documentId]/route.ts');
const questions = await import('../server/http/handlers/questions/route.ts');
const folders = await import('../server/http/handlers/question-folders/route.ts');
const paperFolders = await import('../server/http/handlers/paper-folders/route.ts');
const moves = await import('../server/http/handlers/questions/folder/route.ts');
const papers = await import('../server/http/handlers/papers/route.ts');
const bulk = await import('../server/http/handlers/documents/bulk/route.ts');
const profile = await import('../server/http/handlers/teacher-profile/route.ts');
const tags = await import('../server/http/handlers/tag-catalog/route.ts');
const { uploadDocument } = await import('../server/services/document-upload.ts');
await ensureDatabase();
const db = getSqlite(), stamp = new Date().toISOString();
const scopes = [
  {subject:'数学',stage:'middle',grade:'初三',facet:'九年级'},
  {subject:'英语',stage:'middle',grade:'九年级'},
  {subject:'数学',stage:'high',grade:'高三'},
  {subject:'数学',stage:'primary',grade:'六年级'},
  {subject:'信息技术',legacy:'计算机',stage:'higher',grade:'大专二年级',facet:'大二'},
  {subject:'思想政治',legacy:'政治',stage:'vocational',grade:'职高一年级',facet:'中职一年级'},
  {subject:'英语',stage:'adult',grade:'成人专项'},
  {subject:'美术',stage:'preschool',grade:'大班',facet:'幼儿园大班'},
];
function request({subject,stage}, route, data, owner='scope-test', method=data?'POST':'GET') {
  return new Request(`http://localhost${route}`, {method,headers:{'content-type':'application/json','oai-authenticated-user-id':owner,cookie:`teacher-db-scope=${encodeURIComponent(JSON.stringify({subject,stage}))}`},body:data ? JSON.stringify(data):undefined});
}
async function json(response, status=200) {
  const body = await response.json();
  assert.equal(response.status,status,JSON.stringify(body));
  return body;
}
async function view(scope,resource,owner) {
  return (await json(await readModel(request(scope,'/api/view',{resource},owner)))).data;
}
async function edit(scope,id,data,status=200,owner) {
  return json(await documentDetail.PATCH(request(scope,'/api/documents/'+id,data,owner,'PATCH'),
    {params:Promise.resolve({documentId:id})}),status);
}
try {
  assert.equal(path.dirname(db.name),directory);
  for (const [i, scope] of scopes.entries()) {
    db.prepare("INSERT INTO documents (id,owner_id,name,mime_type,status,page_count,subject,grade,created_at,updated_at) VALUES (?,'scope-test',?,'application/pdf','reviewing',0,?,?,?,?)").run(`d${i}`,`试卷${i}`,scope.legacy ?? scope.subject,scope.grade,stamp,stamp);
    for (const status of ['approved','pending']) db.prepare("INSERT INTO questions (id,document_id,number,type,stem,answer,page_number,bbox_json,status,needs_human_review,created_at,updated_at) VALUES (?,?,?,'fill',?,'1',1,'{}',?,0,?,?)").run(`${status}${i}`,`d${i}`,status,`题目${i}`,status,stamp,stamp);
    const folderResponse = await folders.POST(request(scope,'/api/question-folders',{name:'同名文件夹'}));
    assert.equal(folderResponse.status,201);
    scope.folderId = (await folderResponse.json()).folder.id;
    const paperFolderResponse = await paperFolders.POST(request(scope,'/api/paper-folders',{name:'同名文件夹'}));
    assert.equal(paperFolderResponse.status,201);
    scope.paperFolderId = (await paperFolderResponse.json()).folder.id;
    const response = await papers.POST(request(scope,'/api/papers',{title:`组卷${i}`,questionIds:[`approved${i}`]}));
    scope.paperId = (await json(response,201)).id;
    if (scope.legacy) {
      db.prepare("UPDATE papers SET settings_json=json_set(settings_json,'$.subject',?) WHERE id=?").run(scope.legacy,scope.paperId);
      db.prepare("UPDATE question_folders SET subject=? WHERE id=?").run(scope.legacy,scope.folderId);
      db.prepare("UPDATE paper_folders SET subject=? WHERE id=?").run(scope.legacy,scope.paperFolderId);
    }
  }
  for (const [i, scope] of scopes.entries()) {
    const docs = await json(await documents.GET(request(scope,'/api/documents')));
    assert.deepEqual(docs.documents.map(d=>d.id),[`d${i}`]);
    assert.equal(docs.unclassified,undefined);
    assert.equal(docs.documents[0].grade,scope.grade);
    assert.equal(docs.stats.approvedQuestions,1);
    const result = await json(await questions.GET(request(scope,'/api/questions')));
    assert.deepEqual(result.questions.map(q=>q.id),[`approved${i}`]);
    assert.equal(result.questions[0].source.subject,scope.subject);
    assert.equal(result.questions[0].source.grade,scope.grade);
    const bank = await view(scope,'bank');
    assert.equal(bank.stats.approved,1); assert.equal(bank.stats.papers,1);
    assert.deepEqual(bank.sources.map(s=>s.id),[`d${i}`]);
    assert.deepEqual(bank.folders.map(f=>f.id),[scope.folderId]);
    const facet = scope.facet ?? scope.grade;
    assert.deepEqual(bank.facets.grades,[{value:facet,count:1}]);
    for (const grade of new Set([facet,scope.grade])) {
      const filtered = await json(await questions.GET(request(scope,'/api/questions?grade='+encodeURIComponent(grade))));
      assert.deepEqual(filtered.questions.map(q=>q.id),[`approved${i}`]);
    }
    const library = await view(scope,'paper-library');
    assert.equal(library.papers.length,2); assert.deepEqual(library.folders.map(f=>f.id),[scope.paperFolderId]);
    assert.ok(library.papers.every(p=>p.subject===scope.subject));
    const initial = await view(scope,'document-page');
    assert.equal(initial.pagination.total,1);
    if (scope.legacy) {
      const alias = {...scope,subject:scope.legacy};
      assert.deepEqual((await view(alias,'bank')).sources,bank.sources);
      await json(await moves.PATCH(request(alias,'/api/questions/folder',{ids:[`approved${i}`],folderId:scope.folderId},undefined,'PATCH')));
      await edit(scope,`d${i}`,{paperFolderId:scope.paperFolderId});
      await edit(scope,`d${i}`,{subject:scope.subject,grade:facet});
      assert.deepEqual(db.prepare("SELECT d.subject,d.grade,d.paper_folder_id AS paper,q.folder_id AS question FROM documents d JOIN questions q ON d.id=q.document_id WHERE q.id=?").get(`approved${i}`),
        {subject:scope.legacy,grade:facet,paper:scope.paperFolderId,question:scope.folderId});
      await json(await papers.POST(request(scope,'/api/papers',{id:scope.paperId,title:'旧卷修订',questionIds:[`approved${i}`]})));
    }
  }
  const cross = await (await questions.GET(request(scopes[0],'/api/questions?documentId=d1'))).json();
  assert.equal(cross.pagination.total,0,'document links cannot bypass scope');
  assert.equal((await moves.PATCH(request(scopes[0],'/api/questions/folder',{ids:['approved0'],folderId:scopes[1].folderId}))).status,404);
  assert.equal((await papers.POST(request(scopes[0],'/api/papers',{title:'混合试卷',questionIds:['approved0','approved1']}))).status,400);
  const approval = await bulk.POST(request(scopes[0],'/api/documents/bulk',{action:'approve_all_without_review'}));
  const approvalResult = await approval.json();
  assert.equal(approval.status,200,JSON.stringify(approvalResult));
  assert.equal(approvalResult.selectedDocuments,1);
  assert.equal(db.prepare("SELECT status FROM questions WHERE id='pending1'").get().status,'pending','bulk approval cannot affect another subject');
  assert.equal(db.prepare("SELECT status FROM questions WHERE id='pending2'").get().status,'pending','bulk approval cannot affect another stage');
  db.prepare('UPDATE documents SET paper_folder_id = ? WHERE id = ?').run(scopes[3].paperFolderId, 'd3');
  db.prepare('UPDATE questions SET folder_id = ? WHERE document_id = ?').run(scopes[3].folderId, 'd3');
  const corrected = await documentDetail.PATCH(request(scopes[3],'/api/documents/d3',{grade:'高三'}),{params:Promise.resolve({documentId:'d3'})});
  assert.equal(corrected.status,200,await corrected.text());
  assert.equal(db.prepare("SELECT paper_folder_id FROM documents WHERE id='d3'").get().paper_folder_id,null);
  assert.equal(db.prepare("SELECT folder_id FROM questions WHERE id='approved3'").get().folder_id,null);
  const uploadedIds = new Set();
  for (const scope of scopes.slice(0,3)) {
    const form = new FormData();
    form.set('file',new File(['%PDF-1.4\nsame fixture'], 'same.pdf', {type:'application/pdf'}));
    form.set('subject',scope.subject); form.set('grade',scope.grade); form.set('pageCount','1');
    const uploaded = await uploadDocument('scope-test',form);
    assert.ok(uploaded.status < 300,JSON.stringify(uploaded));
    uploadedIds.add(uploaded.body.id);
    const repeated = await uploadDocument('scope-test',form);
    assert.equal(repeated.body.id,uploaded.body.id);
  }
  assert.equal(uploadedIds.size,3,'same PDF must create independent documents across scopes');
  const makeUploadRequest = (fields = {}, query = '') => {
    const form = new FormData();
    form.set('file',new File(['%PDF-1.4\ntarget fixture'], 'target.pdf', {type:'application/pdf'}));
    form.set('pageCount','1');
    for (const [key,value] of Object.entries(fields)) form.set(key,value);
    return new Request(`http://localhost/api/documents${query}`, {method:'POST',headers:{'oai-authenticated-user-id':'scope-test',cookie:`teacher-db-scope=${encodeURIComponent(JSON.stringify({subject:'英语',stage:'primary'}))}`},body:form});
  };
  const automatic = await documents.POST(makeUploadRequest());
  assert.equal(automatic.status,201);
  const automaticId = (await automatic.json()).id;
  assert.deepEqual(db.prepare('SELECT subject,grade FROM documents WHERE id=?').get(automaticId),{subject:'英语',grade:'六年级'});
  assert.equal((await documents.POST(makeUploadRequest({subject:'数学',grade:'六年级'}))).status,409);
  assert.equal((await documents.POST(makeUploadRequest({subject:'英语',grade:'高三'}))).status,409);
  const pinned = await documents.POST(makeUploadRequest({subject:'数学',grade:'高二'},'?subject='+encodeURIComponent('数学')+'&stage=high'));
  assert.equal(pinned.status,201);
  assert.deepEqual(db.prepare('SELECT subject,grade FROM documents WHERE id=?').get((await pinned.json()).id),{subject:'数学',grade:'高二'});
  const aliasUpload = await json(await documents.POST(makeUploadRequest(
    {subject:'信息科技',grade:'大专一年级',sourceTextbook:'原卷作者指定·实验讲义'},
    '?subject='+encodeURIComponent('信息技术')+'&stage=higher')),201);
  assert.deepEqual(db.prepare('SELECT subject,grade,source_textbook AS textbook FROM documents WHERE id=?').get(aliasUpload.id),
    {subject:'信息技术',grade:'大专一年级',textbook:'原卷作者指定·实验讲义'});
  const highMath = scopes[2], adultEnglish = scopes[6];
  const getProfile = async (scope,owner) => (await json(await profile.GET(request(scope,'/api/teacher-profile',undefined,owner)))).profile;
  const setEdition = async (scope,textbook) => (await json(await profile.PATCH(request(scope,'/api/teacher-profile',
    {region:'浙江',textbook,grades:['初三','九年级','成人专项']},undefined,'PATCH')))).profile;
  const labels = async (scope,owner) => (await json(await tags.GET(request(scope,'/api/tag-catalog',undefined,owner)))).tags.map(t=>t.name);
  db.prepare("INSERT INTO app_settings(owner_id,preferred_textbook,updated_at) VALUES ('scope-test','人教A版',?) ON CONFLICT(owner_id) DO UPDATE SET preferred_textbook=excluded.preferred_textbook").run(stamp);
  assert.equal((await getProfile(highMath)).textbook,'人教A版');
  assert.equal((await getProfile(scopes[0])).textbook,'');
  assert.equal((await getProfile(adultEnglish)).textbook,'');
  assert.deepEqual((await setEdition(adultEnglish,'商务英语讲义')).grades,['九年级','成人专项']);
  assert.equal((await view(adultEnglish,'bank')).profile.textbook,'商务英语讲义');
  assert.equal((await getProfile(highMath)).textbook,'人教A版');
  assert.equal((await getProfile(adultEnglish,'other')).textbook,'');
  await json(await tags.POST(request(adultEnglish,'/api/tag-catalog',{name:'工作邮件'})),201);
  const english = await labels(adultEnglish);
  assert.ok(english.includes('教材·商务英语讲义') && english.includes('工作邮件') && !english.includes('教材·人教A版'));
  for (const list of [await labels(highMath),await labels(scopes[1]),await labels(adultEnglish,'other')]) {
    assert.ok(!list.includes('工作邮件') && !list.includes('教材·商务英语讲义'));
  }
  await setEdition(highMath,'');
  assert.equal((await getProfile(highMath)).textbook,'');
  assert.ok(!(await labels(highMath)).includes('教材·人教A版'));
  assert.equal((await getProfile(adultEnglish)).textbook,'商务英语讲义');

  const beforeUnknown = (await view(scopes[0],'document-page')).pagination.total;
  const unknown = db.prepare("INSERT INTO documents (id,owner_id,name,mime_type,status,subject,grade,source_removed_at,created_at,updated_at) VALUES (?,?,?,'application/pdf','complete','经济学','初三',?,?,?)");
  unknown.run('legacy-other','other','他人的旧试卷',null,stamp,stamp);
  unknown.run('removed','scope-test','来源已移除',stamp,stamp,stamp);
  assert.equal((await view(scopes[0],'document-page')).unclassified,undefined);
  unknown.run('legacy','scope-test','待归类的旧试卷',null,stamp,stamp);
  const unclassified = await view(scopes[0],'document-page');
  assert.equal(unclassified.pagination.total,beforeUnknown,'an unknown subject must not default to math');
  assert.deepEqual(unclassified.unclassified.items,[{id:'legacy',name:'待归类的旧试卷',subject:'经济学',grade:'初三'}]);
  assert.deepEqual((await view(adultEnglish,'document-page','other')).unclassified.items.map(d=>d.id),['legacy-other']);
  const legacyList = await json(await documents.GET(request(adultEnglish,'/api/documents')));
  assert.deepEqual(legacyList.unclassified,unclassified.unclassified);
  await edit(scopes[0],'legacy',{subject:'专业实务'},404,'other');
  await edit(scopes[0],'legacy',{subject:'经济学',school:'夜校'});
  assert.match((await edit(scopes[0],'legacy',{subject:'经济学专题'},400)).error,/专业实务.*综合实践.*自定义标签/);
  assert.deepEqual(db.prepare("SELECT subject,source_school AS school FROM documents WHERE id='legacy'").get(),{subject:'经济学',school:'夜校'});
  await edit(scopes[0],'legacy',{subject:'专业实务'});
  assert.equal((await view(scopes[0],'document-page')).unclassified,undefined);
  assert.deepEqual((await view({subject:'专业实务',stage:'middle'},'document-page')).documents.map(d=>d.id),['legacy']);
  console.log('PASS: 7 stages, SSR/API isolation, aliases, grade facets, folder and paper saves, bulk approval, uploads, textbooks, custom tags and legacy classification');
} finally {
  db.close();
  rmSync(directory,{recursive:true,force:true});
}
