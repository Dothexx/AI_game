// 探测 Claude 中转站：地址对不对、鉴权头用哪个、模型叫什么。
//
// 中转站后台一般只给一条「接口地址」和一串 key，各家写法不统一：有的地址带 /v1，
// 有的只认 Authorization: Bearer，有的只认 x-api-key，模型名更是五花八门。
// 这个脚本把三种鉴权头都试一遍，再拉一次模型列表，省得靠猜。
//
// 用法：
//   npm run probe:claude                                   # 用 .env 里的 CLAUDE_BASE_URL / CLAUDE_API_KEY
//   npm run probe:claude -- https://api.example.com        # 临时指定地址
//   npm run probe:claude -- https://api.example.com sk-xx  # 地址和 key 都用参数
//   npm run probe:claude -- --model=claude-3-7-sonnet-latest

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_CLAUDE_MODEL, normalizeClaudeBase } from "../src/config.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TIMEOUT_MS = 30_000;

function readEnvFile(): Map<string, string> {
  const values = new Map<string, string>();
  const file = path.join(ROOT, ".env");
  if (!fs.existsSync(file)) return values;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    values.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, ""));
  }
  return values;
}

const fromFile = readEnvFile();
function env(name: string): string {
  return process.env[name] ?? fromFile.get(name) ?? "";
}

const flags = new Map<string, string>();
const positional: string[] = [];
for (const arg of process.argv.slice(2)) {
  const match = /^--([\w-]+)=(.*)$/.exec(arg);
  if (match) flags.set(match[1], match[2]);
  else if (!arg.startsWith("--")) positional.push(arg);
}

const rawBase = flags.get("base") ?? positional[0] ?? env("CLAUDE_BASE_URL");
const key = flags.get("key") ?? positional[1] ?? env("CLAUDE_API_KEY");
const model = (flags.get("model") || env("CLAUDE_MODEL") || DEFAULT_CLAUDE_MODEL).trim();
const base = normalizeClaudeBase(rawBase);

function mask(secret: string): string {
  if (secret.length <= 12) return secret.slice(0, 3) + "***";
  return secret.slice(0, 6) + "…" + secret.slice(-4);
}

function pretty(text: string, limit = 220): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > limit ? flat.slice(0, limit) + "…" : flat;
}

function say(line = ""): void {
  console.log(line);
}

if (!base || !key) {
  say("缺参数，没法探测。");
  say("");
  if (!base) {
    say("· 还不知道地址：登录中转站后台，进「令牌 / API 密钥」页面，找写着");
    say("  「接口地址」「API 地址」「Base URL」「请求地址」的那一行。");
    say("  它通常长这样：https://api.某站.com    （也有的写成 https://api.某站.com/v1，都行）");
    say("  找不到就去问卖家/群公告，或者把中转站的网址发我，我帮你查它文档。");
  }
  if (!key) {
    say("· 没拿到 key：填进 .env 的 CLAUDE_API_KEY，或者当作第二个参数传进来。");
  }
  say("");
  say("用法：npm run probe:claude -- <接口地址> <key>");
  process.exit(2);
}

const endpoints = [`${base}/v1/messages`];
const authStyles = ["both", "x-api-key", "bearer"] as const;

function headersFor(style: (typeof authStyles)[number]): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "anthropic-version": "2023-06-01",
  };
  if (style !== "bearer") headers["x-api-key"] = key;
  if (style !== "x-api-key") headers.authorization = "Bearer " + key;
  return headers;
}

interface Attempt {
  status: number;
  ok: boolean;
  ms: number;
  text: string;
}

async function attempt(url: string, init: RequestInit): Promise<Attempt | null> {
  const started = Date.now();
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = await response.text().catch(() => "");
    return { status: response.status, ok: response.ok, ms: Date.now() - started, text };
  } catch (err) {
    const cause = (err as { cause?: { code?: unknown; message?: unknown } }).cause;
    const detail = typeof cause?.code === "string" ? cause.code : cause?.message ?? (err as Error).message;
    console.log(`  连不上：${url}  (${detail})`);
    return null;
  }
}

say("接口地址：" + base);
say("key：" + mask(key) + "    模型：" + model);
say("");

const working: { url: string; style: (typeof authStyles)[number] }[] = [];

