import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { findChromium } from "../lib/chromium.mjs";

const require = createRequire(import.meta.url);

export function supportedNode(version) {
  const [major, minor] = version.split(".").map(Number);
  return major === 22 && minor >= 13;
}

export function checkRuntime({ nodeOnly = false, build = true } = {}) {
  const checks = { node: process.versions.node, platform: process.platform + "-" + process.arch };
  const errors = [], warnings = [];
  if (!supportedNode(checks.node)) errors.push("请使用 Node.js 22.x（至少 22.13.0），当前版本 " + checks.node);
  if (!nodeOnly && !errors.length) {
    try {
      const packages = require("../package.json");
      for (const name of Object.keys(packages.dependencies)) {
        if (!name.startsWith("@types/")) require.resolve(name);
      }
      if (build) for (const name of ["typescript", "@tailwindcss/postcss", "tailwindcss"]) require.resolve(name);
      require.resolve("pdfjs-dist/legacy/build/pdf.mjs");
      require.resolve("pdfjs-dist/legacy/build/pdf.worker.min.mjs");
      // Resolving the JS wrapper alone misses native modules built for another Node ABI.
      const Database = require("better-sqlite3");
      new Database(":memory:").close();
      checks.sharp = require("sharp").versions.sharp;
      checks.dependencies = "ok";
    } catch (error) {
      errors.push("依赖缺失或与当前系统不匹配，执行 npm ci --include=dev --include=optional 后重试。 " + error.message.split("\n")[0]);
    }
    try {
      require("@napi-rs/canvas").createCanvas(1, 1);
      checks.pdfFallback = true;
    } catch {
      checks.pdfFallback = false;
      warnings.push("Node 后台 PDF 分页组件不可用，可重新安装可选依赖或使用 npm run local:python。");
    }
    let managed;
    try { managed = require("playwright-core").chromium.executablePath(); } catch {}
    checks.chromium = findChromium(managed) ?? null;
    if (!checks.chromium) warnings.push("PDF 导出需要 Chrome、Edge 或 Chromium，请检查 CHROMIUM_EXECUTABLE_PATH。");
  }
  return { ok: !errors.length, checks, errors, warnings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = checkRuntime({ nodeOnly: process.argv.includes("--node-only") });
  for (const error of report.errors) console.error(error);
  if (!report.ok) process.exitCode = 1;
}
