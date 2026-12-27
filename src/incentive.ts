import { stageModel } from "./engine/stages.js";
import { modelCall } from "./engine/trace.js";
import fs from "node:fs";
import path from "node:path";
import { ROOT, type AppConfig } from "./config.js";
import { LlmError } from "./errors.js";
import { buildReferencePrompt, refAssetPath, sanitizeImagePrompt, type DescribedCharacter } from "./engine/refs.js";
import { APPEARANCE } from "./data/fate/appearance.js";
import { CAST_BY_ID } from "./data/fate/characters.js";
import type { ImageRef } from "./engine/types.js";

const OUT_DIR = path.join(ROOT, "public", "assets", "incentive");
const ERROR_DIR = path.join(ROOT, "runtime", "image-errors");

export function imagePath(sessionId: string, turn: number): string {
  return `/assets/incentive/${sessionId}-${turn}.png`;
}

function writePng(target: string, imageData: string): void {
  const raw = imageData.replace(/^data:image\/\w+;base64,/, "");
  const bytes = Buffer.from(raw, "base64");
  if (bytes.length < 32) throw new LlmError("插图没有生成（返回的图片数据是空的）");
  fs.writeFileSync(target + ".tmp", bytes);
  fs.renameSync(target + ".tmp", target);
}

// 把网络层的原因也带出来。原来只报 "fetch failed"，
// 真正的原因（DNS 打不通、证书、被墙）藏在 err.cause 里，看不到就无从下手。
function describe(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = (err as { cause?: unknown }).cause;
  const detail = cause instanceof Error ? `${cause.name}: ${cause.message}` : cause ? String(cause) : "";
  const raw = detail ? `${err.message}（${detail}）` : err.message;
  // 连本机代理被拒：请求被送进了代理而代理没开。
  // 方舟的图存在另一个域名（*.tos-cn-beijing.volces.com）上，
  // 只把接口域名写进 NO_PROXY 是不够的，下载那一步照样会被送进代理。
  if (/ECONNREFUSED\s+(127\.0\.0\.1|localhost)/i.test(raw)) {
    return `${raw}。出图要下载返回的图片，这一步走了本机代理但它没在运行：NO_PROXY 请覆盖 .volces.com，或者启动时不要加 --use-env-proxy。`;
  }
  return raw;
}

// 接口的错误体要单独读：OpenAI 把「余额为 0」也报成 429，
// 只看状态码会误判成「请求太频繁」，而且还会白白重试一次。
function parseError(raw: string): { message: string; type: string; code: string } {
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: unknown; type?: unknown; code?: unknown } };
    const error = parsed?.error ?? {};
    return {
      message: typeof error.message === "string" ? error.message : raw.replace(/\s+/g, " ").trim(),
      type: typeof error.type === "string" ? error.type : "",
      code: typeof error.code === "string" ? error.code : "",
    };
  } catch {
    return { message: raw.replace(/\s+/g, " ").trim(), type: "", code: "" };
  }
}

// 参考图转成 data URL。原图几十兆，只能用在 art.ts 里登记过的那套缩略图。
function readRef(ref: ImageRef): string | null {
  const rel = refAssetPath(ref);
  if (!rel) return null;
  const file = path.join(ROOT, "public", rel.replace(/^\/+/, ""));
  try {
    return `data:image/jpeg;base64,${fs.readFileSync(file).toString("base64")}`;
  } catch {
    return null;
  }
}

function fallbackPrompt(draft: string): string {
  return sanitizeImagePrompt(`原创插画，画面里不要文字，不要水印。${draft}`);
}

async function send(config: AppConfig, body: Record<string, unknown>): Promise<{ response: Response; text: string }> {
  const response = await fetch(config.imageApiUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.imageApiKey}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(180_000),
    body: JSON.stringify(body),
  });
  const text = response.ok ? "" : await response.text().catch(() => "");
  return { response, text };
}

