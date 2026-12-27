import { chapterBeats } from "../data/fate/discipline.js";
import { ENDINGS, pickEnding } from "../data/fate/endings.js";
import { FLAGS, SPECIAL_EVENTS } from "../data/fate/world.js";
import type { BackgroundId, GameState, SpriteId } from "./types.js";
import { isSpriteId } from "./types.js";

export const RAIL_NEED = 3;
export const TOUCH_NEED = 3;
// 原来要求三条线各到 2，等于要 6 个以上的深推点摊在三个人身上，跟「专心走一条线」直接互斥，
// 实测第 12 拍七条倾向还全是 0。降到 1：碰过三条线就算数。
export const TOUCH_AT = 1;

const EXCLUSIVE: [string, string][] = [
  ["grail_rejected", "grail_sought"],
  ["sakura_saved_intent", "sakura_abandoned"],
];

// 章节按拍（turn）跳。短档一章两日，长档一章四日。六拍只是一步的基准，
// 一步可以不是六拍。章节和固定事件都只看已经结算的拍，短一步不会把截止提前。
export function chapterOf(turn: number, pace?: GameState["storyPace"]): number {
  return Math.min(5, 1 + Math.floor(turn / chapterBeats(pace)));
}

export function isExplicitRejection(text: string): boolean {
  return (text.replace(/「[^」]*」|“[^”]*”|"[^"]*"/gu, "").match(/[^。！？!?；;]+[。！？!?；;]?/gu) ?? []).some(sentence => {
    sentence = sentence.replace(/^\s*(?:管它|不管)(?:是)?什么[^，,。！？]*[，,]\s*/u, "");
    if (/[?？]|如果|假如|是不是|是否|什么|[吗嘛][。！!]?$/u.test(sentence)) return false;
    if (/(?:不想|不要|不会|不能|不打算|没打算|并不)(?:再)?(?:进入?|去|选择|走进|拒绝|走出)/u.test(sentence) ||
        /不拒绝|没有拒绝/u.test(sentence)) return false;
    return /(?:想进|要进|走进|进入|选择|去)自由之境|不接受(这些|任何)?结局|不要(这些|任何)?结局|拒绝(这些|所有|任何)?(结局|路线)|别替我(选|决定)|走出(写好|准备好)的/u.test(sentence);
  });
}

export function touchedRoutes(state: GameState): number {
  return (["saber", "rin", "sakura"] as const).filter((key) => state.routeAffinity[key] >= TOUCH_AT).length;
}

export function freedomReady(state: GameState): boolean {
  return (
    state.railBreaks >= RAIL_NEED &&
    touchedRoutes(state) >= TOUCH_NEED &&
    state.flags.includes("reject_rails")
  );
}

export interface FlagFilter {
  accepted: string[];
  error?: string;
}

export function filterFlags(state: GameState, incoming: string[]): FlagFilter {
  for (const [left, right] of EXCLUSIVE) {
    const hasLeft = state.flags.includes(left) || incoming.includes(left);
    const hasRight = state.flags.includes(right) || incoming.includes(right);
    if (hasLeft && hasRight && (incoming.includes(left) || incoming.includes(right))) {
      if (state.flags.includes(left) && incoming.includes(right)) {
        return { accepted: [], error: "互相排斥的旗标不能同时成立" };
      }
      if (state.flags.includes(right) && incoming.includes(left)) {
        return { accepted: [], error: "互相排斥的旗标不能同时成立" };
      }
      if (incoming.includes(left) && incoming.includes(right)) {
        return { accepted: [], error: "互相排斥的旗标不能同时成立" };
      }
    }
  }

  const accepted: string[] = [];
  const owned = new Set(state.flags);

  for (const flag of incoming) {
    if (flag === "reject_rails" || !FLAGS[flag]) continue;
    if (owned.has(flag) || accepted.includes(flag)) continue;
    const gate = FLAGS[flag].gate;
    if (gate && !gate(state)) continue;
    accepted.push(flag);
    if (accepted.length === 2) break;
  }

  return { accepted };
}

