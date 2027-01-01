import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { attachSharedMaterial, splitSharedMaterial } from "../lib/shared-material.ts";
import { extendMaterial } from "../lib/material-supplement.ts";

// Real storage, crop, model protocol, routing and annotation. No server or network.
test("单题重识别只使用选区和当前题已有材料，原始记录保持只读", async t => {
  const dir = mkdtempSync(path.join(tmpdir(), "jianti-context-"));
  const env = { JIANTI_DATA_DIR: dir, JIANTI_DEPLOYMENT_MODE: "local", JIANTI_DATABASE_PROVIDER: "sqlite",
    DATABASE_URL: "", MODEL_KEY_ENCRYPTION_SECRET: "synthetic-tests-only" };
  const previous = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  let db;
  t.after(() => {
    db?.close();
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  register("../server/server-only-loader.mjs", import.meta.url);
  await import("tsx/esm");
  const { ensureDatabase } = await import("../db/bootstrap.ts");
  const { getSqlite } = await import("../db/index.ts");
  const { replaceParts } = await import("../db/question-parts.ts");
  const { putFile } = await import("../lib/file-storage.ts");
  const { encryptSecret } = await import("../lib/secret-box.ts");
  const { ModelCallTrace } = await import("../lib/model-call-trace.ts");
  const { POST } = await import("../server/http/handlers/questions/[questionId]/reextract/route.ts");
  await ensureDatabase();
  db = getSqlite();
  assert.equal(path.dirname(db.name), dir);
  const { ciphertext, iv } = await encryptSecret("fixture");
  db.prepare("INSERT INTO model_profiles(id,owner_id,display_name,provider,base_url,model,api_key_ciphertext,api_key_iv,created_at,updated_at) VALUES('fixture','owner','模拟','openai-chat-completions','https://synthetic.invalid/v1','fixture',?,?,'t','t')").run(ciphertext, iv);
  db.exec("INSERT INTO documents(id,owner_id,name,mime_type,status,page_count,subject,grade,created_at,updated_at) VALUES('doc','owner','练习','application/pdf','reviewing',3,'英语','八年级','t','t')");
  for (const [i, background] of ["red", "green", "blue"].entries()) {
    const key = "audit/p" + (i + 1) + ".png";
    await putFile(key, await sharp({ create: { width: 200, height: 160, channels: 3, background } }).png().toBuffer());
    db.prepare("INSERT INTO pages(id,document_id,page_number,storage_key,width,height,created_at) VALUES(?,'doc',?,?,200,160,'t')").run("p" + i, i + 1, key);
  }
  const a = { id: "a", number: "1", sourceLabel: "A 阅读 第1题" };
  const b = { id: "b", number: "2", sourceLabel: "B 阅读 第１题" };
  const c = { id: "c", number: "3", sourceLabel: "C 词汇 第3题" };
  const d = { id: "d", number: "4", sourceLabel: null };
  const e = { id: "e", number: "5", sourceLabel: "D 综合 5" };
  const f = { id: "f", number: "6", sourceLabel: "D 综合 6" };
  const oldOptions = [{ key: "A", content: "a lantern" }, { key: "B", content: "a basket" }];
  const options = [{ key: "A", content: "a lantern" }, { key: "B", content: "a bucket" }];
  const material = extendMaterial("A garden by a pond. The garden has a gate. Children visit the garden.", "2",
    { throughNumber: "3", text: "The visitor must look after a bird." });
  const child = "（1）Which object?\n（2）Explain the reason.";
  const mixed = [{ key: "1", type: "single", tags: [] }, { key: "2", type: "answer", tags: [] }];
  const sharedStem = attachSharedMaterial(child, { firstNumber: "2", text: material }, "2").stem;
  const pool = { firstNumber: "3", text: "A kite flies (3) __.", blankMarker: "(3) __", optionPool: "A. above B. away" };
  const poolStem = attachSharedMaterial("", pool, "3", { type: "fill", options: [] }).stem;
  function insert(target, type, stem, choices = []) {
    db.prepare("INSERT INTO questions(id,document_id,number,source_label,type,stem,options_json,answer,analysis,status,page_number,bbox_json,created_at,updated_at) VALUES(?,'doc',?,?,?,?,?,'SAVED_SECRET','OLD_REASON','pending',1,'{}','t','t')")
      .run(target.id, target.number, target.sourceLabel, type, stem, JSON.stringify(choices));
  }
  insert(a, "answer", "UNRELATED_NEIGHBOUR");
  insert(b, "answer", sharedStem, oldOptions.map(o => ({ ...o, extra: "FORBIDDEN_OPTION_METADATA" })));
  replaceParts(db, b.id, sharedStem, mixed);
  insert(c, "fill", poolStem);
  insert(d, "single", "Choose.", options);
  const inline = "（1）Choose. A. one B. two\n（2）Explain the reason.";
  insert(e, "answer", inline);
  replaceParts(db, e.id, inline, mixed);
  const twoSets = "（1）Choose the number. A. one B. two\n（2）Choose the colour. A. red B. blue\n（3）Explain.";
  const triple = [mixed[0], { key: "2", type: "single", tags: [] }, { key: "3", type: "answer", tags: [] }];
  insert(f, "answer", twoSets);
  replaceParts(db, f.id, twoSets, triple);
  const regions = [
    { page: 3, bbox: { x: 20, y: 5, width: 55, height: 25 } },
    { page: 1, bbox: { x: 10, y: 25, width: 25, height: 50 } },
  ];
  const recognition = { ...b, type: "single", stem: "１．" + child, parts: mixed, options,
    tags: ["词组·look after", "词汇·absent"], answer: "B", analysis: "Look at the drawing.", needsHumanReview: false };
  let response;
  const calls = [];
  t.mock.method(globalThis, "fetch", () => assert.fail("禁止联网"));
  t.mock.method(ModelCallTrace.prototype, "fetch", async (url, init) => {
    assert.equal(new URL(url).hostname, "synthetic.invalid");
    calls.push(JSON.parse(init.body));
    const value = typeof response === "function" ? response() : response;
    return Response.json({ choices: [{ message: { content: typeof value === "string" ? value : JSON.stringify(value) } }] });
  });
  async function send(target, reply, expected = 200, owner = "owner", selected = regions) {
    response = reply;
    const request = new Request("http://localhost/test", { method: "POST",
      headers: { "content-type": "application/json", "oai-authenticated-user-id": owner },
      body: JSON.stringify({ regions: selected, profileId: "fixture", sharedMaterial: "UNTRUSTED_DRAFT" }) });
    const res = await POST(request, { params: Promise.resolve({ questionId: target.id }) });
    const body = await res.json();
    assert.equal(res.status, expected, JSON.stringify(body));
    if (expected !== 200) assert.equal(body.recognition, undefined);
    return body;
  }
  const snapshot = () => [
    db.prepare("SELECT * FROM questions ORDER BY id").all(),
    db.prepare("SELECT * FROM question_parts ORDER BY question_id, position").all(),
  ];
  const initial = snapshot();
  await t.test("跨页框按页序裁剪，不提交未选页、旧答案、同号邻题或额外字段", async () => {
    const result = await send(b, recognition);
    assert.deepEqual(result.regions, [...regions].reverse());
    const user = calls.at(-1).messages.find(m => m.role === "user").content;
    const context = JSON.parse(user[0].text.split("原卷定位数据：")[1]);
    assert.equal(context.sharedMaterial.text, material);
    assert.deepEqual(context.options, oldOptions);
    assert.deepEqual(context.parts, mixed.map(({ key, type }) => ({ key, type })));
    assert.doesNotMatch(JSON.stringify(calls.at(-1)), /SAVED_SECRET|OLD_REASON|UNRELATED_NEIGHBOUR|UNTRUSTED_DRAFT|FORBIDDEN_OPTION_METADATA/);
    assert.deepEqual(user.slice(1).filter(p => p.type === "text").map(p => p.text), ["下面是原试卷第 1 页：", "下面是原试卷第 3 页："]);
    const images = user.filter(p => p.type === "image_url").map(p => sharp(Buffer.from(p.image_url.url.split(",")[1], "base64")));
    assert.deepEqual(await Promise.all(images.map(async img => {
      const { width, height } = await img.metadata();
      const [r,,blue] = await img.raw().toBuffer();
      return [width, height, r > blue ? "red" : "blue"];
    })), [[50, 80, "red"], [110, 40, "blue"]]);
    const { recognition: q } = result;
    assert.equal(q.type, "answer");
    assert.equal(q.stem, sharedStem);
    assert.deepEqual(q.options, options);
    assert.equal(q.extractionIssues[0].code, "parts_options");
    assert.equal(q.needsHumanReview, true);
    assert.deepEqual(q.parts, mixed);
    assert.ok(q.tags.includes("文内高频·garden") && q.tags.includes("词组·look after"));
    assert.ok(!q.tags.includes("词汇·absent"));
    assert.deepEqual(snapshot(), initial);
  });

  await t.test("混合题的选项可回到原小问，不允许漏问、丢选项或移到另一小问", async () => {
    const local = { ...recognition, stem: "（1）Which object? A. a lantern B. a bucket\n（2）Explain the reason.", options: [] };
    const q = (await send(b, local)).recognition;
    assert.equal(splitSharedMaterial(q.stem).child, local.stem);
    assert.deepEqual(q.options, []);
    assert.equal(q.needsHumanReview, false);
    for (const patch of [
      { options: [] }, { options: [options[0]] }, { stem: "（1）Which object?" },
      { options: [options[0], { key: "ａ", content: "conflict" }] }, { options: [{ key: "B", content: {} }] },
      { parts: [mixed[0]] }, { stem: {} }, { sharedMaterial: { firstNumber: "1", text: material } },
      { sharedMaterial: { firstNumber: "2", text: "Another passage." } },
    ]) await send(b, { ...recognition, ...patch }, 422);
    await send(e, { ...local, ...e, stem: "（1）Choose.\n（2）Explain. A. one B. two" }, 422);
    await send(e, { ...local, ...e, stem: inline });
    assert.deepEqual(snapshot(), initial);
  });

  await t.test("两个小问各有同名选项时，不能用一组整题选项替代两组", async () => {
    const reply = { ...f, type: "answer", stem: twoSets, parts: triple, options: [], tags: [], needsHumanReview: false };
    const q = (await send(f, reply)).recognition;
    assert.equal(q.stem, twoSets);
    assert.deepEqual(q.parts, triple);
    assert.equal(q.needsHumanReview, false);
    const separate = (await send(f, { ...reply, stem: twoSets.replace(" A. red B. blue", ""),
      options: [{ key: "A", content: "red" }, { key: "B", content: "blue" }] })).recognition;
    assert.equal(separate.needsHumanReview, true);
    assert.equal(separate.options[1].content, "blue");
    assert.match(separate.stem, /A\. one B\. two/);
    await send(f, { ...reply, stem: "（1）Choose the number.\n（2）Choose the colour.\n（3）Explain.",
      options: [{ key: "A", content: "one" }, { key: "B", content: "two" }] }, 422);
    assert.deepEqual(snapshot(), initial);
  });

  await t.test("重号需核实板块、卷内号和 ID，旧独立题允许仅返回唯一题号", async () => {
    for (const patch of [
      { id: undefined }, { id: a.id }, { number: undefined }, { number: "1" }, { sourceLabel: a.sourceLabel },
      { sourceLabel: undefined }, { stem: "２．" + child }, { stem: "第 2 题 " + child },
    ]) await send(b, { ...recognition, ...patch }, 422);
    const legacy = { number: d.number, type: "single", stem: "3.14 is a number. Choose.", options, tags: [], needsHumanReview: false };
    const q = (await send(d, legacy)).recognition;
    assert.equal(q.stem, legacy.stem);
    assert.equal(q.needsHumanReview, false);
    const decimal = "4.５ is a number. Choose.";
    assert.equal((await send(d, { ...legacy, stem: decimal })).recognition.stem, decimal);
    await send(d, { ...legacy, options: [] }, 422);
    await send(d, { ...legacy, number: undefined }, 422);
    await send(b, "not valid json", 502);
    assert.deepEqual(snapshot(), initial);
  });

  await t.test("原卷空号与共用词库仅传一份，不接受其他选项池", async () => {
    const reply = { ...c, stem: "", type: "fill", options: [], tags: [], needsHumanReview: false };
    assert.equal((await send(c, reply)).recognition.stem, poolStem);
    const text = calls.at(-1).messages[1].content[0].text;
    assert.equal(text.split(pool.optionPool).length, 2);
    assert.deepEqual(JSON.parse(text.split("原卷定位数据：")[1]).sharedMaterial, pool);
    await send(c, { ...reply, sharedMaterial: { ...pool, optionPool: "A. sand B. sea" } }, 422);
    await send(c, { ...reply, sharedMaterial: { ...pool, blankMarker: "(2) __" } }, 422);
    await send(c, { ...reply, options }, 422);
    assert.deepEqual(snapshot(), initial);
  });

  await t.test("异常区域和无权访问提前拒绝，并发选项或小问变更使旧预览失效", async () => {
    const before = calls.length;
    await send(b, recognition, 404, "other");
    await send(b, recognition, 400, "owner", []);
    await send(b, recognition, 422, "owner", [{ ...regions[0], page: 4 }]);
    assert.equal(calls.length, before);
    await send(b, () => {
      db.prepare("UPDATE questions SET options_json=? WHERE id='b'").run(JSON.stringify(options));
      return recognition;
    }, 409);
    await send(b, () => {
      db.prepare("UPDATE question_parts SET type='multiple' WHERE question_id='b' AND part_key='1'").run();
      return recognition;
    }, 409);
    assert.equal(db.prepare("SELECT type FROM question_parts WHERE question_id='b' AND part_key='1'").pluck().get(), "multiple");
    assert.equal(db.prepare("SELECT answer FROM questions WHERE id='b'").pluck().get(), "SAVED_SECRET");
  });
});
