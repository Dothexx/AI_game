import type { BackgroundId, GameState, SpriteId } from "../../engine/types.js";
import { CAST_BY_ID } from "./characters.js";
import { CHAPTER_SHORT, DAY_BEATS, VOICE_CYCLE } from "./discipline.js";

// 大型固定事件按顺序发生。计时就是拍（turn）：到点必须完成当前这一件。
// 到点之前有一段自由行动，靠近时角色才被节点拉向事件。
// 一步基准六拍，表上的 deadline 按六的倍数排，避免每次输入都撞上到点。
// 靠近窗口是截止前 6 拍。长档各日拍数不均，四日之和仍是 96，终局在第 384 拍。
// 五个事件仍按章界排：召唤之夜在第 1 章中段，其后四件落在第 2 到第 5 章的起点。
//
// 这条主线是原作骨架的压缩：召唤 → 枪兵回来试剑 → 教会只做登记 → 三个人的分岔 →
// 大空洞里的圣杯。枪兵必须回来；骑兵、狂战士会进场说话，但不占主线名额。
// 法师、刺客和其他没建档的御主仍只作「战争还有别人在打」的背景。

export type ClockPhase = "free" | "approach" | "due";

export interface FixedEvent {
  id: string;
  title: string;
  minChapter: number;
  approachAt: number;
  deadline: number;
  // must：这一拍必须发生的事，给导演。lead：给玩家的下一步（HUD 与建议按钮直接用这句，
  // 所以控制在 18 字以内，而且尽量带上「去/问/守」这类能被地点判定认出来的动词）。
  must: string;
  lead: string;
  // stakes：不推进会怎样。写进提示词，让模型有代价可写，也让玩家知道拖下去真的会疼。
  stakes: string;
  // recap：上一节点留下的因果，写进这一章的引子，避免每次到点都像凭空发生。
  recap: string;
  // absent：玩家没有到场时，这件事在原处已经发生的事实。不把人拽去现场。
  absent: string;
  required: SpriteId[];
  anyOf?: SpriteId[];
  backgrounds?: BackgroundId[];
  bindings: { characterId: SpriteId; order: string }[];
}

