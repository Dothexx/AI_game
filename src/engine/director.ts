import { canonScenes, dayBrief } from "../data/fate/canon.js";
import { extractJson, normalize, readActs, readVoiceLine } from "./normalize.js";
export { normalize, readActs, stripSpeakerPrefix, stripShirouName } from "./normalize.js";
import { normalizeFrames, portraitAt } from "./portraits.js";
import type { PortraitFrame } from "./types.js";
import { DECISION_CUE, SPLIT_CHOICES, openingIntent, scriptedChoice } from "../data/fate/decisions.js";
import { OPENING_PLAN } from "../data/fate/opening-plan.js";
import { appendEpisode } from "./memory.js";
import { availableScenes, eventAftermath, sceneBeats } from "../data/fate/interludes.js";
import { hearName, knowsName } from "./acquaintances.js";
import { castKnowledge, canVoice, resolveKnowledge } from "./knowledge.js";
import { APPEARANCE } from "../data/fate/appearance.js";
import { CAST_BY_ID } from "../data/fate/characters.js";
import { ASYLUM_BEATS, FALLBACK_BEATS, LEFT_BEHIND_BEATS, OUTCAST_BEATS, PLAN_LIMIT, REFUSE_LIMIT, STRIKE_LIMIT, VOICE_CYCLE, VOICE_MAX, VOICE_MIN, chapterBeats } from "../data/fate/discipline.js";
import { withQuota } from "../quota.js";
import { allFixedDone, clockPhase, currentFixedEvent, eventMet, settleSummon, storyEvents, type FixedEvent } from "../data/fate/fixed-events.js";
import type { AppConfig } from "../config.js";
import { BadRequestError, EndedError, LlmError, QuotaError } from "../errors.js";
import { sceneHud } from "./view.js";
import { rememberPromise } from "./promises.js";
import { completeFor, usesDeepseek, type ThinkMode } from "../llm.js";
import { stageModel } from "./stages.js";
import { AGENTS, planCast } from "./character-agent.js";
import { guidedChoices, scenePressing } from "./guides.js";
import { HOME, PLACE_BY_ID } from "../data/fate/places.js";
import { callBlocked, detectCall, detectScene, detectTravel, labelsOf, mentionedPeople, resolveDestination, validScenePlace, whoLeft } from "./place-agent.js";
import { ADVANCE_LINES, advanceLine } from "../data/fate/advance.js";
import { stallLine } from "../data/fate/stalls.js";
import {
  answerCovers,
  askTopics,
  awayOf,
  clearAway,
  ensureLedger,
  ledgerBlock,
  markDone,
  noteAway,
  noteBody,
  noteSchedule,
  playerConfirms,
  readSchedule,
  recordSettled,
  recordTopic,
  settledAnswer,
  topicSettled,
  type AskTopic,
} from "./ledger.js";
import { systemPrompt, userPrompt } from "./prompt.js";
import { collectRefs } from "./refs.js";
import { imagePath, imagesSuppressed, startImage } from "../incentive.js";
import { attachStepHints, peopleSeen } from "./step-hints.js";
import { modelLog, modelCall, trace } from "./trace.js";
import {
  chapterOf,
  filterFlags,
  freedomReady,
  isExplicitRejection,
  applySpecialEvents,
  pickEnding,
  wantsSeal,
} from "./rails.js";
import type { BackgroundId, Beat, DirectorOutput, DirectorShot, GameState, RawBeat, SpriteId } from "./types.js";
import { BACKGROUND_IDS, isBackgroundId, isSpriteId, ROUTE_KEYS, SPRITE_IDS, TRAIT_KEYS } from "./types.js";

// 日志保留行数。基准六拍的一步大约 25～40 行，留 200 行大约是五步上下文。
const LOG_LIMIT = 200;

export interface StepShot {
  caption: string;
  image: string;
  scene: string;
  characters: string;
  atmosphere: string;
}

export interface SpokenLine {
  portraits?: PortraitFrame;
  inputEcho?: boolean;
  hud?: ReturnType<typeof sceneHud>;
  speakerId: SpriteId | null;
  name: string;
  text: string;
  background: BackgroundId;
  sprites: SpriteId[];
  shot: StepShot | null;
  // 这一拍第一次露出的信息差。士郎知道、玩家还没看见。
  hints?: { id: string; label: string; title: string; text: string }[];
}

interface ActResult {
  endingId: string | null;
  justUnlockedFreedom: boolean;
  freedomResolved: boolean;
  shot: StepShot | null;
}

export interface StepResult extends ActResult {
  lines: SpokenLine[];
}

function writeScene(
  state: GameState,
  playerText: string,
  beats: Beat[],
  choices: GameState["lastChoices"],
  listeners = state.present,
  origin: "player" | "voice" = "player",
  moods: PortraitFrame = {},
): void {
  state.lastBeats = beats.map(beat => ({ ...beat, portraits: { ...portraitAt(state, state.turn), ...moods, ...beat.portraits } }));
  state.lastChoices = choices;
  if (playerText) state.log.push({ name: "卫宫士郎", text: playerText, witnesses: [...listeners], origin });
  // 只保存本地点实际展现的内容，不写导演规则、人物内心设定或其他地点的见闻。
  for (const place of new Set(beats.map(beat => beat.background))) {
    const here = beats.filter(beat => beat.background === place);
    const people = state.phase === "playing" || state.phase === "freedom" ? [...state.present] :
      [...new Set<SpriteId>(["shirou", ...here.flatMap(beat => beat.sprites), ...here.flatMap(beat => beat.speakerId ? [beat.speakerId] : [])])];
    for (const beat of here) state.log.push({ name: beat.name, text: beat.text, witnesses: [...people], origin: "scene" });
    memorize(state, here, playerText, listeners, place, people);
    const detail = here.map(beat => (beat.name ? beat.name + "：" : "") + beat.text).join(" ");
    appendEpisode(state.memorySlots.places[place], { turn: state.turn, place, people, detail: clip(detail, 180) });
  }
  // 基准六拍的一步大约写 25～40 行。上限若只留 80，历史只剩两步，人物刚说过的话下一步就没了。
  if (state.log.length > LOG_LIMIT) state.log.splice(0, state.log.length - LOG_LIMIT);
}

// 暂停文本是这一步正式正文之前先给玩家看的一行，必须进历史：
// 它常常带着场景细节，后面几拍要承接它，下一步也不该当它没发生过。
export function recordPause(state: GameState, text: string): void {
  state.log.push({ name: "", text, witnesses: [...state.present], origin: "pause" });
  if (state.log.length > LOG_LIMIT) state.log.splice(0, state.log.length - LOG_LIMIT);
}

function stepSpan(state: GameState): number {
  return state.stepBeats ?? VOICE_MAX;
}

