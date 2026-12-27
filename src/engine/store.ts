import { OPENING_CHOICES } from "../data/fate/decisions.js";
import { VOICE_MIN } from "../data/fate/discipline.js";
import { FIXED_EVENTS } from "../data/fate/fixed-events.js";
import { restoreContacts } from "./acquaintances.js";
import { ensureLedger, noteBody } from "./ledger.js";
import { validScenePlace } from "./place-agent.js";
import { OPENING_PLAN, OPENING_FRAMES, OPENING_PORTRAITS } from "../data/fate/opening-plan.js";
import { createMemorySlots, upgradeMemorySlots } from "./memory.js";
import { restoreKnowledge } from "./knowledge.js";
import { sceneHud } from "./view.js";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic, readJson } from "../atomic.js";
import { RUNTIME } from "../config.js";
import { CAST } from "../data/fate/characters.js";
import { HOME } from "../data/fate/places.js";
import { openingBeats, openingWhere } from "../data/fate/opening.js";
import { BadRequestError } from "../errors.js";
import type { GameState, SpriteId } from "./types.js";
import { isBackgroundId, ROUTE_KEYS, SPRITE_IDS } from "./types.js";

const MAX_CACHED = 32;
const memory = new Map<string, GameState>();
const sessionDir = path.join(RUNTIME, "sessions");
const saveDir = path.join(RUNTIME, "saves");
const SLOT = /^(?:[1-8]|quick|auto)$/;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SlotFile {
  slot: string;
  savedAt: string;
  preview: string;
  chapter: number;
  phase: GameState["phase"];
  state: GameState;
}

const SLOT_NAMES = ["quick", "1", "2", "3", "4", "5", "6", "7", "8"] as const;

function ensureDirs(): void {
  fs.mkdirSync(sessionDir, { recursive: true });
  fs.mkdirSync(saveDir, { recursive: true });
}

function assertSlot(slot: string): void {
  if (!SLOT.test(slot)) throw new BadRequestError("存档位不存在");
}

function assertSessionId(id: string): void {
  if (!SESSION_ID.test(id)) throw new BadRequestError("没有这场对局");
}

// 缓存过的对局最多留 MAX_CACHED 个，超了就把最老的一个踢掉，别让内存跟着进程一直长。
function cache(state: GameState): void {
  memory.delete(state.id);
  memory.set(state.id, state);
  while (memory.size > MAX_CACHED) {
    const oldest = memory.keys().next().value;
    if (oldest == null || oldest === state.id) break;
    memory.delete(oldest);
  }
}

export function initialState(): GameState {
  const characters = {} as GameState["characters"];
  for (const def of CAST) {
    characters[def.id] = {
      id: def.id,
      emotion: def.id === "saber" ? "警惕" : def.id === "shirou" ? "困惑" : "平静",
      goal: def.goal,
      traits: { ...def.traits },
      bond: def.bond,
    };
  }
  const beats = openingBeats().map((beat, i) => ({ ...beat, portraits: { ...OPENING_PORTRAITS[i] } }));
  const state: GameState = {
    id: randomUUID(),
    turn: 0,
    steps: 0,
    storyPace: "extended",
    chapter: 1,
    phase: "playing",
    freedomTurns: 0,
    freedomResolved: false,
    endingId: null,
    seals: 3,
    background: "warehouse",
    where: { ...HOME },
    present: ["shirou", "saber"],
    routeAffinity: Object.fromEntries(ROUTE_KEYS.map((key) => [key, 0])) as GameState["routeAffinity"],
    flags: [],
    railBreaks: 0,
    // 开场只演到两人碰上。召唤之夜还没完成，名字和契约留在这一件里问。
    fixedDone: [],
    // 开场已经写死的事实直接进账本：令咒在左手背三道、土藏门板三个枪孔、她握剑的手在流血。
    ledger: { settled: [], away: {}, done: [], body: [] },
    storyPlan: [...OPENING_PLAN],
    portraitPlan: structuredClone(OPENING_FRAMES),
    // 开场计划写在玩家开口之前。planTurn 仍是 0，但第一句对不上计划时允许改线。
    planTurn: 0,
    planSpan: OPENING_FRAMES.length,
    offworldCount: 0,
    nonsenseCount: 0,
    refuseMainline: 0,
    characters,
    memorySlots: createMemorySlots(),
    log: beats.map(beat => ({ name:beat.name, text:beat.text, witnesses:[...new Set<SpriteId>(["shirou", ...beat.sprites])] })),
    lastBeats: beats,
    lastChoices: [...OPENING_CHOICES],
  };
  // 把开场正文里已经写死的身体与物件事实记进账本，后面的提示词每拍重申一遍。
  noteBody(state, beats);
  return state;
}

