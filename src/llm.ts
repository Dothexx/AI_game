import type { AppConfig } from "./config.js";
import { LlmError, QuotaError } from "./errors.js";

export type ThinkMode = "fast" | "deep";

const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";

// 配额不在这里扣。一步里会多次调用模型，额度按一次玩家输入算，由 director.step 外面包一层 withQuota。

// 文本生成。deep 模式用于规划；对白按环节选择模型，并使用 fast 模式。
export async function complete(config: AppConfig, system: string, user: string, mode: ThinkMode): Promise<string> {
  return completeClaude(config, system, user, mode);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function usesDeepseek(config: AppConfig, model: string): boolean {
  const name = model.trim();
  return name === (config.deepseekModel ?? "deepseek-flash") || /^deepseek([\-.]|$)/i.test(name);
}

// 首页为某个环节指定模型。规划走长超时和思考预算，其余环节按对白那一路。
export async function completeFor(config: AppConfig, model: string, system: string, user: string, kind: "plan" | "text"): Promise<string> {
  if (usesDeepseek(config, model)) return completeFlash(config, system, user, model);
  return completeClaude(config, system, user, kind === "plan" ? "deep" : "fast", model);
}

// 出图接口和文字不是同一份模型表。只留声明支持 images/generations 的，
// 没有这个字段时再按名字认一轮，避免把对话模型塞进出图下拉框。
export async function listImageModels(config: AppConfig): Promise<string[]> {
  try {
    const base = config.imageApiUrl.replace(/\/images\/generations\/?$/, "").replace(/\/+$/, "");
    const response = await fetch(base + "/models", {
      headers: { Authorization: "Bearer " + config.imageApiKey },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return [];
    const data = await response.json() as { data?: Record<string, unknown>[] };
    const rows = data.data ?? [];
    const flagged = rows.filter((row) => {
      const api = row.api_supported;
      return !!api && typeof api === "object" && (api as Record<string, unknown>)["images/generations"] === true;
    });
    const picked = flagged.length
      ? flagged
      : rows.filter((row) => /seedream|image|kolors|flux|dall-e|gpt-image/i.test(String(row.id ?? "")));
    const usable = picked.filter((row) => row.status !== "Retiring" && row.status !== "Shutdown");
    const list = (usable.length ? usable : picked)
      .map((row) => (typeof row.id === "string" ? row.id.trim() : ""))
      .filter(Boolean);
    return [...new Set(list)];
  } catch {
    return [];
  }
}

export async function listClaudeModels(config: AppConfig): Promise<string[]> {
  try {
    const response = await fetch(config.claudeBaseUrl + "/v1/models", {
      headers: claudeHeaders(config),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return [];
    const data = await response.json() as { data?: { id?: unknown }[]; models?: { id?: unknown }[] };
    const rows = data.data ?? data.models ?? [];
    return rows.flatMap((row) => typeof row.id === "string" && row.id.trim() ? [row.id.trim()] : []);
  } catch {
    return [];
  }
}

export async function completeFlash(config: AppConfig, system: string, user: string, model = config.deepseekModel ?? "deepseek-flash"): Promise<string> {
  if (!config.apiKey) throw new LlmError("没有可用的 DeepSeek key，请在 .env 里补 API_KEY_3。");
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(DEEPSEEK_URL, {
        method: "POST",
        redirect: "error",
        headers: { Authorization: "Bearer " + config.apiKey, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(60_000),
        body: JSON.stringify({
          model,
          thinking: { type: "disabled" },
          response_format: { type: "json_object" },
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
        }),
      });
    } catch {
      throw new LlmError("未收到 DeepSeek 的响应，请重试这一句。");
    }
    if (response.status === 401 || response.status === 403) throw new LlmError("DeepSeek 鉴权失败，请检查 .env 的 API_KEY_3。");
    if (response.status === 402) throw new QuotaError("DeepSeek 账户余额不足，请充值后重试。");
    if ((response.status === 429 || response.status >= 500) && attempt === 0) {
      await response.body?.cancel();
      console.log(`[模型 ${model}] HTTP ${response.status}，重试文本请求`);
      await delay(650);
      continue;
    }
    if (!response.ok) throw new LlmError("DeepSeek 文本服务返回 HTTP " + response.status);
    const data = await response.json().catch(() => null);
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) throw new LlmError("DeepSeek 没有返回剧情正文，请重试。");
    return content;
  }
}

function claudeHeaders(config: AppConfig): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    // 中转站基本都按官方协议校验这个头，缺了会直接 400。
    "anthropic-version": "2023-06-01",
  };
  // 各家鉴权头不一样：官方是 x-api-key，很多中转站只认 Bearer。默认两个都带。
  if (config.claudeAuth !== "bearer") headers["x-api-key"] = config.claudeApiKey;
  if (config.claudeAuth !== "x-api-key") headers.authorization = "Bearer " + config.claudeApiKey;
  return headers;
}

// 官方回包是 content:[{type:"text",text}]；有的中转站翻译完还是 OpenAI 的 choices 结构，都认。
function readClaudeText(data: unknown): string {
  const record = data as { content?: unknown; choices?: { message?: { content?: unknown } }[] } | null;
  if (Array.isArray(record?.content)) {
    return (record.content as { type?: unknown; text?: unknown }[])
      .filter((block) => block && typeof block.text === "string" && (block.type == null || block.type === "text"))
      .map((block) => block.text as string)
      .join("");
  }
  const content = record?.choices?.[0]?.message?.content;
  return typeof content === "string" ? content : "";
}

// 把接口回的错误体榨成一句话，玩家看到的提示才不会只有状态码。
function briefError(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const record = data as { error?: { message?: unknown; type?: unknown }; message?: unknown };
  const message = record.error?.message;
  if (typeof message === "string" && message.trim()) return message.trim().slice(0, 200);
  if (typeof record.message === "string" && record.message.trim()) return record.message.trim().slice(0, 200);
  return "";
}

function networkHint(err: unknown): string {
  const cause = (err as { cause?: { code?: unknown; message?: unknown } } | null)?.cause;
  if (cause && typeof cause.code === "string") return cause.code;
  if (cause && typeof cause.message === "string") return cause.message;
  return err instanceof Error ? err.message : "未知网络错误";
}

async function completeClaude(config: AppConfig, system: string, user: string, mode: ThinkMode, modelName?: string): Promise<string> {
  const endpoint = config.claudeBaseUrl + "/v1/messages";
  // 没指定时，规划用导演模型，对白用日常模型。首页改过的环节会把模型名直接传进来。
  const model = modelName?.trim() || (mode === "deep" ? config.claudeModelDeep : config.claudeModel);
  // 官方没有 response_format，JSON 只能靠提示词约束；被截断时下游解析会失败，
  // 所以 max_tokens 要留够，并且一旦 stop_reason=max_tokens 就直接给一句能照做的提示。
  let thinking = mode === "deep" ? config.claudeThinking : 0;

  for (let attempt = 0; ; attempt++) {
    const budget = thinking;
    // 对白是 fast：六拍正文用不到 8192。上限留太大时，中转站按上限预留，生成更慢。
    // 规划仍用 .env 的 CLAUDE_MAX_TOKENS。对白被截断时下面会提示把上限调大。
    const cap = mode === "fast" ? Math.min(config.claudeMaxTokens, 4096) : config.claudeMaxTokens;
    const body: Record<string, unknown> = {
      model,
      max_tokens: Math.max(cap, budget > 0 ? budget + 2048 : 0),
      system,
      messages: [{ role: "user", content: user }],
    };
    if (budget > 0) body.thinking = { type: "enabled", budget_tokens: budget };

    let response: Response;
    // 规划是十几句，九十秒足够。对白要一次写完六拍，中转站经常要一分多钟，
    // 120 秒整刀切会把已经在写的正文丢掉，玩家再试又得从头等。
    const timeoutMs = mode === "fast" ? 180_000 : 90_000;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        redirect: "error",
        headers: claudeHeaders(config),
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify(body),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        throw new LlmError(model + " 超过 " + Math.round(timeoutMs / 1000) + " 秒没有写完。直接再试一次就行。");
      }
      throw new LlmError(
        "连不上 Claude 中转站（" + endpoint + "）：" + networkHint(err) +
        "。检查 CLAUDE_BASE_URL 是否写对、这个地址本机是否可达（要不要走代理）。",
      );
    }

    const data = await response.json().catch(() => null);
    const brief = briefError(data);
    const withBrief = brief ? "：" + brief : "";

    // 余额不足各家报法不同：402、403 都有，还有报成 429 的（出图那次就是），
    // 认出来就别白重试，直接让玩家去充值。
    if ((response.status === 402 || response.status === 403 || response.status === 429) &&
      /insufficient|balance|credit|余额|欠费|充值/i.test(brief)) {
      throw new QuotaError("中转站额度不足" + withBrief + "。请到中转站后台充值后重试。");
    }
    if (response.status === 401 || response.status === 403) {
      throw new LlmError(
        "Claude 中转站鉴权失败（HTTP " + response.status + "）" + withBrief +
        "。核对 .env 的 CLAUDE_API_KEY；还不行就把 CLAUDE_AUTH 换成 x-api-key 或 bearer 再试。",
      );
    }
    if (response.status === 402) {
      throw new QuotaError("中转站额度不足" + withBrief + "。请到中转站后台充值后重试。");
    }
    if (response.status === 404) {
      throw new LlmError(
        "中转站返回 404" + withBrief + "。请求地址是 " + endpoint +
        "，多半是 CLAUDE_BASE_URL 写错了：只写到域名（不要带 /v1 或 /v1/messages）。",
      );
    }
    // 开了 thinking 却被拒（不同中转站的参数支持不一样），关掉重试一次。
    if (response.status === 400 && budget > 0 && /think/i.test(brief)) {
      console.log(`[模型 ${model}] 中转站拒绝思考参数，关闭后重试`);
      thinking = 0;
      continue;
    }
    if ((response.status === 429 || response.status >= 500) && attempt < 2) {
      console.log(`[模型 ${model}] HTTP ${response.status}，即将进行第${attempt + 2}次请求`);
      await delay(650 * (attempt + 1));
      continue;
    }
    if (!response.ok) throw new LlmError("Claude 中转站返回 HTTP " + response.status + withBrief);

    const record = data as { stop_reason?: unknown } | null;
    const text = readClaudeText(data);
    if (record?.stop_reason === "max_tokens") {
      throw new LlmError(
        "Claude 的输出被截断了（max_tokens=" + body.max_tokens + "）。" +
        (mode === "fast" ? "请重试这一句。" : "把 .env 的 CLAUDE_MAX_TOKENS 调大。"),
      );
    }
    if (!text.trim()) {
      throw new LlmError("中转站没有返回剧情正文" + withBrief + "，请重试这一句。");
    }
    return text;
  }
}
