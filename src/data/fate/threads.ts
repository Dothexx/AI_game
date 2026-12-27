import { knowsName } from "../../engine/acquaintances.js";
import type { GameState } from "../../engine/types.js";

// 「可以问出口的一句话」。实测里两位玩家都抱怨过同一件事：每一屏结尾都只有两个选项，
// 自己想问的问题插不进去。这里把还没答案的线列成可以直接打进输入框的问句，
// 由 guides.ts 轮换着放进建议；答过的线由 ledger 收掉。
// 问句由导演模型（Opus）写，人工核过：都短、都是第一人称、都能直接发出去。

export interface Thread {
  id: string;
  asks: string[];
  // 这条线什么时候还值得问。返回 false 就不再出现。
  open: (state: GameState) => boolean;
}

export const THREADS: Thread[] = [
  {
    id: "saber_identity",
    asks: ["你真正的名字是什么？", "你到底是从哪里来的？", "你为什么回应我的召唤？"],
    open: (state) => state.present.includes("saber") && !state.flags.includes("know_saber_name"),
  },
  {
    id: "lancer_reason",
    asks: ["你为什么又来找我？", "是谁命令你来杀我的？", "你的御主现在在哪里？"],
    open: (state) =>
      state.memorySlots.characters.shirou.contacts.met.includes("lancer") &&
      !state.fixedDone.includes("first_contact"),
  },
  {
    id: "saber_wound",
    asks: ["你手上的伤是怎么来的？", "那道伤为什么还没好？", "是那个拿枪的家伙伤的吗？"],
    open: (state) => state.present.includes("saber") && !state.ledger?.done?.includes("包扎"),
  },
  {
    id: "sakura_night",
    asks: ["樱，这么晚了怎么还没回家？", "你袖子底下压着什么？", "慎二知道你在这里吗？"],
    open: (state) =>
      state.present.includes("sakura") && !state.fixedDone.includes("grail_cost"),
  },
  {
    id: "grail_rule",
    asks: ["圣杯战争到底有什么规矩？", "七个御主在争的是什么？", "输了的御主会怎么样？"],
    open: (state) => state.fixedDone.includes("summon") && !state.fixedDone.includes("grail_cost"),
  },
  {
    id: "church_register",
    asks: ["在教会登记之后会怎么样？", "不登记的御主会被怎么处置？", "神父为什么要记下我的名字？"],
    open: (state) => state.present.includes("kotomine") || state.background === "church",
  },
];

export function openThreads(state: GameState): Thread[] {
  return THREADS.filter((thread) => {
    try {
      return thread.open(state);
    } catch {
      return false;
    }
  });
}
