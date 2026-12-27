import { DECISION_CUE, OPENING_CUE } from "../data/fate/decisions.js";
import { knowsName } from "./acquaintances.js";
import { CAST_BY_ID } from "../data/fate/characters.js";
import { clockPhase, currentFixedEvent, storyEvents } from "../data/fate/fixed-events.js";
import { PLACE_BY_ID, PLACES } from "../data/fate/places.js";
import { openThreads } from "../data/fate/threads.js";
import { askTopics, topicSettled } from "./ledger.js";
import type { BackgroundId, Choice, GameState, SpriteId } from "./types.js";
import { isOccupied } from "./place-agent.js";

// 玩家不知道该写什么，是这类自由输入游戏最容易死掉的地方。
// 这里用纯本地逻辑给出两样东西：
//   1. nextStep：这一拍的主线目标（HUD 上的一行字）；
//   2. suggestActions：几条「照着写就能推进」的短句（前端做成可点的建议）。
//
// 两个约束：
//   - 建议文本要能被 place-agent 的动词表认出来（练*、四处看看、休息、去某地），
//     否则玩家点了建议，地点判定会说「这一拍不是探索、修炼或休息」；
//   - 每项不超过 18 字，因为模型 choices 的上限是 18 字，两者会并排显示。

export type SuggestionKind = "push" | "talk" | "move" | "explore" | "train" | "rest" | "ask";

export interface Suggestion {
  id: string;
  text: string;
  kind: SuggestionKind;
}

const KIND_LABEL: Record<SuggestionKind, string> = {
  push: "主线",
  talk: "交谈",
  move: "前往",
  explore: "查看",
  train: "练习",
  rest: "休息",
  ask: "追问",
};

export function suggestionKindLabel(kind: SuggestionKind): string {
  return KIND_LABEL[kind];
}

// 同一个角色留两句换着用，免得每回合都是同一行字。
// 刚见面的那几句不能默认已经熟、已经一起行动，或已经知道对方的职阶和规矩。
const TALK: Record<SpriteId, string[]> = {
  saber: ["问 Saber 门外为什么这么静", "和 Saber 说说明天的打算", "问 Saber 手上的伤还疼吗"],
  rin: ["问凛为什么盯上这里", "跟凛核对圣杯的规矩", "问凛昨晚在学园做什么"],
  archer: ["问弓兵那把刀从哪来", "问弓兵刚才为什么留手"],
  sakura: ["问樱今天怎么没回家", "让樱别一个人走夜路", "问樱要不要留下来吃饭"],
  illya: ["问伊莉雅为什么在这里", "陪伊莉雅走到林子边"],
  gilgamesh: ["迎着英雄王的目光站着", "问英雄王把什么当宝"],
  kotomine: ["问神父这场战争怎么收尾", "请神父讲讲登记之后要守的规矩"],
  lancer: ["问枪兵还记不记得那扇门", "问枪兵今晚想打谁"],
  rider: ["问骑兵为什么留在学园", "问骑兵在楼顶看见了什么"],
  berserker: ["问伊莉雅这个巨人是谁", "先别靠近，问伊莉雅他是谁"],
  shirou: ["先把自己的手包好"],
};

const DISTANT: Partial<Record<SpriteId, string[]>> = {
  rin: ["问远坂为什么在这里", "问远坂刚才想做什么", "问远坂认不认识追来的人"],
  archer: ["问弓兵你站在哪一边", "问弓兵为什么挡在这里"],
  illya: ["问伊莉雅为什么在这里", "问伊莉雅想做什么"],
  gilgamesh: ["迎着他的目光站着", "问他站在这里想做什么"],
  kotomine: ["问神父这里是什么地方", "问神父刚才那句话什么意思"],
  lancer: ["问持枪的人为什么追来", "问他今晚还打不打"],
  rider: ["问楼顶的人在看什么", "请她先从栏杆上下来"],
  berserker: ["问巨人要找谁", "先退开半步再开口"],
};

// 文本要能被 place-agent 的动词表认出来（探索/搜寻/四处看看、练习、休息、去某地），
// 否则玩家点了建议，地点判定会说「这一拍不是探索、修炼或休息」，等于点了不生效。
const EXPLORE: Record<BackgroundId, string[]> = {
  warehouse: ["在仓库里四处看看", "仔细搜寻工作台上的工具"],
  shirou_house: ["在宅子里四处看看", "搜寻走廊尽头那间房"],
  school_gate: ["在弓道场四处看看", "搜寻校舍里的每一扇窗"],
  night_town: ["沿着停电的街道四处看看", "去河边那片空地四处看看"],
  church: ["在礼拜堂里四处看看", "探索告解室那扇木格窗"],
  forest: ["在林子里四处看看", "往城堡的方向探索一段路"],
  cavern: ["沿石阶往下探索", "搜寻石壁上刻过的纹路"],
  school_hall: ["在走廊里四处看看", "搜寻熄了灯的教室"],
  riverside: ["沿堤岸四处看看", "搜寻桥墩下的脚印"],
  shopping_street: ["沿卷帘门四处看看", "搜寻电话亭里的投币口"],
  matou_house: ["在玄关四处看看", "搜寻走廊上那座停摆的钟"],
  sewer: ["沿管沟四处看看", "搜寻泵房墙上的阀门"],
};

