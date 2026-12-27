import type { Beat } from "../../engine/types.js";

// 连续三次越界的固定处置。满三次由系统改写这一拍，不交给模型收尾。

export const STRIKE_LIMIT = 3;
export const REFUSE_LIMIT = 3;
// 一步以六拍为基准，导演按「最后一拍是否逼玩家开口」在三到十二拍里定长。
// 比六拍多出来的拍数把固定事件推后，少掉的拍数把固定事件提前。
export const VOICE_CYCLE = 6;
export const VOICE_MIN = 3;
export const VOICE_MAX = 12;
// 短档一日仍是 24 拍。长档按当日要演的场面给拍：追逐、裂痕和终局更长，
// 安静的日子更短。每四日之和仍是 96，所以五个固定事件的截止不动。
export const DAY_BEATS = 24;
export const ROUTE_DAYS = 16;
export const DAY_LENGTHS = [30, 18, 24, 24, 24, 30, 24, 18, 24, 24, 18, 30, 18, 18, 30, 30];
export const CHAPTER_SHORT = DAY_BEATS * 2;
export const CHAPTER_EXTENDED = DAY_BEATS * 4;

export function chapterBeats(pace?: "extended"): number {
  return pace === "extended" ? CHAPTER_EXTENDED : CHAPTER_SHORT;
}

export function dayLength(day: number, pace?: "extended"): number {
  if (pace !== "extended") return DAY_BEATS;
  const index = Math.min(DAY_LENGTHS.length, Math.max(1, day)) - 1;
  return DAY_LENGTHS[index];
}

export function dayStart(day: number, pace?: "extended"): number {
  if (pace !== "extended") return (Math.max(1, day) - 1) * DAY_BEATS;
  let sum = 0;
  for (let index = 1; index < day && index <= DAY_LENGTHS.length; index += 1) sum += DAY_LENGTHS[index - 1];
  return sum;
}

export function storyDay(turn: number, pace?: "extended"): number {
  const clock = Math.max(0, turn);
  if (pace !== "extended") return Math.min(ROUTE_DAYS, 1 + Math.floor(clock / DAY_BEATS));
  let sum = 0;
  for (let index = 0; index < DAY_LENGTHS.length; index += 1) {
    sum += DAY_LENGTHS[index];
    if (clock < sum) return index + 1;
  }
  return ROUTE_DAYS;
}
// 导演规划最长句数。一句一个意思，给编剧留台词空间。
export const PLAN_LIMIT = 10;
// 三条中断线。界外是「不属于这个世界」，胡话是「话还在，但已经连不成路」，
// 拒主线是「战争没等你」。三种都写得像冬木会发生的事，不像系统报错。
export const OUTCAST_CARD = {
  id: "outcast",
  title: "不属于世界之人",
  blurb: "冬木一直在等一句属于这里的话：去住宅街巡夜，去学园找凛，或者回答 Saber 的问题。这些路都没有人走，这场战争在这里断开了。",
  kicker: "中断",
};

export const ASYLUM_CARD = {
  id: "asylum",
  title: "教会的侧屋",
  blurb: "你的话一句接一句，却始终落不到一件能做的事上。言峰把你领进教会的侧屋，给了一张床和一碗汤。战争在门外继续，没有等你。",
  kicker: "暂留",
};

export const LEFT_BEHIND_CARD = {
  id: "left_behind",
  title: "战争先行",
  blurb: "你没有在该出手的时候出手，战机就此错过。这一夜的故事在这里中断，而这场战争仍会在你看不见的地方继续。",
  kicker: "提前结束",
};

export const SPECIAL_ENDS = [OUTCAST_CARD, ASYLUM_CARD, LEFT_BEHIND_CARD];

// 模型连续两次都没交出合格 JSON 时用这一句推进。宁可这一拍写得糙，也不能让计时停住。
export const FALLBACK_BEATS: Beat[] = [
  {
    speakerId: null,
    name: "",
    background: "warehouse",
    sprites: [],
    text: "一时间只听见自己的呼吸。刚才那句话，还没有人回答。",
  },
];

export const OUTCAST_BEATS: Beat[] = [
  {
    speakerId: null,
    name: "",
    background: "night_town",
    sprites: [],
    text: "你说的话没有落进冬木。土藏的灯还亮着，Saber 站在门边等一个指示：去住宅街巡夜，去学园找凛，或者只是问她饿不饿。",
  },
  {
    speakerId: null,
    name: "",
    background: "night_town",
    sprites: [],
    text: "这些路一条也没有被走上。夜色合拢，这场战争在这里断开，冬木不会再等这个声音。",
  },
];

export const ASYLUM_BEATS: Beat[] = [
  {
    speakerId: null,
    name: "",
    background: "shirou_house",
    sprites: ["shirou"],
    text: "你的话一句接一句，却始终落不到一件能做的事上：去追那道影子，去问凛的打算，或者回答 Saber 刚才的问题。Saber 松开了剑柄。",
  },
  {
    speakerId: "kotomine",
    name: "言峰绮礼",
    background: "church",
    sprites: ["kotomine"],
    text: "看来这位御主需要停一停。教会的侧屋有床，也有热汤。在你想清楚要做什么之前，就留在这里吧。放心，我只听告解，从不催人开口。",
  },
  {
    speakerId: null,
    name: "",
    background: "church",
    sprites: [],
    text: "教会的门在你身后关上。外面的战争照旧往下走，你坐在侧屋的床沿上，听着远处的祈祷声，一直没想好第一句该说什么。",
  },
];

export const LEFT_BEHIND_BEATS: Beat[] = [
  {
    speakerId: null,
    name: "",
    background: "night_town",
    sprites: ["shirou", "saber"],
    text: "你把正事推开了一次，又一次。今晚本可以去柳洞寺查那道结界，或者趁凛还在，把同盟谈下来。Saber 的手按在剑上。",
  },
  {
    speakerId: "saber",
    name: "Saber",
    background: "night_town",
    sprites: ["saber"],
    text: "时间到了，御主。我替你守过很多次门，可今晚这一次，你没有告诉我该往哪里去。",
  },
  {
    speakerId: null,
    name: "",
    background: "church",
    sprites: [],
    text: "那一夜的事在你缺席时发生了。等你回过神，战争已经走完，只剩一扇没有人去敲的门。",
  },
];