async function requestImage(config: AppConfig, job: ImageJob): Promise<string> {
  // 只保留真的读到了文件的参考图，并且按同一个顺序去拼说明——
  // 否则少一张图就会让「图2」指到场景上，画出来的人和景全错位。
  const loaded: { ref: ImageRef; data: string }[] = [];
  const described: DescribedCharacter[] = [];
  for (const ref of job.refs ?? []) {
    const data = readRef(ref);
    if (data) {
      loaded.push({ ref, data });
      continue;
    }
    // 人物没有设定图时退化成文字描述：至少不会画错人，也不会让图序错位。
    const def = (CAST_BY_ID as Record<string, { name: string }>)[ref.id];
    if (ref.kind === "character" && def) {
      described.push({ name: def.name, appearance: APPEARANCE[ref.id as keyof typeof APPEARANCE] ?? "" });
      console.error("插图：还没有这个角色的原创设定图，改用文字描述", ref.id);
    } else {
      console.error("插图：参考图读不到，已跳过", ref.kind, ref.id);
    }
  }
  const refs = loaded.map((item) => item.data);
  const model = stageModel(config, "image");
  const prompt = loaded.length > 0 || described.length > 0
    ? buildReferencePrompt(loaded.map((item) => item.ref), job.prompt, described)
    : fallbackPrompt(job.prompt);

  const build = (withExtras: boolean): Record<string, unknown> => {
    const body: Record<string, unknown> = { model, prompt };
    if (withExtras && config.imageSize) body.size = config.imageSize;
    // 单张传字符串、多张传数组：个别服务对单元素数组处理不一致。
    if (refs.length > 1) body.image = refs;
    else if (refs.length === 1) body.image = refs[0];
    // 各家字段不一样，只放最小集合；OpenAI 的 quality/output_format 之类用 IMAGE_EXTRA 追加。
    if (withExtras) Object.assign(body, config.imageExtra);
    return body;
  };

  let { response, text } = await send(config, build(true));
  // 有的服务不认 size 或额外字段，报参数错时退回最小请求体再试一次。
  if (response.status === 400) {
    const first = parseError(text);
    if (/size|param|parameter|invalid/i.test(`${first.code} ${first.message}`)) {
      ({ response, text } = await send(config, build(false)));
    }
  }

  if (!response.ok) {
    // 把接口自己给的解释带出来，不然只有一个状态码看不出是模型名错、额度还是鉴权。
    const detail = parseError(text);
    const kind = `${detail.type} ${detail.code}`.toLowerCase();
    const brief = detail.message.slice(0, 160);
    if (response.status === 401) {
      throw new LlmError("出图的 API Key 被拒绝，请检查 .env 里的 image key（IMAGE_API_KEY 或 API_KEY_2）。");
    }
    if (kind.includes("sensitivecontent") || /copyright restrictions/i.test(detail.message)) {
      // 输出侧的抽检：同样的请求重跑常常就过，所以这一条必须重试。
      throw new LlmError(`出图结果被内容审核拦下（多半是画得离现有作品太近），这一张会自动重画。`);
    }
    if (kind.includes("setlimitexceeded") || /safe experience mode|set usage limit/i.test(detail.message)) {
      throw new LlmError(
        `火山方舟的「安全体验模式」把这个模型的用量限制住了（${brief}）。` +
          `去方舟控制台 → 模型开通 → 找到 ${model}，关掉安全体验模式或调高额度后再试。`,
      );
    }
    if (kind.includes("modelnotopen")) {
      throw new LlmError(`这个账号没有开通模型 ${model}，请先在方舟控制台开通。`);
    }
    if (kind.includes("invalidendpointormodel") || kind.includes("model.not.found")) {
      throw new LlmError(`模型 id 不存在：${model}。请在启动界面的出图里换一个，或核对 .env 的 IMAGE_MODEL。`);
    }
    if (kind.includes("quota") || kind.includes("credit") || /no credits|credit balance|insufficient quota/i.test(detail.message)) {
      throw new LlmError(
        `出图账户没有余额（${brief}）。请到服务商后台充值，或者在 .env 里把 IMAGE_API_URL / IMAGE_MODEL / IMAGE_API_KEY 换成别的出图服务。`,
      );
    }
    if (response.status === 429) throw new LlmError(`出图请求太频繁，请稍后再试。${brief ? " " + brief : ""}`);
    throw new LlmError(`插图没有生成（HTTP ${response.status}）${brief ? "：" + brief : ""}`);
  }
  const body = (await response.json().catch(() => null)) as
    | { data?: { b64_json?: string; url?: string }[] }
    | null;
  const item = body?.data?.[0];
  if (item?.b64_json) return item.b64_json;
  // 不少服务只回一个 url。
  if (item?.url) {
    const image = await fetch(item.url, { signal: AbortSignal.timeout(120_000) });
    if (!image.ok) throw new LlmError(`插图下载失败（HTTP ${image.status}）`);
    return Buffer.from(await image.arrayBuffer()).toString("base64");
  }
  throw new LlmError("插图没有生成（响应里既没有 b64_json 也没有 url）");
}

