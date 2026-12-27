import { allowedNames, introduction, meet } from "./acquaintances.js";
import { currentFixedEvent, eventMet } from "../data/fate/fixed-events.js";
import { CAST_BY_ID } from "../data/fate/characters.js";
import { FLAGS } from "../data/fate/world.js";
import type { DirectorOutput, GameState, SpriteId } from "./types.js";

interface StoryFact {
  id: string;
  label: string;
  keeper: SpriteId;
  chapter: number;
  mention: Pick<RegExp, "test">;
  flag?: string;
  revelation: string;
}

// 只豁免明确描述日常来源的泥污。杯中流出的泥即使沾在靴上，仍受揭示条件约束。
export function mentionsPollution(text: string): boolean {
  if (/圣杯.{0,10}(?:受.*污染|被污染)|此世全部之恶/.test(text)) return true;
  if (!text.includes("黑泥")) return false;
  if (/圣杯|杯中|杯里|诅咒|咒怨|污染|仪式|魔力/.test(text)) return true;
  const ordinary = /(?:雨后|雨水|泥地|泥坑|田里|路面|路边|靴底|鞋底|靴子|鞋子)[^黑泥。！？]{0,16}黑泥|黑泥[^黑泥。！？]{0,16}(?:靴底|鞋底|靴子|鞋子|泥坑|雨水)/g;
  return text.replace(ordinary, "").includes("黑泥");
}

const facts: StoryFact[] = [
  { id:"king", label:"Saber 就是曾统治不列颠的那位亚瑟王", keeper:"saber", chapter:2, flag:"know_saber_name",
    mention:/阿尔托莉雅|阿尔托利亚|亚瑟王|骑士王|不列颠的王/, revelation:"她把桌上的地图转了半圈，用指腹点住那座海岛，说出了那个名字：亚瑟王，不列颠的王。" },
  { id:"shadow", label:"樱身上的影子与间桐宅地下的东西有关", keeper:"sakura", chapter:2, flag:"saw_sakura_shadow",
    mention:/刻印虫|间桐.{0,6}(虫|阴影)|樱.{0,8}(黑影|阴影|虫)|影子.{0,5}逆着光/, revelation:"樱把手缩回袖子里。灯还亮着，她脚下的影子却先一步转过了墙角。屋里的人都看见了。" },
  { id:"archer", label:"Archer 和士郎是同一个人", keeper:"archer", chapter:4, flag:"archer_revealed",
    mention:/未来的(卫宫)?士郎|(?:Archer|弓兵|英灵|我就是|你就是).{0,6}未来的(你|我|自己)|英灵卫宫|士郎.{0,5}(未来身|未来的模样)/, revelation:"弓兵挽起袖口，露出一道旧疤，位置和你手臂上的一模一样。他亲口承认，他也曾叫卫宫士郎，只是走到了你不肯去看的那一头。" },
  { id:"vessel", label:"伊莉雅是这场仪式要用的容器", keeper:"illya", chapter:3,
    mention:/小圣杯|圣杯的?容器|伊莉雅.{0,8}容器/, revelation:"她把你的手按在自己胸口，把那个词念得很轻：小圣杯。这场仪式要借用的，就是这具身体。" },
  { id:"cost", label:"圣杯会按它自己的方式实现愿望", keeper:"kotomine", chapter:2,
    mention:/圣杯.{0,10}(扭曲愿望|以人命|需要牺牲)|许愿.{0,6}牺牲/, revelation:"有人把两张写着同一个愿望的纸摊开。为了让左边的人活下去，杯子选的办法，是让右边的人替他去死。你第一次看清，它会怎样曲解一个好愿望。" },
  { id:"pollution", label:"冬木的大圣杯早已被污染。从中涌出的黑泥是诅咒的聚合，杯中盛着的从来不是无色的魔力。", keeper:"kotomine", chapter:4,
    mention:{test:mentionsPollution}, revelation:"众人亲眼看见，圣杯里涌出的是黑泥，所过之处草木枯死，夜色发黑。这只杯子早已被污染。" },
];

function witnessed(state: GameState, who: SpriteId, fact: StoryFact): boolean {
  return Boolean(state.memorySlots.characters[who].knowledge?.some(entry => entry.fact === fact.id));
}

function learn(state: GameState, who: SpriteId, fact: StoryFact, source: "目击" | "听闻") {
  if (witnessed(state, who, fact)) return;
  state.memorySlots.characters[who].knowledge.push({fact:fact.id, turn:state.turn, source});
}

export function learnedFacts(state: GameState, who: SpriteId) {
  return (state.memorySlots.characters[who].knowledge ?? []).flatMap(entry => {
    const fact = facts.find(item => item.id === entry.fact);
    return fact ? [{ id: fact.id, label: fact.label, turn: entry.turn, source: entry.source }] : [];
  });
}