function thinkMode(state: GameState): ThinkMode {
  if (state.phase === "freedom") return "deep";
  const event = currentFixedEvent(state);
  if (!event) return "deep";
  for (let ahead = 1; ahead <= stepSpan(state); ahead += 1) {
    if (clockPhase(event, state.turn + ahead) === "due") return "deep";
  }
  return "fast";
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

// 角色的 memory 以前记的是它自己的 goal，等于三条重复的目标在模型眼前打转。
// 现在记这一拍真正发生了什么的摘要：谁说了什么，或者谁只是站在这里。
function memorize(state: GameState, beats: Beat[], playerText: string, listeners: SpriteId[], place: BackgroundId, people: SpriteId[]): void {
  for (const id of people) {
    const spoken = beats.filter((beat) => beat.speakerId === id).map((beat) => beat.text);
    const text = id === "shirou" ? playerText || beats[0]?.text || "" :
      spoken.length ? (playerText && listeners.includes(id) ? "士郎：" + clip(playerText,28) + "；" : "") + "我：" + spoken.join("；") :
      "我在场：" + (beats.find(beat => beat.speakerId !== null)?.text ?? beats[0]?.text ?? playerText);
    const detail = clip(text, 90);
    AGENTS[id].remember(state, detail);
    appendEpisode(state.memorySlots.characters[id].episodes, { turn: state.turn, place, people: [...people], detail });
  }
}

// 玩家点了地图，或原话被认成一次移动，服务器就改地点。固定事件不把人拦在原地。
// 一起走的默认带上 Saber；点名的人跟着走；目的地本来就在的人留在场上。刚离场、没被呼叫的人不跟来。
function departedRecently(state: GameState): Set<SpriteId> {
  const gone = new Set<SpriteId>();
  let justLeft = new Set<SpriteId>();
  for (const line of state.log.slice(-16)) {
    const speaker = SPRITE_IDS.find((id) => id !== "shirou" && (CAST_BY_ID[id].name === line.name || (id === "saber" && line.name === "少女")));
    if (speaker) {
      // 紧挨着离场旁白的那句台词是告别，不当成重新进场。
      if (!justLeft.has(speaker)) gone.delete(speaker);
      justLeft = new Set();
      continue;
    }
    const left = whoLeft(line.text, SPRITE_IDS);
    justLeft = new Set(left);
    for (const id of left) gone.add(id);
  }
  return gone;
}

// 旁白写了人已经走到某处，地点栏跟着这一拍走。问句和对白里提到地名不算到达。
function arriveFrom(output: DirectorOutput): { id: BackgroundId; label: string } | null {
  const hits: { id: BackgroundId; label: string }[] = [];
  for (const beat of output.beats) {
    if (beat.speakerId) continue;
    const scene = detectScene(beat.text);
    if (scene) hits.push(scene);
  }
  if (!hits.length || new Set(hits.map((item) => item.id)).size !== 1) return null;
  return hits[hits.length - 1];
}

const STAY_BACK = /你留|留在这|留在家|别跟|托给/;

function staysBehind(text: string, id: SpriteId): boolean {
  for (const clause of text.split(/[，。；！？\n]/u)) {
    if (!/你留|留在这|留在家|别跟|托给|留下/.test(clause)) continue;
    const who = mentionedPeople(clause);
    if (who.includes(id)) return true;
    if (!who.length && id === "saber" && STAY_BACK.test(clause)) return true;
  }
  return false;
}

function missNote(state: GameState, event: FixedEvent): string {
  const atScene = !event.backgrounds || event.backgrounds.includes(state.background);
  if (!atScene) return event.absent;
  // 人在现场却没做成时，只说「没问完」。不要写「士郎不在土藏」——
  // 那份文本会进玩家笔记，而实测里玩家明明站在土藏门口，笔记却写着「我不在场」。
  if (event.id === "summon") return "土藏那一夜，名字和契约没能当面说清。她仍以职阶相称。";
  if (event.id === "first_contact") return "持枪的人走了，他为什么回来，没有当面问完。";
  if (event.id === "grail_cost") return "教会的册子摊开着，登记那一页没有当面写下。";
  if (event.id === "three_split") return "路口的风一直吹，三条路没有当面选定。";
  return "圣杯降下来时，愿望没有当面说出口。";
}

function reconcileMap(
  state: GameState,
  output: DirectorOutput,
  text: string,
  explicit: BackgroundId | null,
): void {
  const traveled = explicit ?? detectTravel(text);
  const scene = explicit ? null : detectScene(text) ?? arriveFrom(output);
  const destination = traveled ?? scene?.id ?? null;
  const leaving = (destination ?? output.background) !== state.background;
  if (destination) output.background = destination;
  if (scene && scene.label && (!destination || scene.id === destination)) output.scenePlace = scene.label;
  const called = detectCall(text);
  const speakers = output.beats
    .map((beat) => beat.speakerId)
    .filter((id): id is SpriteId => id != null && id !== "shirou");
  if (leaving) {
    const keep = new Set<SpriteId>(["shirou"]);
    const modelNew = output.present.filter((id) => id !== "shirou" && !state.present.includes(id));
    const modelKeptOld = state.present.filter((id) => id !== "shirou" && output.present.includes(id));
    // 模型把旧人全部换掉，是去见这一拍写明要上场的人。旧名单上再塞没开口的，不算。
    const replacingCast = modelNew.length > 0 && modelKeptOld.length === 0;
    if (replacingCast) {
      for (const id of modelNew) if (!staysBehind(text, id)) keep.add(id);
    } else if (state.present.includes("saber") && !staysBehind(text, "saber") && !STAY_BACK.test(text)) {
      keep.add("saber");
    }
    for (const clause of text.split(/[，。；！？]/u)) {
      if (/(?:带上?|跟着?|陪同|一起|一道|同行)/u.test(clause) && !/留在|别跟|别带|不要带|托给/u.test(clause)) {
        for (const id of mentionedPeople(clause)) if (state.present.includes(id) || (output.present.includes(id) && /(?:和|同|跟).{1,8}(?:一道|一起)/u.test(clause))) keep.add(id);
      }
      if (/留在|留下|别跟|托给/u.test(clause)) {
        for (const id of mentionedPeople(clause)) keep.delete(id);
      }
    }
    for (const id of speakers) keep.add(id);
    output.present = [...keep];
  } else {
    if (called) {
      if (callBlocked(state, called, output.background)) {
        output.present = output.present.filter((id) => id !== called);
      } else if (!output.present.includes(called)) {
        output.present.push(called);
      }
    }
    for (const id of speakers) {
      if (!output.present.includes(id)) output.present.push(id);
    }
  }
  const departed = departedRecently(state);
  const named = new Set<SpriteId>([
    ...mentionedPeople(text),
    ...output.beats.flatMap((beat) => mentionedPeople(beat.text)),
  ]);
  const heard = output.beats.map((beat) => beat.text).join("\n");
  const stayText = text + "\n" + heard;
  const newcomers = output.present.filter((id) => id !== "shirou" && !state.present.includes(id));
  const keptOld = state.present.filter((id) => id !== "shirou" && output.present.includes(id));
  // 整份名单换人，是这一场要上场的人。在旧名单上再塞一个没开口的，才是多出来的。
  const replacing = newcomers.length > 0 && keptOld.length === 0;
  output.present = output.present.filter((id) => {
    if (id === "shirou" || called === id) return true;
    if (staysBehind(stayText, id)) return false;
    if (speakers.includes(id) || named.has(id)) return true;
    if (replacing) return true;
    if (id === "saber" && state.present.includes("saber") && !staysBehind(stayText, "saber")) return true;
    if (departed.has(id)) return false;
    return state.present.includes(id) && !leaving;
  });
  if (!output.present.includes("shirou")) output.present.unshift("shirou");
  output.sprites = output.sprites.filter(id => output.present.includes(id));
  output.beats = output.beats.filter(beat => !beat.speakerId || output.present.includes(beat.speakerId));
  noteDeparture(state, output);
}

function leaveWhere(id: SpriteId, here: BackgroundId, text: string): BackgroundId {
  if (/宅邸|卫宫宅|厨房/.test(text) && here !== "shirou_house") return "shirou_house";
  const travel = detectTravel(text);
  if (travel && travel !== here) return travel;
  if (HOME[id] !== here) return HOME[id];
  return BACKGROUND_IDS.find((place) => place !== here) ?? here;
}

function noteDeparture(state: GameState, output: DirectorOutput): void {
  const goneAt = new Map<SpriteId, number>();
  output.beats.forEach((beat, index) => {
    if (beat.speakerId) return;
    for (const id of whoLeft(beat.text, output.present)) goneAt.set(id, index);
  });
  if (!goneAt.size) return;
  const shown = output.sprites.slice();
  output.present = output.present.filter((id) => !goneAt.has(id));
  output.sprites = shown.filter((id) => !goneAt.has(id));
  output.beats.forEach((beat, index) => {
    beat.sprites = shown.filter((id) => {
      const at = goneAt.get(id);
      return at == null || index < at;
    });
  });
}

// 已经写过的离场不会因为存档里 present 还留着名字就继续站在画面上。
export function releaseGone(state: GameState): void {
  const lines = state.log.slice(-80);
  const gone = new Set<SpriteId>();
  let justLeft = new Set<SpriteId>();
  for (const line of lines) {
    const speaker = SPRITE_IDS.find((id) => id !== "shirou" && (CAST_BY_ID[id].name === line.name || (id === "saber" && line.name === "少女")));
    if (speaker) {
      if (!justLeft.has(speaker)) gone.delete(speaker);
      justLeft = new Set();
      continue;
    }
    const left = whoLeft(line.text, state.present);
    justLeft = new Set(left);
    for (const id of left) gone.add(id);
  }
  if (!gone.size) return;
  const heard = lines.map((line) => line.text).join("\n");
  for (const id of gone) {
    if (state.where[id] === state.background) state.where[id] = leaveWhere(id, state.background, heard);
  }
  state.present = state.present.filter((id) => !gone.has(id));
  const hide = (beats: { speakerId: SpriteId | null; text: string; sprites: SpriteId[] }[]) => {
    const hiding = new Set<SpriteId>();
    const mentions = beats.some((beat) => !beat.speakerId && whoLeft(beat.text, [...gone]).length);
    if (!mentions) {
      for (const beat of beats) beat.sprites = beat.sprites.filter((id) => !gone.has(id));
      return;
    }
    for (const beat of beats) {
      if (beat.speakerId && hiding.has(beat.speakerId)) hiding.delete(beat.speakerId);
      if (!beat.speakerId) {
        for (const id of whoLeft(beat.text, [...gone])) hiding.add(id);
      }
      beat.sprites = beat.sprites.filter((id) => !hiding.has(id));
    }
  };
  hide(state.lastBeats);
  if (state.playback?.lines) hide(state.playback.lines);
}

// 到点由服务器记账，不由模型投票，也不把主角拽去现场。
// 人在事件地点但没做成，记成没问完。人不在，事件仍在原处发生。场面保持玩家现在的地方。
function missEvent(state: GameState, event: FixedEvent): void {
  if (state.fixedDone.includes(event.id)) return;
  state.fixedDone.push(event.id);
  state.missedFixed = [...(state.missedFixed ?? []), event.id];
  const note = missNote(state, event);
  state.worldNotes = [...(state.worldNotes ?? []), note];
  const place = event.backgrounds?.[0] ?? state.background;
  const witnesses = SPRITE_IDS.filter((id) => id !== "shirou" && state.where[id] === place && !state.present.includes(id));
  appendEpisode(state.memorySlots.places[place], { turn: state.turn, place, people: witnesses, detail: note });
  for (const id of witnesses) {
    const seen = state.memorySlots.characters[id].witnessedEvents;
    if (!seen.includes(event.id)) seen.push(event.id);
    AGENTS[id].remember(state, note);
  }
}

function atEventPlace(event: FixedEvent, background: BackgroundId): boolean {
  return !!event.backgrounds?.includes(background);
}

function settleDue(state: GameState, output: DirectorOutput): void {
  if (state.phase !== "playing") return;
  // 正文已经按对话把这件事做完了（召唤之夜的契约），到点就不该再记成错过。
  if (output.fixedEventAdvance) return;
  const event = currentFixedEvent(state);
  if (!event) return;
  const clock = state.turn + 1;
  if (clockPhase(event, clock) !== "due") return;
  if (chapterOf(clock, state.storyPace) < event.minChapter) return;
  // 人在事件地点就当场完成，不把没写进正文的人补进名单。人不在才记成缺席。
  if (eventMet(event, output.present, output.background) || atEventPlace(event, output.background)) {
    output.fixedEventAdvance = true;
    return;
  }
  output.fixedEventMiss = event.id;
  output.fixedEventAdvance = false;
}

function countsRefuse(state: GameState, output: DirectorOutput): boolean {
  if (state.phase !== "playing" || output.playerFit !== "story" || !output.refusedMainline) return false;
  const event = currentFixedEvent(state);
  if (!event) return false;
  return clockPhase(event, state.turn + 1) === "approach";
}

// 被固定事件拉着的人：靠近或到点时，节点绑定了谁，谁就正在往事件上走。
function pulledByEvent(state: GameState, id: SpriteId): boolean {
  if (state.phase !== "playing") return false;
  const event = currentFixedEvent(state);
  if (!event) return false;
  const phase = clockPhase(event, state.turn + 1);
  // 只在「靠近」这一段。到点若人已经在场，场面由正文写完；人不在就记成错过，不再拿 attracted 卡人。
  if (phase !== "approach") return false;
  return event.bindings.some((item) => item.characterId === id);
}

// 吸引只在这种时候起作用：他正被事件拉着，玩家这句话要么把他留在对话里，要么他就走。
// 平时日常对话一律不查——原来的写法把这条挂在自由回合上，
// 结果正相反：日常一句话没被吸引就整轮作废，临近事件时反而谁都能开口。
function enforceAttraction(state: GameState, output: DirectorOutput): void {
  if (output.playerFit !== "story") return;
  const missing: SpriteId[] = [];
  for (const beat of output.beats) {
    const id = beat.speakerId;
    if (id == null || id === "shirou") continue;
    if (output.attracted.includes(id)) continue;
    if (!pulledByEvent(state, id)) continue;
    if (!missing.includes(id)) missing.push(id);
  }
  if (missing.length === 0) return;
  const names = missing.map((id) => CAST_BY_ID[id].name).join("、");
  throw new Error(
    `${names}正被固定事件拉着，这句话没有吸引到他。这一拍让他退场：从 present 里去掉${names}，也不要写他/她的台词。`,
  );
}

function enforceDue(state: GameState, output: DirectorOutput): void {
  // 到点的人已在现场才会要求当场完成。人不在就改记世界事实，这里只在记账漏了时留一条日志。
  if (state.phase !== "playing" || output.playerFit !== "story") return;
  const event = currentFixedEvent(state);
  if (!event) return;
  const clock = state.turn + 1;
  if (clockPhase(event, clock) !== "due") return;
  if (!output.fixedEventMiss && !output.fixedEventAdvance && !eventMet(event, output.present, output.background) && !atEventPlace(event, output.background)) {
    console.error("到点事件的在场与场景仍不满足", event.id, output.background, output.present.join("、"));
  }
}

function willInterrupt(state: GameState, output: DirectorOutput): boolean {
  const offworld = state.offworldCount + (output.playerFit === "offworld" ? 1 : 0);
  const nonsense = state.nonsenseCount + (output.playerFit === "nonsense" ? 1 : 0);
  const refuse = state.refuseMainline + (countsRefuse(state, output) ? 1 : 0);
  return offworld >= STRIKE_LIMIT || nonsense >= STRIKE_LIMIT || refuse >= REFUSE_LIMIT;
}

const QUIET: ActResult = { endingId: null, justUnlockedFreedom: false, freedomResolved: false, shot: null };

const ROUTE_OF: Partial<Record<SpriteId, (typeof ROUTE_KEYS)[number]>> = {
  saber: "saber", rin: "rin", sakura: "sakura", illya: "illya", archer: "archer", gilgamesh: "gil",
};

const FLAG_ROUTE: Partial<Record<string, (typeof ROUTE_KEYS)[number]>> = {
  grail_sought: "grail",
  ideal_affirmed: "archer",
  sakura_saved_intent: "sakura",
  illya_embraced: "illya",
  kotomine_followed: "grail",
};

// 模型经常不写 affinity 和 bonds，路线就会停在 0，五个事件走完也只剩兜底结局。
// 玩家这一步在回答谁，或刚落下一条分路旗标，而模型没记账时，由服务器记 1。
function creditRoute(
  output: DirectorOutput,
  playerText: string,
  flags: string[],
  origin: "player" | "voice",
): void {
  if (origin !== "player" || output.playerFit !== "story") return;
  const mentioned = mentionedPeople(playerText).filter((id) => id !== "shirou" && output.present.includes(id));
  const who = mentioned.length === 1 ? mentioned[0] : null;
  const route = who ? ROUTE_OF[who] : undefined;
  if (route && output.affinity[route] == null) output.affinity[route] = 1;
  if (who && output.bonds[who] == null) output.bonds[who] = 1;
  for (const flag of flags) {
    const favored = FLAG_ROUTE[flag];
    if (favored && output.affinity[favored] == null) output.affinity[favored] = 1;
  }
}

// ——— 正文修补层 ———
//
// 两份实测记录里最刺眼的两件事：屏幕上出现占位句（「你还拼不出一个确切的答案」），
// 以及模型替玩家说了他没打过的话。以前这两件事都靠「整步作废再重试」处理，
// 一次重试要半分钟到一分半，两次都不成还退回本地旁白——玩家看到的仍是同一屏。
// 现在改成就地修补：能删的删掉，能被角色动作接上的换成动作，实在没有内容才补一句推进旁白。

const FILLER =
  /你还拼不出一个确切的答案|话到了嘴边，又停住了|一时间只听见自己的呼吸|空气凝固|时间仿佛静止|不知如何是好|没有人再说话|静得能听见心跳|沉默在两人之间/;

function isFiller(text: string): boolean {
  return FILLER.test(text);
}

// 旁白里替士郎说话：「你说：『往山那边？』」——玩家没打过这句，却算到了他名下。
// 只摘掉引语本身；摘完剩下不到六个字就整条去掉。
function stripInventedQuotes(text: string, playerText: string): string {
  const flat = (value: string) => value.replace(/[\s「」“”"'，。！？、,.!?]/g, "");
  const said = flat(playerText);
  let out = text;
  const pattern = /(?:你|士郎|我)(?:说|问|答|喊着说|喊|应|道|开口|低声说|低声|小声说|小声)[^「“]{0,8}[「“]([^」”]{2,80})[」”]/gu;
  for (const match of text.matchAll(pattern)) {
    const quote = flat(match[1]);
    if (quote && (said.includes(quote) || quote.includes(said))) continue;
    out = out.replace(match[0], "");
  }
  out = out.replace(/[，、]{2,}/g, "，").replace(/^[，、。]/, "").replace(/[，、]$/, "").replace(/，。/g, "。").trim();
  return out.length >= 6 ? out : "";
}

function advanceKindOf(state: GameState): "present" | "alone" | "pressed" {
  if (scenePressing(state)) return "pressed";
  if (state.present.some((id) => id !== "shirou")) return "present";
  return "alone";
}

// 把这一拍里不合格的句子换掉。返回修补说明，写进终端日志。
function repairBeats(state: GameState, output: DirectorOutput, playerText: string): string[] {
  const fixes: string[] = [];
  const kept: RawBeat[] = [];
  for (const beat of output.beats) {
    let text = beat.text;
    if (isFiller(text)) {
      fixes.push("占位句");
      continue;
    }
    if (beat.speakerId == null) {
      const stripped = stripInventedQuotes(text, playerText);
      if (!stripped) {
        fixes.push("替玩家说话");
        continue;
      }
      if (stripped !== text) fixes.push("替玩家说话");
      text = stripped;
    }
    // 已经答过的问题、或者连着问过两遍的同一件事：改成这个角色的一个动作，让场面往前走。
    const topics = beat.speakerId ? askTopics(text) : [];
    const repeat = topics.find((topic) => topicSettled(state, topic) || (state.askTopic === topic && (state.askCount ?? 0) >= 1));
    if (beat.speakerId && repeat) {
      kept.push({ speakerId: null, text: stallLine(beat.speakerId, state.steps ?? state.turn) });
      output.askRepeat = repeat;
      fixes.push("重复追问:" + repeat);
      continue;
    }
    kept.push({ ...beat, text });
  }
  if (!kept.length) {
    kept.push({ speakerId: null, text: advanceLine(advanceKindOf(state), (state.steps ?? 0) + state.turn) });
    fixes.push("补推进旁白");
  }
  output.beats = kept;
  return fixes;
}

// 玩家说定过的场次。正文一旦跳到「第二天」「天亮了」，这一条就矛盾——摘掉那一句。
const TIME_JUMP = /第二天|次日|翌日|隔天|天亮了|天亮以后|天亮之后|一觉醒来|到了早上|到了第二天/;

function repairTimeJump(state: GameState, output: DirectorOutput, fresh?: { slot: string } | null): string[] {
  // 玩家可能就是在这一句里说「明天再去」的：那一句还没进账本，也要先按它拦一次。
  const schedule = fresh ?? state.ledger?.schedule;
  if (!schedule) return [];
  if (!["dawn", "tomorrow", "tomorrow_night", "morning"].includes(schedule.slot)) return [];
  if (!fresh && state.turn - (state.ledger?.schedule?.turn ?? 0) > 12) return [];
  const fixes: string[] = [];
  output.beats = output.beats.flatMap((beat) => {
    if (beat.speakerId || !TIME_JUMP.test(beat.text)) return [beat];
    const rest = beat.text.split(/(?<=[。！？])/u).filter((part) => !TIME_JUMP.test(part)).join("").trim();
    fixes.push("跳到" + slotLabel(schedule.slot));
    return rest.length >= 6 ? [{ ...beat, text: rest }] : [];
  });
  if (!output.beats.length) {
    output.beats = [{ speakerId: null, text: advanceLine("present", state.turn) }];
  }
  return fixes;
}

function slotLabel(slot: string): string {
  return { dawn: "天亮", morning: "早上", tomorrow: "第二天", tomorrow_night: "明晚", tonight: "今夜", later: "稍后" }[slot] ?? slot;
}

// 身体与物件的死事实仍然作废整步：这些数字一旦写错，后面每一拍都会接着错。
function enforceFacts(state: GameState, output: DirectorOutput): void {
  for (const beat of output.beats) {
    if (/右手背.{0,16}(?:令咒|红痕|印记)|(?:一|1)道(?:红痕|令咒|印记)/.test(beat.text)) {
      throw new Error("令咒是左手背上的三道红痕。不要写成右手，也不要写成一道。");
    }
    if (/(?:四个|四道|六(?:个|道))\s*(?:枪孔|孔)/.test(beat.text)) {
      throw new Error("土藏门板上的枪孔是三个。不要写成四个或六个。");
    }
  }
  void state;
}

// 新进场的人不能凭空多出来：要么开口，要么被旁白点到名字，要么本来就在这个地点。
// 实测里「名单里列着弓兵、画面上却没有」多半是第二种情况之外的第三种——模型把人挪到了
// 他根本不在的地方，于是地图上会写着他在学园，而人其实在家里。这里按「位置对不对」来挡，
// 不按「露没露面」来挡：露面交给写手的提示词和 attracted 管，位置错了是硬错。
function enforceEntry(state: GameState, output: DirectorOutput, text: string): void {
  const heard = [text, ...output.beats.map((beat) => beat.text)].join("\n");
  const called = detectCall(text);
  const named = new Set(mentionedPeople(heard));
  const speakers = new Set(output.beats.map((beat) => beat.speakerId).filter((id): id is SpriteId => id != null));
  output.present = output.present.filter((id) => {
    if (id === "shirou") return true;
    if (state.present.includes(id)) return true;
    if (speakers.has(id) || called === id) return true;
    if (output.sprites.includes(id) || output.attracted.includes(id)) return true;
    if (named.has(id)) return true;
    // 人本来就在这个地点：进这一场不需要额外交代，但换到别处就不行。
    return state.where[id] === output.background;
  });
  output.sprites = output.sprites.filter((id) => output.present.includes(id));
}

// 已经离场的人不能因为名单还留着他的名字就继续站在画面上。
function enforceAway(state: GameState, output: DirectorOutput, text: string): void {
  const heard = [text, ...output.beats.map((beat) => beat.text)].join("\n");
  const called = detectCall(text);
  const moved = output.background !== state.background;
  const entry = /走进|踏进|推门|进门|进来|出现|赶来|赶到|跟了进来|带着.{0,6}回来|回到(?:这里|院中|屋里)/;
  const backAgain = output.beats.some((beat) => !beat.speakerId && entry.test(beat.text));
  output.present = output.present.filter((id) => {
    if (id === "shirou") return true;
    if (output.beats.some((beat) => beat.speakerId === id)) return true;
    if (called === id || backAgain) return true;
    // 玩家走到他所在的地方，就又见着了。
    if (moved && state.where[id] === output.background) return true;
    return !awayOf(state, id);
  });
  for (const id of output.present) if (id !== "shirou") clearAway(state, [id]);
  output.sprites = output.sprites.filter((id) => output.present.includes(id));
  void heard;
}

// 地点栏只允许显示当前区域自己的短名。旧短名跟着人从上一个区带过来，是最常见的「对不上」。
function sanitizePlace(state: GameState, output: DirectorOutput): void {
  const next = validScenePlace(output.background, output.scenePlace);
  const keep = validScenePlace(output.background, state.scenePlace);
  output.scenePlace = next ?? (state.background === output.background ? keep : undefined);
}

// 哪些事可以「靠一句话做完」：玩家亲口答了这件事的核心问题，人也在场，就不必非站在某个地点。
// 召唤之夜原来要求人还在土藏，实测里玩家第一晚就答完了契约，却因为人在屋里被记成错过。
const DIALOGUE_DONE: Record<string, AskTopic> = {
  summon: "contract",
  first_contact: "enemy",
  grail_cost: "register",
  three_split: "split",
};

function contractConfirmed(state: GameState, playerText: string): boolean {
  if (topicSettled(state, "contract") || topicSettled(state, "name")) return true;
  if (playerConfirms(playerText).includes("contract")) return true;
  const asked = state.lastBeats.map((beat) => beat.text).join("\n");
  return askTopics(asked).includes("contract") && answerCovers(asked, playerText);
}

function answeredTopicNow(state: GameState, topic: AskTopic, playerText: string): boolean {
  if (topicSettled(state, topic)) return true;
  if (playerConfirms(playerText).includes(topic)) return true;
  const asked = [...state.lastBeats.map((beat) => beat.text), state.inputCue ?? ""].join("\n");
  if (!askTopics(asked).includes(topic)) return false;
  return answerCovers(asked, playerText);
}

function advanceByDialogue(state: GameState, output: DirectorOutput, playerText: string): void {
  if (state.phase !== "playing") return;
  const event = currentFixedEvent(state);
  if (!event) return;
  const topic = DIALOGUE_DONE[event.id];
  if (!topic) return;
  if (event.required.length && !event.required.every((id) => output.present.includes(id))) return;
  if (event.anyOf && !event.anyOf.some((id) => output.present.includes(id))) return;
  const done = event.id === "summon" ? contractConfirmed(state, playerText) : answeredTopicNow(state, topic, playerText);
  if (!done) return;
  output.fixedEventAdvance = true;
  output.dialogueAdvance = true;
}

// 结局的开窗时间：最后一件（圣杯显现）进入靠近期之后。比它早，说明账记错了。
function endingWindowOpen(state: GameState): boolean {
  const events = storyEvents(state.storyPace);
  const last = events[events.length - 1];
  if (!last) return true;
  return state.turn >= last.approachAt;
}

// 换场次至少要有一句交代：实测里「一句话从校门骑到山脚」「从学校一下跳回家」都是这里缺拍。
// 正文自己写了怎么到的就不补；没写就补一句看得见的路程，别让玩家自己脑补。
const TRAVEL_LINES = [
  "从{from}往{to}走，路上的灯一盏一盏从头顶过去。",
  "去{to}的路不长，你数着步子，没让自己跑起来。",
  "{from}的门在背后合上。到{to}还有一段路，风从巷口灌进来。",
  "你沿原路拐了两个弯，才看见{to}。",
];

function prependTravelBeat(from: BackgroundId, to: BackgroundId, output: DirectorOutput, turn: number): boolean {
  if (from === to) return false;
  const narrated = output.beats.some(
    (beat) => !beat.speakerId && (!!detectScene(beat.text) || /走到|赶到|经过|拐进|穿过|到了|回到|沿|进了|离开/.test(beat.text)),
  );
  if (narrated) return false;
  const line = pick(TRAVEL_LINES, turn);
  output.beats.unshift({
    speakerId: null,
    text: line.replace("{from}", PLACE_BY_ID[from].name).replace("{to}", PLACE_BY_ID[to].name),
  });
  return true;
}

function pick<T>(items: T[], index: number): T {
  return items[Math.abs(index) % items.length];
}

// 玩家真的做过的动作记一次，后文不再重演（实测里「包手」包了三回、「钉门」钉了两回）。
const DONE_MARKS: [string, RegExp][] = [
  ["替她包扎", /包(?:扎|上|好).{0,8}(?:绷带|布条|纱布|手|伤)|替她包/],
  ["钉上木板", /钉(?:上|好).{0,8}(?:木板|门|枪孔)|把.{0,6}枪孔.{0,6}(?:补上|封上|钉上)/],
  ["查过枪孔", /(?:数|摸|量|看).{0,6}枪孔/],
];

function noteDoneMarks(state: GameState, playerText: string): void {
  const hits = DONE_MARKS.filter(([, re]) => re.test(playerText)).map(([id]) => id);
  markDone(state, hits);
}

function commit(
  state: GameState,
  output: DirectorOutput,
  playerText: string,
  acceptedFlags: string[],
  origin: "player" | "voice" = "player",
): ActResult {
  // 玩家答过哪一句，要记成结构化的一本账，而不是只留一句「问句 → 原话」。
  // 实测里 Saber 能把同一个问题问三十遍，就是因为原来只有两条窄正则认得出「这是回答」。
  if (origin === "player" && output.playerFit === "story") {
    const asked = [
      ...(state.inputCue && state.inputCue !== DECISION_CUE ? [state.inputCue] : []),
      ...state.lastBeats.filter((beat) => /[？?]/.test(beat.text)).map((beat) => beat.text).slice(-3),
    ];
    for (const question of asked.reverse()) {
      if (askTopics(question).length && answerCovers(question, playerText)) {
        recordSettled(state, question, playerText, state.turn);
        break;
      }
    }
    // 玩家没被问，也把一件事说定了（「我就是你的御主」「我签」「我守在这儿」）。
    for (const topic of playerConfirms(playerText)) recordTopic(state, topic, playerText, state.turn);
  }
  state.inputCue = undefined;
  const listeners = state.present;
  const refused = countsRefuse(state, output);
  state.turn += 1;
  state.chapter = chapterOf(state.turn, state.storyPace);
  if (output.playerFit === "offworld") state.offworldCount += 1;
  if (output.playerFit === "nonsense") state.nonsenseCount += 1;
  if (refused) state.refuseMainline += 1;
  if (state.offworldCount >= STRIKE_LIMIT) {
    state.phase = "outcast";
    state.endingId = "outcast";
    state.background = "night_town";
    writeScene(state, playerText, OUTCAST_BEATS, [], state.present, origin);
    return { endingId: "outcast", justUnlockedFreedom: false, freedomResolved: false, shot: null };
  }
  if (state.nonsenseCount >= STRIKE_LIMIT) {
    state.phase = "ending";
    state.endingId = "asylum";
    state.background = "church";
    writeScene(state, playerText, ASYLUM_BEATS, [], state.present, origin);
    return { endingId: "asylum", justUnlockedFreedom: false, freedomResolved: false, shot: null };
  }
  if (state.refuseMainline >= REFUSE_LIMIT) {
    state.phase = "ending";
    state.endingId = "left_behind";
    state.background = "church";
    writeScene(state, playerText, LEFT_BEHIND_BEATS, [], state.present, origin);
    return { endingId: "left_behind", justUnlockedFreedom: false, freedomResolved: false, shot: null };
  }

  creditRoute(output, playerText, acceptedFlags, origin);
  for (const key of ROUTE_KEYS) {
    const delta = output.affinity[key] ?? 0;
    state.routeAffinity[key] = Math.max(0, Math.min(8, state.routeAffinity[key] + delta));
  }
  for (const id of output.present) {
    const delta = output.bonds[id] ?? 0;
    state.characters[id].bond = Math.max(0, Math.min(10, state.characters[id].bond + delta));
    const emotion = output.emotions[id];
    if (emotion) state.characters[id].emotion = emotion;
    const traits = output.traitDelta[id];
    if (!traits) continue;
    for (const trait of TRAIT_KEYS) {
      const deltaTrait = traits[trait] ?? 0;
      state.characters[id].traits[trait] = Math.max(0, Math.min(10, state.characters[id].traits[trait] + deltaTrait));
    }
  }

  if (output.useSeal) state.seals -= 1;
  const disclosure = resolveKnowledge(state, output, acceptedFlags, playerText);
  const left = state.present.filter((id) => id !== "shirou" && !output.present.includes(id));
  const heard = [playerText, ...output.beats.map((beat) => beat.text)].join("\n");
  // 地点栏只跟当前区域走。旧短名跟着人跨区带过来，是实测里最常见的一处「对不上」。
  state.scenePlace = validScenePlace(output.background, output.scenePlace) ?? validScenePlace(output.background, state.scenePlace);
  state.background = output.background;
  state.present = output.present;
  state.where.shirou = output.background;
  for (const id of output.present) state.where[id] = output.background;
  for (const id of left) {
    if (state.where[id] === output.background) state.where[id] = leaveWhere(id, output.background, heard);
    noteAway(state, [id], state.where[id], state.turn);
  }
  clearAway(state, output.present as SpriteId[]);
  // 玩家说过的时间安排、这一拍已经做完的动作，都记进账本，后面几拍照着走。
  if (origin === "player") noteSchedule(state, playerText, state.turn);
  if (origin === "player") noteDoneMarks(state, playerText);
  noteBody(state, output.beats);

  const before = new Set(state.flags);
  if (origin === "player" && isExplicitRejection(playerText) && !state.flags.includes("reject_rails")) {
    state.flags.push("reject_rails");
  }
  for (const flag of disclosure.flags) {
    if (!state.flags.includes(flag)) state.flags.push(flag);
  }
  applySpecialEvents(
    state,
    state.flags.filter((flag) => !before.has(flag) && flag !== "reject_rails"),
  );
  if (origin === "player" && output.railDeviation) state.railBreaks = Math.min(9, state.railBreaks + 1);

  const comparable = (value: string) => value.replace(/[\s“”「」！？。，、.!?]/g, "");
  const response = disclosure.scene.filter(beat => comparable(beat.text) !== comparable(playerText));
  // 一句都没有的时候不再用「话音落下，周围静了一瞬」这种空句子占位，也不整步作废，
  // 改成本地推进旁白：宁可这一拍写得糙，也不能让玩家停在原地重按一次。
  if (!response.length) response.push({ speakerId: null, text: advanceLine(advanceKindOf(state), state.turn) });
  const beats: Beat[] = response.map((beat) => ({
    ...beat,
    name: beat.speakerId === "saber" && !knowsName(state, "shirou", "saber") && !state.fixedDone.includes("summon")
      ? "少女" : beat.speakerId ? CAST_BY_ID[beat.speakerId].name : "",
    background: output.background,
    sprites: beat.sprites ?? output.sprites,
  }));

  let askSplit = false;
  if (state.phase === "playing" && output.fixedEventAdvance) {
    const event = currentFixedEvent(state);
    // 召唤之夜按「当面确认契约」完成，不要求人还站在土藏里：实测里玩家在第一晚就答完了，
    // 却因为人在屋里被记成错过，后面整条线都跟着错位。
    const byDialogue = !!output.dialogueAdvance;
    const onSite = !!event && (eventMet(event, state.present, state.background) || atEventPlace(event, state.background));
    // 靠对话做完的事不受「靠近期」限制：玩家已经在第一晚把契约答完了，就不该等到第 42 拍。
    const inWindow = state.storyPace !== "extended" || state.turn >= event!.approachAt;
    if (event && (inWindow || byDialogue) && state.chapter >= event.minChapter && (onSite || byDialogue)) {
      for (const line of eventAftermath(event.id, state.interludes ?? [], knowsName(state, "shirou", "saber"))) {
        beats.push({ ...line, name: line.speakerId ? CAST_BY_ID[line.speakerId].name : "",
          background:output.background, sprites:output.sprites });
      }
      askSplit = event.id === "three_split";
      state.fixedDone.push(event.id);
      if (event.id === "summon") {
        settleSummon(state);
        hearName(state, state.present, "shirou");
        hearName(state, state.present, "saber");
      }
      for (const who of state.present) {
        const seen = state.memorySlots.characters[who].witnessedEvents;
        if (!seen.includes(event.id)) seen.push(event.id);
      }
    }
  } else if (output.fixedEventMiss && state.phase === "playing") {
    const event = storyEvents(state.storyPace).find((item) => item.id === output.fixedEventMiss);
    if (event) missEvent(state, event);
  }

  const urgent = output.beats.some((beat) => /枪|流血|敲门|最后一次|现在就出门/.test(beat.text));
  if (urgent && output.inputCue && /歇口气|准备点什么|留杯茶|休息/.test(output.inputCue)) output.inputCue = undefined;
  if (output.inputCue === DECISION_CUE) state.inputCue = DECISION_CUE;
  else if (output.inputCue && output.inputCue.length <= 80 && /[？?]$/.test(output.inputCue) && canVoice(state, "shirou", output.inputCue)) {
    state.inputCue = output.inputCue;
  }
  writeScene(
    state,
    playerText,
    beats,
    (() => {
      if (askSplit) return SPLIT_CHOICES;
      const spoken = output.choices.filter(choice => canVoice(state, "shirou", choice.text));
      // 模型一个选项都没给时用本地建议兜底：不管怎样，玩家眼前都得有能点的东西。
      return spoken.length ? spoken : guidedChoices(state);
    })(),
    listeners,
    origin,
    output.portraits,
  );

  if (state.phase === "playing" && freedomReady(state)) {
    state.phase = "freedom";
    return { endingId: null, justUnlockedFreedom: true, freedomResolved: false, shot: null };
  }
  // 结账只在最后一件走完之后。旧档里 fixedDone 曾经乱序（圣杯显现先于三条裂痕），
  // 结果第 288 拍就结算成「无人的胜利」，两条实测录像都停在这里。这里再加一道时间门槛。
  if (state.phase === "playing" && allFixedDone(state) && endingWindowOpen(state)) {
    const ending = pickEnding(state);
    if (ending) {
      state.phase = "ending";
      state.endingId = ending.id;
      state.lastChoices = [];
      return { endingId: ending.id, justUnlockedFreedom: false, freedomResolved: false, shot: null };
    }
    return QUIET;
  }
  if (state.phase === "playing") {
    return QUIET;
  }

  state.freedomTurns += 1;
  if (state.freedomTurns >= 2 && output.freedomResolved) {
    state.freedomResolved = true;
    state.lastChoices = [];
    return { endingId: null, justUnlockedFreedom: false, freedomResolved: true, shot: null };
  }
  return QUIET;
}

interface PreparedAct {
  output: DirectorOutput;
  text: string;
  flags: string[];
  // 这一步的第一拍记玩家原话，后面几拍里士郎开口的记成代言。不分清的话，口吻采样会拿代言去教模型。
  origin: "player" | "voice";
}

function actStopped(result: ActResult, cursor: GameState): boolean {
  return cursor.phase === "ending" || cursor.phase === "outcast" || result.freedomResolved;
}

const PLAYER_DECISIONS = new Set(["reject_rails", "grail_rejected", "grail_sought", "ideal_affirmed",
  "sakura_saved_intent", "sakura_abandoned", "illya_embraced", "kotomine_followed"]);

// 这一拍收尾问的是哪一类事。记账用，判定在本文件下半段和 ledger.ts 里。
function questionTopic(text: string): AskTopic | null {
  return askTopics(text)[0] ?? null;
}

function rememberAsk(state: GameState, output: DirectorOutput | undefined, playerText: string): void {
  // 被修补掉的那一句也算「问过」：否则下一拍它又会被当成第一次问。
  const repeated = output?.askRepeat as AskTopic | undefined;
  if (repeated) {
    state.askCount = state.askTopic === repeated ? (state.askCount ?? 0) + 1 : 1;
    state.askTopic = repeated;
    return;
  }
  const asked = output?.beats.at(-1)?.text ?? "";
  const topic = questionTopic(asked);
  if (!topic || answerCovers(asked, playerText)) {
    if (topic && answerCovers(asked, playerText)) recordSettled(state, asked, playerText, state.turn);
    state.askTopic = undefined;
    state.askCount = 0;
    return;
  }
  state.askCount = state.askTopic === topic ? (state.askCount ?? 0) + 1 : 1;
  state.askTopic = topic;
}

function prepareCycle(
  state: GameState,
  records: Record<string, unknown>[],
  playerText: string,
  placeId: BackgroundId | undefined,
): PreparedAct[] {
  const prepared: PreparedAct[] = [];
  let cursor = structuredClone(state);
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    const spoken = index === 0 ? playerText : readVoiceLine(record) ?? "";
    if (index > 0 && (record.useSeal === true || (spoken != null && (wantsSeal(spoken) || isExplicitRejection(spoken))) ||
      record.refusedMainline === true || record.freedomResolved === true ||
      (Array.isArray(record.flagsAdd) && record.flagsAdd.some(flag => PLAYER_DECISIONS.has(String(flag)))))) {
      prepared[prepared.length - 1].output.inputCue = DECISION_CUE;
      break;
    }
    // 代言说到还没听过的事，就停在上一拍。已经写好的正文留下，不再整轮重跑。
    if (index > 0 && !canVoice(cursor, "shirou", spoken)) {
      modelLog(state.id, state.turn, "校验", "代言碰到还没听过的事，停在这一拍");
      break;
    }
    if (index > 0 && spoken) {
      if (spoken === playerText || prepared.some((item) => item.text === spoken) || alreadySaid(state, spoken)) {
        throw new Error("代言不要重复刚才的话");
      }
      if (AGENTS.shirou.interpret(spoken).friction) throw new Error("代言不能伤害同伴");
    }
    const output = normalize(cursor, record, spoken, index);
    // 不再用「整步作废 + 重试两分钟」处理占位句和重复追问：就地修补，让这一屏照样往前推进。
    // 修补看的是 cursor：这一步前面几拍刚记下的事，后面几拍也要算数。
    const fixes = [
      ...repairBeats(cursor, output, index === 0 ? playerText : spoken),
      ...repairTimeJump(cursor, output, index === 0 ? readSchedule(playerText) : null),
    ];
    enforceFacts(state, output);
    if (fixes.length) {
      modelLog(state.id, state.turn, "校验", "就地修补：" + [...new Set(fixes)].join("、"));
    }
    for (const beat of output.beats) {
      if (isFiller(beat.text)) throw new Error("不要用占位句。写出这个动作看见了什么，以及在场的人怎么接。");
      if (alreadySaid(state, beat.text)) throw new Error("这句已经说过，接下去写，不要重复：" + beat.text.slice(0, 24));
    }
    if (index > 0 && output.playerFit !== "story") throw new Error("代言必须是 story");
    if (index === 0) {
      const single = output.playerFit !== "story" || willInterrupt(cursor, output);
      // 中断只播第一拍。模型多写的后几拍不会出现，不必为此再等一轮。事件截止仍按拍，不因这一拍被截短而提前。
      if (single) records.length = 1;
      else if (state.stepBeats) {
        if (records.length !== state.stepBeats) throw new Error(`这一步请连写 ${state.stepBeats} 拍`);
      } else if (records.length < VOICE_MIN || records.length > VOICE_MAX) {
        throw new Error(`这一步写 ${VOICE_MIN} 到 ${VOICE_MAX} 拍`);
      }
    }
    const preview = structuredClone(cursor);
    preview.turn += 1;
    preview.chapter = chapterOf(preview.turn, state.storyPace);
    for (const key of ROUTE_KEYS) {
      preview.routeAffinity[key] = Math.max(0, Math.min(8, preview.routeAffinity[key] + (output.affinity[key] ?? 0)));
    }
    const flags = filterFlags(preview, output.flagsAdd);
    if (flags.error) throw new Error(flags.error);
    // 先按玩家要去的地方改场景，再记账。到点不把人拽回去。
    const movedFrom = cursor.background;
    reconcileMap(cursor, output, index === 0 ? playerText : spoken, index === 0 ? placeId ?? detectTravel(playerText) : null);
    if (prependTravelBeat(movedFrom, output.background, output, cursor.turn)) {
      modelLog(state.id, state.turn, "校验", "补了一句路程：" + PLACE_BY_ID[movedFrom].name + " → " + PLACE_BY_ID[output.background].name);
    }
    // 谁真的在场、地点栏该写什么，都按这一拍的正文核一遍。
    enforceEntry(cursor, output, index === 0 ? playerText : spoken);
    enforceAway(cursor, output, index === 0 ? playerText : spoken);
    sanitizePlace(cursor, output);
    advanceByDialogue(cursor, output, index === 0 ? playerText : spoken);
    settleDue(cursor, output);
    enforceDue(cursor, output);
    enforceAttraction(cursor, output);
    prepared.push({ output, text: spoken, flags: flags.accepted, origin: index === 0 ? "player" : "voice" });
    const clone = structuredClone(cursor);
    const result = commit(clone, output, spoken, flags.accepted, index === 0 ? "player" : "voice");
    cursor = clone;
    if (actStopped(result, clone) || clone.lastChoices.some(choice => choice.id.startsWith("split:"))) break;
  }
  return prepared;
}

function fallbackOutput(state: GameState, placeId: BackgroundId | null): DirectorOutput {
  return {
    background: placeId ?? state.background,
    sprites: state.present.filter((id) => id !== "shirou").slice(0, 2),
    present: state.present.slice(),
    beats: [{ speakerId: null, text: FALLBACK_BEATS[0].text }],
    choices: [],
    affinity: {},
    bonds: {},
    flagsAdd: [],
    traitDelta: {},
    emotions: {},
    clamped: false,
    useSeal: false,
    freedomResolved: false,
    playerFit: "story",
    fixedEventAdvance: false,
    attracted: state.present.slice(),
    refusedMainline: false,
    line: null,
  };
}

// 模型连续两次都没交出合格 JSON 时，用本地的旁白推进这一拍。
// 宁可这一拍写得糙，也不能让玩家停在「剧情生成失败」而计时不动。
// 这里不再用固定的「一时间只听见自己的呼吸」：按场面挑一句真的往前挪的旁白，
// 再把输入动机和可点的建议都补上，玩家才不会停在一句空气里。
function fallbackStep(state: GameState, text: string, placeId?: BackgroundId): StepResult {
  const output = fallbackOutput(state, placeId ?? null);
  reconcileMap(state, output, text, placeId ?? detectTravel(text));
  output.beats = [{ speakerId: null, text: advanceLine(advanceKindOf(state), (state.steps ?? 0) + state.turn) }];
  settleDue(state, output);
  output.inputCue = "这句还没有人接住。你打算把话说完，还是先动身？";
  const lines: SpokenLine[] = [{
    inputEcho: true,
    hud: sceneHud(state),
    speakerId: "shirou",
    name: "卫宫士郎",
    text,
    background: state.background,
    sprites: ["shirou"],
    shot: null,
  }];
  const last = commit(state, output, text, [], "player");
  if (!state.lastChoices.length) state.lastChoices = guidedChoices(state);
  lines.push(...state.lastBeats.map((beat) => ({ ...beat, shot: null, hud: sceneHud(state) })));
  return { ...last, lines };
}

const INTERRUPT_ENDS = new Set(["outcast", "asylum", "left_behind"]);

export function resolveCycle(
  state: GameState,
  records: Record<string, unknown>[],
  text: string,
  placeId?: BackgroundId,
  shot: DirectorShot | null = null,
): StepResult {
  const prepared = prepareCycle(state, records, text, placeId);
  const imageTurn = state.turn;
  const lines: SpokenLine[] = [];
  let last: ActResult = QUIET;
  let justUnlockedFreedom = false;
  let placed = false;
  let stepShot: StepShot | null = null;
  // 点到这一步没写出来的拍，就收到最后一拍。中途停掉之后的拍不再补。
  const shotFrom = shot ? Math.min(prepared.length, Math.max(1, shot.at)) - 1 : 0;
  const shotTo = shot ? Math.min(prepared.length, shotFrom + Math.max(1, shot.hold)) : 0;
  for (let index = 0; index < prepared.length; index += 1) {
    const item = prepared[index];
    const turn = state.turn + 1;
    if (index === 0 && item.output.playerFit === "story") rememberPromise(state, text);
    if (item.text) lines.push({
      inputEcho: index === 0,
      hud: sceneHud(state),
      speakerId: "shirou",
      name: index === 0 ? "卫宫士郎" : "士郎",
      text: item.text,
      background: state.background,
      sprites: ["shirou"],
      portraits: { ...portraitAt(state, turn) },
      shot: null,
    });
    last = commit(state, item.output, item.text, item.flags, item.origin);
    justUnlockedFreedom ||= last.justUnlockedFreedom;
    const spoken = state.lastBeats.map((beat, beatIndex) => ({
      speakerId: beat.speakerId,
      name: beat.name,
      text: beat.text,
      background: beat.background,
      sprites: beat.sprites,
      portraits: beat.portraits,
      shot: null as StepShot | null,
      hud: beatIndex === 0 ? sceneHud(state) : undefined,
    }));
    // 一步一张，挂在导演指定的那几拍上。一拍里的每句都带着，点到下一拍才收。
    // 中断把正文换成了结局卡，画面对不上，这张不挂。
    if (shot && index >= shotFrom && index < shotTo && !INTERRUPT_ENDS.has(last.endingId ?? "")) {
      if (!placed) {
        placed = true;
        stepShot = {
          caption: shot.caption,
          image: imagePath(state.id, imageTurn),
          scene: shot.scene,
          characters: shot.characters,
          atmosphere: shot.atmosphere,
        };
        (state.gallery ??= []).push({
          ...stepShot,
          origin: state.id,
          turn,
          prompt: shot.scene + "。人物：" + shot.characters + "。氛围：" + shot.atmosphere + "。",
          refs: collectRefs(shot.cast, shot.place),
        });
      }
      const voice = lines[lines.length - 1];
      if (item.text && !voice.inputEcho) voice.shot = stepShot;
      for (const line of spoken) line.shot = stepShot;
    }
    lines.push(...spoken);
    if (actStopped(last, state)) break;
  }
  rememberAsk(state, prepared.at(-1)?.output, text);
  return { ...last, justUnlockedFreedom, shot: stepShot, lines };
}

function planningContext(state: GameState) {
  return {
    chapter: state.chapter, phase: state.phase, day: dayBrief(state.turn, state.canonRoute, state.storyPace), scene: state.background, present: state.present,
    knowledge: castKnowledge(state, state.present), cast: planCast(state), event: currentFixedEvent(state), turn: state.turn, flags: state.flags,
    settled: state.settledAsks ?? [],
    missed: state.missedFixed ?? [],
    worldNotes: state.worldNotes ?? [],
    recent: state.log.slice(-12), appearance: state.present.map(id => [id, APPEARANCE[id]]), characters: state.characters, currentPlan: state.storyPlan, currentPortraits: portraitAt(state, state.turn),
  };
}

// 规划只做「句数」和「长度」两道粗校验，超了截断而不是判非法。
// 原来还禁止一句里出现句号后跟字，等于把「他说：别动。」这种正常计划句判死，
// 一判就是整轮失败（暂停已经显示了，玩家还得重按一次）。
export function normalizePlan(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error("计划必须是数组");
  const items = value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => (item.length > 120 ? item.slice(0, 120) + "…" : item));
  if (!items.length) throw new Error("计划是空的");
  return items.slice(0, PLAN_LIMIT);
}

// 这一步按基准六拍会不会撞上截止。撞上才重排，好让导演知道事件要在原处发生。
// 不用最长十二拍去提前看，否则靠近的每一步都会重排，把刚离场的人又写回来。
function eventDueThisCycle(state: GameState): boolean {
  if (state.phase !== "playing") return false;
  const event = currentFixedEvent(state);
  if (!event) return false;
  const span = state.stepBeats ?? VOICE_CYCLE;
  for (let ahead = 1; ahead <= span; ahead += 1) {
    if (clockPhase(event, state.turn + ahead) === "due") return true;
  }
  return false;
}

// 这一份计划覆盖 planSpan 拍，从 planTurn 起算。拍数走完，它就不是下一步的剧本。
function planSpent(state: GameState): boolean {
  const span = state.planSpan ?? VOICE_MIN;
  return state.turn - (state.planTurn ?? 0) >= span;
}

// 改线命令和即将到点的固定事件都触发重新规划。
// 开场计划是玩家开口之前写的，不算「刚排过」，第一句对不上就可以改。
export function shouldReplan(state: GameState, judgeWants: boolean): boolean {
  if (state.phase === "ending" || state.phase === "outcast" || state.freedomResolved) return false;
  if (eventDueThisCycle(state)) return true;
  return judgeWants;
}

// 整句对白已经在正文里出现过。短句不拦，避免「走吧」这类接话被误判。
// 本地补写的旁白（推进、停顿、路程）不参与查重：池子只有几条，轮换到重复是正常的。
function alreadySaid(state: GameState, text: string): boolean {
  const line = text.trim();
  if (line.length < 12) return false;
  if (ADVANCE_LINES.some((item) => item.text === line)) return false;
  if (TRAVEL_LINES.some((item) => line.startsWith(item.replace("{from}", "").slice(0, 6)))) return false;
  return state.log.some((item) => item.origin !== "pause" && item.text.trim() === line);
}

// 没给出拍数时按六拍基准。给出的数收进 3 到 12。
function readBeatCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return VOICE_CYCLE;
  return Math.min(VOICE_MAX, Math.max(VOICE_MIN, Math.trunc(value)));
}

