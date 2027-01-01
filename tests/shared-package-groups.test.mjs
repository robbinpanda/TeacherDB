import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { materialGroups, materialGroupKey } from "../lib/material-groups.ts";
import { normalizePaperSettings } from "../lib/paper-templates.ts";
import { readQuestionPackage } from "../lib/question-package-format.ts";
import { attachSharedMaterial } from "../lib/shared-material.ts";
import { buildPaperDocx } from "../lib/word-export.ts";
import { zipEntry } from "./helpers/zip-entry.mjs";

const text = "The ferry leaves at noon. It carries bicycles.";
function reading(documentId) {
  return ["When does the ferry leave?", "Why would a cyclist take this ferry?"].map((stem, i) => ({
    id: documentId + "-q" + i, number: String(i + 1), sourceLabel: "一、阅读 第" + (31 + i) + "题",
    stem: attachSharedMaterial(stem, { firstNumber: "1", text }, String(i + 1)).stem,
    type: i ? "answer" : "single", options: i ? [] : [{ key: "A", content: "Noon" }, { key: "B", content: "Night" }],
    tags: ["任务·阅读理解"], answer: i ? "It carries bicycles." : "A", analysis: "", assets: [], parts: [],
    source: { documentId, documentName: "同名试卷", subject: "英语", grade: "八年级", origin: "original" },
  }));
}
async function wordCopies(questions) {
  const settings = normalizePaperSettings({}, questions);
  const result = await buildPaperDocx({ questions, title: "复习", subtitle: "", settings, images: new Map() });
  const xml = zipEntry(result.bytes, "word/document.xml").toString();
  return xml.split(text).length - 1;
}

