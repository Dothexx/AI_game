import path from "node:path";
import type { AppConfig } from "../config.js";
import { RUNTIME } from "../config.js";
import { readJson, writeJsonAtomic } from "../atomic.js";
import { listClaudeModels, listImageModels } from "../llm.js";

// 一次玩家输入里真正会打到模型的环节。默认值和改首页之前的分工一致。

export const STAGES = [
  { id: "judge", label: "暂停判断", detail: "先写一句停顿，并判断要不要改走向" },
  { id: "plan", label: "导演规划", detail: "改线时定走向和拍数；每一步都由它决定出不出图" },
  { id: "talk", label: "日常对白", detail: "平常那一步的第一稿" },
  { id: "scene", label: "关键对白", detail: "到点、改线、令咒，以及日常稿没写成时的重写" },
  { id: "hint", label: "提示", detail: "新人物或新概念第一次出现时，写提示按钮里的话" },
  { id: "image", label: "出图", detail: "导演决定出图之后，用这个模型画插图" },
] as const;

export type StageId = (typeof STAGES)[number]["id"];

const FILE = path.join(RUNTIME, "models.json");

export function loadStageModels(config: AppConfig): void {
  config.stageModels = saved();
}

function defaults(config: AppConfig): Record<StageId, string> {
  const flash = config.deepseekModel ?? "deepseek-flash";
  return {
    judge: flash,
    plan: config.claudeModelDeep,
    // 剧情架构和对白都走导演模型。暂停判断和提示不写这场戏，仍用 Flash。
    talk: config.claudeModelDeep,
    scene: config.claudeModelDeep,
    hint: flash,
    image: config.imageModel,
  };
}

function saved(): Partial<Record<StageId, string>> {
  const data = readJson<Partial<Record<StageId, string>>>(FILE);
  if (!data) return {};
  const out: Partial<Record<StageId, string>> = {};
  for (const stage of STAGES) {
    const name = data[stage.id];
    if (typeof name === "string" && name.trim()) out[stage.id] = name.trim();
  }
  return out;
}

export function stageModel(config: AppConfig, id: StageId): string {
  return config.stageModels?.[id] || defaults(config)[id];
}

export function stageAssignments(config: AppConfig, textChoices: string[] = [], imageChoices: string[] = []) {
  return STAGES.map((stage) => ({
    ...stage,
    model: stageModel(config, stage.id),
    choices: stage.id === "image" ? imageChoices : textChoices,
  }));
}

export function saveStageModels(
  config: AppConfig,
  input: unknown,
  choices: string[],
  imageChoices: string[],
): Record<StageId, string> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("模型设置不是对象");
  const body = input as Record<string, unknown>;
  const text = new Set(choices);
  const images = new Set(imageChoices);
  const next: Record<StageId, string> = { ...defaults(config), ...config.stageModels };
  for (const stage of STAGES) {
    if (!(stage.id in body)) continue;
    const name = body[stage.id];
    const allowed = stage.id === "image" ? images : text;
    if (typeof name !== "string" || !name.trim() || !allowed.has(name.trim())) {
      throw new Error(stage.label + "没有这个模型");
    }
    next[stage.id] = name.trim();
  }
  config.stageModels = next;
  writeJsonAtomic(FILE, next);
  return next;
}

let listed: { at: number; ids: string[] } | null = null;

export async function modelChoices(config: AppConfig): Promise<string[]> {
  const local = [
    config.deepseekModel ?? "deepseek-flash",
    config.claudeModel,
    config.claudeModelDeep,
    ...STAGES.filter((stage) => stage.id !== "image").map((stage) => stageModel(config, stage.id)),
  ];
  if (!listed || Date.now() - listed.at > 5 * 60 * 1000) {
    const remote = await listClaudeModels(config);
    if (remote.length) listed = { at: Date.now(), ids: remote };
  }
  return [...new Set([...local, ...(listed?.ids ?? [])].map((name) => name.trim()).filter(Boolean))];
}

let imageListed: { at: number; ids: string[] } | null = null;

export async function imageModelChoices(config: AppConfig): Promise<string[]> {
  if (!imageListed || Date.now() - imageListed.at > 5 * 60 * 1000) {
    const remote = await listImageModels(config);
    if (remote.length) imageListed = { at: Date.now(), ids: remote };
  }
  const current = stageModel(config, "image");
  return [...new Set([current, ...(imageListed?.ids ?? [])].map((name) => name.trim()).filter(Boolean))];
}