function clipField(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const text = value.trim();
  return text.length > max ? text.slice(0, max) : text;
}

// 出图字段写坏了就当这一步不出，不能因此把整份规划判死。
function readPositive(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(VOICE_MAX, Math.max(1, Math.trunc(value)));
}

function readShot(value: unknown, place: BackgroundId): DirectorShot | null {
  if (value == null || value === false) return null;
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  const scene = clipField(item.scene, 80);
  const characters = clipField(item.characters, 80);
  const atmosphere = clipField(item.atmosphere, 40);
  if (scene.length < 4 || characters.length < 2 || atmosphere.length < 2) return null;
  const cast: SpriteId[] = [];
  if (Array.isArray(item.cast)) {
    for (const id of item.cast) {
      if (isSpriteId(id) && !cast.includes(id) && cast.length < 2) cast.push(id);
    }
  }
  return {
    scene,
    characters,
    atmosphere,
    caption: clipField(item.caption, 16) || atmosphere.slice(0, 12),
    cast,
    place: isBackgroundId(item.place) ? item.place : place,
    at: readPositive(item.at, 1),
    hold: readPositive(item.hold, 1),
  };
}

function fillCast(shot: DirectorShot | null, present: SpriteId[]): DirectorShot | null {
  if (!shot || shot.cast.length) return shot;
  const others = present.filter((id) => id !== "shirou").slice(0, 2);
  shot.cast = others.length ? others : ["shirou"];
  return shot;
}

