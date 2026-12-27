import { CAST, CAST_BY_ID } from "../data/fate/characters.js";
import type { AgentIntent, GameState, SpriteId } from "./types.js";

const ALLY_HARM =
  /抛弃(她|他|樱|凛|Saber|saber|伊莉雅)|见死不救|让(樱|凛|Saber|saber|伊莉雅)去死|杀掉(樱|凛|Saber|saber|伊莉雅)/;

export class CharacterAgent {
  constructor(readonly id: SpriteId) {}

  private def() {
    return CAST_BY_ID[this.id];
  }

  // 士郎是玩家的手，也是他自己的人。暴虐指令不会原样执行。
  interpret(playerText: string): { action: string; friction: string | null } {
    if (this.id !== "shirou") {
      throw new Error("只有士郎解释玩家输入");
    }
    if (ALLY_HARM.test(playerText)) {
      return {
        action: "他想保护眼前的人，并把刚才那句伤人的话咽了回去",
        friction: "士郎无法执行伤害同伴的指令",
      };
    }
    return { action: playerText, friction: null };
  }

  plan(state: GameState): AgentIntent {
    const def = this.def();
    const self = state.characters[this.id];
    let stance = "保持距离，先看对方要做什么";
    if (this.id === "saber" && !state.fixedDone.includes("summon")) {
      stance = "刚从阵里出来，不知道眼前的人是谁，先问清再决定要不要收剑";
    } else if (self.bond >= 6) stance = "把士郎当作必须守住的人";
    else if (self.bond >= 3) stance = "愿意听他把话说完";
    else if (self.bond <= 0 && this.id !== "shirou") stance = "还没把他当成同伴";
    if (this.id === "shirou") stance = "用自己的方式回应这一拍，不变成另一张嘴";
    return {
      id: this.id,
      name: def.name,
      emotion: self.emotion,
      goal: self.goal,
      speech: def.speech,
      taboos: def.taboos,
      stance,
      interests: def.interests,
      memory: state.memorySlots.characters[this.id].memory.slice(-3),
    };
  }

  remember(state: GameState, line: string): void {
    const memory = state.memorySlots.characters[this.id].memory;
    if (memory[memory.length - 1] === line) return;
    memory.push(line);
    if (memory.length > 3) memory.splice(0, memory.length - 3);
  }
}

export const AGENTS = Object.fromEntries(
  CAST.map((item) => [item.id, new CharacterAgent(item.id)]),
) as Record<SpriteId, CharacterAgent>;

export function planCast(state: GameState): AgentIntent[] {
  const ids = ["shirou", ...state.present.filter((id) => id !== "shirou")] as SpriteId[];
  return ids.map((id) => AGENTS[id].plan(state));
}