export function createSession(): GameState {
  const state = initialState();
  state.playback = {
    id: "opening-v3",
    cursor: 0,
    lines: state.lastBeats.map(beat => {
      const opening = beat.background === "warehouse" ? "warehouse" : beat.background === "night_town" ? "chase" : "school";
      const present = [...new Set<SpriteId>(["shirou", ...beat.sprites])];
      const hud = sceneHud({ ...state, background: beat.background, where: openingWhere(beat), present }, opening);
      return { ...beat, shot: null, hud };
    }),
  };
  persist(state);
  return state;
}

export function persist(state: GameState): void {
  ensureDirs();
  writeJsonAtomic(path.join(sessionDir, `${state.id}.json`), state);
  cache(state);
  writeSlot("auto", state);
}

function assertCurrent(state: GameState): GameState {
  if (
    !Array.isArray(state.fixedDone) ||
    typeof state.offworldCount !== "number" ||
    typeof state.nonsenseCount !== "number" ||
    typeof state.refuseMainline !== "number" ||
    !state.where ||
    SPRITE_IDS.some((id) => !isBackgroundId(state.where[id]))
  ) {
    throw new BadRequestError("这个存档对不上当前的剧情结构，请开始新的故事");
  }
  // 旧版本的「按少写的拍把截止提前」会留下 clockShift。它已经不用了，
  // 留在存档里只会让 HUD 上的倒计时和事件表对不上，直接清掉。
  delete (state as GameState & { clockShift?: number }).clockShift;
  // fixedDone 必须是固定事件表的前缀：乱序的旧档会让「圣杯显现」先于「三条裂痕」成立，
  // 于是游戏在第 288 拍就结算成「无人的胜利」。这里把乱序的尾巴削掉，让当前事件重新排到正确的那一件。
  const order = FIXED_EVENTS.map((event) => event.id);
  const prefix: string[] = [];
  for (const id of state.fixedDone) {
    if (order.includes(id) && !prefix.includes(id) && order[prefix.length] === id) prefix.push(id);
  }
  if (prefix.length !== state.fixedDone.length) {
    console.error("存档里的固定事件顺序不对，已削到正确的前缀：", state.fixedDone.join("、"), "→", prefix.join("、"));
    state.fixedDone = prefix;
    state.missedFixed = (state.missedFixed ?? []).filter((id) => prefix.includes(id));
  }
  if (!state.memorySlots) {
    const legacy = state.characters.shirou as typeof state.characters.shirou & {knowledge?: unknown[]};
    const needsHistory = !Array.isArray(legacy.knowledge);
    upgradeMemorySlots(state);
    if (needsHistory) restoreKnowledge(state);
  }
  if (typeof state.planSpan !== "number") state.planSpan = VOICE_MIN;
  // 账本随存档走；旧档没有这一段时按空账本补齐，并且把散在 settledAsks 里的问答收进去。
  ensureLedger(state);
  // 地点栏的短名必须属于当前区域。旧档里「人在排水沟、地点写着教会」就是这么留下来的。
  state.scenePlace = validScenePlace(state.background, state.scenePlace);
  restoreContacts(state);
  if (!state.playback) {
    state.playback = {
      id: state.turn === 0 ? "opening" : state.id + "-" + state.turn,
      cursor: Math.max(0, state.lastBeats.length - 1),
      lines: state.lastBeats.map(beat => ({ ...beat, shot: null })),
    };
  }
  return state;
}