// 一章大约一张。把本章已经出过的张数告诉导演，拿不准就不出。
function shotPace(state: GameState): string {
  const length = chapterBeats(state.storyPace);
  const chapter = state.chapter || chapterOf(state.turn, state.storyPace);
  const start = (chapter - 1) * length;
  const drawn = (state.gallery ?? []).filter((item) => item.turn >= start && item.turn < start + length).length;
  const last = state.gallery?.at(-1);
  const lastNote = last ? `上一张是「${last.caption}」。不要再画同一画面。` : "还没有出过图。";
  const lean = drawn >= 1
    ? "这一章已经出过一张，这一步把 image 写成 null。"
    : "这一章还没有图。只有这一步是本章唯一值得留下的场面才出，拿不准就不出。";
  return `第${chapter}章，本章已出 ${drawn} 张，一章大约只出一张。${lean}${lastNote}`;
}

const SHOT_RULE = `同时决定这一步要不要出一张插图。一章大约只出一张，标准从紧，拿不准就不出。
只有这一步出现了本章还没画过的一个决定性场面才出：某人第一次进场、第一次踏进一个新的地方、或固定事件当场见了分晓。
走路、吃饭、包扎、闲谈、递东西、安静地坐着、同一间屋子里再待一会儿、关系只往前挪了半步，都把 image 写成 null。
这一章已经出过一张，写成 null。这一步会因为界外、胡话、拒主线而中断，也写成 null。
出图时 image 是对象。scene、characters、atmosphere、caption 用中文，不要写角色真名和作品名，用少年、骑士少女、黑发少女、后辈少女、银发女孩、金甲青年、黑衣男人、持枪的男人、戴眼罩的女人、森林里的巨人这种指代。
scene 是地点和画面上正在发生的动作，40字内。characters 是这些人的动作、表情和姿态，40字内。atmosphere 是光线、天气和情绪，20字内。caption 是给玩家看的短标题，12字内。
cast 是入画的角色 id，最多两个；shirou 只有独自一人时才写入。place 取 warehouse、night_town、shirou_house、school_gate、church、forest、cavern、school_hall、riverside、shopping_street、matou_house、sewer。
at 是从这一步的第几拍出现，从 1 计，不超过这一步的拍数。hold 是连续留在画面上的拍数，至少 1。图要落在这一幕真正发生的那一拍，不要一律放在第一拍。这一幕还在就留着，换了场面就停，at + hold - 1 不要超过这一步的拍数。
用户消息里的 shots 用来对准「一章一张」：本章已经出过就不要再出。`;

