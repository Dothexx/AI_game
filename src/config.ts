import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PROD_CALL_QUOTA } from "./builtin-key.js";

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

// 源码直接跑时 ROOT 是 src/..；编译到 dist/ 之后再跑（沙箱里 tsx 起不来时就是这么验的），
// src 会变成 dist/src，往上两级才是项目根。两种都认，靠 package.json 与 .env 定位。
function findRoot(start: string): string {
  let dir = start;
  for (let step = 0; step < 4; step += 1) {
    if (fs.existsSync(path.join(dir, "package.json")) && fs.existsSync(path.join(dir, ".env"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return path.resolve(start, "..");
}

export const ROOT = findRoot(SRC_DIR);
export const RUNTIME = process.env.GAME_RUNTIME_DIR || path.join(ROOT, "runtime");
// 端口默认 3780。冒烟或者同时跑两个实例时用 PORT 覆盖，免得撞在一起。
export const PORT = Number(process.env.PORT ?? 3780);

export type AppMode = "dev" | "prod";

// 中转站的鉴权头不统一：有的只认 x-api-key，有的只认 Authorization: Bearer。
export type ClaudeAuthStyle = "both" | "x-api-key" | "bearer";

export interface AppConfig {
  mode: AppMode;
  apiKey: string;
  deepseekModel?: string;
  claudeBaseUrl: string;
  claudeApiKey: string;
  // 默认用导演模型写对白，文本调用使用 fast 模式的时间和 token 配置。
  claudeModel: string;
  claudeModelDeep: string;
  // 首页改过的环节。没写的环节仍用上面的默认模型。
  stageModels?: Partial<Record<"judge" | "plan" | "talk" | "scene" | "hint" | "image", string>>;
  claudeMaxTokens: number;
  claudeThinking: number;
  claudeAuth: ClaudeAuthStyle;
  imageApiKey: string;
  imageApiUrl: string;
  imageModel: string;
  imageSize: string;
  imageExtra: Record<string, unknown>;
  callQuota: number | null;
}

// 出图默认打 OpenAI。这台机器连不上 api.openai.com 时，在 .env 里把 IMAGE_API_URL
// 换成一个能用的 OpenAI 兼容中转站即可，不用改代码：
//   IMAGE_API_URL=https://api.siliconflow.cn/v1/images/generations
//   IMAGE_API_KEY=另一个中转站的 key（不写就沿用 API_KEY_2）
//   IMAGE_MODEL=Kwai-Kolors/Kolors
//   IMAGE_SIZE=1536x1024
//   IMAGE_EXTRA={"quality":"medium","output_format":"png"}   # 只给 OpenAI 用的额外字段
export const DEFAULT_IMAGE_URL = "https://api.openai.com/v1/images/generations";
export const DEFAULT_IMAGE_MODEL = "gpt-image-2.6-flare";
export const DEFAULT_IMAGE_SIZE = "1536x1024";

// 中转站的模型名以它后台的「模型列表」为准。默认值只是常见写法，填错会 404/400。
// 两个槽位：日常快、关键场面稳。不写 CLAUDE_MODEL_DEEP 就两个都用 CLAUDE_MODEL。
export const DEFAULT_CLAUDE_MODEL = "claude-sonnet-5-5";
export const DEFAULT_CLAUDE_MODEL_DEEP = "claude-opus-5-5";
export const DEFAULT_CLAUDE_MAX_TOKENS = 8192;

// 中转站后台给的地址五花八门：https://x.com、https://x.com/v1、
// https://x.com/v1/messages，甚至整条 OpenAI 兼容的 /v1/chat/completions。
// Anthropic 客户端会自己补 /v1/messages，所以这里统一削到「域名 + 路径前缀」。
export function normalizeClaudeBase(raw: string): string {
  let base = raw.trim().replace(/\/+$/, "");
  const suffixes = ["/v1/messages", "/v1/chat/completions", "/messages", "/chat/completions", "/v1"];
  for (const suffix of suffixes) {
    if (base.toLowerCase().endsWith(suffix)) {
      base = base.slice(0, -suffix.length);
      break;
    }
  }
  return base.replace(/\/+$/, "");
}

function readEnvValue(name: string, fallback?: string): string {
  const file = path.join(ROOT, ".env");
  if (!fs.existsSync(file)) {
    if (fallback !== undefined) return fallback;
    throw new Error("需要项目根目录的 .env，其中要有 API_KEY_3 和 API_KEY_2");
  }
  const text = fs.readFileSync(file, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    if (trimmed.slice(0, eq).trim() !== name) continue;
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!value) break;
    return value;
  }
  if (fallback !== undefined) return fallback;
  throw new Error(`.env 里没有可用的 ${name}`);
}

function readImageExtra(): Record<string, unknown> {
  const raw = readEnvValue("IMAGE_EXTRA", "");
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    console.error(".env 里的 IMAGE_EXTRA 不是合法 JSON，已忽略");
    return {};
  }
}

// 允许 0（比如 CLAUDE_THINKING=0 表示不开思考），所以只要求是非负整数。
function readCount(name: string, fallback: number): number {
  const raw = process.env[name] ?? readEnvValue(name, "");
  if (!raw.trim()) return fallback;
  const value = Math.round(Number(raw));
  if (!Number.isFinite(value) || value < 0) {
    console.error(`.env 里的 ${name} 不是非负整数，按 ${fallback} 算`);
    return fallback;
  }
  return value;
}

export function loadConfig(): AppConfig {
  const mode: AppMode = process.env.APP_MODE === "prod" ? "prod" : "dev";
  // 先看进程环境，再看 .env。两条都覆盖，才不会因为启动方式不同而错用 API_KEY_2。
  const pick = (name: string, fallback: string): string =>
    process.env[name] ?? readEnvValue(name, fallback);

  const authName = pick("CLAUDE_AUTH", "both").trim().toLowerCase();
  const claudeAuth: ClaudeAuthStyle = authName === "x-api-key" || authName === "bearer" ? authName : "both";
  const claudeBaseUrl = normalizeClaudeBase(pick("CLAUDE_BASE_URL", ""));
  const claudeApiKey = pick("CLAUDE_API_KEY", "").trim();

  const apiKey = pick("API_KEY_3", "").trim();
  if (!apiKey || !claudeBaseUrl || !claudeApiKey) {
    throw new Error("请在 .env 配置 API_KEY_3、CLAUDE_BASE_URL 和 CLAUDE_API_KEY。");
  }

  return {
    mode,
    apiKey,
    deepseekModel: pick("DEEPSEEK_MODEL", "deepseek-flash"),
    claudeBaseUrl,
    claudeApiKey,
    claudeModel: pick("CLAUDE_MODEL", DEFAULT_CLAUDE_MODEL).trim() || DEFAULT_CLAUDE_MODEL,
    claudeModelDeep: pick("CLAUDE_MODEL_DEEP", DEFAULT_CLAUDE_MODEL_DEEP).trim() || DEFAULT_CLAUDE_MODEL_DEEP,
    claudeMaxTokens: readCount("CLAUDE_MAX_TOKENS", DEFAULT_CLAUDE_MAX_TOKENS),
    claudeThinking: readCount("CLAUDE_THINKING", 0),
    claudeAuth,
    imageApiKey: pick("IMAGE_API_KEY", "") || readEnvValue("API_KEY_2"),
    imageApiUrl: pick("IMAGE_API_URL", DEFAULT_IMAGE_URL),
    imageModel: pick("IMAGE_MODEL", DEFAULT_IMAGE_MODEL),
    imageSize: pick("IMAGE_SIZE", DEFAULT_IMAGE_SIZE),
    imageExtra: readImageExtra(),
    callQuota: mode === "prod" ? PROD_CALL_QUOTA : null,
  };
}
