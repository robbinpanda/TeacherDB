import { expect, test } from "@playwright/test";
import { gzipSync } from "node:zlib";

test("旧共享包需逐科确认，取消后可重选，同名跨来源统一归类", async ({ page }) => {
  const id = crypto.randomUUID();
  await page.setExtraHTTPHeaders({ "oai-authenticated-user-id": "old-package-" + id });
  const questions = ["民俗学", "民俗学", "民族舞", "体育"].map((subject, i) => ({
    externalId: "q" + i, number: "1", type: "answer", stem: "旧题包练习 " + i,
    source: { documentKey: "source" + i, documentName: "课堂观察 " + i, subject, grade: "初三" },
  }));
  const file = { name: "legacy.jianti", mimeType: "application/octet-stream",
    buffer: gzipSync(JSON.stringify({ format: "jianti-question-bank", schemaVersion: 1, packageId: id,
      title: "课堂观察", questionCount: questions.length, questions })) };
  await page.goto("/bank");
  const input = page.locator('input[accept=".jianti"]');
  const form = page.getByRole("form", { name: "确认共享包学科" });
  const confirm = form.getByRole("button", { name: "确认并导入" });
  await input.setInputFiles(file);
  await expect(form.getByRole("combobox")).toHaveCount(2);
  await expect(form.getByLabel("民俗学")).toHaveValue("");
  await expect(confirm).toBeDisabled();
  await form.getByLabel("民俗学").selectOption("数学");
  await expect(confirm).toBeDisabled();
  await form.getByRole("button", { name: "取消导入" }).click();
  await expect(form).toHaveCount(0);
  await input.setInputFiles(file);
  await expect(form.getByLabel("民俗学")).toHaveValue("");
  await form.getByLabel("民俗学").selectOption("综合实践");
  await form.getByLabel("民族舞").selectOption("音乐");
  await confirm.click();
  await expect(form).toHaveCount(0);
  await expect(page.locator(".bank-notice")).toContainText("已导入 4 道题");
  await expect(page.locator(".bank-notice")).toContainText("初中 · 综合实践");
  await expect(page.locator(".bank-notice")).toContainText("初中 · 体育与健康");
  await expect(page.locator(".question-card")).toHaveCount(0);
  await page.locator(".scope-trigger").click();
  await page.locator(".subject-trigger").click();
  await page.getByRole("option", { name: "综合实践", exact: true }).click();
  await expect(page.locator(".question-card")).toHaveCount(2);
});
