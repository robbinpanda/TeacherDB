import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { matchAnswerBatch } from "../lib/answer-matching.ts";
import { mergeAnswerDraft } from "../lib/answer-version.ts";

const first = { id: "listen", number: "1", sourceLabel: "一、听力 第1题" };
const second = { id: "read", number: "2", sourceLabel: "二、阅读 第1题" };
const legacy = { id: "write", number: "3", sourceLabel: null };
const draft = { id: "draft", number: "4", sourceLabel: "三、写作 第1题" };
const answer = (target, text, analysis = "") => ({ ...target, answer: text, analysis, confidence: 0.97 });
const targets = [first, second, legacy, draft].map(item => ({
  ...item, stem: "题干", answer: "", analysis: "", status: item === draft ? "pending" : "approved", updatedAt: "initial",
}));

test("同号题要求唯一板块和稳定标识同时匹配，编号相悖或无权访问不可按题号兜底", () => {
  const result = matchAnswerBatch(targets, [
    answer({ number: "1" }, "缺板块"), answer({ id: "read", number: "2" }, "缺板块"),
    answer({ number: "2", sourceLabel: second.sourceLabel }, "缺 ID"),
    answer({ ...first, sourceLabel: second.sourceLabel }, "错板块"), answer({ ...second, number: "1" }, "错序号"),
    answer({ ...legacy, id: "other" }, "其他卷"), answer(draft, "未审核"), answer({ number: "12" }, "卷外题"),
  ], null, "now");
  assert.deepEqual(result.matches, []);
  assert.deepEqual(result.unknownNumbers, ["12"]);
  assert.match(result.unmatchedNotes.join(""), /无法唯一核对/);
  const collision = [...targets, { ...targets[0], number: "5", id: "extra", sourceLabel: "一、听力第１题" }];
  assert.deepEqual(matchAnswerBatch(collision, [answer(first, "A")], null, "now").matches, []);
  const bare = { ...targets[0], sourceLabel: "第1题" };
  assert.deepEqual(matchAnswerBatch([bare, targets[1]], [answer(bare, "A")], null, "now").matches, []);
});

test("旧题允许唯一印刷号，待审核题也参与重号判断，缺失或越界的可信度不写入", () => {
  const collision = [...targets, { ...targets[3], number: "5", id: "extra", sourceLabel: "四、复述第3题" }];
  const old = answer({ number: 3 }, 0);
  assert.deepEqual(matchAnswerBatch(collision, [old], null, "now").matches, []);
  assert.deepEqual(matchAnswerBatch(collision, [answer(legacy, "A")], null, "now").matches, []);
  assert.equal(matchAnswerBatch(targets, [old], null, "now").matches[0].answer, "0");
  for (const confidence of [0.819, null, undefined, 1.01, "unknown", true]) {
    const result = matchAnswerBatch(targets, [{ ...old, confidence }], null, "now");
    assert.deepEqual(result.matches, []);
    assert.deepEqual(result.lowConfidenceNumbers, ["3"]);
  }
});

test("分节重号的成对答案不串题，同一 ID 报不同板块只拦截该 ID", () => {
  const pair = [answer(first, "A"), answer(second, "B")];
  const mismatch = answer({ ...first, sourceLabel: second.sourceLabel }, "B");
  for (const entries of [pair, [...pair].reverse()]) {
    assert.deepEqual(matchAnswerBatch(targets, entries, null, "now").matches, entries);
    assert.deepEqual(matchAnswerBatch(targets, [mismatch, ...entries], null, "now").matches, [pair[1]]);
    assert.deepEqual(matchAnswerBatch(targets, [...entries, mismatch], null, "now").matches, [pair[1]]);
  }
});