// 规划失败不抛错：沿用旧计划继续写，只有在一条计划都没有时才让整轮失败。
type Draft = Awaited<ReturnType<typeof planStory>>;
const forecasts = new Map<string, {step:number; turn:number; preview?:string[]; drafts:Promise<Draft>[]}>();

async function planStory(
  config: AppConfig,
  state: GameState,
  input: string,
  destination?: BackgroundId,
): Promise<{plan: string[]; frames: PortraitFrame[]; beats: number; image: DirectorShot | null} | null> {
  try {
    const planModel = stageModel(config, "plan");
    const place = destination ?? state.background;
    const raw = await modelCall(state.id, state.turn, planModel, "规划后续走向", () => completeFor(config, planModel,
      `你是冬木圣杯战争导演。根据场景、固定事件与人物动机，规划剧情大致走向和人物状态、行动逻辑；有玩家输入时据此改写已有计划。交给对白编剧的是场面提纲。每项用第三人称简记谁想达成什么、遇到什么阻力、采取什么行动，以及由此改变的局面。只写这场需要的变化；人物措辞、动作细节和叙述句由编剧定稿。命中的参考是场面提要，用它核对事件因果、人物动机和信息揭示顺序。玩家改变决定时按新决定推演后果，角色只按本局已经获知的事实行动。canonRoute 为 off 时完全依本局发展。
只输出 JSON {"beats":6,"plan":["一句走向或行动逻辑"],"frames":[{"saber":"serious"}],"image":{"scene":"仓库里灯火摇了一下","characters":"骑士少女按着剑，看着面前的少年","atmosphere":"灯暖，夜色冷","caption":"灯下的剑","cast":["saber"],"place":"warehouse","at":2,"hold":2}}。不出图时 image 为 null。
用户消息里的 day 是这一日的场面顺序。把这一步放进当日还没发生的一场，不要把后日的战斗或结局提前写进来。
beats 是这一步的拍数，取 ${VOICE_MIN} 到 ${VOICE_MAX} 的整数，六拍是基准。先数这一步必须看见的经过：换地点、追击、进门、交手、把东西放下，各占一拍，然后再加最后一拍。最后一拍才把玩家推到不输入就过不去的处境。问话不能占第一拍，也不能因为一句问话就把 beats 收成 1。玩家已经答过的问题写在 settled 里，这一步换一件事，不要换个说法再问。同一意图不要重复。
frames 的长度等于 beats，一拍一个映射，当前在场的每个人都要有表情，这一拍才进场的人从这一拍写上。表情取 happy、angry、resigned、smile、serious、neutral；只有 saber、rin、sakura 可用 shy。用角色 id 作键，后面的拍只写变化。表情随具体动作变：戒备时 serious，允许包扎时 neutral，羞涩要有当拍台词或动作依据。plan 共 1 至 ${PLAN_LIMIT} 句，每项一句，用间接叙述表达言语目的，例如“她接受包扎，但要求士郎给她留出看守入口的位置”。不要拟写角色引语。
计划只写「台上会发生什么」，不许写未揭示的真相（从者真名、樱身上的东西、弓兵是谁），那些由服务器的知识门控按旗标放行。
玩家原话要去的地方，这一步就到，不要写人堵门把行程取消。刚刚离场的人不要马上再进场，除非玩家呼叫，或玩家已经站在仍未完成的固定事件现场。
固定事件不把主角拽去现场。玩家不在事件地点时，到点的事在原处发生，事实在 worldNotes 里。不要重演那场。另选一个刚才没被拒绝的角色，换一种做法把玩家接向下一个事件；做法由你决定，要顺着他现在的地点。可以是一封信、一次路过、一句改口，不要再派同一个人堵同一条路。
${SHOT_RULE}`,
      JSON.stringify({ ...planningContext(state), input, destination, shots: shotPace(state) }), "plan"));
    const data = JSON.parse(extractJson(raw));
    const beats = readBeatCount(data.beats);
    return {
      plan: normalizePlan(data.plan),
      frames: normalizeFrames(data.frames, portraitAt(state, state.turn), beats),
      beats,
      image: fillCast(readShot(data.image, place), state.present),
    };
  } catch (err) {
    console.error("导演规划失败，沿用旧计划", err instanceof Error ? err.message : err);
    return null;
  }
}