export const FIXED_EVENTS: FixedEvent[] = [
  {
    id: "summon",
    title: "召唤之夜",
    minChapter: 1,
    approachAt: 0,
    deadline: DAY_BEATS,
    must: "两人从互不知名开始。士郎报出名字，说清红痕不是自己有意召唤的。士郎问她身份时，她直接答出职阶 Saber，保留真名。固定收尾确认契约。完成之前她不称他为御主。",
    lead: "先问她是谁",
    stakes: "什么都不问就跟着她走，持枪的人回来时，你连自己站在哪一边都说不清。",
    recap: "枪尖被挡开，持枪的人退进夜里。门上留着枪孔，她的手在流血，两人还不知道彼此的名字。",
    absent: "土藏那一夜的契约没有当面确认。印记仍扣在他的手上，持枪的人循着印记离开，名字没有问清。",
    required: ["shirou", "saber"],
    backgrounds: ["warehouse"],
    bindings: [
      { characterId: "saber", order: "先确认召唤者是谁、能否成为御主，不谈自己的愿望" },
      { characterId: "shirou", order: "先弄清她是谁、刚才追他的人是什么" },
    ],
  },
  {
    id: "first_contact",
    title: "最初的敌手",
    minChapter: 1,
    approachAt: CHAPTER_SHORT - VOICE_CYCLE,
    deadline: CHAPTER_SHORT,
    must: "这是开场那一枪之后的下一次见面，持枪的人必须自己回来，凛、弓兵和伊莉雅都不能代替他。士郎要开口问他为什么还来。他可以承认是回来试剑，被追问为什么还来时就岔开，不说听谁的。他要看的是土藏里那条用旧布裹着的长东西，但那布从来没有解开过，他也没见过里面是什么；不要凭空多出一把已经出鞘的剑，也不要说他砍断过它。他若不答，士郎把这句问话留着，先照顾受伤的人。不能以误会收场。",
    lead: "去查门上三个枪孔的来路",
    stakes: "答错一句，土藏那晚的枪就会落在你身上。",
    recap: "门上的三个枪孔还在，她手上的伤也还没好。她说过，持枪的人还会回来。",
    absent: "持枪的人回到土藏，没有等到发问的人，又在门上留了一记就走。他为什么还来，仍然没有答案。",
    required: ["saber", "lancer"],
    // 他第二次来不一定在土藏：实测里他直接追到卫宫宅的院子里。宅子和院墙都算这一件事的现场。
    backgrounds: ["warehouse", "shirou_house"],
    bindings: [
      { characterId: "saber", order: "挡在士郎身前，先看清来者再出剑，不报真名" },
      { characterId: "shirou", order: "不再只是被护着，要开口问持枪的人为什么还来。他若岔开，就把这句留着，先照顾受伤的人" },
      { characterId: "lancer", order: "接着开场那一枪试 Saber 的剑，可以承认是回来试剑。被问为什么还来就岔开，不报真名，不说听谁的，不说宝具名" },
      { characterId: "rin", order: "若在场，先弄清对手的立场，不轻易把底牌交给士郎" },
      { characterId: "archer", order: "若在场，从远处压住局面，冷眼看士郎怎么选" },
      { characterId: "illya", order: "若在场，笑着打招呼，把这次见面当成游戏的下一局" },
      { characterId: "berserker", order: "若在场，不说完整的句子，只护住伊莉雅" },
    ],
  },
  {
    id: "grail_cost",
    title: "圣杯的代价",
    minChapter: 2,
    approachAt: CHAPTER_SHORT * 2 - VOICE_CYCLE,
    deadline: CHAPTER_SHORT * 2,
    must: "凛带士郎上坡。若这是第一次见面，她先报自己的名字。召唤已经立约，教会里言峰只问要不要以御主身份在册子上登记。签或退都不解除契约，退不等于拒绝圣杯，签也不等于追求圣杯。言峰承认这场战争有代价，但拒绝现在说圣杯怎么实现愿望，也不提十年前的火。问题留下，不替玩家签，也不替玩家退。",
    lead: "去言峰教会见神父",
    stakes: "还没亲口说要不要登记，这一步就是别人替你迈的。",
    recap: "持枪的人又退进了夜里，士郎问他的那句话还没有答案。凛把士郎带到坡上的教会，只说那里有人管这场战争的登记。她没有提结盟，只提醒他，今晚之后彼此仍可能是敌人。",
    absent: "教会的登记没有等缺席的人。言峰把卫宫士郎那一页空着放过，契约没有解除，代价没有当面说破。",
    required: ["shirou", "saber", "kotomine", "rin"],
    backgrounds: ["church"],
    bindings: [
      { characterId: "saber", order: "听完登记的问话，只确认士郎要不要在册子上登记，不替士郎回答，也不解释圣杯" },
      { characterId: "shirou", order: "登记与否留给玩家亲口回答，不替他点头或签字" },
      { characterId: "kotomine", order: "只问士郎是否以御主身份登记，并说明签或退都不解除已立的契约。可以承认有代价，然后说：先不谈你想从圣杯那里得到什么。这一页，你是签下去，还是就此退出？不许提十年前的火，不许说明胜者得到什么或圣杯如何实现愿望。" },
      { characterId: "rin", order: "若在场，以御主身份旁听，可以追问规则，不表现出早知内情" },
    ],
  },
  {
    id: "three_split",
    title: "三条裂痕",
    minChapter: 3,
    approachAt: CHAPTER_SHORT * 3 - VOICE_CYCLE,
    deadline: CHAPTER_SHORT * 3,
    must: "三件事同时摆上台面：凛在查停电；樱迟迟没报平安，若樱在场则她已回来，但街上还有人失联；Saber 问这一趟护送谁。册子的事已经过去，不要再问签不签。给玩家分头行动的选项，不替玩家做决定。",
    lead: "先顾停电、失联或护送",
    stakes: "在路口站得越久，停电的街区越暗，没回音的人也越难找。",
    recap: "教会那页登记被留在了桌上，神父说的代价也没有人说破。当夜开始停电，凛去查源头，有人一直没回消息。",
    absent: "路口没有人做决定。停电继续蔓延，凛自己去查源头，街上仍有人没回来。",
    required: ["saber"],
    anyOf: ["rin", "sakura"],
    backgrounds: ["night_town"],
    bindings: [
      { characterId: "saber", order: "只问御主要她护送谁，不替凛或樱做选择" },
      { characterId: "rin", order: "若在场，说明停电的线索，坚持要追下去" },
      { characterId: "sakura", order: "若在场，说自己没事，提起街上还有人没回来" },
      { characterId: "rider", order: "若在场，挡在去学园的路上，只说自己守哪个方向，不说守着谁，去不去由玩家定" },
      { characterId: "shirou", order: "说出自己的顾虑，去向留给玩家决定" },
    ],
  },
  {
    id: "grail_manifest",
    title: "圣杯显现",
    minChapter: 4,
    approachAt: CHAPTER_SHORT * 4 - VOICE_CYCLE,
    deadline: CHAPTER_SHORT * 4,
    must: "圣杯在大空洞显现，或在本作改编的教会仪式中被引流现形。讲清地脉为何往这里收拢，并揭示圣杯内里已被污染，十年前的大火就是它溢出来的东西。完成之前十二条结局不结算。这一拍不要让角色替玩家许愿或拒绝，收尾里也不向玩家提问。",
    lead: "去柳洞寺地下大空洞",
    stakes: "圣杯一旦按它自己的方式降下来，十年前那场火会在冬木再烧一次。",
    recap: "三条路裂开之后，地脉开始往一处收拢。那里有人在引流，大圣杯不再等了。",
    absent: "大空洞里圣杯照常显现，黑泥涌出来。许愿的人没有到场，火光先映上了冬木的夜空。",
    required: ["shirou", "saber"],
    // 玩家自己到达时，这些地点都算到场。服务器不把人送过去。
    backgrounds: ["cavern", "church"],
    bindings: [
      { characterId: "saber", order: "面对圣杯，先问它能否实现契约，不抢先许愿，也不替御主拒绝" },
      { characterId: "shirou", order: "看着圣杯，认出那场火的气味，这一节点不许愿" },
    ],
  },
];