test("重叠页的换行不是续文证据，避免引入下一道顶层题号", () => {
  for (const adjacent of ["A\n2. B", "A\n第2题 B", "A\n２、B", "A\nB"]) {
    const result = matchAnswerBatch(targets, [answer(first, "A"), answer(first, adjacent)], null, "now");
    assert.deepEqual(result.matches, []);
    assert.match(result.unmatchedNotes.join(""), /冲突/);
  }
  const valid = answer(first, "（1）甲\n（2）乙", "计算如下\n1.25 米");
  assert.deepEqual(matchAnswerBatch(targets, [answer(first, "（1）甲", "计算如下"), valid], null, "now").matches, [valid]);
});

test("答案与解析逐字段合并，冲突时保留本地草稿用于人工选择", () => {
  const base = { answer: "", analysis: "初稿" }, latest = { answer: "A", analysis: "初稿" };
  const local = { answer: "", analysis: "教师编辑" };
  assert.deepEqual(mergeAnswerDraft(local, latest, base), { values: { answer: "A", analysis: "教师编辑" }, conflicts: [] });
  const changed = { ...local, answer: "B" };
  assert.deepEqual(mergeAnswerDraft(changed, latest, base), { values: changed, conflicts: ["answer"] });
  assert.deepEqual(mergeAnswerDraft(changed, latest, latest), { values: changed, conflicts: [] });
});

test("同批同题仅合并相同、字段互补或有明确边界的续文，矛盾项不分先后次序", () => {
  const rows = [
    answer(first, "1"), answer(first, "10"), answer(second, "（1）春"), answer(second, "（1）春\n（2）夏"),
    answer(second, "", "可见于日记。"), answer(legacy, "A", "过程甲"), answer(legacy, "A", "过程乙"),
  ];
  for (const batch of [rows, [...rows].reverse()]) {
    const result = matchAnswerBatch(targets, batch, null, "now");
    assert.deepEqual(result.matches, [answer(second, "（1）春\n（2）夏", "可见于日记。")]);
    assert.match(result.unmatchedNotes.join(""), /冲突/);
    assert.equal(result.saved.length, 1);
  }
});

test("导入补齐解析时不会把既有手工答案当成本次导入内容，跨批也不能改写", () => {
  const manual = { ...targets[0], answer: "（1）静听" };
  const result = matchAnswerBatch([manual], [answer(first, manual.answer, "先记关键词。")], null, "one");
  assert.equal(result.matches[0].answer, manual.answer);
  const now = { ...manual, ...result.matches[0], updatedAt: "one" };
  const imported = JSON.stringify(result.saved);
  assert.deepEqual(matchAnswerBatch([now], [answer(first, manual.answer + "（2）复述")], imported, "two").matches, []);
  assert.deepEqual(matchAnswerBatch([now], [answer(first, "", "先记关键词。\n再核对。")], imported, "two").matches,
    [answer(first, manual.answer, "先记关键词。\n再核对。")]);
  assert.deepEqual(matchAnswerBatch([now], [answer(first, "", "先记关键词。\n再核对。")], null, "two").matches, []);
});