// 只在这几处能练习——和 places.ts 里各地点「能做什么」的说法保持一致。
const TRAIN: Partial<Record<BackgroundId, string>> = {
  warehouse: "在仓库里练习投影",
  shirou_house: "在院子里练剑",
  school_gate: "在弓道场练习射术",
  school_hall: "在空教室里练投影",
  riverside: "在河滩上练剑",
  shopping_street: "在后巷练投影",
  forest: "在林间练剑",
};

const REST: Partial<Record<BackgroundId, string>> = {
  shirou_house: "先回房休息一会儿",
  warehouse: "在仓库角落休息一会儿",
  church: "在长椅上坐着歇一歇",
  school_gate: "在长椅上休息一会儿",
  school_hall: "在楼梯口坐一会儿",
  riverside: "靠着栏杆站一会儿",
  shopping_street: "在电话亭旁坐会儿",
  forest: "靠着树休息一会儿",
};

// 召唤之夜完成前，士郎还不知道她叫 Saber，建议句不能先把名字说出来。
function talkLine(state: GameState, who: SpriteId): string {
  // 先看看这个人身上还有没有没答案的线：有就直接问那一句，比「问 Saber 明天的打算」具体得多。
  const thread = openThreads(state).find((item) => THREAD_OWNER[item.id] === who);
  if (thread) {
    const said = new Set((state.ledger?.settled ?? []).map((item) => item.answer));
    const asks = thread.asks.filter((line) => !said.has(line) && line.length <= 18);
    if (asks.length) return pick(asks, rotationKey(state));
  }
  if (who === "saber" && !state.fixedDone.includes("summon")) {
    const asked = topicSettled(state, "identity") || topicSettled(state, "name");
    const lines = asked
      ? ["问她手上的伤还疼吗", "问门外那个人还会不会回来", "问门上的孔是怎么来的"]
      : ["问她到底是谁", "问她手上的伤还疼吗", "问她为什么站在这里"];
    return pick(lines, rotationKey(state));
  }
  if (!knowsName(state, "shirou", who)) return "问对方该怎么称呼";
  const distant = who !== "sakura" && who !== "saber" && state.characters[who].bond <= 0 ? DISTANT[who] : null;
  return pick(distant ?? TALK[who], rotationKey(state));
}

// 哪条线是谁的事：追问建议要落在正确的人身上。
const THREAD_OWNER: Record<string, SpriteId> = {
  saber_identity: "saber",
  saber_wound: "saber",
  lancer_reason: "lancer",
  sakura_night: "sakura",
  grail_rule: "saber",
  church_register: "kotomine",
};

function pick<T>(items: T[], index: number): T {
  return items[Math.abs(index) % items.length];
}

// 轮换不能拿 turn 当索引。一步按基准推进六拍，实际是 3 到 12，turn 一次加上这一步的拍数，取模会停在同一条上。
// 用 GameState.steps（玩家提交过几次），每提交一次 +1。
function rotationKey(state: GameState): number {
  return state.steps ?? 0;
}

// 谁值得去找：在别处、没被固定事件绊住、而且士郎确实见过。
// 只听过名字不算。开场士郎知道远坂凛是谁，但两人并不熟，不能弹出「去学园找她」。
function hasMet(state: GameState, who: SpriteId, other: SpriteId): boolean {
  return state.memorySlots.characters[who].contacts.met.includes(other);
}

