import { CAST_BY_ID } from "../data/fate/characters.js";
import { SPRITE_IDS, type GameState, type SpriteId } from "./types.js";

// 名字是有方向的：学园里听过远坂的名字，不等于与她相熟。
const initialNames: Record<SpriteId, SpriteId[]> = {
  shirou: ["sakura", "rin"], sakura: ["shirou", "rin"], rin: ["sakura", "archer", "kotomine"],
  archer: ["rin", "shirou"], saber: [], illya: ["shirou", "berserker"],
  kotomine: ["rin", "gilgamesh"], gilgamesh: ["kotomine", "saber"],
  lancer: [], rider: [], berserker: ["illya"],
};

const familiarPairs: [SpriteId, SpriteId][] = [
  ["shirou","sakura"], ["rin","sakura"], ["rin","archer"], ["rin","kotomine"], ["kotomine","gilgamesh"],
  ["illya","berserker"],
];

export function openingContacts(id: SpriteId) {
  const met = familiarPairs.filter(pair => pair.includes(id)).flat().filter(other => other !== id);
  if (id === "shirou") met.push("saber");
  if (id === "saber") met.push("shirou");
  return { met, names: [id, ...initialNames[id]] };
}

const aliases: Record<SpriteId, RegExp> = {
  shirou: /(?:卫宫)?士郎|卫宫同学/, saber: /\bSaber\b|萨[贝菲]尔/i,
  rin: /远坂(?:凛)?|凛(?!冽|然|凛)/, archer: /\bArcher\b/i,
  sakura: /间桐樱|樱(?!花|桃|树|色)/, illya: /伊莉雅(?:斯菲尔)?|伊莉亚/,
  gilgamesh: /吉尔伽美什|英雄王/, kotomine: /言峰(?:绮礼)?|绮礼/,
  lancer: /枪兵|[Ll]ancer/, rider: /骑兵|[Rr]ider/, berserker: /狂战士|[Bb]erserker/,
};

export function knowsName(state: GameState, who: SpriteId, other: SpriteId) {
  return state.memorySlots.characters[who].contacts.names.includes(other);
}

const UNKNOWN_LABEL: Record<SpriteId, string> = {
  shirou: "卫宫士郎",
  saber: "持剑的少女",
  rin: "女学生",
  archer: "弓兵",
  sakura: "后辈",
  illya: "白发女孩",
  gilgamesh: "金发的人",
  kotomine: "神父",
  lancer: "持枪的人",
  rider: "眼罩女人",
  berserker: "巨人",
};

export function publicName(state: GameState, id: SpriteId): string {
  if (id === "shirou" || knowsName(state, "shirou", id)) {
    if (id === "illya") return "伊莉雅";
    if (id === "kotomine") return "言峰绮礼";
    return CAST_BY_ID[id].name;
  }
  return UNKNOWN_LABEL[id];
}

export function allowedNames(state: GameState, who: SpriteId, text: string) {
  if (who === "saber" && !state.fixedDone.includes("summon") &&
    /^(?:我的)?御主[，。！：]/.test(text)) return false;
  return SPRITE_IDS.every(id => knowsName(state, who, id) || !aliases[id].test(text));
}

export function meet(state: GameState, people: SpriteId[]) {
  for (const who of people) {
    const {met} = state.memorySlots.characters[who].contacts;
    for (const id of people) if (id !== who && !met.includes(id)) met.push(id);
  }
}

export function hearName(state: GameState, listeners: SpriteId[], who: SpriteId) {
  for (const id of listeners) {
    const {names} = state.memorySlots.characters[id].contacts;
    if (!names.includes(who)) names.push(who);
  }
}

export function introduction(state: GameState, who: SpriteId, text: string, listeners: SpriteId[]) {
  // 只认本人明确给出的称呼；后面另问一句「你呢？」不撤销前面的介绍。
  const alias = aliases[who];
  const name = who === "saber" ? `(?:${alias.source}|剑士|剑兵)` : `(?:${alias.source})`;
  const prefix = /^(?:我叫|我是|我的名字是|我的职阶是|(?:你(?:们)?(?:可以)?)?(?:叫我|称我为|称呼我为))\s*/u;
  const exact = new RegExp(`^${name}(?:\\s*(?:就行|就好|即可|吧))?$`, alias.flags);
  for (const sentence of text.split(/(?<=[。！？!?])/u)) {
    if (/[?？]|^(?:如果|假如|也许|大概|可能)|(?:他说|她说|据说|转述)[：:「“]/u.test(sentence.trim())) continue;
    const clause = sentence.trim().replace(/^(?:你好|您好|初次见面)[，,]\s*/u, "").replace(/[。！!]+$/u, "");
    if (prefix.test(clause) && exact.test(clause.replace(prefix, "").split(/[，,]/u)[0].trim()) ||
      who === "saber" && /^我以\s*(?:Saber|剑士|剑兵)\s*(?:的|之)?职阶(?:应召|回应召唤|而来)/iu.test(clause)) {
      hearName(state, listeners, who);
      return;
    }
  }
}

export function historicalContacts(state: GameState, id: SpriteId, episodes: {people: SpriteId[]}[], events: string[]) {
  const contacts = openingContacts(id);
  for (const ep of episodes) for (const other of ep.people) {
    if (id !== other && !contacts.met.includes(other)) contacts.met.push(other);
  }
  if (events.includes("summon") || state.fixedDone.includes("summon") && (id === "saber" || id === "shirou")) {
    for (const who of ["shirou", "saber"] as const) if (!contacts.names.includes(who)) contacts.names.push(who);
  }
  return contacts;
}

export function restoreContacts(state: GameState) {
  for (const id of SPRITE_IDS) {
    const slot = state.memorySlots.characters[id];
    slot.contacts ??= historicalContacts(state, id, slot.episodes, slot.witnessedEvents);
  }
}
