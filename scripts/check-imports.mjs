/* B10-EXT-W5：全仓 import/export 命名链接一致性检查。
 *
 * 背景：check-syntax.sh 只验单文件语法，verify-web.sh 只验文件存在与文本锚点，
 * 都不解析跨模块的命名导出。若 app.js（或任一模块）import 了一个目标模块
 * 并不存在的命名导出，浏览器/WebView 在模块链接期就会抛 SyntaxError、整页空白，
 * 而上述门禁仍然全绿。W5 终验即发现过一处此类悬空导入（nativeAutoFetchHandler）。
 *
 * 本脚本静态扫描 app.js + js 目录下全部 .js：
 *   1) 收集每个文件的命名导出（export function / const / let / var / { ... }）；
 *   2) 校验每条相对 import 的目标文件存在；
 *   3) 校验每个被导入的命名符号确实在目标文件导出。
 * 只做静态文本分析，不执行模块（模块顶层有 window 引用，无法在 Node 里求值）。
 * 退出码：0 = 无悬空导入；1 = 发现问题。
 */
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, dirname, normalize, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
process.chdir(ROOT);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".js")) out.push(p);
  }
  return out;
}

const files = ["app.js", ...walk("js").sort()];
const srcs = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));

// 标识符允许 $ 与字母数字下划线
const ID = String.raw`[A-Za-z_$][\w$]*`;

function exportsOf(text) {
  const ex = new Set();
  for (const m of text.matchAll(new RegExp(String.raw`export\s+(?:async\s+)?function\s+(${ID})`, "g"))) ex.add(m[1]);
  for (const m of text.matchAll(new RegExp(String.raw`export\s+(?:const|let|var)\s+(${ID})\s*=`, "g"))) ex.add(m[1]);
  for (const m of text.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (name) ex.add(name);
    }
  }
  return ex;
}
const exportMap = new Map(files.map((f) => [f, exportsOf(srcs.get(f))]));

const importRe = new RegExp(String.raw`import\s*(?:\{([^}]*)\}|(${ID}))?\s*from\s*["'](\.[^"']+)["']`, "g");
const problems = [];
for (const f of files) {
  const text = srcs.get(f);
  const base = dirname(f);
  for (const m of text.matchAll(importRe)) {
    const named = m[1];
    const target = normalize(join(base, m[3]));
    if (!existsSync(target)) {
      problems.push(`${f}: 目标文件不存在 -> ${m[3]}`);
      continue;
    }
    if (!named) continue; // 默认 import：只校验文件存在
    const ex = exportMap.get(target);
    for (const entry of named.split(",")) {
      const name = entry.trim().split(/\s+as\s+/)[0].trim();
      if (!name) continue;
      if (!ex.has(name)) problems.push(`${f}: 导入 ${name} 但 ${target} 未导出（from ${m[3]}）`);
    }
  }
}

if (problems.length) {
  console.error(`❌ 发现 ${problems.length} 处悬空导入：`);
  for (const p of problems) console.error("  - " + p);
  process.exit(1);
}
console.log(`✅ import/export 命名链接一致：${files.length} 个文件，0 悬空导入`);
