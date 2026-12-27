import { CAST_BY_ID } from "../data/fate/characters.js";
import { PLACE_BY_ID } from "../data/fate/places.js";
import type { BackgroundId, GameState, SpriteId } from "./types.js";
import { SPRITE_IDS, isSpriteId } from "./types.js";

// 这一局里「已经确定的事」和「已经不在场的人」放在一处。
//
// 两份实测记录暴露的共性问题几乎都指向同一件事：服务器没有一本账。
//   - Saber 连着几十拍问「召唤我的人是不是你」，因为玩家答过的话只散记在 settledAsks 里，
//     而且只有两句窄正则认得出来；
//   - 地点栏一直写着言峰教会，人却在排水沟里，因为 scenePlace 只在命中地名表时才刷新；
//   - 骑兵报了称呼又回头问她从哪听来的、枪兵跳墙走了又靠在院角，因为没有「已离场」的记录；
//   - 玩家说「明天去看」，下一屏就到了当晚，因为没有人记住他说过的时间安排。
//
// 所以这里做四本小账：已确认的问答、已离场的人、身体与物件上的死事实、玩家说定的时间安排。
// 账本进提示词，也进校验；模型写错了由这里改，而不是整步作废再重试两分钟。

export type Ledger = {
  // 已经问过、也答过的事。topic 见 ASK_TOPICS，answer 是玩家当时那句原话。
  settled?: { topic: AskTopic; answer: string; turn: number }[];
  // 明确留在某处、或独自走掉的人。没有进场描写或呼叫，就不再回到这一场。
  away?: Partial<Record<SpriteId, { place: BackgroundId; turn: number }>>;
  // 已经做完、不要再演一遍的动作。
  done?: string[];
  // 身体与物件上写死的事：伤在哪只手、令咒几划、门上有几个枪孔。
  body?: string[];
  // 玩家自己说过的时间安排：明天、天亮、明晚这类。
  schedule?: { slot: TimeSlot; turn: number; text: string } | null;
  // 上一次以提问收尾是第几步，用来打断「每一屏都是二选一」。
  askedAt?: number;
};

export type TimeSlot = "tonight" | "dawn" | "morning" | "tomorrow" | "tomorrow_night" | "later";

// 话题表。比原来只有 contract/name 两种宽，因为实测里玩家最常被反复追问的是别人的来路、
// 手上的伤、圣杯的规矩和去不去教会。
export const ASK_TOPICS = [
  "contract",
  "name",
  "identity",
  "wound",
  "enemy",
  "grail",
  "register",
  "split",
  "sakura",
] as const;

export type AskTopic = (typeof ASK_TOPICS)[number];

const TOPIC_RE: Record<AskTopic, RegExp> = {
  contract: /是不是你|召唤我的人|唤我|唤出来|叫到这里|印记是不是|这道印记|你是我的御主|承认这份契约|契约(?:还|算|成立|要)|立约|应召/,
  name: /你叫什么|怎么称呼你|报上(?:你的)?名字|你的真名|真名叫|名字是什么/,
  identity: /你(?:到底)?是谁|从哪(?:里)?来|什么人|什么职阶|职阶是|是英灵吗/,
  wound: /(?:手|伤|血)[^。！？]{0,8}(?:怎么|疼|碍|还在|裂|包|好)|包一下|还在流血|伤得(?:重|怎么样)/,
  enemy: /持枪|枪兵|那个人(?:又|还|到底)|为什么(?:又|还)?(?:来|回来)|谁派|背后|他的御主|谁的御主/,
  grail: /圣杯(?:是|到底|怎么|为什么|能)|规矩|为什么(?:要)?(?:打|争)|争什么|怎么收尾|剩(?:下|到)一组/,
  register: /登记|签字|签名|册子|名册|要不要(?:在)?(?:册子|教会)/,
  split: /(?:守(?:在|住|着)?|追(?:上去|出去|下去)?|留(?:在|下)|回去|跟(?:我|着)?走|同行|护送)[^。！？]{0,12}(?:还是|或者)|(?:还是|或者)[^。！？]{0,12}(?:守|追|留|回去|跟)/,
  sakura: /樱[^。！？]{0,10}(?:为什么|怎么|伤|袖口|手腕|回家|晚|藏)|樱手上|樱的伤/,
};

export function askTopics(text: string): AskTopic[] {
  if (!/[？?]/.test(text) && !/吗|呢|还是|要不要|是不是/.test(text)) return [];
  return ASK_TOPICS.filter((topic) => TOPIC_RE[topic].test(text));
}