for (const url of endpoints) {
  say("① 试 Anthropic 协议 " + url);
  for (const style of authStyles) {
    const result = await attempt(url, {
      method: "POST",
      headers: headersFor(style),
      body: JSON.stringify({ model, max_tokens: 32, messages: [{ role: "user", content: "只回复两个字：收到" }] }),
    });
    if (!result) continue;
    const label = style === "both" ? "x-api-key + Bearer" : style === "bearer" ? "Bearer" : "x-api-key";
    const verdict = result.ok ? "✓ 通" : "✗ " + result.status;
    console.log(`   ${label.padEnd(18)} ${verdict}  ${result.ms}ms  ${pretty(result.text, 160)}`);
    if (result.ok) working.push({ url, style });
  }
  say("");
}

// 模型名错了是最常见的坑，顺手把中转站给的模型列表拉出来。
say("② 拉模型列表 " + base + "/v1/models");
const listAttempt = await attempt(base + "/v1/models", {
  method: "GET",
  headers: headersFor(working[0]?.style ?? "both"),
});
if (!listAttempt) {
  say("   拿不到列表（不影响使用，模型名照卖家文档填）");
} else if (!listAttempt.ok) {
  say(`   返回 HTTP ${listAttempt.status}：${pretty(listAttempt.text, 160)}`);
} else {
  try {
    const parsed = JSON.parse(listAttempt.text) as { data?: { id?: unknown }[]; models?: { id?: unknown }[] };
    const ids = (parsed.data ?? parsed.models ?? [])
      .map((item) => item?.id)
      .filter((id): id is string => typeof id === "string");
    const claude = ids.filter((id) => /claude/i.test(id));
    say("   共 " + ids.length + " 个，其中 Claude 的 " + claude.length + " 个：");
    for (const id of (claude.length ? claude : ids).slice(0, 40)) say("     · " + id);
  } catch {
    say("   列表不是 JSON：" + pretty(listAttempt.text, 160));
  }
}
say("");

if (!working.length) {
  // 有的站只开了 OpenAI 兼容口（/v1/chat/completions），Anthropic 口没开。
  say("③ Anthropic 口没通，再试一下 OpenAI 兼容口 " + base + "/v1/chat/completions");
  const compat = await attempt(base + "/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + key },
    body: JSON.stringify({ model, max_tokens: 32, messages: [{ role: "user", content: "只回复两个字：收到" }] }),
  });
  if (compat) {
    console.log(`   ${compat.ok ? "✓ 通" : "✗ " + compat.status}  ${compat.ms}ms  ${pretty(compat.text, 160)}`);
    if (compat.ok) {
      say("");
      say("这个站只通了 OpenAI 兼容口，没开 Anthropic 口。把这条结果告诉我就行，");
      say("我给项目加一个 openai 兼容模式（同样的剧情生成，换个请求格式）。");
      process.exit(3);
    }
  }
  say("");
  say("三条路都没通。按状态码排查：");
  say("  404 → 地址写错了。只写到域名，别带 /v1、/v1/messages；路径前缀（如 /api）要保留。");
  say("  401/403 → key 不对，或者这个 key 没开通 Claude 模型 / 已过期。");
  say("  400 → key 和地址是对的，但模型名不存在，从 ② 的列表里挑一个填进 CLAUDE_MODEL（关键回合另填 CLAUDE_MODEL_DEEP）。");
  say("  连不上 → 本机到该域名不通，可能需要代理；也可能是域名拼错了。");
  process.exit(1);
}

say("① 通了的组合：");
for (const item of working) say("   " + item.url + "  ← " + (item.style === "both" ? "x-api-key + Bearer" : item.style));
say("");
say("把下面几行写进 .env（已经有的改掉，没有的加在最后）：");
say("");
say("CLAUDE_BASE_URL=" + base);
say("# CLAUDE_API_KEY 使用现有 .env 中的值");
say("CLAUDE_MODEL=" + model + (model === DEFAULT_CLAUDE_MODEL ? "   # ← 按 ② 的列表改成真实存在的名字" : ""));
if (working[0].style !== "both") say("CLAUDE_AUTH=" + working[0].style);
say("");
say("然后 npm start，进游戏说一句话，剧情能出来就成了。");
// 探测是命令行工具，跑完就退，不等连接池里的长连接自然超时。
process.exit(0);
