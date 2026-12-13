import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

function systemBrowsers() {
  if (process.platform === "win32") {
    const roots = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA,
      "C:/Program Files (x86)", "C:/Program Files"];
    return roots.filter(Boolean).flatMap(root => [
      "Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe", "Chromium/Application/chrome.exe",
    ].map(name => path.join(root, name)));
  }
  if (process.platform === "darwin") {
    return ["/Applications", path.join(homedir(), "Applications")].flatMap(root =>
      ["Google Chrome", "Microsoft Edge", "Chromium"].map(name => path.join(root, name + ".app", "Contents/MacOS", name)));
  }
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium",
    "/usr/bin/chromium-browser", "/snap/bin/chromium", "/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable"];
}

export function findChromium(managed = "", configured = process.env.CHROMIUM_EXECUTABLE_PATH?.trim()) {
  const candidates = configured ? [configured] : [...systemBrowsers(), managed];
  return candidates.find(file => {
    if (!file) return false;
    try {
      accessSync(file, constants.X_OK);
      return statSync(file).isFile();
    } catch { return false; }
  });
}