// 这一步不改线时，导演仍要单独决定出不出图。和写对白并行，不挡第一句。
async function decideShot(
  config: AppConfig,
  state: GameState,
  input: string,
  destination?: BackgroundId,
): Promise<DirectorShot | null> {
  const planModel = stageModel(config, "plan");
  const place = destination ?? state.background;
  const beats = state.stepBeats ?? VOICE_CYCLE;
  const system = `你是冬木圣杯战争的导演。只决定这一步要不要出一张插图，不写对白。这一步大约 ${beats} 拍。\n${SHOT_RULE}\n只输出 JSON {"image":null} 或 {"image":{"scene":"","characters":"","atmosphere":"","caption":"","cast":[],"place":"warehouse","at":1,"hold":1}}。`;
  const user = JSON.stringify({ ...planningContext(state), input, destination, beats, shots: shotPace(state) });
  const started = performance.now();
  try {
    const raw = await modelCall(state.id, state.turn, planModel, "判断这一步出不出图", () => completeFor(config, planModel, system, user, "plan"));
    const data = JSON.parse(extractJson(raw)) as { image?: unknown };
    const shot = fillCast(readShot(data.image, place), state.present);
    modelLog(state.id, state.turn, planModel, shot ? `这一步出图：${shot.caption}｜第${shot.at}拍起，持续${shot.hold}拍｜${shot.scene}` : "这一步不出图");
    trace(state.id, {
      at: new Date().toISOString(), turn: state.turn, attempt: 0,
      elapsedMs: Math.round(performance.now() - started),
      mode: "deep", stage: "plan", model: planModel,
      prompt: `${system}\n\n${user}`, raw, error: null,
    });
    return shot;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("出图判断失败，这一步不出图", message);
    trace(state.id, {
      at: new Date().toISOString(), turn: state.turn, attempt: 0,
      elapsedMs: Math.round(performance.now() - started),
      mode: "deep", stage: "plan", model: planModel,
      prompt: `${system}\n\n${user}`, raw: null, error: message,
    });
    return null;
  }
}

