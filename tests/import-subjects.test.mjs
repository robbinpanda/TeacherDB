import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import sharp from "sharp";
import { sha256 } from "../lib/question-package-format.ts";

test("共享包旧学科先确认再写入，试卷和文件夹始终在同一教学范围", async t => {
  const dir = mkdtempSync(path.join(tmpdir(), "jianti-import-subject-"));
  const env = { JIANTI_DATA_DIR: dir, JIANTI_DEPLOYMENT_MODE: "local", JIANTI_DATABASE_PROVIDER: "sqlite", DATABASE_URL: "" };
  const initial = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  let db;
  t.after(() => {
    db?.close();
    for (const [key, value] of Object.entries(initial)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  t.mock.method(globalThis, "fetch", () => assert.fail("离线测试不能联网"));
  register("../server/server-only-loader.mjs", import.meta.url);
  await import("tsx/esm");
  const { ensureDatabase } = await import("../db/bootstrap.ts");
  const { getSqlite } = await import("../db/index.ts");
  const { getApprovedQuestions, getBankData } = await import("../lib/question-repository.ts");
  const { POST } = await import("../server/http/handlers/imports/questions/route.ts");
  const png = await sharp({ create: { width: 12, height: 10, channels: 3, background: "orange" } }).png().toBuffer();
  const subjects = [["计算机", "初三"], [" 民俗学 ", "初三"], ["民俗学", "大二"], ["民族舞", "高中一年级"], ["体育", "七年级"], ["地理", "高二"]];
  const questions = subjects.map(([subject, grade], index) => ({
    externalId: "q" + index, number: "1", type: "answer", stem: "简述所见 " + index, folderPath: ["课堂活动"],
    source: { documentKey: "s" + index, documentName: "旧练习 " + index, subject, grade },
    assets: index ? [] : [{ kind: "figure", role: "question", mimeType: "image/png", data: png.toString("base64"), sha256: sha256(png) }],
  }));
  const pkg = { format: "jianti-question-bank", schemaVersion: 1, packageId: crypto.randomUUID(),
    title: "混合学科练习", questionCount: questions.length, questions };
  const mapping = [{ from: "民俗学", to: "综合实践" }, { from: "民族舞", to: "音乐" }];
  async function upload(status, mappings, packet = pkg, owner = "teacher") {
    const form = new FormData();
    form.set("file", new File([gzipSync(JSON.stringify(packet))], "old.jianti"));
    if (mappings !== undefined) form.set("subjectMappings", typeof mappings === "string" ? mappings : JSON.stringify(mappings));
    const response = await POST(new Request("http://localhost/api/imports/questions?subject=数学&stage=middle", {
      method: "POST", headers: { "oai-authenticated-user-id": owner }, body: form,
    }));
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return body;
  }

  await t.test("无默认学科，整包预检只列出未知学科，同名合并，图片和数据库均未写入", async () => {
    for (const input of [undefined, [], mapping.slice(0, 1)]) {
      const body = await upload(422, input);
      assert.equal(body.code, "unknown_subjects");
      assert.deepEqual(body.unknownSubjects, ["民俗学", "民族舞"]);
    }
    assert.deepEqual(readdirSync(dir), []);
  });

  await ensureDatabase();
  db = getSqlite();
  assert.equal(path.dirname(db.name), dir);
  await t.test("拒绝未知目标、重复选择、冒用标准学科或别名，不干扰原有导入任务", async () => {
    db.prepare("INSERT INTO bank_imports (id,owner_id,source_name,package_id,question_count,status,created_at,updated_at) VALUES ('old','teacher','old.jianti',?,0,'processing','2000-01-01','2000-01-01')").run(pkg.packageId);
    const before = db.prepare("SELECT total_changes()").pluck().get();
    await upload(422);
    for (const input of ["bad json", {}, [null], [mapping[0], { from: "民俗学", to: "语文" }],
      ...["地理", "计算机", "信息技术", "其他"].map(from => [{ from, to: "数学" }]),
      [{ from: "民俗学", to: "未收录" }], [{ from: "民族舞", to: "" }]]) await upload(400, input);
    assert.equal(db.prepare("SELECT total_changes()").pluck().get(), before);
    assert.equal(db.prepare("SELECT status FROM bank_imports WHERE id='old'").pluck().get(), "processing");
    assert.equal(readdirSync(dir).includes("files"), false);
  });

  await t.test("同名跨学段按同一选择归类，年级保留原文，其他学科和题图均可按范围找到", async () => {
    const body = await upload(201, mapping);
    assert.equal(body.imported, 6);
    assert.equal(body.rootFolderId, null);
    assert.deepEqual(body.destinations, ["初中 · 信息技术", "初中 · 综合实践", "高校 · 综合实践", "高中 · 音乐", "初中 · 体育与健康", "高中 · 地理"]);
    const expected = [["信息技术", "middle"], ["综合实践", "middle"], ["综合实践", "higher"], ["音乐", "high"], ["体育与健康", "middle"], ["地理", "high"]];
    for (const [index, [subject, stage]] of expected.entries()) {
      const bank = await getBankData("teacher", { subject, stage });
      assert.equal(bank.stats.approved, 1);
      assert.equal(bank.folders.find(item => item.name === "课堂活动").questionCount, 1);
      const [q] = await getApprovedQuestions("teacher", undefined, { subject, stage });
      assert.equal(q.source.subject, subject);
      assert.equal(q.source.grade, subjects[index][1]);
      assert.equal(q.assets.length, index === 0 ? 1 : 0);
    }
    assert.deepEqual((await getBankData("teacher", { subject: "数学", stage: "middle" })).folders, []);
    assert.equal((await getApprovedQuestions("other")).length, 0);
    await upload(409, mapping);
    assert.equal((await getApprovedQuestions("teacher")).length, 6);
  });

  await t.test("其他教师可独立确认，不继承上一人的选择。只含已知别名的旧包直接导入", async () => {
    await upload(422, undefined, pkg, "other");
    const other = await upload(201, [{ from: "民俗学", to: "数学" }, { from: "民族舞", to: "体育" }], pkg, "other");
    assert.ok(other.rootFolderId);
    assert.equal((await getApprovedQuestions("other", undefined, { subject: "数学", stage: "middle" })).length, 1);
    const aliases = [questions[0], questions[4]];
    const result = await upload(201, undefined, { ...pkg, packageId: crypto.randomUUID(), questionCount: 2, questions: aliases }, "legacy");
    assert.deepEqual(result.destinations, ["初中 · 信息技术", "初中 · 体育与健康"]);
  });
});
