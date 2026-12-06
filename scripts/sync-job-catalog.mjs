// Keep the native mini program aligned with the Web project's job/JD logic.
// TypeScript is only used by this maintenance script; generated app files are JS.
import { createRequire } from "node:module";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const webRoot = resolve(
  process.env.WEB_PROJECT_ROOT || "/Users/huichao/WebProjects/web_AI_interview",
);
const require = createRequire(import.meta.url);
const ts = require(
  resolve(webRoot, "node_modules/typescript/lib/typescript.js"),
);
const catalog = JSON.parse(
  readFileSync(resolve(webRoot, "src/data/job-functions-51job.json"), "utf8"),
);
mkdirSync("miniprogram/data", { recursive: true });
mkdirSync("miniprogram/features/jobs", { recursive: true });
writeFileSync(
  "miniprogram/data/job-functions.js",
  "// Work-function snapshot shared with the Web client; source metadata is retained.\nmodule.exports = " +
    JSON.stringify(catalog) +
    ";\n",
);
const source = readFileSync(
  resolve(webRoot, "src/features/jobs/description.ts"),
  "utf8",
);
const output = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2018,
    module: ts.ModuleKind.CommonJS,
    removeComments: false,
  },
}).outputText;
writeFileSync(
  "miniprogram/features/jobs/description.js",
  "// Generated from Web src/features/jobs/description.ts. Update via scripts/sync-job-catalog.mjs.\n" +
    output,
);
console.log(
  `Synced ${catalog.groups.length} function categories and the Web JD generation/merge logic.`,
);