// 线路未定只给到分岔前后。线路定了才放进该线后面的日次，避免每回合把终盘送进筛选。
function canonPool(route: string | undefined) {
  if (route === "off") return [];
  if (route === "Fate" || route === "UBW" || route === "HF") {
    return canonScenes.filter((scene) => scene.route === "shared" || scene.route === route);
  }
  return canonScenes.filter((scene) => scene.route === "shared" || scene.day <= 4);
}

const JUDGE_SYSTEM = `从士郎眼前写一句可见的短动作或环境停顿。提到士郎时用第二人称「你」，不代角色说话。
对照「现有计划的下一步」和最近正文，判断这句还能不能顺着写。replan 为 true：
1. 这句和计划下一步不是同一件事：换了说话对象、换了地点、拒绝了计划里的动作，或问的是计划没在讲的事；
2. 计划接下来的那几步，最近正文里已经发生过了；
3. 这一轮会撞上固定事件截止点，旧计划没给那件事留位置。
这句只是把计划的下一步说完，或在同一件事上再问一句，replan 为 false。
比较 Fate、UBW、HF 和共通段(shared)，明确脱离全部填 off。候选是原作日次上的场面，不是本局的章节和地点。按玩家实际行动、事件进度和在场人物选择可用于对齐眼前剧情的场面编号。仅有地点或人名相同不足以命中；没有相符场面或线路为 off 时 references 返回空数组。返回 JSON {"pause":"一句暂停描写","replan":false,"canonRoute":"shared","references":[]}。`;

export async function step(
  config: AppConfig,
  state: GameState,
  playerText: string,
  choiceId?: string,
  placeId?: BackgroundId,
  onPause?: (text: string) => void,
): Promise<StepResult> {
  // 配额按一次玩家输入算。这一步里会有暂停判断、导演规划或单独的出图判断、对白，
  // 新人物或新概念再加一次提示。不按调用次数扣，否则和玩家看到的剩余次数对不上。
  return withQuota(config, () => stepInner(config, state, playerText, choiceId, placeId, onPause));
}

