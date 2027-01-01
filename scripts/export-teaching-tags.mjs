import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { catalogCsv, teachingCatalog } from "../lib/teaching-catalog.ts";
import { generalTeachingTags, stageSkills, subjectSkills } from "../lib/teaching-tags.ts";

const output = fileURLToPath(new URL("../public/teaching-tags.csv", import.meta.url));
const [command, path] = process.argv.slice(2);
if (command === "--check") {
  const saved = await readFile(output, "utf8");
  if (saved.replaceAll("\r\n", "\n") !== catalogCsv()) {
    throw new Error("教学目录与应用不一致，请运行 npm run tags:export 更新。");
  }
} else if (command === "--json" && path) {
  await writeFile(path, JSON.stringify({ catalog: teachingCatalog(), generalTeachingTags, stageSkills, subjectSkills }, null, 2) + "\n");
} else if (!command) {
  await writeFile(output, catalogCsv());
} else throw new Error("npm run tags:export -- [--check | --json <path>]");
console.log("教学目录共 " + teachingCatalog().length + " 组学段和学科。");
