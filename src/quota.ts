import { readJson, writeJsonAtomic } from "./atomic.js";
import { RUNTIME, type AppConfig } from "./config.js";
import { QuotaError } from "./errors.js";
import path from "node:path";

interface QuotaFile {
  used: number;
}

function filePath(): string {
  return path.join(RUNTIME, "quota.json");
}

function read(): QuotaFile {
  const parsed = readJson<QuotaFile>(filePath());
  if (parsed == null) return { used: 0 };
  if (typeof parsed.used !== "number" || !Number.isFinite(parsed.used)) {
    console.error("runtime/quota.json 内容不对，按 0 次计");
    return { used: 0 };
  }
  return { used: parsed.used };
}

function write(data: QuotaFile): void {
  writeJsonAtomic(filePath(), data);
}

export function quotaSnapshot(config: AppConfig): { mode: string; used: number; limit: number | null } {
  if (config.callQuota == null) {
    return { mode: config.mode, used: 0, limit: null };
  }
  return { mode: config.mode, used: read().used, limit: config.callQuota };
}

let reserved = 0;

function assertCanSpend(config: AppConfig): void {
  if (config.callQuota == null) return;
  const used = read().used;
  if (used + reserved >= config.callQuota) {
    // 计数器在 runtime/quota.json 里，是所有对局共用的，不是「本局」。
    throw new QuotaError("内置额度已用尽（所有对局共用同一份额度），请充值后再继续。");
  }
}

function markSpent(config: AppConfig): void {
  if (config.callQuota == null) return;
  const data = read();
  data.used += 1;
  write(data);
}

// 一次玩家输入扣一次额度。调用它的地方是 director.step，不是单次模型请求。
// 一步里有暂停判断、规划或出图判断、对白，有时还有提示。按调用扣会和玩家看到的剩余次数对不上。
export async function withQuota<T>(config: AppConfig, run: () => Promise<T>): Promise<T> {
  assertCanSpend(config);
  reserved++;
  try {
    const result = await run();
    markSpent(config);
    return result;
  } finally {
    reserved--;
  }
}