function moveTarget(state: GameState): { place: BackgroundId; who: SpriteId } | null {
  const event = currentFixedEvent(state);
  const bound = new Set(event?.bindings.map((item) => item.characterId) ?? []);
  const candidates: { place: BackgroundId; who: SpriteId; score: number }[] = [];
  for (const place of PLACES) {
    if (place.id === state.background) continue;
    for (const [id, where] of Object.entries(state.where) as [SpriteId, BackgroundId][]) {
      if (id === "shirou" || where !== place.id) continue;
      if (isOccupied(state, id) || !hasMet(state, "shirou", id)) continue;
      candidates.push({ place: place.id, who: id, score: bound.has(id) ? 2 : 1 });
    }
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates.filter((item) => item.score === candidates[0].score);
  const chosen = pick(top, rotationKey(state));
  return { place: chosen.place, who: chosen.who };
}

// 眼前有人逼问、动手或敲门时，不给休息和留茶这类闲着的建议。
export function scenePressing(state: GameState): boolean {
  const last = state.lastBeats.at(-1);
  const text = last?.text ?? "";
  if (/流血|敲门|最后一次|现在就出门|长枪|枪尖|持枪|追上来|按住|扣下|拔枪|出鞘/.test(text)) return true;
  if (/还是/.test(text) && /[？?]/.test(text)) return true;
  // 只有「现在就答」这类通牒才算逼问。普通的问句不算——否则安静场面永远不给休息建议。
  const direct = last?.speakerId != null && last.speakerId !== "shirou" && /[？?][」”]?$/u.test(text);
  return direct && /现在就|立刻|马上|马上答|这一句|最后一(?:次|句)|只能选|不许/.test(text);
}

// 提示和选项过期是两份实测记录里最刺眼的一条：名字早报过，还写「先问她是谁」；
// 人已经离开教堂，选项里还挂着「清理长椅上的蜡」。所以每条建议都要过一遍「这件事还成立吗」。
function staleCue(text: string | null | undefined, state: GameState, pressing: boolean): boolean {
  if (!text) return true;
  if (/歇口气|准备点什么|留杯茶|休息/.test(text) && pressing) return true;
  const topics = askTopics(text);
  if (topics.length && topics.every((topic) => topicSettled(state, topic))) return true;
  // 名字已经知道了，还劝玩家去问她是谁。
  if (/问她是谁|先问她|问她叫什么|她叫什么名字/.test(text) && knowsName(state, "shirou", "saber")) return true;
  // 已经离开的地方，不要再给「在这儿做点什么」的选项。
  if (/清理|长椅上的蜡|告解室/.test(text) && state.background !== "church") return true;
  if (/枪孔/.test(text) && state.fixedDone.includes("first_contact")) return true;
  return false;
}

function openAsk(state: GameState): { threadId: string; text: string } | null {
  const threads = openThreads(state);
  if (!threads.length) return null;
  const asked = new Set((state.ledger?.settled ?? []).map((item) => item.answer));
  const lines = threads.flatMap((thread) =>
    thread.asks.filter((line) => !asked.has(line)).map((line) => ({ threadId: thread.id, text: line })),
  );
  if (!lines.length) return null;
  return pick(lines, rotationKey(state));
}

export function suggestActions(state: GameState): Suggestion[] {
  if (state.phase === "ending" || state.phase === "outcast" || state.freedomResolved) return [];
  const head: Suggestion[] = [];
  const event = currentFixedEvent(state);
  const phase = event ? clockPhase(event, state.turn + 1) : null;
  const pressing = scenePressing(state);

  // 主线永远排第一：临近或到点时，先把玩家的手往事件上牵。
  if (event && (phase === "approach" || phase === "due")) {
    head.push({ id: "push", kind: "push", text: event.id === "summon" && knowsName(state,"shirou","saber") ? "当面确认契约" : event.lead });
  }

  const here = state.present.filter((id) => id !== "shirou");
  if (here.length > 0) {
    const who = pick(here, rotationKey(state));
    const line = talkLine(state, who);
    if (!staleCue(line, state, pressing)) head.push({ id: "talk:" + who, kind: "talk", text: line });
  }

  const move = moveTarget(state);
  if (move) {
    head.push({
      id: "move:" + move.place,
      kind: "move",
      text: `去${PLACE_BY_ID[move.place].name}找${moveName(state, move.who)}`,
    });
  }

  // 剩下的名额在「追问 / 查看 / 练习 / 休息」之间轮换。
  // 追问是新加的一条：两份实测记录都抱怨过「每屏只能二选一，自己想问的插不进去」。
  const urgent = phase === "approach" || phase === "due" || pressing;
  const ask = openAsk(state);
  const tail: Suggestion[] = [
    { id: "explore", kind: "explore", text: pick(EXPLORE[state.background], rotationKey(state)) },
  ];
  if (ask && !staleCue(ask.text, state, pressing) && ask.text.length <= 18) {
    tail.push({ id: "ask:" + ask.threadId, kind: "ask", text: ask.text });
  }
  const train = TRAIN[state.background];
  if (train && !urgent) tail.push({ id: "train", kind: "train", text: train });
  const rest = REST[state.background];
  if (rest && !urgent) tail.push({ id: "rest", kind: "rest", text: rest });

  const room = 4 - head.length;
  if (room >= tail.length) head.push(...tail);
  else if (room > 0) {
    // 名额不够时整组轮换，免得永远只留第一条（否则休息和追问一辈子轮不到）。
    for (let offset = 0; offset < room; offset += 1) head.push(tail[(rotationKey(state) + offset) % tail.length]);
  }

  // 同一屏里不要出现两条同样的建议（追问和交谈经常撞成一句）。
  const seen = new Set<string>();
  return head.filter((item) => {
    if (seen.has(item.id) || seen.has(item.text)) return false;
    seen.add(item.id);
    seen.add(item.text);
    return true;
  }).slice(0, 4);
}

function moveName(state: GameState, who: SpriteId): string {
  if (!knowsName(state, "shirou", who)) {
    if (who === "saber") return "她";
    if (who === "gilgamesh") return "金发的人";
    if (who === "lancer") return "持枪的人";
    if (who === "rider") return "楼顶的人";
    if (who === "illya") return "白发女孩";
    if (who === "berserker") return "巨人";
    if (who === "archer") return "弓兵";
    if (who === "kotomine") return "神父";
    return "那个人";
  }
  if (who === "saber" && !state.fixedDone.includes("summon")) return "她";
  return short(CAST_BY_ID[who].name);
}

// 短称呼比全名更适合塞进 18 字里。台上的剑士统一称 Saber。
function short(name: string): string {
  if (name === "言峰绮礼") return "神父";
  if (name === "伊莉雅斯菲尔") return "伊莉雅";
  return name;
}

export function nextStep(state: GameState): string | null {
  if (state.phase === "ending" || state.phase === "outcast") return null;
  if (state.freedomResolved) return null;
  if (state.phase === "freedom") return "自由之境：写下你想要的收尾";
  if (state.lastChoices.some(choice => choice.id.startsWith("split:"))) return null;
  const event = currentFixedEvent(state);
  if (!event) return "固定事件都走完了，把这一夜收尾";
  const phase = clockPhase(event, state.turn + 1);
  const remain = Math.max(0, event.deadline - state.turn);
  const lead = event.id === "summon" && knowsName(state,"shirou","saber") ? "当面确认契约" : event.lead;
  // 上一件过去之后，要交代它留下什么；实测里玩家最迷惑的就是「倒计时怎么忽然换了目标」。
  const missedId = state.missedFixed?.at(-1);
  const missed = storyEvents(state.storyPace).find((item) => item.id === missedId);
  const banner = missed && state.turn <= missed.deadline + 12 ? `上一件「${missed.title}」已经过去，${missed.absent}` : "";
  if (phase === "due") return `${banner}${event.title}：到这一拍，${lead}。${event.stakes}`;
  if (phase === "approach") return `${banner}${event.title}：${lead}（还剩 ${remain} 拍）。${event.stakes}`;
  return `${banner}${event.title}：${lead}（还剩 ${remain} 拍）。到点时，${event.stakes}`;
}

// 最后一句本身是对士郎的提问时，画面上的对白就是输入动机。
export function inputCue(state: GameState): string | null {
  if (state.phase === "ending" || state.phase === "outcast" || state.freedomResolved) return null;
  if (state.lastChoices.some(choice => choice.id.startsWith("split:"))) return DECISION_CUE;
  if (state.inputCue === DECISION_CUE) return state.inputCue;
  const last = state.lastBeats.at(-1);
  if (last?.speakerId !== "shirou" && /[？?][」”]?$/u.test(last?.text ?? "")) return null;
  // 模型这一步写的提问动机，如果问的是早就答过的事，就当它不存在（不改状态，视图保持只读）。
  const saved = state.inputCue && !staleCue(state.inputCue, state, scenePressing(state)) ? state.inputCue : null;
  if (saved) return saved;
  if (!state.turn) return OPENING_CUE;
  if (state.phase === "freedom") return "这场战争已经管不到你了。天亮以前，你还想见谁，说什么？";
  const event = currentFixedEvent(state);
  if (event && clockPhase(event, state.turn + 1) !== "free") return event.stakes + "你打算先做什么？";
  return "此刻你想做什么，或者想说什么？";
}

// 输入框的示例文字跟着场景走，等于每回合都在教玩家「可以这样写」。
export function composerPlaceholder(state: GameState): string {
  if (state.phase === "ending" || state.phase === "outcast") return "故事已经写下了";
  if (state.freedomResolved) return "故事已经写下了";
  const example = suggestActions(state)[0];
  if (!example) return "输入你要做的事，或想说的话";
  return `试着写：${example.text}`;
}

// 模型一个选项都没给时用它兜底，保证任何时候都有能点的东西。
export function guidedChoices(state: GameState): Choice[] {
  return suggestActions(state)
    .slice(0, 3)
    .map((item, index) => ({ id: "g" + (index + 1), text: item.text }));
}