export function getSession(id: string): GameState {
  assertSessionId(id);
  const cached = memory.get(id);
  if (cached) {
    cache(cached);
    return assertCurrent(cached);
  }
  const loaded = readJson<GameState>(path.join(sessionDir, `${id}.json`));
  if (loaded == null) {
    if (!fs.existsSync(path.join(sessionDir, `${id}.json`))) throw new BadRequestError("没有这场对局");
    throw new BadRequestError("这场对局的文件读不出来了，请开始新的故事");
  }
  const state = assertCurrent(loaded);
  cache(state);
  return state;
}

function slotPath(slot: string): string {
  assertSlot(slot);
  return path.join(saveDir, `${slot}.json`);
}

export function writeSlot(slot: string, state: GameState): void {
  ensureDirs();
  const file: SlotFile = {
    slot,
    savedAt: new Date().toISOString(),
    preview: state.playback?.lines[state.playback.cursor]?.text ?? state.log.at(-1)?.text ?? "",
    chapter: state.chapter,
    phase: state.phase,
    state: structuredClone(state),
  };
  writeJsonAtomic(slotPath(slot), file);
}

export interface SaveMeta {
  slot: string;
  empty: boolean;
  savedAt?: string;
  preview?: string;
  chapter?: number;
  phase?: string;
}

export function saveMeta(): SaveMeta[] {
  ensureDirs();
  return SLOT_NAMES.map((slot) => {
    const file = slotPath(slot);
    if (!fs.existsSync(file)) return { slot, empty: true };
    const parsed = readJson<SlotFile>(file);
    if (parsed == null || !parsed.state?.id) {
      return { slot, empty: false, preview: "这份记录读不出来，请覆盖它" };
    }
    return {
      slot,
      empty: false,
      savedAt: parsed.savedAt,
      preview: parsed.preview,
      chapter: parsed.chapter,
      phase: parsed.phase,
    };
  });
}

export function hasContinue(): boolean {
  ensureDirs();
  return fs.existsSync(slotPath("auto"));
}

export function setCursor(state: GameState, cycleId: unknown, cursor: unknown): void {
  if (!state.playback || state.playback.id !== cycleId || typeof cursor !== "number" ||
      !Number.isInteger(cursor) || cursor < 0 || cursor >= state.playback.lines.length) {
    throw new BadRequestError("阅读位置已过期，请重新载入本局");
  }
  state.playback.cursor = cursor;
}

function cursorFile(id: string): string {
  assertSessionId(id);
  return path.join(RUNTIME, "reading", id + ".json");
}

export function recordCursor(state: GameState, cycleId: unknown, cursor: unknown): void {
  if (!state.playback || state.playback.id !== cycleId) return;
  if (typeof cursor === "number" && cursor < state.playback.cursor) return;
  setCursor(state, cycleId, cursor);
  writeJsonAtomic(cursorFile(state.id), { cycleId, cursor });
}

export function restoreCursor(state: GameState): GameState {
  const bookmark = readJson<{cycleId:string;cursor:number}>(cursorFile(state.id));
  if (state.playback && bookmark?.cycleId === state.playback.id) {
    setCursor(state, bookmark.cycleId, Math.max(state.playback.cursor, bookmark.cursor));
  }
  return state;
}

export function loadSlot(slot: string): GameState {
  const file = slotPath(slot);
  if (!fs.existsSync(file)) throw new BadRequestError("这个存档是空的");
  const parsed = readJson<SlotFile>(file);
  if (parsed == null || !parsed.state?.id) throw new BadRequestError("存档损坏");
  const state = assertCurrent(parsed.state);
  if (slot === "auto") restoreCursor(state);
  state.id = randomUUID();
  persist(state);
  return state;
}

interface CodexFile {
  unlocked: string[];
}

function codexPath(): string {
  return path.join(RUNTIME, "codex.json");
}

export function readCodex(): CodexFile {
  ensureDirs();
  const parsed = readJson<CodexFile>(codexPath());
  if (parsed == null) return { unlocked: [] };
  if (!Array.isArray(parsed.unlocked)) return { unlocked: [] };
  return parsed;
}

export function unlockEnding(id: string): void {
  const data = readCodex();
  if (!data.unlocked.includes(id)) data.unlocked.push(id);
  writeJsonAtomic(codexPath(), data);
}
