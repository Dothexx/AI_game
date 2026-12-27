import { knowsName } from "./acquaintances.js";
import { CAST_BY_ID } from "../data/fate/characters.js";
import { clockPhase, currentFixedEvent, FIXED_EVENTS } from "../data/fate/fixed-events.js";
import { PLACE_BY_ID } from "../data/fate/places.js";
import { learnedFacts } from "./knowledge.js";
import { hintById } from "../data/fate/hints.js";
import type { BackgroundId, GameState, SpriteId } from "./types.js";
import { SPRITE_IDS } from "./types.js";

// 日记不单独落盘。它由这一局已经写进存档的知情、见过的人和承诺现算。
// 句子是士郎自己的想法，新开一局只有开场那几条，读档则回到那份存档当时记下的事。

export interface DiaryEntry {
  id: string;
  title: string;
  text: string;
}

// 开场对白是逐句放的。学校和回家路上还没演到土藏，日记不提前写下那个少女和令咒。
export type OpeningDiary = "school" | "chase" | "warehouse";

const FACTS: Record<string, string> = {
  king: "Saber 就是曾经统治不列颠的亚瑟王。",
  shadow: "樱身上的影子，和间桐家地下的东西有关。",
  archer: "Archer 和我是同一个人。",
  vessel: "伊莉雅是这场仪式要用的容器。",
  cost: "圣杯会照它自己的方式实现愿望。",
  pollution: "冬木的大圣杯早就被污染了。涌出来的黑泥，是诅咒聚成的。",
};

const EVENTS: Record<string, string> = {
  summon: "我报出了名字，她以 Saber 的职阶应召，真名没说。从那一刻起，我是她的御主。",
  first_contact: "另一个御主或从者已经来过了。Saber 要我下次动手之前先跟她说一声，她得知道我会往哪边走。",
  three_split: "停电那晚，远坂在查源头，街上还有人没回音。Saber 说她只能护送一条路。",
  grail_manifest: "圣杯现形时涌出来的是黑泥，带着我记了十年的焦味。那场火，是从这个杯子里溢出来的。",
};

function spokenName(id: SpriteId): string {
  if (id === "illya") return "伊莉雅";
  if (id === "kotomine") return "言峰绮礼";
  return CAST_BY_ID[id].name;
}

function thoughtName(state: GameState, id: SpriteId): string {
  if (knowsName(state, "shirou", id)) return spokenName(id);
  if (id === "saber") return "那个还不肯说名字的持剑少女";
  if (id === "rin") return "那个还没告诉我名字的女学生";
  if (id === "archer") return "那个还没告诉我名字的弓兵";
  if (id === "sakura") return "那个还没告诉我名字的后辈";
  if (id === "illya") return "那个白发的女孩";
  if (id === "gilgamesh") return "那个金发的男人";
  if (id === "lancer") return "持枪的男人";
  if (id === "rider") return "戴眼罩的女人";
  if (id === "berserker") return "森林里的巨人";
  return "教会里的神父";
}

function placeThought(id: BackgroundId): string {
  if (id === "warehouse") return "土藏";
  return PLACE_BY_ID[id].name;
}

function asIntent(lead: string): string {
  return lead.startsWith("我") ? lead : "我该" + lead;
}

function aimOf(state: GameState, opening?: OpeningDiary): string {
  if (opening === "school") return "弓道场刚收了靶。";
  if (opening === "chase") return "我得先跑到能挡一下的地方。";
  if (state.phase === "freedom" || state.freedomResolved) return "这场战争已经管不到我了。天亮以前，我得想好还要见谁、说什么。";
  if (state.phase === "ending" || state.phase === "outcast") return "这一夜结束了。我只记下当时知道的事。";
  const event = currentFixedEvent(state);
  if (!event) return "该发生的都发生了。这一夜怎么收尾，我自己来定。";
  const worry = event.stakes.replaceAll("士郎", "我").replaceAll("你", "我");
  const intent = asIntent(event.lead) + "。";
  const phase = clockPhase(event, state.turn + 1);
  if (phase === "due") return "不能再拖。" + intent + worry;
  if (phase === "approach") return intent + "再晚就来不及了。" + worry;
  return intent + worry;
}