// 「这句话是不是在回答那个问题」。不做逐句语义理解，只认两件事：
//   1. 回答里出现了该话题的肯定/否定说法；
//   2. 回答与问题共享两个以上的实词。
// 两者任一成立就算答过——比原来那组窄正则宽得多，宁可信其答过，也不要让角色把同一句问三十遍。
const AFFIRM: Record<AskTopic, RegExp> = {
  contract: /是我|我是(?:你的)?御主|不是有意|我召|不是我|接下|不接|认下|承认|算数|契约|令咒|立约|好(?:的)?[，,]?我答/,
  name: /我叫|我是卫宫|卫宫士郎|名字是|叫我|士郎/,
  identity: /\bSaber\b|职阶|从者|英灵|不能说|不告诉你|秘密|不需要知道/,
  wound: /没事|不碍|一点小伤|包好|止血|还疼|已经包|不要紧|我看看/,
  enemy: /不知道|没告诉我|不肯说|问过|他说|不肯|绕开|没答/,
  grail: /不知道|说不清|规则|规矩|七个|一组|教会管|没讲/,
  register: /签|不签|登记|退出|写名|那页/,
  split: /守|追|留|回去|跟|护送|先/,
  sakura: /樱|前辈|她|袖子|手腕|伤/,
};

function words(text: string): Set<string> {
  const clean = text.replace(/[^\p{Script=Han}a-zA-Z0-9]/gu, "").toLowerCase();
  const out = new Set<string>();
  for (let i = 0; i < clean.length - 1; i += 1) out.add(clean.slice(i, i + 2));
  return out;
}

export function answerCovers(question: string, answer: string): boolean {
  const topics = askTopics(question);
  if (!topics.length) return false;
  // 回答如果本身又是一个问句，就不算答过。
  if (/[？?]/.test(answer) && !/[。！]/u.test(answer)) return false;
  if (topics.some((topic) => AFFIRM[topic].test(answer))) return true;
  const a = words(answer);
  const q = words(question);
  if (!a.size || !q.size) return false;
  let shared = 0;
  for (const gram of a) if (q.has(gram)) shared += 1;
  return shared >= Math.max(2, Math.ceil(Math.min(a.size, q.size) * 0.16));
}

// 已确认的问答：结构化一份，settledAsks 里那份旧格式也认，旧档不用迁移。
export function settledList(state: GameState): { topic: AskTopic | null; answer: string; turn: number }[] {
  const out: { topic: AskTopic | null; answer: string; turn: number }[] = [];
  for (const item of state.ledger?.settled ?? []) {
    out.push({ topic: item.topic, answer: item.answer, turn: item.turn });
  }
  for (const line of state.settledAsks ?? []) {
    const cut = line.indexOf("→");
    if (cut < 0) continue;
    const question = line.slice(0, cut);
    const answer = line.slice(cut + 1).trim();
    const topic = askTopics(question)[0] ?? null;
    if (!out.some((item) => item.answer === answer)) out.push({ topic, answer, turn: 0 });
  }
  return out;
}

export function recordSettled(state: GameState, question: string, answer: string, turn: number): AskTopic | null {
  const topic = askTopics(question)[0] ?? null;
  if (!topic || !answer.trim()) return null;
  recordTopic(state, topic, answer, turn);
  // 旧字段继续写：存档和测试都还看得见它。
  const line = question + " → " + answer.slice(0, 40);
  state.settledAsks = [...new Set([...(state.settledAsks ?? []), line])].slice(-12);
  return topic;
}

// 玩家没被问也把这件事说定了（「我就是你的御主」「我签」「我守在这儿」）。
// 实测里 Saber 会在这种时候继续追问，所以这些话要单独进账，不能只认「回答了某个问句」。
export function recordTopic(state: GameState, topic: AskTopic, answer: string, turn: number): void {
  const ledger = ensureLedger(state);
  const list = ledger.settled ?? [];
  if (list.some((item) => item.topic === topic && item.answer === answer.slice(0, 40))) return;
  list.push({ topic, answer: answer.slice(0, 40), turn });
  ledger.settled = list.slice(-10);
}

