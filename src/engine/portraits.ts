import { SPRITE_IDS, type GameState, type PortraitFrame, type PortraitMood } from "./types.js";
import { VOICE_CYCLE } from "../data/fate/discipline.js";

const moods: readonly PortraitMood[] = ["neutral", "happy", "angry", "resigned", "smile", "serious", "shy"];
const shyRoles = new Set(["saber", "rin", "sakura"]);

export function readMoodMap(value: unknown): PortraitFrame {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const frame: PortraitFrame = {};
  const record = value as Record<string, unknown>;
  for (const id of SPRITE_IDS) {
    const mood = record[id];
    if (typeof mood !== "string" || !moods.includes(mood as PortraitMood)) continue;
    if (mood === "shy" && !shyRoles.has(id)) continue;
    frame[id] = mood as PortraitMood;
  }
  return frame;
}

export function normalizeFrames(raw: unknown, previous: PortraitFrame, count = VOICE_CYCLE): PortraitFrame[] {
  if (!Array.isArray(raw) || !raw.length) throw new Error("导演未给出立绘分镜");
  let frame = { ...previous };
  return Array.from({ length: count }, (_, i) => {
    frame = { ...frame, ...readMoodMap(raw[i]) };
    return frame;
  });
}

// 一份计划覆盖它自己的拍数（planSpan，基准六拍）。沿用走向时保持最后一拍的表情，直到导演重新调度。
export function portraitAt(state: GameState, turn: number): PortraitFrame {
  const frames = state.portraitPlan;
  if (!frames?.length) return {};
  const index = Math.min(frames.length - 1, Math.max(0, turn - (state.planTurn ?? 0) - 1));
  return frames[index];
}
