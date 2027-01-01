import { approvedExportIds, getApprovedQuestions } from "../../../../../lib/question-repository";
import { canonicalEducationSubject, isEducationStage } from "../../../../../lib/education-taxonomy";
import type { EducationScope } from "../../../../../lib/education-scope";
import { typeLabels } from "../../../../../lib/question-labels";
import { createQuestionPackage, QUESTION_PACKAGE_MIME } from "../../../../../lib/question-package";
import { requestOwner } from "../../../../../lib/server";


function sourceLabel(question: Awaited<ReturnType<typeof getApprovedQuestions>>[number]) {
  return [question.source.year, question.source.region, question.source.school, question.source.examType]
    .filter(Boolean)
    .join(" · ") || question.source.documentName;
}

function toMarkdown(questions: Awaited<ReturnType<typeof getApprovedQuestions>>, offset: number) {
  const sections = questions.map((question, index) => {
    const options = question.options?.map((option) => `- ${option.key}. ${option.content}`).join("\n") ?? "";
    const assets = question.assets.map((asset) => asset.url ? `![${asset.label}](${asset.url})` : "").filter(Boolean).join("\n");
    return [
      `## ${offset + index + 1}. ${question.stem}`,
      "",
      `- 题型：${typeLabels[question.type]}`,
      `- 来源：${sourceLabel(question)}`,
      question.sourceLabel ? `- 原卷标识：${question.sourceLabel}` : "",
      `- 标签：${question.tags.join("、") || "无"}`,
      ...(question.parts ?? []).map(part =>
        `  - 小问 ${part.key}（${typeLabels[part.type]}）　${part.tags.join("、") || "无标签"}`),
      options ? `\n${options}` : "",
      assets ? `\n${assets}` : "",
      "",
      `**答案：** ${question.answer || "未填写"}`,
      "",
      `**解析：** ${question.analysis || "未填写"}`,
    ].filter((line) => line !== "").join("\n");
  });
  return sections.join("\n\n---\n\n");
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const format = url.searchParams.get("format") ?? "json";
  if (!new Set(["json", "markdown", "package"]).has(format)) {
    return Response.json({ error: "format 仅支持 json、markdown 或 package" }, { status: 400 });
  }
  // Older API clients export by owner alone. The bank and basket always pin
  // both coordinates so another tab changing the cookie cannot redirect them.
  let scope: EducationScope | undefined;
  if (url.searchParams.has("subject") || url.searchParams.has("stage")) {
    const subject = canonicalEducationSubject(url.searchParams.get("subject"));
    const stage = url.searchParams.get("stage");
    if (!subject || !isEducationStage(stage)) {
      return Response.json({ error: "请同时指定有效的导出学科与学段" }, { status: 400 });
    }
    scope = { subject, stage };
  }
  const requested = url.searchParams.get("ids")?.split(",").map(id => id.trim()).filter(Boolean);
  const ownerId = requestOwner(request);
  const ids = await approvedExportIds(ownerId, requested, scope);
  const exportedAt = new Date().toISOString();
  const filename = `question-bank-${exportedAt.slice(0, 10)}`;
  async function load(batch: string[]) {
    const questions = await getApprovedQuestions(ownerId, batch, scope);
    if (questions.length !== batch.length) throw new Error("导出期间题库已变更，请刷新后重新导出");
    return questions;
  }
  if (format === "package") {
    try {
      if (ids.length > 1000) throw new Error("单个共享包最多包含 1000 道题，请分批勾选导出，或使用 JSON 导出全部题目");
      const questions = await load(ids);
      const questionPackage = await createQuestionPackage(ownerId, questions, url.searchParams.get("title") ?? "共享题库");
      return new Response(questionPackage.bytes, {
        headers: {
          "content-type": QUESTION_PACKAGE_MIME,
          "content-disposition": `attachment; filename="${filename}.jianti"`,
          "x-content-type-options": "nosniff",
          "cache-control": "no-store",
        },
      });
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : "共享包导出失败" }, { status: 400 });
    }
  }
  const markdown = format === "markdown";
  const encoder = new TextEncoder();
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(markdown
        ? `# 题库导出\n\n共 ${ids.length} 道题。公式保留 LaTeX 源码。\n\n`
        : `{"schemaVersion":1,"exportedAt":"${exportedAt}","count":${ids.length},"questions":[`));
    },
    async pull(controller) {
      if (offset === ids.length) {
        controller.enqueue(encoder.encode(markdown ? "\n" : "]}"));
        controller.close();
        return;
      }
      const batch = await load(ids.slice(offset, offset + 250));
      const separator = offset === 0 ? "" : markdown ? "\n\n---\n\n" : ",";
      const content = markdown ? toMarkdown(batch, offset) : batch.map(question => JSON.stringify(question)).join(",");
      controller.enqueue(encoder.encode(separator + content));
      offset += batch.length;
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": markdown ? "text/markdown; charset=utf-8" : "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}.${markdown ? "md" : "json"}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