const CONFIRM: Record<AskTopic, RegExp> = {
  contract:
    /我(?:就)?是(?:你的)?御主|我(?:就)?是(?:召唤|把你召|叫你出来)的?人|是(?:我|我)(?:召|唤)|我召(?:的|唤)|契约(?:就算|已经)?成立|我(?:接|答应|认)(?:下)?(?:这份)?契约|我不会(?:拿|用)(?:这几道|令咒)/,
  name: /我叫(?:卫宫)?士郎|我是卫宫士郎|我的名字是/,
  identity: /我只想知道你(?:是谁|从哪)/,
  wound: /我先(?:替你|给你|帮你)?包|我看看你的手|先(?:把|替|给).{0,6}(?:包上|包扎)/,
  enemy: /我问(?:他|你)(?:为什么|是谁)/,
  grail: /(?:七个|七名)御主|圣杯(?:是|能)/,
  register: /我(?:签|登记|不签|退出这场|退出)/,
  split: /我(?:留下|守在这里|去追|跟你走|陪你去)/,
  sakura: /我(?:送|陪)(?:你|樱)|樱(?:你|她)(?:别|先)/,
};

export function playerConfirms(text: string): AskTopic[] {
  if (!text) return [];
  if (/[？?]/.test(text) && !/。/.test(text)) return [];
  return ASK_TOPICS.filter((topic) => CONFIRM[topic].test(text));
}

export function topicSettled(state: GameState, topic: AskTopic): boolean {
  return settledList(state).some((item) => item.topic === topic);
}

export function settledAnswer(state: GameState, topic: AskTopic): string | null {
  const found = settledList(state).find((item) => item.topic === topic && item.answer);
  return found?.answer ?? null;
}

// ——— 离场账 ———

export function noteAway(state: GameState, ids: SpriteId[], place: BackgroundId, turn: number): void {
  if (!ids.length) return;
  const ledger = ensureLedger(state);
  const away = { ...(ledger.away ?? {}) };
  for (const id of ids) {
    if (id === "shirou") continue;
    away[id] = { place, turn };
  }
  ledger.away = away;
}

export function clearAway(state: GameState, ids: SpriteId[]): void {
  const ledger = state.ledger;
  if (!ledger?.away) return;
  const away = { ...ledger.away };
  let changed = false;
  for (const id of ids) {
    if (away[id]) {
      delete away[id];
      changed = true;
    }
  }
  if (changed) ledger.away = away;
}

export function awayOf(state: GameState, id: SpriteId): { place: BackgroundId; turn: number } | null {
  const found = state.ledger?.away?.[id];
  return found ?? null;
}

// ——— 身体与物件的死事实 ———

// 一句正文写到伤/血/绷带时，把左右手记下来；写到令咒时记道数。
// 只用来在提示词里重申，不改变正文。
export function noteBody(state: GameState, beats: { text: string; speakerId: SpriteId | null }[]): void {
  const ledger = ensureLedger(state);
  const body = [...(ledger.body ?? [])];
  const push = (line: string) => {
    if (!body.includes(line)) body.push(line);
  };
  for (const beat of beats) {
    const text = beat.text;
    if (/Saber|少女|她/.test(text) || beat.speakerId === "saber") {
      if (/左手/.test(text) && /伤|血|绷带|布条|划开|口子/.test(text)) push("Saber 的伤在右手掌背，不是左手。");
      if (/右手/.test(text) && /伤|血|绷带|布条|划开|口子/.test(text)) push("Saber 的伤在右手掌背。");
    }
    if (/令咒|红痕|印记/.test(text) && /左手|右手/.test(text)) {
      if (/右手/.test(text)) push("令咒在士郎左手背，不是右手。");
      else push("令咒在士郎左手背，一共三道。");
    }
    if (/枪孔/.test(text)) {
      const four = /(?:四个|四道|4\s*个|六(?:个|道))[^。！？]{0,4}(?:枪孔|孔)/.test(text);
      if (four) push("土藏门板上的枪孔是三个。");
    }
  }
  ledger.body = body.slice(-8);
}

// ——— 时间安排 ———

const SCHEDULE_RE: { slot: TimeSlot; re: RegExp }[] = [
  { slot: "tomorrow_night", re: /明晚|明天晚上|明夜/ },
  { slot: "tomorrow", re: /明天|明日|明早|明晨/ },
  { slot: "dawn", re: /天亮|天一亮|拂晓|破晓之前/ },
  { slot: "morning", re: /早上|上午|一早/ },
  { slot: "tonight", re: /今晚|今夜|今天晚上/ },
  { slot: "later", re: /等(?:一会儿|一下|会)|待会儿|待会|晚点|再等/ },
];

