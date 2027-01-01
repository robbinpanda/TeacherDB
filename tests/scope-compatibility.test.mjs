import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { canonicalEducationGrade, educationGradeVariants, gradesByStage, stageFromGrade } from "../lib/education-taxonomy.ts";
import { documentStageSql } from "../lib/education-scope.ts";
import { resolveUploadDestination } from "../lib/document-upload.ts";
import { validateSkillScope } from "../lib/teaching-skill-catalog.ts";

test("年级别名在上传、规则、前端和 SQLite 中属于同一个学段，保留原卷年级", t => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  const read = db.prepare("SELECT " + documentStageSql() + " FROM (SELECT ? AS grade) d").pluck();
  for (const [stage, grades] of Object.entries(gradesByStage)) for (const grade of grades) {
    for (const alias of educationGradeVariants(grade)) {
      assert.equal(canonicalEducationGrade(alias), grade, alias);
      assert.equal(stageFromGrade(alias), stage, alias);
      assert.equal(read.get(alias), stage, alias);
      assert.equal(validateSkillScope("计算机", alias).grade, grade);
      assert.equal(resolveUploadDestination({ subject: "信息技术", stage }, { subject: "计算机", grade: alias }).grade, alias);
    }
  }
  for (const [raw, expected] of Object.entries({
    初二: "八年级", 大班: "幼儿园大班", 小学五年级: "五年级", 高职一年级: "大一", 大专二年级: "大二",
    研一: "研究生", 硕士一年级: "研究生", 博士二年级: "研究生", 职高三年级: "中职三年级",
  })) assert.equal(canonicalEducationGrade(raw), expected);
  for (const raw of ["成人高考", "成教一年级", "继续教育"]) {
    assert.equal(read.get(raw), "adult");
    assert.equal(stageFromGrade(raw), "adult");
    assert.equal(canonicalEducationGrade(raw), undefined);
  }
  assert.throws(() => resolveUploadDestination({ subject: "信息技术", stage: "primary" }, { grade: "大专一年级" }));
});

