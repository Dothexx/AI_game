import type { AppConfig } from "../config.js";
import { CAST_BY_ID } from "../data/fate/characters.js";
import { LlmError } from "../errors.js";
import { knowsName } from "./acquaintances.js";
import { knowledgeBrief, mentionsPollution } from "./knowledge.js";
import { completeFor } from "../llm.js";
import { stageModel } from "./stages.js";
import { modelLog } from "./trace.js";
import type { GameState, SpriteId } from "./types.js";

// 导演在一步写完之后判断：这一步有没有第一次出现的人物或概念。
// 有的话，快模型只按士郎此刻的人物状态写提示，挂到那一拍上。
// 正文此时已经落进 state，提示写失败不能把这一步重跑一遍。

const TRIES = 2;

const CONCEPTS: { id: string; label: string; re: RegExp }[] = [
  { id: "seal", label: "令咒", re: /令咒/ },
  { id: "grail", label: "圣杯", re: /圣杯/ },
  { id: "servant", label: "从者", re: /从者|英灵/ },
  { id: "master", label: "御主", re: /御主/ },
  { id: "church", label: "教会", re: /教会/ },
  { id: "magic", label: "魔术", re: /魔术/ },
  { id: "phantasm", label: "宝具", re: /宝具/ },
];

const SECRET = /阿尔托莉雅|阿尔托利亚|亚瑟王|刻印虫|此世全部之恶|无限剑制|本姓远坂|过继|小圣杯|未来的自己|未来的士郎/;

// 开场就成立的知情。人物状态文件里士郎知道、但 knowledge 槽还没记的部分。
const SHIROU_KNOWN = "开场就知道：十年前切嗣从大火里救出士郎并收养，教过一点魔术；他只会投影和强化，土藏里的粉笔线从没亮过；不知道火怎么烧起来；临终听切嗣说他曾经想成为正义的伙伴，士郎答应替他做到。见过间桐樱，弓道部的王牌，常来家里做饭，不舒服自己忍着。听过远坂凛这个名字，优等生，远坂家的女儿，几乎没说过话。不认识其他人的来历。";

const STATIC_PEOPLE = new Set<SpriteId>(["sakura", "rin"]);

const NAME_TO_ID: [string, SpriteId][] = [
  ["伊莉雅斯菲尔", "illya"],
  ["吉尔伽美什", "gilgamesh"],
  ["卫宫士郎", "shirou"],
  ["远坂凛", "rin"],
  ["间桐樱", "sakura"],
  ["言峰绮礼", "kotomine"],
  ["狂战士", "berserker"],
  ["枪兵", "lancer"],
  ["骑兵", "rider"],
  ["伊莉雅", "illya"],
  ["Saber", "saber"],
  ["Archer", "archer"],
  ["少女", "saber"],
];

interface HintLine {
  inputEcho?: boolean;
  speakerId: SpriteId | null;
  name: string;
  text: string;
  sprites: readonly SpriteId[];
  hints?: { id: string; label: string; title: string; text: string }[];
}

interface Draft {
  id: string;
  label: string;
  title: string;
  note: string;
  beat: string;
  tries: number;
  line: HintLine | null;
}

const SYSTEM = `你是士郎的手记。玩家刚在这一步看见一个新的人或一个新词，补上士郎此刻已经知道、但这句正文没写完的部分。
只根据给出的「已知」来写。已知里没有的身份、来历、因果关系，不要编。他还不认识的人，就写他还不知道对方是谁。
不要复述「这一拍」的原句。士郎第一人称，两三句，八十字以内。
只返回 JSON {"hints":[{"id":"给定的id","text":"提示正文"}]}。id 与给出的逐条对应，不要增删。`;

function speakerFromName(name: string): SpriteId | null {
  const found = NAME_TO_ID.find(([label]) => label === name);
  return found ? found[1] : null;
}

// 开场日志的 witnesses 是当时的立绘。模型写过的行会把所有在场的人记进去，不能当成「已经出现」。
export function peopleSeen(state: GameState): Set<SpriteId> {
  if (state.seenCast) return new Set(state.seenCast);
  const seen = new Set<SpriteId>(["shirou"]);
  for (const line of state.log) {
    if (line.origin) {
      const id = speakerFromName(line.name);
      if (id) seen.add(id);
    } else {
      for (const id of line.witnesses ?? []) seen.add(id);
    }
  }
  return seen;
}

function issuedIds(state: GameState): Set<string> {
  return new Set([
    ...(state.hintCards ?? []).map((card) => card.id),
    ...(state.hintDue ?? []).map((item) => item.id),
    ...(state.hintSpent ?? []),
  ]);
}

function personNote(state: GameState, id: SpriteId): string {
  const met = state.memorySlots.characters.shirou.contacts.met.includes(id);
  if (met && knowsName(state, "shirou", id)) return "士郎见过这个人。只写已知里有的关系，没有的不要补。";
  if (knowsName(state, "shirou", id)) return "士郎听过这个名字，还没怎么相处。不要写成已经熟悉。";
  return "士郎还不认识这个人。写他还不知道对方是谁，不要起名字，也不要编来历。";
}

function personLabel(state: GameState, id: SpriteId, line: HintLine): string {
  if (line.name.trim()) return line.name.trim();
  if (knowsName(state, "shirou", id)) return CAST_BY_ID[id].name;
  return "这个人";
}

function knownText(state: GameState): string {
  const memory = state.memorySlots.characters.shirou.memory.slice(-3).join(" / ");
  return SHIROU_KNOWN + "\n此后已知：" + knowledgeBrief(state, "shirou") + (memory ? "\n最近记得：" + memory : "");
}

