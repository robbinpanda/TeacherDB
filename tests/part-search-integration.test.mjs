import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("小问审核、入库、检索和共享使用同一份原题", async t => {
  const directory = mkdtempSync(path.join(tmpdir(), "jianti-parts-"));
  const env = {
    JIANTI_DATA_DIR: directory, JIANTI_DEPLOYMENT_MODE: "local", JIANTI_DATABASE_PROVIDER: "sqlite", DATABASE_URL: "",
  };
  const original = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  let db;
  t.after(() => {
    db?.close();
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(directory, { recursive: true, force: true });
  });
  t.mock.method(globalThis, "fetch", () => assert.fail("此测试只调用本地处理函数"));
  register("../server/server-only-loader.mjs", import.meta.url);
  await import("tsx/esm");
  const { ensureDatabase } = await import("../db/bootstrap.ts");
  const { getSqlite } = await import("../db/index.ts");
  const { attachSharedMaterial } = await import("../lib/shared-material.ts");
  const { getBankData, getPaperData } = await import("../lib/question-repository.ts");
  const { getPaperLibrary } = await import("../lib/paper-library.ts");
  const { selectedParts } = await import("../lib/question-parts.ts");
  const { POST: assemble } = await import("../server/http/handlers/papers/route.ts");
  const { POST: create } = await import("../server/http/handlers/documents/[documentId]/questions/route.ts");
  const { PUT: review } = await import("../server/http/handlers/questions/[questionId]/route.ts");
  const { GET: search } = await import("../server/http/handlers/questions/route.ts");
  const { GET: download } = await import("../server/http/handlers/exports/questions/route.ts");
  const { POST: upload } = await import("../server/http/handlers/imports/questions/route.ts");
  await ensureDatabase();
  db = getSqlite();
  assert.equal(path.dirname(db.name), directory);

  const scope = { subject: "英语", stage: "middle" };
  const headers = (owner = "teacher") => ({ "oai-authenticated-user-id": owner });
  const write = (method, route, data, owner) => new Request("http://localhost/api/" + route, {
    method, headers: { ...headers(owner), "content-type": "application/json" }, body: JSON.stringify(data),
  });
  async function expectJson(response, status) {
    const data = await response.json();
    assert.equal(response.status, status, data.error);
    return data;
  }
  async function draft(id, owner = "teacher", subject = "英语", grade = "八年级") {
    db.prepare(`INSERT INTO documents (id,owner_id,name,mime_type,status,page_count,subject,grade,source_year,source_exam_type,created_at,updated_at)
      VALUES (?,?,?,'application/pdf','reviewing',1,?,?,2026,'期末','t','t')`).run(id, owner, id + "卷", subject, grade);
    db.prepare("INSERT INTO pages (id,document_id,page_number,storage_key,width,height,created_at) VALUES (?,?,1,'test.png',600,800,'t')")
      .run(id + "-page", id);
    db.prepare(`INSERT INTO extraction_runs (id,document_id,page_id,page_number,provider,model,status,created_at)
      VALUES (?,?,?,1,'fixture','fixture','complete','t')`).run(id + "-run", id, id + "-page");
    const req = write("POST", `documents/${id}/questions`, { page: 1 }, owner);
    return (await expectJson(await create(req, { params: Promise.resolve({ documentId: id }) }), 201)).question;
  }
  async function save(question, owner, status = 200) {
    const req = write("PUT", "questions/" + question.id, question, owner);
    return expectJson(await review(req, { params: Promise.resolve({ questionId: question.id }) }), status);
  }
  async function find({ tags = [], owner, ...filters } = {}) {
    const params = new URLSearchParams({ ...scope, ...filters });
    for (const tag of tags) params.append("tag", tag);
    const req = new Request("http://localhost/api/questions?" + params, { headers: headers(owner) });
    const { questions, pagination } = await expectJson(await search(req), 200);
    assert.equal(pagination.total, questions.length);
    return questions;
  }
  const ids = async filters => (await find(filters)).map(q => q.id).sort();
  const material = "At noon the bell rang. The old pier was wet after the storm.";
  const lines = ["（1）Choose the time. A. noon B. night", "（2）Read the diary.", "①The wooden pier was ____.", "②Explain why visitors needed shelter."];
  const mixed = {
    sourceLabel: "三、海港研读 第31题", status: "approved", needsHumanReview: false,
    stem: attachSharedMaterial(lines.join("\n"), { firstNumber: "1", text: material }, "1").stem,
    answer: "（1）A\n（2）①wet\n②There was a storm.", tags: ["任务·阅读理解", "材料·短文"],
    parts: [
      { key: "1", type: "single", tags: ["要求·理解", "能力·提取信息"] },
      { key: "2.1", type: "fill", tags: ["词组·wooden pier", "词汇·pier", "能力·提取信息"] },
      { key: "2.2", type: "answer", tags: ["能力·推理判断", "词汇·shelter"] },
    ],
  };
  const question = { ...await draft("main"), ...mixed };
  // Older papers can have printed subnumbers without ever having been annotated.
  const legacy = { ...await draft("old"), type: "fill", stem: "（1）A pair of ____.\n（2）A cup of ____.", answer: "（1）shoes\n（2）tea",
    status: "approved", needsHumanReview: false, tags: ["用途·课堂练习"] };
  delete legacy.parts;
  delete legacy.sourceLabel;
  const match = { type: "fill", tags: ["材料·短文", "词组·wooden pier", "能力·提取信息"] };
  await save({ ...question, status: "pending" });
  assert.deepEqual(await find(match), []);
  assert.deepEqual((await getBankData("teacher", scope)).tags, []);
  await save(question);
  await save(legacy);

  await t.test("原子行与完整原题并存，旧题没有小问和原印题号也能按题型查到", async () => {
    const rows = db.prepare("SELECT part_key AS key, type, stem FROM question_parts WHERE question_id=? ORDER BY position");
    assert.deepEqual(rows.all(question.id), mixed.parts.map(({ key, type }, i) => ({
      key, type, stem: [lines[0] + "\n", lines[2] + "\n", lines[3]][i],
    })));
    const [hit] = await find(match);
    assert.equal(hit.stem, mixed.stem);
    assert.ok(hit.stem.includes(material));
    assert.equal(hit.sourceLabel, mixed.sourceLabel);
    assert.equal(hit.number, "1");
    assert.deepEqual(hit.parts, mixed.parts);
    assert.deepEqual(new Set(hit.tags), new Set(mixed.tags));
    const [old] = await find({ type: "fill", tags: legacy.tags });
    assert.equal(old.id, legacy.id);
    assert.deepEqual(old.parts, []);
    assert.equal(old.sourceLabel, undefined);
    assert.deepEqual(rows.all(legacy.id), []);
  });

  await t.test("标签和作答题型必须同属一问，可继承父标签，多问命中只返回一次", async () => {
    for (const filters of [match, { type: "single", tags: mixed.tags }, { tags: ["能力·提取信息"] },
      { q: "海港研读" }, { q: "推理判断" }, { type: "answer", tags: ["任务·阅读理解", "词汇·shelter"] }]) {
      assert.deepEqual(await ids(filters), [question.id], JSON.stringify(filters));
    }
    for (const filters of [{ tags: ["词汇·pier", "词汇·shelter"] }, { type: "single", tags: ["词组·wooden pier"] },
      { ...match, type: "answer" }, { type: "fill", tags: ["要求·理解", "能力·提取信息"] }]) {
      assert.deepEqual(await ids(filters), [], JSON.stringify(filters));
    }
  });

  const other = { ...await draft("other", "colleague"), ...mixed };
  const high = { ...await draft("high", "teacher", "英语", "高一"), ...mixed };
  const language = { ...await draft("language", "teacher", "第二外语"), ...mixed };
  for (const [copy, owner, extra] of [[other, "colleague", "要求·分析"], [high, "teacher", "要求·应用"], [language, "teacher", "要求·评价"]]) {
    const parts = structuredClone(mixed.parts);
    parts[1].tags.push(extra);
    await save({ ...copy, parts }, owner);
  }
  await t.test("按来源、学科、学段、教师隔离，标签列表也只显示当前范围", async () => {
    assert.deepEqual(await ids(match), [question.id]);
    assert.deepEqual(await ids({ ...match, owner: "colleague" }), [other.id]);
    assert.deepEqual(await ids({ ...match, stage: "high" }), [high.id]);
    assert.deepEqual(await ids({ ...match, subject: "第二外语" }), [language.id]);
    assert.deepEqual(await ids({ ...match, documentId: "main", sourceKind: "uploaded", year: 2026, examType: "期末" }), [question.id]);
    for (const filters of [{ documentId: "old" }, { documentId: "other" }, { sourceKind: "imported" }, { year: 2025 }]) {
      assert.deepEqual(await ids({ ...match, ...filters }), []);
    }
    const bank = await getBankData("teacher", scope);
    assert.deepEqual(bank.tags.sort(), [...new Set([...mixed.tags, ...legacy.tags, ...mixed.parts.flatMap(p => p.tags)])].sort());
    await save(question, "colleague", 404);
  });

  await t.test("试卷库按原卷全量汇总去重，组卷只聚合实际选用的小问和父标签", async () => {
    const all = [...new Set([...mixed.tags, ...mixed.parts.flatMap(p => p.tags)])].sort();
    const route = "papers?" + new URLSearchParams(scope);
    const payload = { title: "海港阅读练习", questionIds: [question.id, legacy.id] };
    const { id } = await expectJson(await assemble(write("POST", route, payload)), 201);
    const { papers } = await getPaperLibrary("teacher", scope);
    assert.deepEqual(papers.map(p => p.id).sort(), ["main", "old", id].sort());
    assert.deepEqual(papers.find(p => p.id === "main").tags.sort(), all);
    assert.deepEqual(papers.find(p => p.id === "old").tags, legacy.tags);
    assert.deepEqual(papers.find(p => p.id === id).tags.sort(), [...all, ...legacy.tags].sort());
    for (const part of [mixed.parts[1], mixed.parts[2]]) {
      const settings = { partSelections: { [question.id]: [part.key] } };
      await expectJson(await assemble(write("POST", route, { ...payload, id, settings })), 200);
      const saved = await getPaperData(id, "teacher");
      assert.equal(await getPaperData(id, "colleague"), null);
      const selected = selectedParts(saved.questions[0], saved.settings.partSelections[question.id]);
      assert.equal(selected.warning, undefined);
      assert.deepEqual(selected.question.parts, [part]);
      assert.ok(selected.question.stem.includes(material));
      const library = await getPaperLibrary("teacher", scope);
      const assembled = library.papers.find(p => p.kind === "assembled" && p.id === id);
      assert.equal(assembled.questionCount, 2);
      assert.deepEqual(assembled.tags.sort(), [...mixed.tags, ...part.tags, ...legacy.tags].sort());
      assert.deepEqual(library.papers.find(p => p.id === "main").tags.sort(), all);
    }
  });

  await t.test("保存错误或不存在的小问要明确拒绝，原有组卷选择不得被覆盖", async () => {
    const post = (title, partSelections, id) => assemble(write("POST", "papers?" + new URLSearchParams(scope), {
      id, title, questionIds: [other.id], settings: { partSelections },
    }, "colleague"));
    const { id } = await expectJson(await post("另一套练习", { [other.id]: ["1"] }), 201);
    const before = await getPaperData(id, "colleague");
    for (const invalid of [[], { [question.id]: ["1"] }, { [other.id]: [1] }, { [other.id]: ["1", "1"] }]) {
      assert.match((await expectJson(await post("不应保存", invalid, id), 400)).error, /小问/);
    }
    const conflict = await post("不应保存", { [other.id]: ["2.1", "2.9"] }, id);
    assert.match((await expectJson(conflict, 409)).error, /小问/);
    const after = await getPaperData(id, "colleague");
    assert.equal(after.title, before.title);
    assert.deepEqual(after.settings, before.settings);
    assert.deepEqual(after.questions.map(q => q.id), before.questions.map(q => q.id));
  });

  await t.test("共享包导出和重新导入保留原号、背景与小问边界，跳过其他教师的题", async () => {
    const url = "http://localhost/api/exports/questions?format=package&ids=" + [question.id, legacy.id, other.id].join(",");
    const exported = await download(new Request(url, { headers: headers() }));
    assert.equal(exported.status, 200);
    const form = new FormData();
    form.set("file", new File([await exported.arrayBuffer()], "test.jianti"));
    const req = new Request("http://localhost/api/imports/questions?" + new URLSearchParams(scope), {
      method: "POST", headers: headers("reader"), body: form,
    });
    assert.equal((await expectJson(await upload(req), 201)).imported, 2);
    const imported = { owner: "reader", sourceKind: "imported" };
    const [hit] = await find({ ...match, ...imported, q: "海港研读" });
    assert.notEqual(hit.id, question.id);
    for (const key of ["stem", "sourceLabel", "parts", "answer"]) assert.deepEqual(hit[key], mixed[key]);
    assert.deepEqual(await find({ ...imported, tags: ["词汇·pier", "词汇·shelter"] }), []);
    assert.deepEqual(await find({ owner: "reader", sourceKind: "uploaded" }), []);
    const [old] = await find({ ...imported, tags: legacy.tags });
    assert.deepEqual(old.parts, []);
    assert.equal(old.sourceLabel, undefined);
    assert.equal(old.stem, legacy.stem);
  });

  await t.test("审核拒绝借用兄弟问的词汇，修改后即时更新检索，旧客户端省略字段不抹掉小问", async () => {
    const edited = structuredClone(question);
    edited.parts[1].tags = ["词汇·shelter"];
    await save(edited, "teacher", 400);
    assert.deepEqual(await ids(match), [question.id]);
    edited.parts[1] = { key: "2.1", type: "answer", tags: ["任务·简答", "词汇·pier"] };
    edited.stem = edited.stem.replace(lines[2], "①Describe the wooden pier.");
    edited.sourceLabel = "四、渡口研读 第31题";
    await save(edited);
    assert.deepEqual(await find({ tags: ["词组·wooden pier"] }), []);
    assert.deepEqual(await find({ q: "海港研读" }), []);
    assert.deepEqual(await find({ type: "fill", tags: ["词汇·pier"] }), []);
    const oldClient = { ...edited, analysis: "Check the weather." };
    delete oldClient.parts;
    delete oldClient.sourceLabel;
    await save({ ...oldClient, stem: "A new question with no numbered subparts." }, "teacher", 400);
    const saved = await save(oldClient);
    const [hit] = await find({ type: "answer", tags: ["词汇·pier", "任务·简答"], q: "渡口研读" });
    assert.equal(hit.analysis, oldClient.analysis);
    assert.equal(hit.sourceLabel, edited.sourceLabel);
    assert.deepEqual(hit.parts, edited.parts);
    assert.equal(hit.stem, edited.stem);
    assert.deepEqual(saved.question.parts, hit.parts);
    assert.equal(saved.question.sourceLabel, hit.sourceLabel);
  });

  await t.test("原卷补充了无法拆分的整题解析，试卷库与打印保持一致，恢复全部小问标签", async () => {
    const { papers } = await getPaperLibrary("teacher", scope);
    const assembled = papers.find(p => p.kind === "assembled");
    const saved = await getPaperData(assembled.id, "teacher");
    const whole = saved.questions[0];
    const selected = selectedParts(whole, saved.settings.partSelections[whole.id]);
    assert.match(selected.warning, /解析/);
    assert.equal(selected.question.stem, whole.stem);
    const expected = [...new Set([...whole.tags, ...whole.parts.flatMap(p => p.tags), ...legacy.tags])];
    assert.deepEqual(assembled.tags.sort(), expected.sort());
    const response = await assemble(write("POST", "papers?" + new URLSearchParams(scope), {
      id: assembled.id, title: saved.title, questionIds: saved.questions.map(q => q.id), settings: saved.settings,
    }));
    assert.match((await expectJson(response, 409)).error, /解析/);
  });

  await t.test("教师明确取消小问时清理原子行与筛选项，保留整题与其他教师已导入的副本", async () => {
    const [saved] = await find({ documentId: "main" });
    await save({ ...saved, parts: [] });
    assert.deepEqual(await find({ tags: ["词汇·pier"] }), []);
    assert.deepEqual(await find({ type: "single" }), []);
    assert.ok(!(await getBankData("teacher", scope)).tags.includes("词汇·pier"));
    const [whole] = await find({ tags: mixed.tags, type: "answer" });
    assert.equal(whole.stem, saved.stem);
    assert.equal(whole.sourceLabel, saved.sourceLabel);
    assert.deepEqual(whole.parts, []);
    const [copy] = await find({ ...match, owner: "reader" });
    assert.deepEqual(copy.parts, mixed.parts);
  });
});