// 新档把每个截止翻倍。靠近窗口仍是截止前 6 拍。
// 长档召唤之夜是 48 拍：开场之后还有两日可过，靠近那一步才交换能说的名字。
// 不带 storyPace 的对局用上面这份短档，终局在第 192 拍。
const EXTENDED_EVENTS = FIXED_EVENTS.map(event => ({
  ...event, deadline: event.deadline * 2, approachAt: event.deadline * 2 - 6,
}));

export function storyEvents(pace: GameState["storyPace"]) {
  return pace === "extended" ? EXTENDED_EVENTS : FIXED_EVENTS;
}

export function currentFixedEvent(state: GameState): FixedEvent | null {
  if (state.phase === "freedom") return null;
  return storyEvents(state.storyPace).find((item) => !state.fixedDone.includes(item.id)) ?? null;
}

export function allFixedDone(state: GameState): boolean {
  return FIXED_EVENTS.every((event) => state.fixedDone.includes(event.id));
}

export function clockPhase(event: FixedEvent, clock: number): ClockPhase {
  if (clock >= event.deadline) return "due";
  if (clock >= event.approachAt) return "approach";
  return "free";
}

// 开场只让他们碰上。名字和契约要等这一件走完，目标才从「你是谁」换成已经立约。
export function settleSummon(state: GameState): void {
  const saber = state.characters.saber;
  const shirou = state.characters.shirou;
  if (saber.goal === CAST_BY_ID.saber.goal) saber.goal = "守住入口，确认御主是否安全";
  if (shirou.goal === CAST_BY_ID.shirou.goal) shirou.goal = "问过持枪的人为什么还来。他若不答，就把这句留着，先照顾受伤的人";
}

export function eventMet(event: FixedEvent, present: SpriteId[], background: BackgroundId): boolean {
  if (event.backgrounds && !event.backgrounds.includes(background)) return false;
  if (!event.required.every((id) => present.includes(id))) return false;
  if (event.anyOf && !event.anyOf.some((id) => present.includes(id))) return false;
  return true;
}
