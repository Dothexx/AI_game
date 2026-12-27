// 用文生图生成各角色的「原创设定图」，作为后续出图的参考图。
//
// 为什么不用官方立绘：把官方立绘发给商用出图接口会被版权策略拦下
// （OutputImageSensitiveContentDetected.PolicyViolation，实测人物必中、场景不中）。
// 自己生成一套原创设计，既过审，又能让同一个人物在后续每张 CG 里保持同一张脸。
//
// 用法：
//   npx tsx tools/make-character-refs.ts            # 全部
//   npx tsx tools/make-character-refs.ts saber rin  # 只做指定角色
//
// 产物是原始尺寸 PNG，放在 public/assets/fate/ref/gen-src/，
// 之后用 `python tools/make-refs.py` 压成长边 768 的 JPEG 到 ref/ch/gen/。

import fs from "node:fs";
import path from "node:path";
import { ROOT, loadConfig } from "../src/config.js";
import { APPEARANCE } from "../src/data/fate/appearance.js";
import { CAST } from "../src/data/fate/characters.js";
import type { SpriteId } from "../src/engine/types.js";

const OUT_DIR = path.join(ROOT, "public", "assets", "fate", "ref", "gen-src");
const config = loadConfig();
const only = process.argv.slice(2);
const targets = CAST.filter((def) => only.length === 0 || only.includes(def.id));
const CONCURRENCY = 3;

async function generate(id: SpriteId, name: string): Promise<void> {
  const application = APPEARANCE[id];
  const body: Record<string, unknown> = {
    model: config.imageModel,
    prompt:
      `原创角色设定图：${application}。` +
      `正面全身站姿，纯白背景，干净的动画赛璐璐上色，清晰的分色与轮廓，无文字无水印。`,
    size: config.imageSize,
    ...config.imageExtra,
  };
  const started = Date.now();
  const response = await fetch(config.imageApiUrl, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.imageApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(300_000),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${id}: HTTP ${response.status} ${text.replace(/\s+/g, " ").slice(0, 200)}`);
  }
  const parsed = JSON.parse(text) as { data: { url?: string; b64_json?: string }[] };
  const item = parsed.data[0];
  let bytes: Buffer;
  if (item.b64_json) {
    bytes = Buffer.from(item.b64_json, "base64");
  } else if (item.url) {
    const image = await fetch(item.url, { signal: AbortSignal.timeout(180_000) });
    if (!image.ok) throw new Error(`${id}: 下载失败 HTTP ${image.status}`);
    bytes = Buffer.from(await image.arrayBuffer());
  } else {
    throw new Error(`${id}: 响应里既没有 url 也没有 b64_json`);
  }
  const file = path.join(OUT_DIR, `${id}.png`);
  fs.writeFileSync(file, bytes);
  console.log(
    `✔ ${name.padEnd(8)} ${id.padEnd(10)} ${((Date.now() - started) / 1000).toFixed(1)}s  ` +
      `${(bytes.length / 1024 / 1024).toFixed(2)}MB -> ${path.relative(ROOT, file)}`,
  );
}

async function main(): Promise<void> {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log(`模型 ${config.imageModel}  尺寸 ${config.imageSize}  目标 ${targets.map((d) => d.id).join(",")}`);
  const queue = [...targets];
  const failures: string[] = [];
  const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    for (;;) {
      const def = queue.shift();
      if (!def) return;
      try {
        await generate(def.id, def.name);
      } catch (err) {
        failures.push(err instanceof Error ? err.message : String(err));
        console.error("✘", err instanceof Error ? err.message : err);
      }
    }
  });
  await Promise.all(workers);
  if (failures.length > 0) {
    console.error(`\n${failures.length} 个角色失败，可以只重跑这些。`);
    process.exitCode = 1;
  } else {
    console.log("\n全部完成。下一步：python tools/make-refs.py");
  }
}

await main();
