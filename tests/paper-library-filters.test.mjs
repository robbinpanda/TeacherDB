import assert from "node:assert/strict";
import test from "node:test";
import { require as tsxRequire } from "tsx/cjs/api";

const { filterLibraryPapers } = tsxRequire("../components/PaperLibrary.tsx", import.meta.url);
const old = { title: "春季试卷", subject: "计算机", grade: "初三", tags: ["任务·算法设计"] };
const current = { title: "秋季试卷", subject: "信息技术", grade: "九年级", tags: ["材料·流程图"] };
const other = { title: "春季试卷", subject: "英语", grade: "八年级", tags: [] };

test("试卷库兼容新旧学科与年级名称，多个关键词和教学标签须同时命中", () => {
  const papers = [old, current, other];
  for (const text of ["计算机 九年级", "信息技术 初三", "信息科技 初中三年级"]) {
    assert.deepEqual(filterLibraryPapers(papers, text, "").matching, [old, current]);
  }
  assert.deepEqual(filterLibraryPapers(papers, "九年级 春季", "").matching, [old]);
  assert.deepEqual(filterLibraryPapers(papers, "计算机", "材料·流程图").matching, [current]);
  assert.deepEqual(filterLibraryPapers(papers, "初二 计算机", "").matching, []);
  assert.equal(old.grade, "初三");
});

test("搜索无结果仍保留标签，移走本目录最后一份匹配试卷才清除失效筛选", () => {
  const selected = old.tags[0];
  const before = filterLibraryPapers([old, current], "秋季", selected);
  assert.deepEqual(before.matching, []);
  assert.equal(before.activeTag, selected);
  assert.ok(before.availableTags.includes(selected));
  for (const remaining of [[current], [other], []]) {
    const after = filterLibraryPapers(remaining, "", selected);
    assert.equal(after.activeTag, "");
    assert.deepEqual(after.matching, remaining);
  }
});