function clamp(text: string): string {
  const clean = text.replace(/\s+/g, "").trim();
  if (clean.length <= 120) return clean;
  const cut = clean.slice(0, 120);
  const mark = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("，"));
  return mark >= 40 ? cut.slice(0, mark + 1) : cut;
}

function findSubjects(state: GameState, lines: HintLine[], priorTexts: string[], seen: Set<SpriteId>): Draft[] {
  const issued = issuedIds(state);
  const prior = priorTexts.join("\n");
  const drafts: Draft[] = [];
  const people = new Set<SpriteId>();
  for (const line of lines) {
    if (line.inputEcho) continue;
    const ids = new Set(line.sprites);
    if (line.speakerId) ids.add(line.speakerId);
    ids.delete("shirou");
    for (const id of ids) {
      if (seen.has(id) || people.has(id) || STATIC_PEOPLE.has(id)) continue;
      const draftId = "dyn:person:" + id;
      if (issued.has(draftId)) continue;
      people.add(id);
      const label = personLabel(state, id, line);
      drafts.push({
        id: draftId, label, title: label, note: personNote(state, id),
        beat: line.text, tries: 0, line,
      });
    }
  }
  for (const concept of CONCEPTS) {
    const draftId = "dyn:concept:" + concept.id;
    if (issued.has(draftId) || concept.re.test(prior)) continue;
    const line = lines.find((item) => concept.re.test(item.text));
    if (!line) continue;
    drafts.push({
      id: draftId, label: concept.label, title: concept.label,
      note: "这个词第一次出现。只写已知里已经有的解释。已知没提，就写士郎还不明白这是什么。",
      beat: line.text, tries: 0, line,
    });
  }
  return drafts;
}

function defer(state: GameState, drafts: Draft[]): void {
  const due = [...(state.hintDue ?? [])];
  for (const draft of drafts) {
    const tries = draft.tries + 1;
    const index = due.findIndex((item) => item.id === draft.id);
    if (tries >= TRIES) {
      if (index >= 0) due.splice(index, 1);
      if (!(state.hintSpent ?? []).includes(draft.id)) (state.hintSpent ??= []).push(draft.id);
      modelLog(state.id, state.turn, "提示", "两次都没写成，不再提示：" + draft.label);
      continue;
    }
    const next = { id: draft.id, label: draft.label, title: draft.title, note: draft.note, beat: draft.beat, tries };
    if (index >= 0) due[index] = next;
    else due.push(next);
  }
  state.hintDue = due;
}

function rememberSeen(state: GameState, lines: HintLine[], seen: Set<SpriteId>, failed: Set<string>): void {
  for (const line of lines) {
    if (line.inputEcho) continue;
    const ids = new Set(line.sprites);
    if (line.speakerId) ids.add(line.speakerId);
    for (const id of ids) {
      if (!failed.has("dyn:person:" + id)) seen.add(id);
    }
  }
  state.seenCast = [...seen];
}

export async function attachStepHints(
  config: AppConfig,
  state: GameState,
  lines: HintLine[],
  priorTexts: string[],
  seen: Set<SpriteId>,
): Promise<void> {
  const fresh = findSubjects(state, lines, priorTexts, seen);
  const due = (state.hintDue ?? []).map((item) => ({ ...item, line: null as HintLine | null }));
  const subjects = [...due, ...fresh];
  if (!subjects.length) {
    rememberSeen(state, lines, seen, new Set());
    return;
  }
  const known = knownText(state);
  const failed = new Set<string>();
  let written: { id: string; text: string }[] = [];
  try {
    const hintModel = stageModel(config, "hint");
    const raw = await completeFor(config, hintModel, SYSTEM, JSON.stringify({
      known,
      subjects: subjects.map((item) => ({ id: item.id, label: item.label, note: item.note, beat: item.beat })),
    }), "text");
    const data = JSON.parse(raw) as { hints?: { id?: unknown; text?: unknown }[] };
    written = (data.hints ?? []).flatMap((item) => {
      if (typeof item.id !== "string" || typeof item.text !== "string") return [];
      const text = clamp(item.text);
      const secret = text.match(SECRET)?.[0];
      if (!text || (secret && !known.includes(secret)) || (mentionsPollution(text) && !known.includes("黑泥"))) return [];
      return [{ id: item.id, text }];
    });
  } catch (err) {
    modelLog(state.id, state.turn, "提示", "快模型没有写成：" + (err instanceof LlmError ? err.message : "输出不合格"));
  }
  const byId = new Map(written.map((item) => [item.id, item.text]));
  const missed: Draft[] = [];
  const cards = [...(state.hintCards ?? [])];
  for (const subject of subjects) {
    const text = byId.get(subject.id);
    if (!text) {
      missed.push(subject);
      failed.add(subject.id);
      continue;
    }
    const card = { id: subject.id, label: subject.label, title: subject.title, text };
    if (!cards.some((item) => item.id === card.id)) cards.push(card);
    if (subject.line) {
      const hints = subject.line.hints ?? [];
      if (!hints.some((item) => item.id === card.id)) subject.line.hints = [...hints, card];
    }
  }
  state.hintCards = cards;
  state.hintDue = (state.hintDue ?? []).filter((item) => !byId.has(item.id));
  defer(state, missed);
  rememberSeen(state, lines, seen, failed);
  const labels = subjects.filter((item) => byId.has(item.id)).map((item) => item.label);
  if (labels.length) modelLog(state.id, state.turn, "提示", "这一步的提示：" + labels.join("、"));
}
