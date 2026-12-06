import {
  readdirSync,
  readFileSync,
  existsSync,
  statSync,
  mkdirSync,
} from "node:fs";
import { resolve, dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
const root = resolve("miniprogram");
const files = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
}
walk(root);
const manifest = JSON.parse(readFileSync(join(root, "app.json")));
for (const page of manifest.pages)
  for (const ext of ["js", "json", "wxml", "wxss"])
    assert(
      existsSync(join(root, `${page}.${ext}`)),
      `Missing page: ${page}.${ext}`,
    );
for (const file of files) {
  const source = readFileSync(file, "utf8");
  if (file.endsWith(".json")) {
    const config = JSON.parse(source);
    for (const path of Object.values(config.usingComponents || {})) {
      const target = path.startsWith("/")
        ? join(root, path.slice(1))
        : resolve(dirname(file), path);
      assert(existsSync(target + ".json"), "Missing component: " + path);
    }
  }
  if (file.endsWith(".js")) {
    // WeChat resolves a file path, not Node's directory/index.js fallback.
    for (const match of source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const specifier = match[1];
      assert(
        specifier.startsWith("."),
        `${file}: unsupported module ${specifier}`,
      );
      const target = resolve(
        dirname(file),
        specifier.endsWith(".js") ? specifier : specifier + ".js",
      );
      assert(
        target.startsWith(root + "/") &&
          existsSync(target) &&
          statSync(target).isFile(),
        `${file}: missing WeChat module ${specifier}; use an explicit file such as config/index.js`,
      );
    }
    const result = spawnSync(process.execPath, ["--check", file], {
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    const handlers = new Set(
      [...source.matchAll(/(?:async\s+)?(\w+)\s*\(/g)].map((m) => m[1]),
    );
    const template = file.replace(/\.js$/, ".wxml");
    if (existsSync(template))
      for (const match of readFileSync(template, "utf8").matchAll(
        /(?:bind|catch):?\w+="([a-zA-Z]\w*)"/g,
      ))
        assert(handlers.has(match[1]), `${file}: missing handler ${match[1]}`);
  }
  if (file.endsWith(".wxml"))
    assert(
      !/<(?:div|span|br|h1|p|img)\b/.test(source),
      "Unsupported HTML element in " + file,
    );
}
const compilerDir =
  process.env.WECHAT_COMPILER_DIR ||
  "/Applications/wechatwebdevtools.app/Contents/Resources/app.asar.unpacked/node_modules/wcc-exec";
mkdirSync("artifacts", { recursive: true });
for (const [ext, command, args] of [
  [".wxml", "wcc", []],
  [".wxss", "wcsc", ["-lc"]],
]) {
  const compiler = join(compilerDir, command);
  if (!existsSync(compiler)) {
    console.log(`SKIP ${ext} native compiler (set WECHAT_COMPILER_DIR).`);
    continue;
  }
  for (const file of files.filter((f) => f.endsWith(ext))) {
    const result = spawnSync(
      compiler,
      [...args, "-o", resolve("artifacts/compiled-" + command + ".js"), file],
      { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
    );
    assert.equal(
      result.status,
      0,
      `${file}\n${result.stderr}\n${result.stdout}`,
    );
    assert(!/error:/i.test(result.stderr || ""), `${file}\n${result.stderr}`);
  }
  console.log(
    `Native ${ext} compile passed (${files.filter((f) => f.endsWith(ext)).length} files).`,
  );
}
console.log(
  `Checked ${manifest.pages.length} pages, JSON, JavaScript, WeChat module paths, event handlers and component references.`,
);