function nowNote(state: GameState, opening?: OpeningDiary): DiaryEntry {
  const company = state.present.filter(id => id !== "shirou");
  const withYou = company.length
    ? "身边是" + company.map(id => thoughtName(state, id)).join("、") + "。"
    : "身边没有别人。";
  return {
    id: "now",
    title: "此刻",
    text: `我在${placeThought(state.background)}。${withYou}${aimOf(state, opening)}`,
  };
}

function schoolNote(state: GameState, opening?: OpeningDiary): DiaryEntry {
  const early = opening === "school" && !state.present.includes("sakura");
  return {
    id: "school",
    title: "学园",
    text: early
      ? "弓道场刚收了靶，我还站在鞋柜旁边。"
      : "樱把热便当放在我膝边，袖口滑下去，她又压好。那时候我觉得，这样就很好。",
  };
}

function tonightNote(state: GameState): DiaryEntry {
  const named = state.memorySlots.characters.shirou.witnessedEvents.includes("summon");
  const text = named
    ? "持枪的人把我追进土藏，旧阵亮了，一个少女替我架开了枪，她手上在流血，门上留了三个枪孔。她以 Saber 的职阶应召，真名没说，我成了她的御主，左手背上的三道红痕是令咒。她说那个人还会回来。"
    : knowsName(state,"shirou","saber") ? "今晚她自称 Saber。左手背还在发烫，但这算不算契约，我说不准。我记得土藏里亮起的阵，还有她架开枪尖的那一下。"
    : "持枪的人把我追进土藏，旧阵亮了，一个少女替我架开了枪。她手上在流血，门上留了三个枪孔，她说那个人还会回来。我还不知道她是谁，左手背上多了三道红痕，是令咒。";
  return { id: "tonight", title: "这一夜", text };
}

function eventNotes(state: GameState): DiaryEntry[] {
  return FIXED_EVENTS.filter(event => state.fixedDone.includes(event.id)).flatMap(event => {
    if (!state.memorySlots.characters.shirou.witnessedEvents.includes(event.id) || state.missedFixed?.includes(event.id)) return [];
    if (event.id === "grail_cost") {
      const learned = learnedFacts(state, "shirou").some(fact => fact.id === "cost");
      const text = learned
        ? "我在教会回答了要不要参战。后来我亲眼看到，圣杯会照它自己的方式改写愿望。"
        : "我在言峰教会被问了要不要以御主身份参战。神父没说赢到最后的人会得到什么。";
      return [{ id: "event:grail_cost", title: "圣杯", text }];
    }
    const text = EVENTS[event.id];
    return text ? [{ id: "event:" + event.id, title: event.title, text }] : [];
  });
}

function factNotes(state: GameState): DiaryEntry[] {
  return learnedFacts(state, "shirou").flatMap(fact => {
    const text = FACTS[fact.id];
    if (!text) return [];
    const how = fact.source === "目击" ? "这是我亲眼看见的。" : "这是我听来的。";
    return [{ id: "fact:" + fact.id, title: "我知道的", text: how + text }];
  });
}