test("预发布 v12 与现有教学画像、试卷和题库兼容", async t => {
  // Windows' sandboxed system temp path can exceed the path limit on upload.
  const root = fileURLToPath(new URL("../tmp/", import.meta.url));
  mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(path.join(root, "scope-"));
  const env = {
    JIANTI_DATA_DIR: directory, JIANTI_DEPLOYMENT_MODE: "local", JIANTI_DATABASE_PROVIDER: "sqlite", DATABASE_URL: "",
  };
  const original = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  let db;
  t.after(() => {
    if (db?.open) db.close();
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(directory, { recursive: true, force: true });
  });
  t.mock.method(globalThis, "fetch", () => assert.fail("本测试只使用本地处理函数"));
  // Bootstrap a fresh v12 in another process, then simulate a pre-release
  // v12 database without the optional column. Its ledger must not change.
  const setup = [
    'import { register } from "node:module";',
    'register("./server/server-only-loader.mjs", import.meta.url);',
    'await import("tsx/esm");',
    'const { ensureDatabase } = await import("./db/bootstrap.ts");',
    'await ensureDatabase();',
  ];
  execFileSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", setup.join("\n")], {
    cwd: fileURLToPath(new URL("../", import.meta.url)), windowsHide: true, env: process.env,
  });
  db = new Database(path.join(directory, "teacher-question-bank.sqlite3"), { fileMustExist: true });
  const ledger = () => db.prepare("SELECT * FROM schema_migrations ORDER BY version").all();
  const before = ledger();
  assert.equal(before.at(-1).version, 12);
  db.exec("ALTER TABLE app_settings DROP COLUMN preferred_textbooks_json");
  db.prepare("INSERT INTO app_settings(owner_id,preferred_textbook,preferred_region,preferred_grades_json,updated_at) VALUES (?,?,?,?,?)")
    .run("teacher", "人教A版", "浙江", JSON.stringify(["初二", "八年级"]), "now");
  db.close();

  register("../server/server-only-loader.mjs", import.meta.url);
  await import("tsx/esm");
  const { ensureDatabase } = await import("../db/bootstrap.ts");
  const { getSqlite } = await import("../db/index.ts");
  await ensureDatabase();
  db = getSqlite();
  assert.equal(path.dirname(db.name), directory);
  assert.deepEqual(ledger(), before);
  assert.equal(db.prepare("SELECT preferred_textbooks_json FROM app_settings WHERE owner_id='teacher'").pluck().get(), "{}");

  const { getBankData, getReviewData } = await import("../lib/question-repository.ts");
  const { getPaperLibrary } = await import("../lib/paper-library.ts");
  const { resolveTeachingSkill } = await import("../lib/teaching-skills.ts");
  const handler = name => import("../server/http/handlers/" + name + "/route.ts");
  const profile = await handler("teacher-profile"), tags = await handler("tag-catalog");
  const docs = await handler("documents"), document = await handler("documents/[documentId]");
  const folders = await handler("question-folders"), papers = await handler("papers");
  const paperFolders = await handler("paper-folders"), move = await handler("questions/folder"), search = await handler("questions");
  const math = { subject: "数学", stage: "high" }, adult = { subject: "英语", stage: "adult" };
  const higher = { subject: "信息技术", stage: "higher" };
  async function call(route, scope, { method = "GET", status = 200, query = {}, data, owner = "teacher", id = "old" } = {}) {
    const headers = {
      "oai-authenticated-user-id": owner, cookie: "teacher-db-scope=" + encodeURIComponent(JSON.stringify(scope)),
    };
    const body = data instanceof FormData ? data : JSON.stringify(data);
    if (data && !(data instanceof FormData)) headers["content-type"] = "application/json";
    const req = new Request("http://localhost/api/test?" + new URLSearchParams(query), { method, headers, body });
    const res = await route[method](req, { params: Promise.resolve({ documentId: id }) });
    const result = await res.json();
    assert.equal(res.status, status, result.error);
    return result;
  }

  await t.test("教材按学科和学段保存，清空不回退，老师手写的教材仍保留", async () => {
    assert.deepEqual((await call(profile, math)).profile, { region: "浙江", textbook: "人教A版", grades: ["八年级"] });
    for (const scope of [adult, { ...math, stage: "middle" }, { ...math, subject: "英语" }]) {
      assert.equal((await call(profile, scope)).profile.textbook, "");
      assert.equal((await getBankData("teacher", scope)).profile.textbook, "");
      assert.ok(!(await call(tags, scope)).tags.some(tag => tag.name.startsWith("教材·")));
    }
    const grades = Object.values(gradesByStage).flat();
    const write = (scope, textbook) => call(profile, scope, {
      method: "PATCH", data: { textbook, grades: [...grades, "初二"], region: "浙江" },
    });
    assert.deepEqual((await write(adult, "商务写作讲义")).profile.grades, grades);
    assert.equal((await call(profile, math)).profile.textbook, "人教A版");
    assert.equal((await call(profile, adult, { owner: "other" })).profile.textbook, "");
    assert.ok((await call(tags, adult)).tags.some(tag => tag.name === "教材·商务写作讲义"));
    await write(math, "");
    assert.equal((await call(profile, math)).profile.textbook, "");
    assert.equal((await call(profile, adult)).profile.textbook, "商务写作讲义");
    assert.ok(!(await call(tags, math)).tags.some(tag => tag.name === "教材·人教A版"));
    assert.equal(db.prepare("SELECT preferred_textbook FROM app_settings WHERE owner_id='teacher'").pluck().get(), "人教A版");
    await call(tags, adult, { method: "POST", status: 201, data: { name: "补充课程" } });
    const custom = async (scope, owner) => (await call(tags, scope, { owner })).tags.filter(tag => !tag.isPreset).map(tag => tag.name);
    assert.deepEqual(await custom(adult), ["补充课程"]);
    assert.deepEqual(await custom(math), []);
    assert.deepEqual(await custom(adult, "other"), []);

    const data = new FormData();
    data.set("file", new File(["%PDF-1.5\n%unit test\n%%EOF"], "book.pdf", { type: "application/pdf" }));
    data.set("pageCount", "1");
    data.set("grade", "本科一年级");
    data.set("sourceTextbook", "作者原注·第二版");
    const { id } = await call(docs, higher, { method: "POST", status: 201, data });
    assert.deepEqual(db.prepare("SELECT grade,subject,source_textbook AS edition FROM documents WHERE id=?").get(id),
      { grade: "本科一年级", subject: "信息技术", edition: "作者原注·第二版" });
    assert.deepEqual(await resolveTeachingSkill("teacher", "计算机", "本科一年级"), await resolveTeachingSkill("teacher", "信息技术", "大一"));
  });

  function source(id, subject, grade = "大专一年级", owner = "teacher") {
    db.prepare("INSERT INTO documents(id,owner_id,name,mime_type,status,subject,grade,created_at,updated_at) VALUES (?,?,?,'application/pdf','complete',?,?,'now','now')")
      .run(id, owner, "课程练习" + id, subject, grade);
  }
  function approved(id) {
    db.prepare("INSERT INTO questions(id,document_id,number,type,source_label,stem,status,page_number,bbox_json,created_at,updated_at) VALUES (?,?,'1','answer','第二部分 第17题','写出算法。','approved',1,'{}','now','now')")
      .run(id + "-q", id);
  }
  await t.test("旧别名与新学科共用检索、文件夹和组卷，未改动的原始字段保持不变", async () => {
    source("old", "计算机");
    approved("old");
    source("new", "信息技术", "大一");
    approved("new");
    const bank = await getBankData("teacher", higher);
    assert.deepEqual(bank.facets.grades, [{ value: "大一", count: 2 }]);
    for (const grade of ["大一", "大专一年级", "本科一年级"]) {
      const result = await call(search, higher, { query: { grade, q: "信息技术" } });
      assert.equal(result.pagination.total, 2, grade);
    }
    assert.equal((await call(search, higher, { query: { q: "计算机" } })).pagination.total, 1);
    const create = { method: "POST", data: { name: "高校课程" }, status: 201 };
    const qFolder = (await call(folders, higher, create)).folder.id;
    const pFolder = (await call(paperFolders, higher, create)).folder.id;
    db.prepare("UPDATE question_folders SET subject='信息科技' WHERE id=?").run(qFolder);
    db.prepare("UPDATE paper_folders SET subject='计算机' WHERE id=?").run(pFolder);
    await call(move, higher, { method: "PATCH", data: { ids: ["old-q"], folderId: qFolder } });
    await call(document, higher, { method: "PATCH", data: { paperFolderId: pFolder } });
    await call(document, higher, { method: "PATCH", data: { subject: "信息技术", grade: "大二" } });
    assert.deepEqual(db.prepare("SELECT d.subject,d.paper_folder_id AS p,q.folder_id AS q FROM documents d JOIN questions q ON q.document_id=d.id WHERE d.id='old'").get(),
      { subject: "计算机", p: pFolder, q: qFolder });
    assert.equal((await getBankData("teacher", higher)).folders[0].questionCount, 1);
    const data = { title: "旧组卷", questionIds: ["old-q"], settings: {} };
    const { id } = await call(papers, higher, { method: "POST", data, status: 201 });
    db.prepare("UPDATE papers SET settings_json=? WHERE id=?").run(JSON.stringify({ subject: "计算机", stage: "higher" }), id);
    const library = await getPaperLibrary("teacher", higher);
    assert.equal(library.folders[0].id, pFolder);
    assert.equal(library.papers.find(p => p.id === id).subject, "信息技术");
    assert.equal((await getBankData("teacher", higher)).stats.papers, 1);
    await call(papers, adult, { method: "POST", data: { ...data, id }, status: 409 });
    await call(papers, higher, { method: "POST", data: { ...data, id } });
    const error = await call(document, higher, { method: "PATCH", data: { subject: "经济学" }, status: 400 });
    assert.match(error.error, /专业实务.*综合实践.*自定义标签/);
    assert.equal(db.prepare("SELECT subject FROM documents WHERE id='old'").pluck().get(), "计算机");
  });

  await t.test("仅本人未移除且无法归类的原卷出现入口，分页、保留原名及改名均生效", async () => {
    source("other", "艺术史", "大一", "other");
    source("removed", "经济学");
    db.prepare("UPDATE documents SET source_removed_at='now' WHERE id='removed'").run();
    assert.equal((await call(docs, higher)).unclassified, undefined);
    source("unknown", "经济学");
    approved("unknown");
    assert.equal((await getReviewData("unknown", "teacher")).document.subject, "经济学");
    assert.equal(await getReviewData("unknown", "other"), null);
    const edit = (data, options = {}) => call(document, higher, { method: "PATCH", id: "unknown", data, ...options });
    await edit({ subject: "经济学", school: "夜校" });
    assert.deepEqual(db.prepare("SELECT subject,source_school AS school FROM documents WHERE id='unknown'").get(), { subject: "经济学", school: "夜校" });
    await edit({ subject: "专业实务" }, { status: 404, owner: "other" });
    assert.deepEqual((await call(docs, adult)).unclassified.items.map(i => i.id), ["unknown"]);
    assert.deepEqual((await call(docs, adult, { owner: "other" })).unclassified.items.map(i => i.id), ["other"]);
    assert.equal((await call(search, { subject: "数学", stage: "higher" })).pagination.total, 0);
    await edit({ subject: "专业实务" });
    assert.equal((await call(docs, higher)).unclassified, undefined);
    assert.equal((await call(search, { ...higher, subject: "专业实务" })).pagination.total, 1);
    for (let i = 0; i < 21; i++) source("extra-" + i, "经济学");
    const first = (await call(docs, higher)).unclassified;
    const last = (await call(docs, higher, { query: { unclassifiedPage: "99" } })).unclassified;
    assert.equal(first.total, 21);
    assert.equal(last.page, 2);
    assert.equal(last.items.length, 1);
    assert.equal(new Set([...first.items, ...last.items].map(item => item.id)).size, 21);
  });
});
