import fs from "node:fs";
import path from "node:path";
import { RUNTIME } from "../config.js";

// 每拍把提示词和模型原始输出落一份，校验失败时能直接回放，不用再花钱重跑一遍。
// 用 DSH_TRACE=0 关掉。

const TRACE_ON = process.env.DSH_TRACE !== "0";
const MAX_ENTRY = 16000;

export interface TraceEntry {
  at: string;
  turn: number;
  attempt: number;
  elapsedMs?: number;
  mode: string;
  // 一轮输入里有三段调用：judge（暂停判断）、plan（导演规划）、write（对话生成）。
  // 分开记，出问题时才知道是哪一段的锅。
  stage?: "judge" | "plan" | "write";
  model?: string;
  prompt: string;
  raw: string | null;
  error: string | null;
}

function clip(text: string): string {
  return text.length > MAX_ENTRY ? `${text.slice(0, MAX_ENTRY)}…` : text;
}

export function trace(sessionId: string, entry: TraceEntry): void {
  if (!TRACE_ON) return;
  try {
    const dir = path.join(RUNTIME, "trace");
    fs.mkdirSync(dir, { recursive: true });
    const line = JSON.stringify({
      ...entry,
      prompt: clip(entry.prompt),
      raw: entry.raw == null ? null : clip(entry.raw),
    });
    fs.appendFileSync(path.join(dir, `${sessionId}.jsonl`), `${line}\n`, "utf8");
  } catch (err) {
    console.error("trace 写入失败", err);
  }
}

// 终端只记模型决策和耗时；完整提示词与原始响应仍在逐局 trace。
export function modelLog(session: string, turn: number, model: string, detail: string) {
  const message = detail.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
  console.log(`[模型 ${session.slice(0, 8)} 第${turn}拍 · ${model}] ${message}`);
}

export async function modelCall<T>(session: string, turn: number, model: string, action: string, run: () => Promise<T>, logText = true): Promise<T> {
  const start = performance.now();
  modelLog(session, turn, model, action);
  try {
    const result = await run();
    if (process.env.DSH_MODEL_VERBOSE === "1" && typeof result === "string" && logText) {
      modelLog(session, turn, model, clip(result));
    }
    modelLog(session, turn, model, `已返回（${Math.round(performance.now() - start)} ms）`);
    return result;
  } catch (err) {
    const reason = err instanceof Error ? err.message : "未知错误";
    modelLog(session, turn, model, `${action}失败（${Math.round(performance.now() - start)} ms）：${reason}`);
    throw err;
  }
}