// Exercise the production HTTP handler, provider request, schema and transactions.
// Stub only the outgoing transport. No server, browser, real account or API key.
test("答案导入接口隔离租户，逐批保存，失败不破坏题库与已完成任务", async t => {
  const directory = mkdtempSync(path.join(tmpdir(), "jianti-answers-"));
  const env = {
    JIANTI_DATA_DIR: directory, JIANTI_DEPLOYMENT_MODE: "local", JIANTI_DATABASE_PROVIDER: "sqlite",
    DATABASE_URL: "", MODEL_KEY_ENCRYPTION_SECRET: "synthetic-tests-only",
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
  register("../server/server-only-loader.mjs", import.meta.url);
  await import("tsx/esm");
  const { ensureDatabase } = await import("../db/bootstrap.ts");
  const { getSqlite } = await import("../db/index.ts");
  const { encryptSecret } = await import("../lib/secret-box.ts");
  const { ModelCallTrace } = await import("../lib/model-call-trace.ts");
  const { POST } = await import("../server/http/handlers/documents/[documentId]/answers/route.ts");
  await ensureDatabase();
  db = getSqlite();
  assert.equal(path.dirname(db.name), directory);
  const { ciphertext, iv } = await encryptSecret("synthetic");
  db.prepare("INSERT INTO model_profiles (id,owner_id,display_name,provider,base_url,model,api_key_ciphertext,api_key_iv,created_at,updated_at) VALUES ('fixture','owner','模拟','openai-chat-completions','https://synthetic.invalid/v1','fixture',?,?,'t','t')").run(ciphertext, iv);
  for (const [id, owner] of [["source", "owner"], ["other", "other-owner"], ["same-owner", "owner"]]) {
    db.prepare("INSERT INTO documents (id,owner_id,name,mime_type,status,subject,grade,created_at,updated_at) VALUES (?,?,'测试卷','application/pdf','complete','英语','八年级','t','t')").run(id, owner);
  }
  const insert = db.prepare("INSERT INTO questions (id,document_id,number,source_label,type,stem,status,page_number,bbox_json,created_at,updated_at) VALUES (?,?,?,?,'answer',?,?,1,'{}','t','t')");
  const passage = "This is the reading. ".repeat(30);
  for (const q of targets) {
    const stem = q.id === second.id ? "【共用材料·原题2起】\n" + passage + "\n【本题】\nWhich season?" : q.id;
    insert.run(q.id, "source", q.number, q.sourceLabel, stem, q.status);
  }
  insert.run("outside", "other", "1", null, "不可见内容", "approved");
  insert.run("another", "same-owner", "1", null, "另一卷", "approved");
  const row = id => db.prepare("SELECT answer, analysis FROM questions WHERE id=?").get(id);
  const task = id => db.prepare("SELECT status, result_json AS history FROM answer_imports WHERE id=?").get(id);
  const pages = count => Array.from({ length: count }, (_, i) => ({ page: i + 1, dataUrl: "data:image/png;base64,AA==" }));
  const calls = [];
  let reply;
  t.mock.method(globalThis, "fetch", () => assert.fail("测试不得联网"));
  t.mock.method(ModelCallTrace.prototype, "fetch", async (url, options) => {
    assert.equal(new URL(url).hostname, "synthetic.invalid");
    calls.push(JSON.parse(options.body));
    const content = typeof reply === "function" ? await reply() : reply;
    return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });
  });
  async function post(payload = {}, expected = 200, documentId = "source", owner = "owner") {
    const request = new Request("http://localhost/api/documents/" + documentId + "/answers", {
      method: "POST", headers: { "content-type": "application/json", "oai-authenticated-user-id": owner },
      body: JSON.stringify({ profileId: "fixture", sourceName: "答案.pdf", images: pages(1), ...payload }),
    });
    const response = await POST(request, { params: Promise.resolve({ documentId }) });
    const body = await response.json();
    assert.equal(response.status, expected, JSON.stringify(body));
    return body;
  }

  await t.test("不可见文档、重复页码和超量页面均在模型调用前拒绝", async () => {
    await post({}, 404, "other");
    await post({}, 404, "source", "other-owner");
    await post({ images: [pages(1)[0], pages(1)[0]] }, 400);
    assert.match((await post({ images: pages(7) }, 400)).error, /6 页/);
    assert.equal(calls.length, 0);
    assert.equal(db.prepare("SELECT COUNT(*) FROM answer_imports").pluck().get(), 0);
  });

  let importId;
  await t.test("六页全部传入，长材料后的小题仍可见，歧义和低置信度不写入", async () => {
    reply = { matches: [answer({ number: "1" }, "A"), answer(second, "（1）春"),
      answer({ id: "outside", number: "1" }, "错卷"), { ...answer(legacy, "B"), confidence: 0.6 }] };
    const result = await post({ images: pages(6) });
    importId = result.importId;
    const content = calls[0].messages[1].content;
    assert.equal(content.filter(block => block.type === "image_url").length, 6);
    const prompt = JSON.parse(content.find(block => block.type === "text" && block.text.startsWith("{")).text);
    assert.deepEqual(prompt.targets.map(item => item.id), ["listen", "read", "write"]);
    assert.equal(prompt.targets[1].stem, "Which season?");
    assert.equal(prompt.targets[1].sourceLabel, second.sourceLabel);
    assert.deepEqual(result.matches, [answer(second, "（1）春")]);
    assert.deepEqual(result.missingNumbers, ["1", "3"]);
    assert.deepEqual(result.lowConfidenceNumbers, ["3"]);
    assert.equal(row("outside").answer, "");
    assert.equal(row("listen").answer, "");
    assert.equal(task(importId).status, "processing");
  });

  await t.test("任务绑定所有者、试卷和同一文件", async () => {
    await post({ importId }, 404, "same-owner");
    await post({ importId }, 404, "other", "other-owner");
    await post({ importId, sourceName: "别的答案.pdf" }, 409);
    assert.equal(calls.length, 1);
  });

  await t.test("跨批续文、冲突、旧题号及重试的数据库结果一致", async () => {
    const full = "（1）春\n（2）夏";
    reply = { matches: [answer(second, full), answer(second, full), answer(first, "A"), answer(first, "B")] };
    const next = await post({ importId });
    assert.deepEqual(next.matches, [answer(second, full)]);
    assert.match(next.unmatchedNotes.join(""), /冲突/);
    assert.equal(row("read").answer, full);
    assert.equal(row("listen").answer, "");
    reply = { matches: [answer(second, "（1）冬", "矛盾解析"), answer({ number: "3" }, "C")] };
    const end = await post({ importId, final: true });
    assert.deepEqual(end.matches, [answer(legacy, "C")]);
    assert.deepEqual(row("read"), { answer: full, analysis: "" });
    const saved = task(importId);
    assert.equal(saved.status, "complete");
    const history = JSON.parse(saved.history);
    assert.deepEqual(history.map(item => item.id), ["read", "write"]);
    for (const item of history) assert.deepEqual(row(item.id), { answer: item.answer, analysis: item.analysis });
    await post({ importId }, 409);
    assert.deepEqual(task(importId), saved);
  });

  await t.test("错误响应与数据库异常都不产生部分写入，失败批次可以重试", async () => {
    reply = { error: "没有返回匹配列表" };
    const failed = await post({ final: true }, 502, "same-owner");
    assert.deepEqual(task(failed.importId), { status: "failed", history: null });
    reply = { matches: [answer({ number: 1 }, "B")] };
    db.exec("CREATE TRIGGER reject_answer BEFORE UPDATE ON questions WHEN OLD.id='another' BEGIN SELECT RAISE(ABORT, '模拟写入失败'); END");
    const retry = { importId: failed.importId, final: true };
    try {
      await post(retry, 502, "same-owner");
      assert.deepEqual(task(failed.importId), { status: "failed", history: null });
      assert.equal(row("another").answer, "");
    } finally { db.exec("DROP TRIGGER reject_answer"); }
    await post(retry, 200, "same-owner");
    assert.equal(row("another").answer, "B");
    assert.equal(task(failed.importId).status, "complete");
  });

  await t.test("并发任务先结束的批次已完成，迟到的成功或失败响应均不改写状态", async () => {
    for (const fails of [false, true]) {
      reply = { matches: [] };
      const open = await post();
      const batch = { importId: open.importId, final: true };
      // Complete another request for the very same import while the first
      // model response is still pending. No timers or timing assumptions.
      reply = async () => {
        reply = { matches: [] };
        await post(batch);
        if (fails) throw new Error("迟到的模型错误");
        return { matches: [answer(first, "旧答案")] };
      };
      await post(batch, fails ? 502 : 409);
      assert.deepEqual(task(batch.importId), { status: "complete", history: "[]" });
      assert.equal(row("listen").answer, "");
    }
  });

  await t.test("独立答案分批覆盖全部页面，重叠页核验、失败重试和末批重放均不重复改题", async () => {
    db.exec("INSERT INTO documents(id,owner_id,name,mime_type,status,subject,grade,created_at,updated_at) VALUES ('paged','owner','分页卷','application/pdf','complete','英语','八年级','t','t')");
    const target = { id: "paged-q", number: "1", sourceLabel: "阅读 36" };
    insert.run(target.id, "paged", target.number, target.sourceLabel, "Read.", "approved");
    const images = pages(11).map((image, index) => ({ ...image, dataUrl: "data:image/png;base64," + Buffer.from("page" + index).toString("base64") }));
    const send = (data, status = 200) => post({ pageCount: 11, ...data }, status, "paged");
    const before = calls.length;
    await send({ images: images.slice(1, 5) }, 400);
    await send({ images: [images[0], images[2]] }, 400);
    await send({ images: images.slice(0, 5), final: true }, 400);
    assert.equal(calls.length, before);
    reply = { matches: [] };
    const firstRequest = { firstRequestId: crypto.randomUUID(), images: images.slice(0, 5), final: false };
    const firstBatch = await send(firstRequest);
    const importId = firstBatch.importId;
    const recovered = await send(firstRequest);
    assert.equal(recovered.importId, importId);
    assert.equal(recovered.replayed, true);
    await post({ ...firstRequest, pageCount: 11 }, 404, "same-owner");
    await post({ ...firstRequest, pageCount: 11 }, 404, "other", "other-owner");
    const current = () => JSON.parse(task(importId).history);
    assert.equal(current().window.through, 5);
    assert.deepEqual(current().matches, []);
    await send({ importId, images: images.slice(6) }, 409);
    await send({ importId, images: images.slice(4, 10), pageCount: 12 }, 409);
    await send({ importId, images: [{ ...images[4], dataUrl: images[2].dataUrl }, ...images.slice(5, 10)] }, 409);
    await post({ importId, images: images.slice(4, 10) }, 409, "paged");
    assert.equal(calls.length, before + 1);
    const middle = { importId, images: images.slice(4, 10), final: false };
    reply = { malformed: true };
    await send(middle, 502);
    assert.equal(current().window.through, 5);
    reply = { matches: [answer(target, "（1）春")] };
    const success = await send(middle);
    const replay = await send(middle);
    assert.equal(replay.replayed, true);
    assert.deepEqual(replay.matches, success.matches);
    assert.deepEqual(replay.questionUpdates, success.questionUpdates);
    assert.equal(current().window.through, 10);
    assert.equal(calls.length, before + 3);
    reply = { matches: [answer(target, "（1）春\n（2）夏")] };
    const end = { importId, images: images.slice(9), final: true };
    await send(end);
    const done = task(importId);
    assert.equal(done.status, "complete");
    assert.equal(row(target.id).answer, "（1）春\n（2）夏");
    assert.equal((await send(end)).replayed, true);
    assert.deepEqual(task(importId), done);
    assert.doesNotMatch(done.history, /data:image|synthetic|fixture|api_key|profileId|sourceName/);
    db.exec("UPDATE questions SET answer='教师定稿' WHERE id='paged-q'");
    await send(end, 409);
    assert.equal(row(target.id).answer, "教师定稿");
    assert.equal(calls.length, before + 4);
  });

  const { putFile } = await import("../lib/file-storage.ts");
  const { PUT } = await import("../server/http/handlers/questions/[questionId]/route.ts");
  const { POST: reextract } = await import("../server/http/handlers/questions/[questionId]/reextract/route.ts");
  const { getReviewData } = await import("../lib/question-repository.ts");
  const bbox = { x: 5, y: 5, width: 90, height: 90 };
  const regions = [{ page: 1, bbox }];
  const a = { id: "a", number: "1", sourceLabel: "A 阅读 1" };
  const b = { id: "b", number: "2", sourceLabel: "B 阅读 1" };
  const c = { id: "c", number: "3", sourceLabel: "C 翻译 ３６" };
  const d = { id: "d", number: "4", sourceLabel: "D 阅读 36" };
  db.exec("INSERT INTO documents(id,owner_id,name,mime_type,status,page_count,subject,grade,created_at,updated_at) VALUES ('pair','owner','分节卷','application/pdf','complete',1,'英语','八年级','t','t')");
  db.exec("INSERT INTO pages(id,document_id,page_number,storage_key,width,height,created_at) VALUES ('page','pair',1,'qa/page.jpg',80,80,'t')");
  db.exec("INSERT INTO extraction_runs(id,document_id,page_id,page_number,provider,model,status,created_at) VALUES ('run','pair','page',1,'fake','fake','complete','t')");
  await putFile("qa/page.jpg", await sharp({ create: { width: 80, height: 80, channels: 3, background: "#ddd" } }).jpeg().toBuffer());
  insert.run(a.id, "pair", a.number, a.sourceLabel, "Read this sentence.", "approved");
  insert.run(b.id, "pair", b.number, b.sourceLabel, "【共用材料·原题2起】\nPick (1) __.\n【本题】\n原卷空格（无选项）：(1) __", "approved");
  insert.run(c.id, "pair", c.number, c.sourceLabel, "Translate this.", "approved");
  insert.run(d.id, "pair", d.number, d.sourceLabel, "【共用材料·原题4起】\nStory.\n【本题】\nWhat is the time?", "approved");
  db.exec("UPDATE questions SET type='fill' WHERE id='b'");
  db.prepare("UPDATE questions SET bbox_json=?,needs_human_review=0,ai_review_json=? WHERE document_id='pair'")
    .run(JSON.stringify(bbox), JSON.stringify({ status: "passed", mode: "saved_content_v1", token: "original", sourcePages: [1], answerPages: [] }));
  async function questionRequest(handler, questionId, data, expected = 200) {
    const request = new Request("http://localhost/test", {
      method: handler === PUT ? "PUT" : "POST",
      headers: { "content-type": "application/json", "oai-authenticated-user-id": "owner" },
      body: JSON.stringify(data),
    });
    const res = await handler(request, { params: Promise.resolve({ questionId }) });
    const body = await res.json();
    assert.equal(res.status, expected, JSON.stringify(body));
    return body;
  }
  await t.test("单题重识别按板块和卷内号核验所有题型，原题号仅用于剥离题头", async () => {
    const recognize = (id, content, expected = 200) => {
      reply = { type: id === "b" ? "fill" : "answer", stem: "", tags: [], options: [], answer: "B", analysis: "", needsHumanReview: false, ...content };
      return questionRequest(reextract, id, { profileId: "fixture", regions }, expected);
    };
    const original = (await recognize("b", b)).recognition;
    assert.match(original.stem, /Pick \(1\) __/);
    assert.equal(original.answer, "B");
    for (const mismatch of [{ ...b, sourceLabel: a.sourceLabel }, { ...b, number: "1" }, { ...b, id: a.id }, { number: "2" }]) {
      assert.equal((await recognize("b", mismatch, 422)).recognition, undefined);
    }
    await recognize("d", { ...d, sourceLabel: c.sourceLabel, stem: "36. Another section" }, 422);
    await recognize("c", { ...c, number: "99", stem: "99. Neighbour" }, 422);
    assert.equal((await recognize("c", { ...c, stem: "36. Expected" })).recognition.stem, "Expected");
    const count = calls.length;
    for (const invalid of [[{}], [...regions, ...regions], pages(13).map(({ page }) => ({ page, bbox }))]) {
      await questionRequest(reextract, "c", { profileId: "fixture", regions: invalid }, 400);
    }
    assert.equal(calls.length, count);
    assert.equal(row("b").answer, "");
    reply = () => {
      db.exec("UPDATE questions SET answer='教师的新版答案' WHERE id='c'");
      return { ...c, type: "answer", stem: "36. Delayed", answer: "old", options: [], analysis: "", tags: [], needsHumanReview: false };
    };
    const delayed = await questionRequest(reextract, "c", { profileId: "fixture", regions }, 409);
    assert.equal(delayed.recognition, undefined);
    assert.equal(row("c").answer, "教师的新版答案");
  });
  await t.test("导入使旧 AI 结论失效，旧编辑页不会清空新答案，冲突可显式合并再保存", async () => {
    const read = async () => (await getReviewData("pair", "owner")).questions.find(q => q.id === "a");
    const old = await read();
    assert.equal(old.updatedAt, "t");
    const base = { answer: old.answer, analysis: old.analysis };
    reply = { matches: [answer(a, "A"), answer(b, "B")] };
    const imported = await post({ final: true }, 200, "pair");
    assert.deepEqual(imported.matches.map(m => [m.id, m.answer]), [["a", "A"], ["b", "B"]]);
    const changed = await read();
    assert.equal(changed.aiReview.status, "stale");
    assert.notEqual(changed.aiReview.token, "original");
    assert.equal(changed.updatedAt, imported.questionUpdates[0].updatedAt);
    assert.deepEqual(changed.aiReview, imported.questionUpdates[0].aiReview);
    const stale = await questionRequest(PUT, "a", old, 409);
    assert.equal(stale.code, "answer_conflict");
    assert.equal(row("a").answer, "A");
    const edited = await questionRequest(PUT, "a", { ...old, stem: "Revised.", answerBase: base, analysis: "教师解析" });
    assert.deepEqual(row("a"), { answer: "A", analysis: "教师解析" });
    assert.equal(edited.question.answer, "A");
    assert.equal(edited.question.updatedAt, (await read()).updatedAt);
    assert.equal("answerBase" in edited.question, false);
    const previous = { ...edited.question, answer: "C", answerBase: base };
    const conflict = await questionRequest(PUT, "a", previous, 409);
    assert.deepEqual(conflict.answerConflict.fields, ["answer"]);
    assert.equal(conflict.answerConflict.current.answer, "A");
    assert.equal(row("a").answer, "A");
    await questionRequest(PUT, "a", { ...previous, answerBase: conflict.answerConflict.current });
    assert.equal(row("a").answer, "C");
    const beforeReview = await read();
    db.exec("UPDATE questions SET updated_at='review-complete' WHERE id='a'");
    await questionRequest(PUT, "a", { ...beforeReview, answer: "D", answerBase: row("a") });
    assert.equal(row("a").answer, "D");
    const legacy = { ...beforeReview, answer: "Legacy" };
    delete legacy.updatedAt;
    await questionRequest(PUT, "a", legacy);
    assert.equal(row("a").answer, "Legacy");
    await questionRequest(PUT, "a", { ...legacy, answerBase: {} }, 400);
  });

  await t.test("模型返回前人工改题、撤销审核或删除原卷均使旧响应失效", async () => {
    const matches = [answer(first, "B")];
    reply = () => { db.exec("UPDATE questions SET answer='教师定稿' WHERE id='listen'"); return { matches }; };
    const stale = await post({}, 409);
    assert.equal(task(stale.importId).status, "failed");
    assert.equal(row("listen").answer, "教师定稿");
    reply = () => { db.exec("UPDATE questions SET status='pending' WHERE id='listen'"); return { matches }; };
    await post({}, 409);
    assert.equal(row("listen").answer, "教师定稿");
    reply = () => { db.exec("UPDATE documents SET source_removed_at='gone' WHERE id='source'"); return { matches }; };
    await post({}, 409);
    await post({}, 404);
  });
});