export function readSchedule(text: string): { slot: TimeSlot; text: string } | null {
  if (!text) return null;
  // 只认玩家在安排一件事，不认问句和假设。
  if (/[？?]/.test(text) && !/(?:先|等|要|得|再)/.test(text)) return null;
  if (/如果|假如|要是|万一|要不要|是不是/.test(text)) return null;
  const sentence = text.split(/[。！？!?；;\n]/u).find((part) => SCHEDULE_RE.some((item) => item.re.test(part)));
  if (!sentence) return null;
  const slot = SCHEDULE_RE.find((item) => item.re.test(sentence))!.slot;
  return { slot, text: sentence.trim().slice(0, 40) };
}

export function noteSchedule(state: GameState, text: string, turn: number): void {
  if (state.phase !== "playing") return;
  const found = readSchedule(text);
  if (!found) return;
  const ledger = ensureLedger(state);
  ledger.schedule = { slot: found.slot, turn, text: found.text };
}

const SLOT_LABEL: Record<TimeSlot, string> = {
  tonight: "今夜",
  dawn: "天亮",
  morning: "早上",
  tomorrow: "明天",
  tomorrow_night: "明晚",
  later: "等一会儿",
};

export function scheduleHint(state: GameState, clock: number): string {
  const schedule = state.ledger?.schedule;
  if (!schedule) return "";
  // 过了三整步还没兑现，就不再拿它压正文——玩家可能自己改了主意。
  if (clock - schedule.turn > 24) return "";
  return `玩家说过的时间安排：「${schedule.text}」（${SLOT_LABEL[schedule.slot]}）。${
    ["dawn", "tomorrow", "morning", "tomorrow_night"].includes(schedule.slot)
      ? "正文停在这一夜，不要写到" + SLOT_LABEL[schedule.slot] + "以后；换场次之前先写清这段时间过去了。"
      : "按这个时间推进，不要提前跳到别的场次。"
  }`;
}

// ——— 已完成动作 ———

export function markDone(state: GameState, ids: string[]): void {
  if (!ids.length) return;
  const ledger = ensureLedger(state);
  ledger.done = [...new Set([...(ledger.done ?? []), ...ids])].slice(-24);
}

export function isDone(state: GameState, id: string): boolean {
  return (state.ledger?.done ?? []).includes(id);
}

// ——— 账本初始化与迁移 ———

export function ensureLedger(state: GameState): Ledger {
  state.ledger ??= {};
  const ledger = state.ledger;
  if (!Array.isArray(ledger.settled)) ledger.settled = [];
  if (!Array.isArray(ledger.done)) ledger.done = [];
  if (!Array.isArray(ledger.body)) ledger.body = [];
  if (ledger.away == null) ledger.away = {};
  for (const key of Object.keys(ledger.away)) if (!isSpriteId(key)) delete ledger.away[key as SpriteId];
  return ledger;
}

// 提示词里的账本段。短、可核对、只写已经发生过的事。
export function ledgerBlock(state: GameState): string {
  const ledger = ensureLedger(state);
  const lines: string[] = [];
  const settled = settledList(state).filter((item) => item.topic);
  if (settled.length) {
    const uniq = new Map<AskTopic, string>();
    for (const item of settled) if (item.topic && !uniq.has(item.topic)) uniq.set(item.topic, item.answer);
    const label: Record<AskTopic, string> = {
      contract: "契约/召唤",
      name: "名字",
      identity: "她的来路",
      wound: "她的伤",
      enemy: "持枪的人为什么来",
      grail: "圣杯的规矩",
      register: "教会登记",
      split: "守还是追",
      sakura: "樱的事",
    };
    lines.push("已确认，不得再问：" + [...uniq.entries()].map(([topic, answer]) => `${label[topic]}（${answer}）`).join("；"));
  }
  const away = Object.entries(ledger.away ?? {}) as [SpriteId, { place: BackgroundId; turn: number }][];
  if (away.length) {
    lines.push("已经不在这一场：" + away.map(([id, item]) => `${CAST_BY_ID[id].name}留在${PLACE_BY_ID[item.place].name}`).join("、") + "。没有呼叫或进场描写，不要让他/她出现，也不要给台词。");
  }
  if (ledger.done?.length) {
    lines.push("已经做过，不要再演一遍：" + ledger.done.slice(-8).join("、"));
  }
  if (ledger.body?.length) {
    lines.push("身体与物件的事实：" + ledger.body.join(" "));
  }
  const schedule = scheduleHint(state, state.turn);
  if (schedule) lines.push(schedule);
  return lines.join("\n");
}