function choiceNotes(state: GameState): DiaryEntry[] {
  const has = (flag: string) => state.flags.includes(flag);
  const notes: DiaryEntry[] = [];
  const push = (id: string, text: string) => notes.push({ id, title: "我决定的", text });
  if (has("know_fire")) push("flag:know_fire", "我把十年前那场火和切嗣的事，说给在场的人听了。");
  if (has("know_rin")) push("flag:know_rin", "我和远坂约好，一起走到这场战争结束。");
  if (has("grail_rejected")) push("flag:grail_rejected", "我不会用圣杯实现愿望。");
  if (has("grail_sought")) push("flag:grail_sought", "我要拿到圣杯。");
  if (has("ideal_cracked")) push("flag:ideal_cracked", "有人拿我要走的路来刺我。要不要当正义的伙伴，我没能马上答上来。");
  if (has("ideal_affirmed")) push("flag:ideal_affirmed", "就算知道要付出代价，我还是要当正义的伙伴。");
  if (has("sakura_saved_intent")) push("flag:sakura_saved_intent", "我要救樱，哪怕拿自己去换。");
  if (has("sakura_abandoned")) push("flag:sakura_abandoned", "为了保住这座城，我放下了樱。");
  if (has("curse_spread")) push("flag:curse_spread", "间桐家那边的东西，开始往街上漫了。");
  if (has("city_spared")) push("flag:city_spared", "这座城保住了。");
  if (has("illya_met")) push("flag:illya_met", "我和伊莉雅好好谈过了，不只是交过手。");
  if (has("illya_embraced")) push("flag:illya_embraced", "我把伊莉雅留在家里，当她是家人。");
  if (has("gil_provoked") && state.memorySlots.characters.shirou.contacts.met.includes("gilgamesh")) {
    const who = knowsName(state, "shirou", "gilgamesh") ? "吉尔伽美什" : "那个金发的男人";
    push("flag:gil_provoked", `我和${who}正面对上了。`);
  }
  if (has("kotomine_followed")) push("flag:kotomine_followed", "我接受了言峰指给我的那条路。");
  return notes;
}

function promiseNotes(state: GameState): DiaryEntry[] {
  const notes: DiaryEntry[] = [];
  for (const id of SPRITE_IDS) {
    if (id === "shirou") continue;
    const lines = state.memorySlots.characters[id].promises ?? [];
    if (!lines.length) continue;
    const who = thoughtName(state, id);
    notes.push({
      id: "promise:" + id,
      title: "我说过的",
      text: lines.map(line => `我对${who}说过：${line}${/[。！？]$/.test(line) ? "" : "。"}`).join(""),
    });
  }
  return notes;
}

function chaseNote(): DiaryEntry {
  return {
    id: "chase",
    title: "这一夜",
    text: "放学走到住宅街一半，墙头上有个蓝衣的人，手里一杆长枪，枪尖一点红光。他跟着我。",
  };
}

export function playerDiary(state: GameState, opening?: OpeningDiary): DiaryEntry[] {
  const notes: DiaryEntry[] = [
    nowNote(state, opening),
    {
      id: "self",
      title: "自己",
      text: "我是卫宫士郎，穗群原学园二年级。十年前那场大火里，切嗣把我抱了出来，后来成了我的养父。我会做饭，会修东西，看见有人要受伤就先伸手，因为我想当正义的伙伴。",
    },
    schoolNote(state, opening),
  ];
  if (opening === "chase") notes.push(chaseNote());
  if (opening !== "school" && opening !== "chase") notes.push(tonightNote(state));
  if (opening !== "school" && opening !== "chase") {
    notes.push(...eventNotes(state), ...factNotes(state), ...choiceNotes(state), ...promiseNotes(state));
  }
  const nextEvent = currentFixedEvent(state);
  if (!opening && nextEvent && clockPhase(nextEvent, state.turn + 1) === "free" &&
      state.phase === "playing" && state.chapter >= 3 && state.fixedDone.includes("summon") &&
      knowsName(state, "shirou", "rin") && !state.interludes?.includes("rin_pact")) {
    notes.push({ id: "rin-pact-clue", title: "想问的事", text: "想在卫宫宅问问远坂，战争结束后，还有没有办法让那位剑士留下来。" });
  }
  notes.push(...hintNotes(state));
  return notes;
}

function hintNotes(state: GameState): DiaryEntry[] {
  return (state.hintsRead ?? []).flatMap((id) => {
    const hint = hintById(id) ?? state.hintCards?.find((card) => card.id === id);
    return hint ? [{ id: "hint:" + hint.id, title: hint.title, text: hint.text }] : [];
  });
}