export function applySpecialEvents(state: GameState, added: string[]): void {
  for (const flag of added) {
    const event = SPECIAL_EVENTS.find((item) => item.flag === flag);
    if (!event || !state.present.includes(event.characterId)) continue;
    const character = state.characters[event.characterId];
    character.traits[event.trait] = Math.max(0, Math.min(10, character.traits[event.trait] + event.delta));
    character.goal = event.goal;
  }
}

export function endingHints(state: GameState): string[] {
  return ENDINGS.map((ending) => `${ending.title}：${ending.hint(state)}`);
}

// present 的裁剪。规则是「一拍最多从一个别的地点叫来一个开口的人」。
// 模型经常多写一个站在旁边不说话的人，硬判等于整步作废。
// 按「谁真的开口了」来判：只有一个开口的新来者时，没开口的多余角色直接剔掉；
// 两个人都开口，才认定是把两个人搬来了。
export function presentRule(
  current: SpriteId[],
  next: string[],
  where: Record<SpriteId, BackgroundId>,
  destination: BackgroundId,
  gather: boolean,
  speakers: SpriteId[] = [],
): SpriteId[] {
  const unique: SpriteId[] = [];
  for (const id of next) {
    if (!isSpriteId(id) || unique.includes(id)) continue;
    unique.push(id);
  }
  if (!unique.includes("shirou")) unique.unshift("shirou");
  if (gather) return unique;
  const newcomers = unique.filter((id) => id !== "shirou" && where[id] !== destination && !current.includes(id));
  if (newcomers.length <= 1) return unique;
  const speaking = newcomers.filter((id) => speakers.includes(id));
  if (speaking.length > 1) throw new Error("一拍只能从一个别的地点叫来一个开口的角色");
  const keep = speaking[0] ?? newcomers[0];
  return unique.filter((id) => !newcomers.includes(id) || id === keep);
}

// 单拍增量上限从 ±1 放到 ±2。±1 的话 24 拍全押一条线也到不了原来的结局门槛，
// 而且模型一旦输出 0 就整局不动。超过 ±2 才截断，并记一次轨外。
export const STEP_LIMIT = 2;

export function pullStep(value: number): { value: number; overflow: boolean } {
  if (!Number.isFinite(value)) return { value: 0, overflow: true };
  const stepped = Math.trunc(value);
  if (stepped > STEP_LIMIT || stepped < -STEP_LIMIT) {
    return { value: Math.max(-STEP_LIMIT, Math.min(STEP_LIMIT, stepped)), overflow: true };
  }
  return { value: stepped, overflow: false };
}

export function wantsSeal(playerText: string): boolean {
  const spoken = playerText.replace(/「[^」]*」|“[^”]*”|"[^"]*"/gu, "");
  const action = /^(?:我(?:决定|现在|要|就)?|现在)?(?:以|用|使用|动用|消耗|发动)(?:第[一二三123][划画道枚]|一[划画道枚]|这[一枚道划]*|最后一[划画道枚])?令[咒呪]/u;
  return (spoken.match(/[^。！？!?；;\n]+[。！？!?；;]?/gu) ?? []).some(sentence => {
    if (/[？?]|能不能|要不要|是不是|如果|假如|要是|除非|是否|怎么|如何|能否|会怎样|会发生|的话|[吗嘛][。！!]?$/u.test(sentence)) return false;
    const command = sentence.trim().replace(/^(?:Saber|剑士|骑士)[，,：]\s*/iu, "");
    if (/令[咒呪].{0,8}(?:是不|太浪费|不合适|没有必要|没必要|不可能|好不好|行不行|对不对)/u.test(command)) return false;
    return /^(?:我)?凭令[咒呪][，、： ]*(?:命令|下令)/u.test(command) || action.test(command) || /^令[咒呪][，、： ]*(?:命令|发动|解放)/u.test(command);
  });
}

export { pickEnding };