async function stepInner(
  config: AppConfig,
  state: GameState,
  playerText: string,
  choiceId?: string,
  placeId?: BackgroundId,
  onPause?: (text: string) => void,
): Promise<StepResult> {
  if (state.phase === "ending" || state.phase === "outcast" || state.freedomResolved) throw new EndedError();
  releaseGone(state);

  // 玩家提交次数。建议轮换看 steps，不要拿 turn 取模：这一步会给 turn 连加好几拍。
  state.steps = (state.steps ?? 0) + 1;

  let text = playerText.trim();
  const interlude = availableScenes(state).find(s => choiceId === "scene:" + s.id);
  const localId = choiceId ?? (!placeId && text ? openingIntent(text) : undefined);
  const selected = state.lastChoices.find(c => c.id === localId || (!placeId && !choiceId && c.text === text));
  const scripted = selected && scriptedChoice(selected.id);
  if (interlude || scripted) {
    state.stepBeats = undefined;
    const output = fallbackOutput(state, null);
    const choice = interlude?.choice ?? (choiceId ? selected!.text : text);
    const companion = interlude?.companion ?? "saber";
    output.beats = interlude ? sceneBeats(interlude) : [...scripted!.beats];
    output.inputCue = interlude?.cue ?? scripted?.cue;
    output.sprites = [companion];
    if (interlude) output.bonds = { [companion]: 1 };
    if (scripted?.route) output.affinity = { [scripted.route]: 1 };
    const sceneId = interlude?.id ?? selected!.id;
    const hud = sceneHud(state);
    const origin = state.background;
    if (sceneId === "split:search") {
      output.background = "shirou_house";
      const sakuraWaiting = state.where.sakura === "shirou_house" && !state.present.includes("sakura");
      output.present = SPRITE_IDS.filter(id => id === "shirou" || id === "saber" || state.where[id] === output.background ||
        (id === "sakura" && state.present.includes(id)));
      if (sakuraWaiting) {
        output.beats.push(
          { speakerId: null, text: "玄关亮着灯。樱坐在门槛上，听见你的脚步才把手里的电话搁下。" },
          { speakerId: "sakura", text: "前辈，我回来了。停电以后电话一直打不通……你是出来找我的？" },
        );
        output.sprites = ["saber", "sakura"];
      }
    }
    const result = commit(state, output, choice, []);
    (state.interludes ??= []).push(sceneId);
    if (sceneId === "split:apart") {
      state.where.saber = "shirou_house";
      state.present = state.present.filter(id => id !== "saber");
      state.lastChoices = guidedChoices(state);
    }
    const lines: SpokenLine[] = [
      { inputEcho:true, hud, speakerId:"shirou", name:"卫宫士郎", text:choice,
        background:origin, sprites:["shirou"], shot:null },
      ...state.lastBeats.map(beat => ({ ...beat, hud:sceneHud(state), shot:null })),
    ];
    return { ...result, lines };
  }
  if (choiceId) {
    const found = state.lastChoices.find((choice) => choice.id === choiceId);
    if (!found) throw new BadRequestError("这个选项已经不存在");
    text = found.text;
  }
  if (!text) throw new BadRequestError("请输入行动");
  if (text.length > 200) throw new BadRequestError("一句话不超过200字");

  const interpreted = AGENTS.shirou.interpret(text);
  const intents = planCast(state);
  const mode = thinkMode(state);
  const system = systemPrompt(state, mode === "deep");
  state.storyPlan ??= [...OPENING_PLAN];

  const trip = resolveDestination(text, placeId);
  const candidates = canonPool(state.canonRoute);
  const judgeUser = JSON.stringify({ ...planningContext(state), input: text, destination: trip, upcoming:forecasts.get(state.id)?.preview, priorRoute:state.canonRoute, candidates:candidates.map(({id,route,day,scene,summary}) => ({id,route,day,scene,summary})) });
  const judgeStarted = performance.now();
  const judgeModel = stageModel(config, "judge");
  const decision = await modelCall(state.id, state.turn, judgeModel, "写暂停文本并判断是否改线", () => completeFor(config, judgeModel, JUDGE_SYSTEM, judgeUser, "text"));
  trace(state.id, {
    at: new Date().toISOString(), turn: state.turn, attempt: 0,
    elapsedMs: Math.round(performance.now() - judgeStarted),
    mode: "fast", stage: "judge", model: judgeModel,
    prompt: `${JUDGE_SYSTEM}\n\n${judgeUser}`, raw: decision, error: null,
  });
  let replan: boolean;
  let reference = "";
  let pause: string;
  try {
    const data = JSON.parse(extractJson(decision));
    if (typeof data.pause !== "string" || !data.pause.trim() || typeof data.replan !== "boolean") throw new Error();
    pause = data.pause.trim();
    const route = ["Fate","UBW","HF","shared","off"].includes(data.canonRoute) ? data.canonRoute : state.canonRoute ?? "shared";
    replan = data.replan || Boolean(state.canonRoute && state.canonRoute !== route);
    state.canonRoute = route;
    if (route !== "off") reference = candidates.filter(s => (s.route === route || s.route === "shared") && Array.isArray(data.references) && data.references.includes(s.id)).slice(0,2).map(s => s.text).join("\n").slice(0,4000);
  } catch {
    throw new LlmError("未收到有效的场景判断，请重试。");
  }
  if (!canVoice(state, "shirou", pause)) pause = "你停了一下，等对方开口。";
  modelLog(state.id, state.turn, judgeModel, `暂停：${pause}；建议改线：${replan ? "是" : "否"}`);
  onPause?.(pause);
  // 暂停文本要进历史：后面五拍要承接它，下一轮也不该当它没发生过。
  recordPause(state, pause);
  const batch = forecasts.get(state.id);
  if (batch && (batch.step !== state.steps || batch.turn !== state.turn || replan || eventDueThisCycle(state))) forecasts.delete(state.id);
  const queued = forecasts.get(state.id);
  const replanNow = shouldReplan(state, replan);
  if (replanNow) {
    modelLog(state.id, state.turn, "调度", eventDueThisCycle(state) ? "事件将到点，交给导演" : "交给导演改线");
  } else if (replan) {
    modelLog(state.id, state.turn, "调度", "规划冷却中，沿用原计划");
  } else if (planSpent(state)) {
    modelLog(state.id, state.turn, "调度", "原计划已演完，接着往下写");
  } else {
    modelLog(state.id, state.turn, "调度", "沿用原计划，直接写对白");
  }
  let shotPromise: Promise<DirectorShot | null> = Promise.resolve(null);
  const quietShot = imagesSuppressed();
  // 文件名用这一步开始时的拍数，导演一定稿就能画，不用等对白写完。
  const imageTurn = state.turn;
  const armShot = (promise: Promise<DirectorShot | null>) => promise.then((shot) => {
    if (shot) {
      void startImage(config, {
        caption: shot.caption,
        image: imagePath(state.id, imageTurn),
        scene: shot.scene,
        characters: shot.characters,
        atmosphere: shot.atmosphere,
        origin: state.id,
        turn: imageTurn,
        prompt: shot.scene + "。人物：" + shot.characters + "。氛围：" + shot.atmosphere + "。",
        refs: collectRefs(shot.cast, shot.place),
      });
    }
    return shot;
  });
  if (replanNow || queued) {
    const planStarted = performance.now();
    const planModel = stageModel(config, "plan");
    const context = JSON.stringify({input:text,canonRoute:state.canonRoute,reference});
    const next = (queued && await queued.drafts.shift()) || await planStory(config,state,context,trip ?? undefined);
    if (queued && next && queued.drafts.length) {
      queued.preview = undefined;
      void queued.drafts[0].then(draft => { queued.preview = draft?.plan; });
      queued.step++;
      queued.turn += next.beats;
    } else forecasts.delete(state.id);
    if (next && !queued) {
      const snapshot = structuredClone(state);
      const future = {preview:undefined as string[] | undefined, step:state.steps + 1, turn:state.turn + next.beats, drafts:[] as Promise<Draft>[]};
      forecasts.set(state.id,future);
      const follow = async (prior:Draft) => {
        if (!prior || forecasts.get(state.id) !== future) return null;
        snapshot.turn += prior.beats;
        snapshot.storyPlan = prior.plan;
        return planStory(config,snapshot,JSON.stringify({instruction:"承接上一份剧本写下一步，玩家未来回应未知",prior:prior.plan,canonRoute:snapshot.canonRoute,reference}),trip ?? undefined);
      };
      const second = follow(next).then(draft => { future.preview = draft?.plan; return draft; });
      future.drafts.push(second, second.then(follow));
    }
    trace(state.id, {
      at: new Date().toISOString(), turn: state.turn, attempt: 0,
      elapsedMs: Math.round(performance.now() - planStarted),
      mode: "deep", stage: "plan", model: planModel,
      prompt: "（规划输入见 planningContext，省略）", raw: next ? JSON.stringify(next) : null,
      error: next ? null : "规划失败，沿用旧计划",
    });
    if (next) {
      modelLog(state.id, state.turn, planModel, `这一步 ${next.beats} 拍。` + next.plan.map((line, i) => `${i + 1}. ${line}`).join(" "));
      modelLog(state.id, state.turn, planModel, "立绘分镜：" + JSON.stringify(next.frames));
      modelLog(state.id, state.turn, planModel, next.image ? `这一步出图：${next.image.caption}｜第${next.image.at}拍起，持续${next.image.hold}拍｜${next.image.scene}` : "这一步不出图");
      state.storyPlan = next.plan;
      state.portraitPlan = next.frames;
      state.planTurn = state.turn;
      state.planSpan = next.beats;
      state.stepBeats = next.beats;
      shotPromise = quietShot ? Promise.resolve(null) : armShot(Promise.resolve(next.image));
    } else if (replan || !state.storyPlan.length) {
      // 只有一条计划都没有时才让整轮失败：有旧计划就照着旧计划写。
      throw new LlmError("导演没有给出可用规划，请重试这一句。");
    } else {
      shotPromise = quietShot ? Promise.resolve(null) : armShot(decideShot(config, state, text, trip ?? undefined));
    }
  } else {
    shotPromise = quietShot ? Promise.resolve(null) : armShot(decideShot(config, state, text, trip ?? undefined));
  }
  const span = state.stepBeats ?? VOICE_MAX;
  // 演完的计划再交给编剧，就会把同一场戏和对白重排一遍。
  const directing = planSpent(state)
    ? "上一份导演规划已经演完。接最近正文往下写，已经发生的情节和对白不要再来一遍。表情接上一拍。"
    : "当前导演规划：" + JSON.stringify(state.storyPlan) + "\n这一步的导演表情分镜：" + JSON.stringify(Array.from({ length: span }, (_, i) => portraitAt(state, state.turn + i + 1)));
  const packet = userPrompt(state, text, interpreted.action, interpreted.friction, intents, mode === "deep", trip ?? undefined)
    + "\n把当前导演规划当作表演意图。即使旧稿含引号或简略对白，也只取其中的意图，按本局人物关系和上一句的语气重新写成对白。需要准确说出的名字、职阶及既成事实保持准确。"
    + (reference ? "\n剧情对齐参考（场面提要）：只取与本局相符的事件因果、人物动机和揭示顺序。用角色自己的话回应；提要中的幕后事实和后续结果不能提前写进对白、旁白或选项。玩家已拒绝的行动按拒绝后的局面续写。\n" + reference : "")
    + "\n" + directing + "\n承接刚显示的停顿：" + pause;

  let extra = "";
  let lastError = "";
  const everyday = mode === "fast" && !replanNow && !wantsSeal(text) && !isExplicitRejection(text);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const model = stageModel(config, everyday && attempt === 0 ? "talk" : "scene");
    const writerGuide = model === config.claudeModelDeep ? "\n落实玩家这句里谁做什么、谁留下。角色可以不同意，不替士郎改口。士郎只承接已说出口的决定，不替他许诺、改问另一件事或接受条件。Saber 的职阶可以当面回答；对方尚待揭示的真名，保留到游戏指定的揭示拍；正文和选项都不得抢答。每拍推进一件新事，末尾三个选项要能改变下一步，别让玩家重复已经回答的问题。" : "";
    const voiceGuide = usesDeepseek(config, model) ? "\n只写角色此刻能说出口的事。规划中注明未说出口、仅作伏笔的内容，只用可见动作暗示。设定未交代的来历不要自行补写。" : "";
    const user = packet + writerGuide + voiceGuide + extra;
    const started = performance.now();
    let raw: string | null = null;
    try {
      raw = await modelCall(state.id, state.turn, model, `写对白，第${attempt + 1}次尝试`, () =>
        completeFor(config, model, system, user, "text"));
      const records = readActs(raw);
      const priorTexts = state.log.map((line) => line.text);
      const seen = peopleSeen(state);
      const shot = await shotPromise;
      const result = resolveCycle(state, records, text, placeId, shot);
      await attachStepHints(config, state, result.lines, priorTexts, seen);
      state.stepBeats = undefined;
      modelLog(state.id, state.turn, model, `对白已结算，${result.lines.filter(line => line.speakerId === "shirou" && !line.inputEcho).length}句士郎发言；收尾：${result.lines.at(-1)?.text ?? ""}`);
      trace(state.id, {
        at: new Date().toISOString(),
        turn: state.turn,
        attempt,
        elapsedMs: Math.round(performance.now() - started),
        mode,
        stage: "write",
        model,
        prompt: `${system}\n\n${user}`,
        raw,
        error: null,
      });
      return result;
    } catch (err) {
      const deepseek = usesDeepseek(config, model);
      if (err instanceof QuotaError || (raw === null && !(deepseek && err instanceof LlmError))) throw err;
      lastError = err instanceof Error ? err.message : "输出不合格";
      modelLog(state.id, state.turn, model, "对白未完成：" + lastError);
      trace(state.id, {
        at: new Date().toISOString(),
        turn: state.turn,
        attempt,
        elapsedMs: Math.round(performance.now() - started),
        mode,
        stage: "write",
        model,
        prompt: `${system}\n\n${user}`,
        raw,
        error: lastError,
      });
      if (raw !== null) extra = `\n上次输出不合格：${lastError}。请只输出合格 JSON。`;
    }
  }
  modelLog(state.id, state.turn, config.claudeModel, "两次校验未通过，使用本地旁白：" + lastError);
  return fallbackStep(state, text, placeId);
}