export function knowledgeBrief(state: GameState, who: SpriteId): string {
  const learned = state.memorySlots.characters[who].knowledge ?? [];
  const notes = learned.map(entry => {
    const fact = facts.find(item => item.id === entry.fact);
    return fact ? fact.label + "（第" + entry.turn + "拍" + entry.source + "）" : "";
  }).filter(Boolean);
  const events = state.memorySlots.characters[who].witnessedEvents ?? [];
  if (events.length) notes.push("亲历事件：" + events.join("、"));
  const { names, met } = state.memorySlots.characters[who].contacts;
  notes.push("知道称呼：" + names.join("、") + "；见过：" + (met.join("、") || "无") + "。见过不代表相熟，未列出的名字不得直呼。");
  return notes.join("；") || "只了解自己的经历和眼前可见的事";
}

// 旧档只有全局揭示标记。只补回主视角已读的事实，旁人的知情需有新的见证。
export function restoreKnowledge(state: GameState): void {
  state.memorySlots.characters.shirou.witnessedEvents = state.fixedDone.filter(id => id !== "summon");
  for (const fact of facts) {
    if ((fact.flag && state.flags.includes(fact.flag)) || (["cost", "pollution"].includes(fact.id) && state.fixedDone.includes("grail_manifest"))) {
      learn(state, "shirou", fact, "目击");
    }
  }
}

export function resolveKnowledge(state: GameState, output: DirectorOutput, proposed: string[], input: string) {
  const flags = [...proposed];
  const scene = output.beats.map(beat => ({...beat}));
  meet(state, output.present);
  introduction(state, "shirou", input, state.present);
  const event = currentFixedEvent(state);
  const reveals = new Set<StoryFact>();
  for (const fact of facts) {
    const gate = fact.flag ? FLAGS[fact.flag]?.gate : undefined;
    const permitted = state.chapter >= fact.chapter || !!gate?.(state);
    // 愿望会被改写、圣杯已被污染，都留到圣杯显现。初访教会只逼士郎表态。
    const sealed = fact.id === "pollution" || fact.id === "cost";
    const onSite = !!event && (eventMet(event, output.present, output.background) || !!event.backgrounds?.includes(output.background));
    const manifest = event?.id === "grail_manifest" && output.fixedEventAdvance && onSite &&
      state.chapter >= event.minChapter &&
      (state.storyPace !== "extended" || state.turn >= event.approachAt);
    const due = sealed && manifest;
    const proposedFlag = fact.flag && flags.includes(fact.flag);
    const ownerDisclosure = !sealed && output.present.includes(fact.keeper) && (proposedFlag ||
      !fact.flag && scene.some(line => line.speakerId === fact.keeper && fact.mention.test(line.text) && allowedNames(state, fact.keeper, line.text)));
    if (permitted && (due || ownerDisclosure)) reveals.add(fact);
    else if (proposedFlag) flags.splice(flags.indexOf(fact.flag!), 1);
    if (witnessed(state, "shirou", fact) && fact.mention.test(input) && !/[?？]|难道|是不是|也许|或许|可能|并非|不是/.test(input)) {
      for (const who of state.present) learn(state, who, fact, "听闻");
    }
  }

  // 不能说的句子拿掉，后面的拍照常留下。不把整段换成一句空话。
  let interrupted = false;
  const kept: typeof scene = [];
  for (const beat of scene) {
    const who = beat.speakerId ?? "shirou";
    const pieces = beat.text.split(/(?<=[。！？!?])/u).map((item) => item.trim()).filter(Boolean);
    const source = pieces.length ? pieces : [beat.text];
    const safe: string[] = [];
    for (const piece of source) {
      let sentence = piece;
      if (beat.speakerId && !allowedNames(state, who, sentence)) {
        const addressed = sentence.replace(/^(?:卫宫士郎|士郎)[，、]/u, "");
        if (addressed !== sentence && allowedNames(state, who, addressed)) sentence = addressed;
      }
      const mentioned = facts.filter((fact) => fact.mention.test(sentence));
      const blocked = !allowedNames(state, who, sentence) || mentioned.some((fact) =>
        !witnessed(state, who, fact) && !(reveals.has(fact) && (!beat.speakerId || who === fact.keeper)));
      if (blocked) {
        interrupted = true;
        continue;
      }
      safe.push(sentence);
    }
    if (!safe.length) continue;
    beat.text = safe.join("");
    kept.push(beat);
    if (beat.speakerId) introduction(state, who, beat.text, output.present);
    for (const fact of facts.filter((fact) => fact.mention.test(beat.text))) {
      if (beat.speakerId || reveals.has(fact)) {
        for (const listener of output.present) learn(state, listener, fact, beat.speakerId ? "听闻" : "目击");
        reveals.delete(fact);
      }
    }
  }
  scene.length = 0;
  scene.push(...kept);
  for (const fact of reveals) {
    if (interrupted && !fact.flag && fact.id !== "cost" && fact.id !== "pollution") continue;
    if (witnessed(state, "shirou", fact)) continue;
    scene.push({speakerId:null, text:fact.revelation});
    for (const who of output.present) learn(state, who, fact, "目击");
  }
  return { flags, scene, interrupted };
}

export function castKnowledge(state: GameState, people: SpriteId[]) {
  return [...new Set(people)].map(id => CAST_BY_ID[id].name + "：" + knowledgeBrief(state,id)).join("\n");
}


export function canVoice(state: GameState, who: SpriteId, text: string): boolean {
  return allowedNames(state, who, text) && facts.every(fact => !fact.mention.test(text) || witnessed(state,who,fact));
}