test("共享组在题包往返后同源去重、跨源隔离，旧包继续保留各题原文", async t => {
  const directory = mkdtempSync(path.join(tmpdir(), "jianti-reading-"));
  const env = { JIANTI_DATA_DIR: directory, JIANTI_DEPLOYMENT_MODE: "local", JIANTI_DATABASE_PROVIDER: "sqlite", DATABASE_URL: "" };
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
  t.mock.method(globalThis, "fetch", () => assert.fail("此测试只使用内存题包和临时库"));
  register("../server/server-only-loader.mjs", import.meta.url);
  await import("tsx/esm");
  const { ensureDatabase } = await import("../db/bootstrap.ts");
  const { getSqlite } = await import("../db/index.ts");
  const { getApprovedQuestions } = await import("../lib/question-repository.ts");
  const { createQuestionPackage } = await import("../lib/question-package.ts");
  const { POST } = await import("../server/http/handlers/imports/questions/route.ts");
  await ensureDatabase();
  db = getSqlite();
  assert.equal(path.dirname(db.name), directory);
  const [a, b] = reading("private-doc-A");
  const [c, d] = reading("private-doc-B");
  d.parentQuestionId = c.id;
  b.parentExternalId = "absent-parent";
  d.parentExternalId = "outdated-reference";
  const questions = [b, d, a, c];
  const bundle = await createQuestionPackage("teacher", questions);
  const packet = readQuestionPackage(bundle.bytes);

  async function upload(owner, bytes, status = 201) {
    const form = new FormData();
    form.set("file", new File([bytes], "reading.jianti"));
    const response = await POST(new Request("http://localhost/api/imports/questions?subject=英语&stage=middle", {
      method: "POST", headers: { "oai-authenticated-user-id": owner }, body: form,
    }));
    const body = await response.json();
    assert.equal(response.status, status, body.error);
    return getApprovedQuestions(owner);
  }

  await t.test("题包使用独立题号映射，保留外部原题引用，不泄露文档和题目的本地标识", async () => {
    assert.doesNotMatch(JSON.stringify(packet), /private-/);
    assert.equal(packet.sourceGroups.length, 2);
    assert.equal(packet.questions[1].parentExternalId, packet.questions[3].externalId);
    assert.equal(packet.questions[0].parentExternalId, "absent-parent");
    assert.ok(!packet.questions.some(q => q.externalId === packet.questions[0].parentExternalId));
    const next = (await createQuestionPackage("teacher", questions)).value;
    assert.notEqual(next.questions[0].source.documentKey, packet.questions[0].source.documentKey);
    assert.notEqual(next.questions[0].externalId, packet.questions[0].externalId);
    const childOnly = (await createQuestionPackage("teacher", [d])).value;
    assert.ok(childOnly.questions[0].parentExternalId);
    assert.doesNotMatch(JSON.stringify(childOnly), /private-|outdated-reference/);
  });

  await t.test("拒绝伪造、缺失、重复、跨文档、错号和锚点越界的映射", async () => {
    for (const alter of [
      value => { value.sourceGroups = "bad"; },
      value => { value.sourceGroups[0].members.pop(); },
      value => { value.sourceGroups.push(value.sourceGroups[0]); },
      value => { value.sourceGroups[0].members[0] = value.sourceGroups[0].members[1]; },
      value => { value.sourceGroups[0].members[0] = value.sourceGroups[1].members[0]; },
      value => { value.sourceGroups[0].members[0].number = "9"; },
      value => { value.questions[0].stem = value.questions[0].stem.replace("原题1起", "原题8起"); },
    ]) {
      const altered = structuredClone(packet);
      alter(altered);
      assert.throws(() => readQuestionPackage(gzipSync(JSON.stringify(altered))), /来源分组/);
    }
    const invalid = structuredClone(packet);
    invalid.sourceGroups[0].members[0] = invalid.sourceGroups[1].members[0];
    assert.deepEqual(await upload("invalid", gzipSync(JSON.stringify(invalid)), 400), []);
  });

  await t.test("同名同材料同题号仍按原卷分两组，变式关联可恢复，重复导入无副本", async () => {
    const imported = await upload("reader", bundle.bytes);
    assert.equal(imported.length, 4);
    const groups = materialGroups(imported.reverse());
    assert.equal(groups.length, 2);
    for (const group of groups) {
      assert.deepEqual(group.map(q => q.number), ["1", "2"]);
      assert.deepEqual(group.map(q => q.sourceLabel), ["一、阅读 第31题", "一、阅读 第32题"]);
      assert.equal(group[0].source.documentId, group[1].source.documentId);
    }
    assert.equal(groups.filter(([first, next]) => next.parentQuestionId === first.id).length, 1);
    assert.equal(await wordCopies(imported), 2);
    assert.equal((await upload("reader", bundle.bytes, 409)).length, 4);
    const other = await upload("other", bundle.bytes);
    assert.equal(materialGroups([...other, ...imported]).length, 4);
    const roundTrip = await createQuestionPackage("reader", imported);
    const restored = await upload("again", roundTrip.bytes);
    assert.equal(restored.filter(q => !q.parentQuestionId && q.parentExternalId === "absent-parent").length, 1);
    assert.equal(await wordCopies(restored), 2);
    assert.equal(materialGroups([...restored, ...imported]).length, 4);
    const secondImport = await upload("reader", roundTrip.bytes);
    assert.equal(secondImport.length, 8);
    assert.equal(await wordCopies(secondImport), 4);
  });

  await t.test("仅导出非首题仍带全文，可验证的相邻子集可以独立成组", async () => {
    const third = { ...b, id: "private-third", number: "3", sourceLabel: "一、阅读 第33题" };
    const subset = await createQuestionPackage("teacher", [third, b]);
    const partial = await upload("partial", subset.bytes);
    assert.deepEqual(materialGroups(partial)[0].map(q => q.number), ["2", "3"]);
    assert.equal(await wordCopies(partial), 1);
    assert.equal(await wordCopies([partial[1]]), 1);
  });

  await t.test("旧包缺少映射时保持隔离，再次分享和混合新包都不能抬高旧数据可信度", async () => {
    const old = structuredClone(packet);
    delete old.sourceGroups;
    const historical = await upload("legacy", gzipSync(JSON.stringify(old)));
    assert.ok(historical.every(q => materialGroupKey(q) === null));
    assert.equal(await wordCopies(historical), 4);
    const onward = await createQuestionPackage("legacy", [...historical, a, b]);
    assert.equal(onward.value.sourceGroups.length, 1);
    const received = await upload("mixed", onward.bytes);
    assert.equal(materialGroups(received).length, 5);
    assert.equal(await wordCopies(received), 5);
  });
});