type ImageJob = NonNullable<import("./engine/types.js").GameState["gallery"]>[number];
const active = new Set<string>();
const failures = new Map<string, string>();
const inflight = new Map<string, Promise<void>>();

function fileOf(job: ImageJob): string {
  return path.join(OUT_DIR, path.basename(job.image));
}

function errorFile(job: ImageJob): string {
  return path.join(ERROR_DIR, path.basename(job.image) + ".txt");
}

function writeImageError(job: ImageJob, message: string): void {
  fs.mkdirSync(ERROR_DIR, { recursive: true });
  fs.writeFileSync(errorFile(job), message, "utf8");
}

function clearImageError(job: ImageJob): void {
  fs.rmSync(errorFile(job), { force: true });
}

async function renderIncentive(config: AppConfig, job: ImageJob): Promise<string> {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const target = fileOf(job);
  const fileName = path.basename(job.image);
  let lastError: unknown;
  // 审核拦截是抽检，多给几次机会；连通性和限流同样重试，鉴权和参数错不重试。
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const encoded = await modelCall(job.origin, job.turn, stageModel(config, "image"), `生成插图「${job.caption}」，第${attempt + 1}次尝试`, () => requestImage(config, job), false);
      writePng(target, encoded);
      return `/assets/incentive/${fileName}`;
    } catch (err) {
      lastError = err;
      const retryable = !(err instanceof LlmError) || /自动重画|太频繁|HTTP 5\d\d/.test(err.message);
      if (!retryable || attempt === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
  }
  if (lastError instanceof LlmError) throw lastError;
  throw new LlmError(`连不上出图服务：${describe(lastError)}`);
}

export function imageStatus(job: ImageJob): "pending" | "ready" | "failed" {
  if (active.has(job.image)) return "pending";
  return fs.existsSync(fileOf(job)) ? "ready" : "failed";
}

// 失败原因要能传到界面上，否则「插图没出来」永远只是一个黑盒。
export function imageError(job: ImageJob): string | null {
  const memory = failures.get(job.image);
  if (memory) return memory;
  const note = errorFile(job);
  if (!fs.existsSync(note)) return null;
  return fs.readFileSync(note, "utf8");
}

// 试玩时设 GAME_NO_IMAGE=1。不请求出图，也不把没画的图记成失败。
export function imagesSuppressed(): boolean {
  return process.env.GAME_NO_IMAGE === "1";
}

// 同一张图只画一次。对白还在写的时候就可以先画，画完的文件留给后面登记。
export function startImage(config: AppConfig, job: ImageJob): Promise<void> {
  if (imagesSuppressed()) return Promise.resolve();
  const running = inflight.get(job.image);
  if (running) return running;
  if (fs.existsSync(fileOf(job))) return Promise.resolve();
  active.add(job.image);
  failures.delete(job.image);
  clearImageError(job);
  const task = renderIncentive(config, job)
    .then(() => undefined)
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      failures.set(job.image, message);
      writeImageError(job, message);
      console.error("插图生成失败", job.turn, message);
    })
    .finally(() => {
      active.delete(job.image);
      inflight.delete(job.image);
    });
  inflight.set(job.image, task);
  return task;
}
