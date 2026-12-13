import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { supportedNode } from "../scripts/preflight.mjs";
import { findChromium } from "../lib/chromium.mjs";
import { clientId } from "../lib/client-compat.ts";

test("启动脚本接受项目声明范围内的 Node 22，不限定某个补丁版本", () => {
  for (const version of ["22.13.0", "22.22.0", "22.23.5"]) assert.ok(supportedNode(version));
  for (const version of ["20.19.0", "22.12.0", "23.0.0"]) assert.equal(supportedNode(version), false);
});

test("首次启动前可诊断依赖，不创建空数据库，导出组件缺失只警告", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "teacherdb-doctor-"));
  try {
    const env = { ...process.env, JIANTI_DATA_DIR: root, CHROMIUM_EXECUTABLE_PATH: path.join(root, "missing") };
    const doctor = spawnSync(process.execPath, ["scripts/doctor.mjs"], { encoding: "utf8", env });
    assert.equal(doctor.status, 0, doctor.stdout + doctor.stderr);
    const report = JSON.parse(doctor.stdout);
    assert.equal(report.checks.chromium, null);
    assert.ok(report.warnings.some(w => w.includes("CHROMIUM_EXECUTABLE_PATH")));
    assert.match(report.checks.sqlite, /尚未创建/);
    assert.equal(existsSync(path.join(root, "teacher-question-bank.sqlite3")), false);
    assert.equal(findChromium("", root), undefined);
    assert.equal(findChromium("", process.execPath), process.execPath);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("HTTP 局域网环境缺少 randomUUID 时仍可生成有效且不同的 UUID", () => {
  const source = { getRandomValues: array => crypto.getRandomValues(array) };
  const id = clientId(source);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(clientId(source), id);
});
