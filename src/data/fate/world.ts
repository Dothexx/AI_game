import { clockPhase, currentFixedEvent, storyEvents } from "./fixed-events.js";
import { VOICE_MAX } from "./discipline.js";
import type { GameState, SpriteId, TraitKey } from "../../engine/types.js";

// 章节按拍（turn）跳，不看这一件有没有写进 fixedDone。短档 48 拍一章，长档 96 拍。
// 文档里的「行动次数」就是拍，不是玩家提交次数（steps）。
// 长档十六日，各日拍数不均，四日之和仍是 96。召唤之夜截止在第 48 拍，整段仍是第 1 章。
// 靠近期是截止前 6 拍，章节号往往还停在上一章。
// 旗标若只看章节号，靠近那几拍的选择会被静默丢掉，所以改看 storyWindow。
export const CHAPTER_NAMES = ["", "召唤之夜", "最初的敌手", "圣杯的代价", "三条裂痕", "圣杯显现"];

// 仪表盘上的七条倾向。前三条对应原作的三个路线（Fate / UBW / HF），
// 后四条是这条路线上绕不开的另外几种拉力：伊莉雅、弓兵、英雄王、圣杯本身。
export const ROUTE_LABELS: { id: keyof GameState["routeAffinity"]; label: string }[] = [
  { id: "saber", label: "剑" },
  { id: "rin", label: "凛" },
  { id: "sakura", label: "樱" },
  { id: "illya", label: "伊莉雅" },
  { id: "archer", label: "弓" },
  { id: "gil", label: "金" },
  { id: "grail", label: "圣杯" },
];

export interface FlagDef {
  desc: string;
  gate?: (state: GameState) => boolean;
}

// 章节按拍跳。靠近期往往还停在上一章，旗标若只看章节号就会被丢掉。
// 当前事件已经进入靠近或到点，或者这一步最长十二拍里会撞上，旗标就该能记下。
export function storyWindow(state: GameState, eventId: string, chapter: number): boolean {
  if (state.chapter >= chapter || state.fixedDone.includes(eventId)) return true;
  const event = storyEvents(state.storyPace).find((item) => item.id === eventId);
  if (!event || currentFixedEvent(state)?.id !== eventId) return false;
  const span = state.stepBeats ?? VOICE_MAX;
  for (let ahead = 0; ahead <= span; ahead += 1) {
    if (clockPhase(event, state.turn + ahead) !== "free") return true;
  }
  return false;
}

// 旗标是导演记账用的，不进人物视野。key 会原样出现在提示词的「可用旗标」里，
// 所以 key 起得足够自解释，desc 只作设定对照。
export const FLAGS: Record<string, FlagDef> = {
  know_saber_name: {
    desc: "Saber 亲口承认自己就是统治过不列颠的那位王，或士郎确知了她的真名",
  },
  know_fire: {
    desc: "士郎把十年前那场大火、以及卫宫切嗣这个人说给在场的人听",
  },
  know_rin: {
    desc: "与远坂凛达成真正的同行，而不只是打过照面",
  },
  saw_sakura_shadow: {
    desc: "亲眼见到樱身上的黑影，或间桐宅地下的东西",
  },
  grail_rejected: {
    desc: "明确拒绝用圣杯实现愿望",
    gate: (state) => storyWindow(state, "grail_cost", 3),
  },
  grail_sought: {
    desc: "明确决定要取得圣杯",
    gate: (state) => storyWindow(state, "grail_cost", 3),
  },
  ideal_cracked: {
    desc: "士郎的理想被 Archer 刺中，第一次出现裂痕",
  },
  ideal_affirmed: {
    desc: "士郎知道代价之后，仍然选择成为正义的伙伴",
  },
  archer_revealed: {
    desc: "Archer 与士郎本是一人的事被说破",
    gate: (state) => state.routeAffinity.archer >= 3 && storyWindow(state, "three_split", 4),
  },
  sakura_saved_intent: {
    desc: "士郎决定救樱，即使要拿自己的身体去换",
  },
  sakura_abandoned: {
    desc: "为了保住城市而放弃樱",
  },
  curse_spread: {
    desc: "间桐的诅咒开始吞掉街区",
    gate: (state) => state.flags.includes("saw_sakura_shadow"),
  },
  city_spared: {
    desc: "城市得以保全",
    gate: (state) =>
      state.flags.includes("sakura_abandoned") || state.flags.includes("sakura_saved_intent"),
  },
  illya_met: {
    desc: "与伊莉雅正面交谈过，而不只是交战",
  },
  illya_embraced: {
    desc: "把伊莉雅当作家人，而不是容器",
  },
  gil_provoked: {
    desc: "与吉尔伽美什正面对峙",
  },
  kotomine_followed: {
    desc: "接受了言峰指出的那条路",
  },
};

export interface SpecialEvent {
  flag: string;
  characterId: SpriteId;
  trait: TraitKey;
  delta: number;
  goal: string;
}

// 旗标一旦成立，当事人当场换掉自己的目标。这里改的是「他接下来想做什么」，
// 不是剧情安排——剧情仍由导演按固定事件调度。
export const SPECIAL_EVENTS: SpecialEvent[] = [
  {
    flag: "know_saber_name",
    characterId: "saber",
    trait: "doubt",
    delta: 2,
    goal: "确认自己要的是故国重来，还是不必再重复那次加冕",
  },
  {
    flag: "know_fire",
    characterId: "shirou",
    trait: "warmth",
    delta: 2,
    goal: "承认自己是被救下来的人，而不是欠了一条命、迟早要还回去的人",
  },
  {
    flag: "know_rin",
    characterId: "rin",
    trait: "warmth",
    delta: 2,
    goal: "把这场战争收尾，并且让这个笨蛋活着",
  },
  {
    flag: "ideal_cracked",
    characterId: "archer",
    trait: "sarcasm",
    delta: -1,
    goal: "看这个人知道结局之后，还会不会把手伸出去",
  },
  {
    flag: "ideal_affirmed",
    characterId: "shirou",
    trait: "pride",
    delta: 1,
    goal: "即使会变成自己讨厌的样子，也要把眼前的人救下来",
  },
  {
    flag: "saw_sakura_shadow",
    characterId: "sakura",
    trait: "darkness",
    delta: 2,
    goal: "别让前辈看见更深处的东西",
  },
  {
    flag: "sakura_saved_intent",
    characterId: "sakura",
    trait: "trust",
    delta: 2,
    goal: "抓住那只手，哪怕这具身体已经不属于自己",
  },
  {
    flag: "illya_embraced",
    characterId: "illya",
    trait: "trust",
    delta: 3,
    goal: "留在这个家里，而不是回到杯子里去",
  },
];

// 结局一览的分组标题。前三条直接用原作的路线名。
export const GROUPS = [
  { id: "saber", label: "Fate·剑之线（本作分歧，非原作结局）" },
  { id: "rin", label: "UBW·凛之线（本作分歧，非原作结局）" },
  { id: "sakura", label: "HF·樱之线（本作分歧，非原作结局）" },
  { id: "other", label: "圣杯之外（本作原创分歧）" },
] as const;
