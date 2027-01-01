import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { suggestedParts } from "../lib/question-parts.ts";
import { attachSharedMaterial } from "../lib/shared-material.ts";

test("跨教材和学科保存审核草稿，旧标签只跟随原题或原小问", async t => {
  const directory = mkdtempSync(path.join(tmpdir(), "jianti-review-tags-"));
  const env = { JIANTI_DATA_DIR: directory, JIANTI_DEPLOYMENT_MODE: "local", JIANTI_DATABASE_PROVIDER: "sqlite", DATABASE_URL: "" };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  let db;
  t.after(() => {
    db?.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(directory, { recursive: true, force: true });
  });
  register("../server/server-only-loader.mjs", import.meta.url);
  await import("tsx/esm");
  const { ensureDatabase } = await import("../db/bootstrap.ts");
  const { getSqlite } = await import("../db/index.ts");
  const { saveQuestion } = await import("../server/services/question-review.ts");
  const { loadQuestionForAiReview } = await import("../server/services/question-ai-review.ts");
  const { getTagCatalog } = await import("../lib/tag-catalog.ts");
  const { putFile } = await import("../lib/file-storage.ts");
  await ensureDatabase();
  db = getSqlite();
  assert.equal(path.dirname(db.name), directory);
  const owner = "tag-owner";
  const math = "high/数学";
  const setBook = book => db.prepare("INSERT INTO app_settings(owner_id,preferred_textbooks_json,updated_at) VALUES (?,?,?) ON CONFLICT(owner_id) DO UPDATE SET preferred_textbooks_json=excluded.preferred_textbooks_json")
    .run(owner, JSON.stringify({ [math]: book }), "t");
  const stem = attachSharedMaterial("阅读后完成各问。\n（1）观察图形。\n① 解释 set aside 的含义。\n② 说明 branch 的含义。\n（2）描述 garden。",
    { firstNumber: "1", text: "The river flows. A river divides fields. The river bends." }, "1").stem;
  const parts = suggestedParts(stem);
  assert.deepEqual(parts.map(p => p.key), ["1.1", "1.2", "2"]);
  db.prepare("INSERT INTO documents(id,owner_id,name,mime_type,status,subject,grade,page_count,created_at,updated_at) VALUES('doc',?,'练习','image/png','reviewing','数学','高三',1,'t','t')").run(owner);
  for (const n of ["1", "2"]) {
    db.prepare("INSERT INTO questions(id,document_id,number,type,stem,page_number,bbox_json,status,needs_human_review,created_at,updated_at) VALUES(?,'doc',?,'answer',?,1,?,'pending',0,'t','t')")
      .run("q" + n, n, stem, JSON.stringify({ x: 0, y: 0, width: 92, height: 80 }));
  }
  const saved = (id = "q1") => loadQuestionForAiReview(owner, id).question;
  const save = (patch, id = "q1", user = owner) => saveQuestion(user, id, { ...saved(id), ...patch });
  const catalog = async subject => new Set((await getTagCatalog(owner, subject, "high")).map(t => t.name));
  const checkError = async (patch, regex, id = "q1", user = owner, status = 400) => {
    const before = [saved(), saved("q2")];
    const result = await save({ answer: "不得写入", ...patch }, id, user);
    assert.equal(result.status, status, JSON.stringify(result.body));
    assert.match(result.body.error, regex);
    assert.deepEqual([saved(), saved("q2")], before);
  };
  const root = ["教材·人教A版", "函数", "文内高频·river"];
  const sub = [["三角函数", "词组·set aside"], ["导数", "生词·branch"], ["复数", "词汇·garden"]];
  setBook("人教A版");
  assert.ok((await catalog("数学")).has(root[0]));
  const created = await save({ tags: root, parts: parts.map((p, i) => ({ ...p, tags: sub[i] })) });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const initial = saved();
  setBook("人教B版");
  assert.ok(!(await catalog("数学")).has(root[0]));
  const textbook = await save({ answer: "先保留已作答内容" });
  assert.equal(textbook.status, 200, JSON.stringify(textbook.body));
  assert.deepEqual(saved().tags, initial.tags);

  db.prepare("UPDATE documents SET subject='英语' WHERE id='doc'").run();
  const allowed = await catalog("英语");
  for (const tag of [root[0], root[1], ...sub.map(tags => tags[0])]) assert.ok(!allowed.has(tag), tag);
  const answerOnly = await save({ answer: "更正后的答案", parts: undefined });
  assert.equal(answerOnly.status, 200, JSON.stringify(answerOnly.body));
  assert.equal(saved().answer, "更正后的答案");
  assert.deepEqual(saved().parts, initial.parts);
  assert.deepEqual(saved().tags, initial.tags);

  const addTo = (index, tag) => saved().parts.map((p, i) => i === index ? { ...p, tags: [...p.tags, tag] } : p);
  await checkError({ tags: [...root, "三角函数"] }, /当前学科标签库/);
  await checkError({ parts: addTo(1, "三角函数") }, /当前学科标签库/);
  await checkError({ parts: addTo(2, "函数") }, /当前学科标签库/);
  await checkError({ tags: ["函数"], id: "q1" }, /当前学科标签库/, "q2");
  await checkError({ parts: initial.parts }, /当前学科标签库/, "q2");
  await checkError({ tags: root }, /不存在/, "q1", "outsider", 404);
  await checkError({ parts: addTo(1, "词组·set aside") }, /逐字/);
  for (const [term, replacement] of [["branch", "leaf"], ["garden", "orchard"], ["set aside", "set out"], ["river", "pond"]]) {
    await checkError({ stem: stem.replace(term, replacement) }, /逐字|高频/);
  }
  const currentTag = "任务·阅读理解";
  assert.ok(allowed.has(currentTag));
  const edited = await save({ tags: [...root, currentTag], parts: addTo(1, currentTag) });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.ok(saved().parts[1].tags.includes(currentTag));
  assert.ok(saved().tags.includes(currentTag));

  // Remove a legacy link while a real crop is being encoded. The older editor
  // must not recreate that link in the following transaction.
  await putFile("doc/page.png", await sharp({ create: { width: 40, height: 40, channels: 3, background: "navy" } }).png().toBuffer());
  db.prepare("INSERT INTO pages(id,document_id,page_number,storage_key,width,height,created_at) VALUES('p','doc',1,'doc/page.png',40,40,'t')").run();
  const encode = sharp.prototype.toBuffer;
  const crop = t.mock.method(sharp.prototype, "toBuffer", function (...args) {
    db.prepare("DELETE FROM question_tags WHERE question_id='q1' AND tag_id=(SELECT id FROM tags WHERE name='函数')").run();
    return encode.apply(this, args);
  });
  const conflict = await save({ answer: "不应回写", assets: [{ id: "figure", kind: "figure", role: "question", label: "图", page: 1, bbox: initial.bbox }] });
  crop.mock.restore();
  assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
  assert.match(conflict.body.error, /标签已被其他操作移除/);
  assert.equal(saved().answer, "更正后的答案");
  assert.deepEqual(saved().assets, []);
  assert.ok(!saved().tags.includes("函数"));
  const removed = await save({ tags: [currentTag], parts: saved().parts.map(p => ({ ...p, tags: [] })) });
  assert.equal(removed.status, 200);
  assert.deepEqual(saved().tags, [currentTag]);
  await checkError({ tags: initial.tags }, /当前学科标签库/);
  await checkError({ parts: initial.parts }, /当前学科标签库/);

  // Fail after replacing the child rows to exercise the actual write transaction.
  db.exec("CREATE TEMP TRIGGER reject_link BEFORE INSERT ON question_tags BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END");
  await checkError({ parts: addTo(0, currentTag) }, /synthetic write failure/, "q1", owner, 500);
});
