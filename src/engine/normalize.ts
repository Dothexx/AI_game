import { clockPhase, currentFixedEvent } from "../data/fate/fixed-events.js";
import { VOICE_MAX } from "../data/fate/discipline.js";
import { callBlocked } from "./place-agent.js";
import { readMoodMap } from "./portraits.js";
import { presentRule, pullStep, wantsSeal } from "./rails.js";
import { isBackgroundId, isSpriteId, isTraitKey, ROUTE_KEYS } from "./types.js";
import type { DirectorOutput, PlayerFit, RawBeat, SpriteId, GameState } from "./types.js";

export function extractJson(text: string): string {
  const start = text.indexOf("{");
  if (start < 0) throw new Error("模型没有返回 JSON");
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  throw new Error("JSON 不完整");
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (value == null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} 必须是对象`);
  return value as Record<string, unknown>;
}

// 实测（Claude 中转站）模型会把名字写进台词：「卫宫士郎：伤口没事」。
// 界面上名牌已经单独显示，正文再带一遍就重复了。只削句首那一处，两种写法：
// 带书名号/方括号的（【远坂凛】听好了），和名字后面直接跟冒号的（Saber：……）。
// 名字后面没有冒号也不带括号的（「Saber 挡在前面」）是正常正文，不能动。
const SPEAKER_NAMES =
  "卫宫士郎|士郎|Saber|saber|远坂凛|凛|Archer|archer|弓兵|间桐樱|樱|伊莉雅斯菲尔|伊莉雅|吉尔伽美什|英雄王|言峰绮礼|神父|旁白";
const SPEAKER_PREFIX = new RegExp(
  `^(?:(?:【|\\[)(?:${SPEAKER_NAMES})(?:】|\\])\\s*[:：]?\\s*|(?:${SPEAKER_NAMES})\\s*[:：]\\s*)`,
);

export function stripSpeakerPrefix(text: string): string {
  const stripped = text.replace(SPEAKER_PREFIX, "").trim();
  return stripped || text;
}

// 士郎的活动由「代言」这一层 carry，模型偶尔仍写成第三人称（「士郎把布按在她手背上」）。
// 界面上名牌已经写着名字，句首这两个字去掉就回到第一人称，读起来才像他自己在动。
export function stripShirouName(text: string): string {
  if (!text.startsWith("士郎")) return text;
  const rest = text.slice(2).replace(/^[，,、]\s*/, "").trim();
  return rest || text;
}

function asBool(value: unknown, label: string): boolean {
  if (value == null) return false;
  if (typeof value !== "boolean") throw new Error(`${label} 必须是布尔值`);
  return value;
}

export function readActs(raw: string): Record<string, unknown>[] {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(extractJson(raw)) as Record<string, unknown>;
  } catch (err) {
    const message = err instanceof Error ? err.message : "JSON 无法解析";
    throw new Error(message);
  }
  if (!Array.isArray(parsed.acts) || parsed.acts.length < 1 || parsed.acts.length > VOICE_MAX) {
    throw new Error(`acts 需要 1 到 ${VOICE_MAX} 拍`);
  }
  return parsed.acts.map((item) => asRecord(item, "act"));
}

// 代言上限 40 → 80 字。超了也不再整轮作废，直接在标点处收住：
// 为了多出来的几个字丢掉一次完整的模型调用，代价完全不成比例。
const LINE_MAX = 80;

function clipSentence(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const cut = Math.max(
    head.lastIndexOf("。"),
    head.lastIndexOf("！"),
    head.lastIndexOf("？"),
    head.lastIndexOf("…"),
    head.lastIndexOf("，"),
  );
  return cut >= 16 ? head.slice(0, cut + 1) : head;
}

// 顶层 line 是士郎这一拍说出口的话。导演的一拍经常只有别人的动作，或停下来等玩家，
// 模型会把 line 留空来凑拍数。空字符串不是一句台词，交给调用方接到上一拍。
export function readVoiceLine(record: Record<string, unknown>): string | null {
  if (typeof record.line === "string") {
    const line = clipSentence(stripShirouName(stripSpeakerPrefix(record.line.trim())), LINE_MAX);
    if (line) return line;
  }
  if (!Array.isArray(record.beats)) return null;
  for (const item of record.beats) {
    if (!item || typeof item !== "object") continue;
    const beat = item as Record<string, unknown>;
    if (beat.speakerId !== "shirou" || typeof beat.text !== "string") continue;
    const line = clipSentence(stripShirouName(stripSpeakerPrefix(beat.text.trim())), LINE_MAX);
    if (line) return line;
  }
  return null;
}

export function normalize(state: GameState, parsed: Record<string, unknown>, playerText: string, index: number): DirectorOutput {
  const proposedPresent = parsed.present ?? state.present;
  const lastSprites = state.lastBeats.at(-1)?.sprites ?? state.present.filter(id => id !== "shirou");
  parsed = {
    background: state.background, present: proposedPresent,
    sprites: Array.isArray(proposedPresent) ? lastSprites.filter(id => proposedPresent.includes(id)).slice(0, 2) : [],
    ...parsed,
  };
  if (index > 0) playerText = clipSentence(playerText, LINE_MAX);

  if (!isBackgroundId(parsed.background)) throw new Error("background 不在场景表里");
  if (!Array.isArray(parsed.sprites)) throw new Error("sprites 必须是数组");
  const sprites: SpriteId[] = [];
  for (const id of parsed.sprites) {
    if (!isSpriteId(id)) throw new Error("sprites 里有未知角色");
    if (!sprites.includes(id)) sprites.push(id);
  }
  if (!Array.isArray(parsed.present)) throw new Error("present 必须是数组");
  // 上限从 4 放到 6：5.5 常常一拍拍到 5 句，超了就整轮作废，
  // 而一次重试要 30~90 秒——多两句远比白烧一次调用便宜。
  if (!Array.isArray(parsed.beats) || parsed.beats.length < 1 || parsed.beats.length > 6) {
    throw new Error("beats 需要 1 到 6 句");
  }
  // 先看清这一拍谁真的开口了，再决定 present 能被削到什么样。
  // 「一拍只能叫来一个开口的角色」这条如果连旁边站着的人也硬判，模型多写一个人就整步作废；
  // 5.5 实测一次重试要 30~90 秒，代价太大。改成：只有两个人都开口才算真把两个人搬来了。
  const rawBeats = parsed.beats.map((item) => asRecord(item, "beat"));
  const speakers: SpriteId[] = [];
  for (const beat of rawBeats) {
    if (beat.speakerId == null) continue;
    if (!isSpriteId(beat.speakerId)) throw new Error("speakerId 无法识别");
    if (!speakers.includes(beat.speakerId)) speakers.push(beat.speakerId);
  }
  // 模型经常让人开口，却忘了把这个人写进 present（实测：向门外人影喊话，Archer 有台词、第一拍没进场）。
  // 以前这里直接判「说话的人不在场」，整轮作废再重写一遍，要再等半分钟到一分半。
  // 现在先把第一个允许进场的开口者补进名单，多出来的人改成旁白，不重跑。
  const requested = parsed.present.map((id) => String(id));
  let admitted = false;
  for (const id of speakers) {
    if (id === "shirou" || requested.includes(id)) continue;
    if (callBlocked(state, id, parsed.background)) continue;
    if (admitted) continue;
    requested.push(id);
    admitted = true;
  }
  const present = presentRule(
    state.present,
    requested,
    state.where,
    parsed.background,
    gatherDue(state),
    speakers,
  );
  for (let index = sprites.length - 1; index >= 0; index -= 1) {
    if (!present.includes(sprites[index])) sprites.splice(index, 1);
  }
  for (const id of speakers) {
    if (id === "shirou" || !present.includes(id) || sprites.includes(id)) continue;
    if (sprites.length < 2) sprites.push(id);
    else {
      const quiet = sprites.findIndex((sid) => !speakers.includes(sid));
      if (quiet >= 0) sprites[quiet] = id;
    }
  }
  // 立绘最多两人。多写的人留在 present 里继续说话，不为此重跑整轮。
  if (sprites.length > 2) {
    const ranked = [
      ...sprites.filter((id) => speakers.includes(id)),
      ...sprites.filter((id) => !speakers.includes(id)),
    ];
    sprites.length = 0;
    sprites.push(...ranked.slice(0, 2));
  }
  const beats: RawBeat[] = rawBeats.map((beat) => {
    // speakerId 的合法性在上面收集 speakers 时已经校验过，这里只做类型收窄。
    let speakerId = (beat.speakerId ?? null) as SpriteId | null;
    if (speakerId && !present.includes(speakerId)) speakerId = null;
    if (typeof beat.text !== "string") throw new Error("对白必须是字符串");
    let text = stripSpeakerPrefix(beat.text.trim());
    // 士郎的活动在界面上由「代言」carry（顶层 line），但模型有时把他的一句动作叙述挂在
    // speakerId:shirou 名下，写成第三人称。名牌已经写着名字，句首的「士郎」削掉就顺了。
    if (speakerId === "shirou") text = stripShirouName(text);
    if (!text || text.length > 200) throw new Error("单句长度不合格");
    if (state.phase !== "freedom" && text.includes("自由之境")) {
      throw new Error("还没进入自由之境，正文不能写这个词");
    }
    return { speakerId, text };
  });

  const choices = [];
  const rawChoices = parsed.choices == null ? [] : parsed.choices;
  if (!Array.isArray(rawChoices) || rawChoices.length > 3) throw new Error("choices 最多三个");
  for (let index = 0; index < rawChoices.length; index += 1) {
    const choice = asRecord(rawChoices[index], "choice");
    if (typeof choice.text !== "string" || !choice.text.trim() || choice.text.trim().length > 18) {
      throw new Error("选项文字不合格");
    }
    const id = typeof choice.id === "string" && /^[a-z0-9_]{1,24}$/.test(choice.id) ? choice.id : `c${index + 1}`;
    choices.push({ id, text: choice.text.trim() });
  }

  let overflow = false;
  const affinity: DirectorOutput["affinity"] = {};
  for (const [key, value] of Object.entries(asRecord(parsed.affinity, "affinity"))) {
    if (typeof value !== "number") throw new Error("affinity 必须是数字");
    if (!ROUTE_KEYS.includes(key as (typeof ROUTE_KEYS)[number])) {
      overflow = true;
      continue;
    }
    const pulled = pullStep(value);
    affinity[key as (typeof ROUTE_KEYS)[number]] = pulled.value;
    if (pulled.overflow) overflow = true;
  }

  const bonds: DirectorOutput["bonds"] = {};
  for (const [key, value] of Object.entries(asRecord(parsed.bonds, "bonds"))) {
    if (typeof value !== "number") throw new Error("bonds 必须是数字");
    if (!isSpriteId(key)) {
      overflow = true;
      continue;
    }
    const pulled = pullStep(value);
    bonds[key] = pulled.value;
    if (pulled.overflow) overflow = true;
  }

  const traitDelta: DirectorOutput["traitDelta"] = {};
  for (const [id, value] of Object.entries(asRecord(parsed.traitDelta, "traitDelta"))) {
    if (!isSpriteId(id)) {
      overflow = true;
      continue;
    }
    const traits = asRecord(value, "traitDelta");
    traitDelta[id] = {};
    for (const [trait, delta] of Object.entries(traits)) {
      if (typeof delta !== "number") throw new Error("traitDelta 必须是数字");
      if (!isTraitKey(trait)) {
        overflow = true;
        continue;
      }
      const pulled = pullStep(delta);
      traitDelta[id][trait] = pulled.value;
      if (pulled.overflow) overflow = true;
    }
  }

  const portraits = readMoodMap(parsed.portraits);
  const emotions: DirectorOutput["emotions"] = {};
  for (const [id, value] of Object.entries(asRecord(parsed.emotions, "emotions"))) {
    if (!isSpriteId(id) || typeof value !== "string") continue;
    const emotion = value.trim();
    if (!emotion || emotion.length > 8) throw new Error("情绪词不合格");
    emotions[id] = emotion;
  }

  const flagsAdd = Array.isArray(parsed.flagsAdd) ? parsed.flagsAdd.filter((item) => typeof item === "string") : [];
  let useSeal = asBool(parsed.useSeal, "useSeal");
  if (useSeal && (index !== 0 || !wantsSeal(playerText))) useSeal = false;
  if (useSeal && state.seals <= 0) throw new Error("令咒已经用尽，不能再使用");

  return {
    scenePlace: typeof parsed.scenePlace === "string" && /^[\p{L}\p{N}·]{1,16}$/u.test(parsed.scenePlace) ? parsed.scenePlace : undefined,
    inputCue: typeof parsed.inputCue === "string" ? parsed.inputCue.trim() : undefined,
    background: parsed.background,
    sprites,
    present,
    beats,
    choices,
    affinity,
    bonds,
    flagsAdd,
    traitDelta,
    emotions,
    portraits,
    clamped: asBool(parsed.clamped, "clamped") || overflow,
    railDeviation: parsed.clamped === true,
    useSeal,
    freedomResolved: asBool(parsed.freedomResolved, "freedomResolved"),
    playerFit: readFit(parsed.playerFit),
    fixedEventAdvance: asBool(parsed.fixedEventAdvance, "fixedEventAdvance"),
    attracted: readAttracted(parsed.attracted),
    refusedMainline: asBool(parsed.refusedMainline, "refusedMainline"),
    line: index === 0 ? null : playerText,
  };
}

function readAttracted(value: unknown): SpriteId[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error("attracted 必须是数组");
  const ids: SpriteId[] = [];
  for (const id of value) {
    if (!isSpriteId(id)) throw new Error("attracted 里有未知角色");
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

function readFit(value: unknown): PlayerFit {
  if (value === "story" || value === "offworld" || value === "nonsense") return value;
  throw new Error("playerFit 必须是 story、offworld 或 nonsense");
}

export function gatherDue(state: GameState): boolean {
  if (state.phase !== "playing") return false;
  const event = currentFixedEvent(state);
  if (!event) return false;
  return clockPhase(event, state.turn + 1) === "due";
}
