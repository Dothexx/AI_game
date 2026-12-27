import type { Choice, RawBeat, RouteKey } from "../../engine/types.js";

export const OPENING_CHOICES: Choice[] = [
  { id: "opening:cloth", text: "我去拿干净的布给她包手" },
  { id: "opening:door", text: "我先去看门上的枪孔" },
];

export const SPLIT_CHOICES: Choice[] = [
  { id: "split:power", text: "我去追查停电的源头" },
  { id: "split:search", text: "我先去找还没报平安的人" },
  { id: "split:apart", text: "我们分头行动，各顾一边" },
];

export const DECISION_CUE = "你要怎么选择？";
export const OPENING_CUE = "她的手还在流血，门上留着三个枪孔。你要怎么做？";

export const firstContactMemories: Record<string, string> = {
  "opening:cloth": "敌意压过来的时候，她握剑的那只手上还缠着你系的布条，结打在指根，被剑柄压得发白。她一直没有解开它。",
  "opening:door": "对手现身的那一刻，你想起土藏门板上那三个枪孔的高度，膝盖先于念头弯了下去。那一记攻势擦着你头顶过去，和那晚门上的痕迹一样高。",
};

interface ScriptedChoice { beats: RawBeat[]; cue?: string; route?: RouteKey }
const scripts: Record<string, ScriptedChoice> = {
  "opening:cloth": {
    beats: [
      { speakerId: "saber", portraits: { saber: "serious" }, text: "可以。包的时候别站到我和门中间。" },
      { speakerId: null, portraits: { saber: "neutral" }, text: "你把布缠了两圈。打结时她没有缩手，只把剑换到另一只手上，眼睛一直看着门。" },
    ],
    cue: "布扎紧了。你接下来想问她什么？",
  },
  "opening:door": {
    beats: [
      { speakerId: "saber", portraits: { saber: "serious" }, text: "只看，别开门。他留下这些，就是想让你害怕。" },
      { speakerId: null, portraits: { saber: "serious" }, text: "你数了门板上的孔，一共三个，高度都对着你刚才站的位置。你找来铁丝，把门闩缠紧了一圈。" },
    ],
    cue: "门闩缠好了。你现在想先问她什么？",
  },
  "split:power": {
    beats: [
      { speakerId: null, text: "你在路口站了一息。一边整条街的灯一起灭了，变压器还在响；另一边有两户门开着，里面没有人应。" },
      { speakerId: null, text: "你朝停电的街区走去。身后那两扇开着的门还黑着，今晚没能去敲。" },
      { speakerId: "saber", text: "我跟你去。没有回音的那几户，只能先欠着了。" },
    ],
    route: "rin",
  },
  "split:search": {
    beats: [
      { speakerId: null, text: "你在路口站了一息。灭灯的那一头还在响，开着门的两户却没有人应。" },
      { speakerId: null, text: "你转身往那两户跑。停电那边还黑着，追查源头的事落到了后面。" },
      { speakerId: "saber", text: "我护送你。源头若有人等着，我们会晚到一步。" },
    ],
    route: "sakura",
  },
  "split:apart": {
    beats: [
      { speakerId: null, text: "路口两边都有事。灭灯的街区还在响，没人应门的那一头更黑。" },
      { speakerId: null, text: "你们在路口分开。Saber 往卫宫宅去找还没报平安的人，停电的街区由你一个人去查。" },
      { speakerId: "saber", text: "我去宅子那边。我一时赶不回来。真有危险，就用令咒叫我。" },
    ],
    route: "saber",
  },
};

export function openingIntent(text: string): string | undefined {
  const action = text.trim().replace(/[。！!]$/u, "");
  if (/^(?:我)?(?:先|去|先去)?(?:给她包扎(?:伤口|手)?|替她包扎(?:伤口|手)?|拿(?:块|一块)?(?:干净的?)?布给她(?:包手|包扎)?)$/u.test(action)) return "opening:cloth";
  if (/^(?:我)?(?:先|去|先去)?(?:查看|检查|看一看|看看|看)(?:土藏的?)?门(?:板)?上(?:的|留下的)?枪孔$/u.test(action)) return "opening:door";
  return undefined;
}

export function scriptedChoice(id: string): ScriptedChoice | undefined {
  return scripts[id];
}
