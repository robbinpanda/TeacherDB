import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

function pythonVersion(command, prefix = []) {
  const check = spawnSync(command, [...prefix, "-c", "import sys; print(sys.version.split()[0]); sys.exit(sys.version_info < (3, 11))"],
    { encoding: "utf8", timeout: 5000, windowsHide: true });
  return check.status === 0 ? check.stdout.trim() : null;
}

function findPython() {
  const configured = process.env.JIANTI_PYTHON_BOOTSTRAP;
  const candidates = configured ? [[configured]] : [
    ...(process.platform === "win32" ? [["py", "-3"], ["python"]] : []),
    ["python3"], ["python3.11"], ["python3.12"], ["python3.13"], ["python3.14"], ["python"],
  ];
  for (const [command, ...prefix] of candidates) {
    if (pythonVersion(command, prefix)) return { command, prefix };
  }
  throw new Error("未找到 Python 3.11 以上版本。请安装后重试或设置 JIANTI_PYTHON_BOOTSTRAP。只导入 PDF 和图片可用 npm run local。");
}

async function run(command, args, root) {
  const child = spawn(command, args, { cwd: root, stdio: "inherit", windowsHide: true });
  const [code] = await once(child, "exit");
  if (code !== 0) throw new Error(`Python 环境准备失败（${code}），请检查 Python 3.11+ 和网络`);
}
export async function preparePython(root) {
  const directory = path.join(root, ".runtime", "python");
  const executable = process.env.JIANTI_PYTHON_EXECUTABLE ?? path.join(directory, process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  if (!existsSync(executable) && !process.env.JIANTI_PYTHON_EXECUTABLE) {
    const { command, prefix } = findPython();
    await run(command, [...prefix, "-m", "venv", directory], root);
  }
  const version = pythonVersion(executable);
  if (!version) throw new Error(`请检查 Python 环境 ${executable}，需要 Python 3.11 或更高版本。仅导入 PDF 和图片可使用 npm run local。`);
  await mkdir(directory, { recursive: true });
  const requirements = await readFile(path.join(root, "processor", "requirements.txt"));
  const fingerprint = createHash("sha256").update(executable).update(version).update(requirements).digest("hex");
  const stamp = path.join(directory, "requirements.sha256");
  if (await readFile(stamp, "utf8").catch(() => "") !== fingerprint) {
    await run(executable, ["-m", "pip", "install", "-r", "processor/requirements.txt"], root);
    await writeFile(stamp, fingerprint);
  }
  return executable;
}
