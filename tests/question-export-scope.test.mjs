import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("导出与篮内校验使用明确的教学范围，历史直接调用仍可按账号导出", async t => {
  const directory = mkdtempSync(path.join(tmpdir(), "jianti-export-"));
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
  t.mock.method(globalThis, "fetch", () => assert.fail("本测试仅调用本地处理函数"));
  register("../server/server-only-loader.mjs", import.meta.url);
  await import("tsx/esm");
  const { ensureDatabase } = await import("../db/bootstrap.ts");
  const { getSqlite } = await import("../db/index.ts");
  const { replaceParts } = await import("../db/question-parts.ts");
  const { readQuestionPackage } = await import("../lib/question-package.ts");
  const { GET } = await import("../server/http/handlers/exports/questions/route.ts");
  await ensureDatabase();
  db = getSqlite();
  assert.equal(path.dirname(db.name), directory);

  const owner = "teacher";
  const higher = { subject: "信息技术", stage: "higher" };
  const english = { subject: "英语", stage: "higher" };
  const cookie = "teacher-db-scope=" + encodeURIComponent(JSON.stringify(english));
  function exportQuestions(params, who = owner) {
    return GET(new Request("http://localhost/api/exports/questions?" + new URLSearchParams(params), {
      headers: { "oai-authenticated-user-id": who, cookie },
    }));
  }
  const insertSource = db.prepare("INSERT INTO documents(id,name,owner_id,subject,grade,mime_type,status,created_at,updated_at) VALUES (?,?,?,?,?,'application/pdf','complete','t','t')");
  const insertItem = db.prepare("INSERT INTO questions(id,document_id,number,source_label,type,stem,page_number,bbox_json,status,created_at,updated_at) VALUES (?,?,?,?,'answer',?,1,'{}',?,'t','t')");
  const stem = "结合输入数据。\n（1）补全条件___。\n（2）解释原因。";
  const parts = [{ key: "1", type: "fill", tags: ["任务·判断"] }, { key: "2", type: "answer", tags: ["能力·解释原因"] }];
  for (const [id, subject, grade, who = owner] of [
    ["old", "计算机", "大专一年级"], ["new", "信息技术", "大二"], ["en", "英语", "大一"],
    ["voc", "信息技术", "职高一年级"], ["foreign", "信息技术", "大二", "colleague"],
  ]) {
    insertSource.run(id, id + "卷", who, subject, grade);
    insertItem.run("q-" + id, id, "1", "程序分析 19", id === "old" ? stem : id + "的题干", "approved");
  }
  replaceParts(db, "q-old", stem, parts);
  insertItem.run("q-pending", "old", "2", null, "待审核", "pending");

  await t.test("范围覆盖其他标签页的 cookie，JSON、Markdown 和共享包均不串科、串学段或串账号", async () => {
    const response = await exportQuestions(higher);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const json = await response.json();
    assert.equal(json.count, 2);
    assert.deepEqual(json.questions.map(q => q.id).sort(), ["q-new", "q-old"]);
    assert.deepEqual(json.questions.find(q => q.id === "q-old").parts, parts);
    const markdown = await (await exportQuestions({ ...higher, format: "markdown" })).text();
    assert.match(markdown, /原卷标识：程序分析 19/);
    assert.match(markdown, /小问 1（填空题）.*任务·判断/);
    assert.match(markdown, /小问 2（解答题）.*能力·解释原因/);
    assert.doesNotMatch(markdown, /en的题干|voc的题干|foreign的题干|待审核/);
    const packet = await exportQuestions({ ...higher, subject: "信息科技", format: "package" });
    assert.equal(packet.status, 200);
    const decoded = readQuestionPackage(new Uint8Array(await packet.arrayBuffer()));
    assert.equal(decoded.questionCount, 2);
    assert.deepEqual(decoded.questions.find(q => q.source.documentName === "old卷").parts, parts);
    assert.deepEqual(decoded.questions.map(q => q.source.subject), ["信息技术", "信息技术"]);
  });

  await t.test("保持老师排序，重新归类的旧题不再留在原学科选题篮", async () => {
    const ids = "q-old,q-pending,q-en,q-voc,q-foreign,q-new,q-old";
    const current = async params => (await (await exportQuestions(params)).json()).questions.map(q => q.id);
    assert.deepEqual(await current({ ...higher, ids }), ["q-old", "q-new"]);
    assert.deepEqual(await current({ ...higher, ids: "" }), []);
    assert.deepEqual(await current({ ...higher, ids: "q-foreign" }), []);
    assert.deepEqual(await current({ ids }), ["q-old", "q-en", "q-voc", "q-new"]);
    assert.equal((await current({})).length, 4);
    db.prepare("UPDATE documents SET subject='英语' WHERE id='old'").run();
    assert.deepEqual(await current({ ...higher, ids }), ["q-new"]);
    assert.deepEqual(await current({ ...english, ids }), ["q-old", "q-en"]);
    for (const invalid of [{ subject: "数学" }, { stage: "higher" }, { ...higher, stage: "unknown" }, { ...higher, subject: "unknown" }]) {
      assert.equal((await exportQuestions(invalid)).status, 400);
    }
  });

  await t.test("按顺序完整导出 2001 题，超大共享包明确拒绝，跨批次编号不中断", async () => {
    const ids = ["q-new"];
    db.transaction(() => {
      for (let n = 2; n <= 2001; n++) {
        const id = "item-" + n;
        ids.push(id);
        insertItem.run(id, "new", String(n), null, "编号为 " + n, "approved");
      }
    })();
    const data = await (await exportQuestions(higher)).json();
    assert.equal(data.count, 2001);
    assert.deepEqual(data.questions.map(q => q.id), ids);
    const descending = [...ids].reverse().slice(0, 1001);
    const explicit = await (await exportQuestions({ ...higher, ids: descending.join(",") })).json();
    assert.deepEqual(explicit.questions.map(q => q.id), descending);
    const markdown = await (await exportQuestions({ ...higher, format: "markdown" })).text();
    const numbers = [...markdown.matchAll(/^## (\d+)\. /gm)].map(match => Number(match[1]));
    assert.deepEqual(numbers, ids.map((_, i) => i + 1));
    assert.match(markdown, /## 2001\. 编号为 2001/);
    for (const selection of [{}, { ids: descending.join(",") }]) {
      const tooMany = await exportQuestions({ ...higher, ...selection, format: "package" });
      assert.equal(tooMany.status, 400);
      assert.match((await tooMany.json()).error, /1000.*分批/);
    }
  });
});
