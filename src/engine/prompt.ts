import { dayBrief } from "../data/fate/canon.js";
import { ENDINGS } from "../data/fate/endings.js";
import { CAST } from "../data/fate/characters.js";
import { canonBlock } from "../data/fate/facts.js";
import { relevantPromises } from "./promises.js";
import { atmosphere } from "../data/fate/interludes.js";
import { castKnowledge } from "./knowledge.js";
import { ledgerBlock } from "./ledger.js";
import { REFUSE_LIMIT, STRIKE_LIMIT, VOICE_MAX, VOICE_MIN } from "../data/fate/discipline.js";
import { clockPhase, currentFixedEvent } from "../data/fate/fixed-events.js";
import { mapBrief, placeNote, resolveDestination } from "./place-agent.js";
import { suggestActions } from "./guides.js";
import { FLAGS } from "../data/fate/world.js";
import { SPRITE_IDS } from "./types.js";
import type { AgentIntent, GameState } from "./types.js";

function cycleClock(state: GameState, count: number): string {
  const event = currentFixedEvent(state);
  return Array.from({ length: count }, (_, i) => i + 1)
    .map((index) => {
      const clock = state.turn + index;
      if (state.phase === "freedom") return `第${index}拍：第 ${clock} 次行动，自由之境`;
      if (!event) return `第${index}拍：第 ${clock} 次行动，固定事件已完成`;
      return `第${index}拍：计时 ${clock}/${event.deadline}（${clockPhase(event, clock)}）${clock >= event.approachAt ? event.title : ""}`;
    })
    .join("\n");
}

// 只统计玩家真正打过的字。一步里第一拍是玩家原话，后面几拍的士郎台词是代言（origin: "voice"），
// 暂停文本是旁白（origin: "pause"）。拿后两类去描述「玩家最近的说法」，
// 等于把模型自己的文风当成玩家的口吻再喂回去。
export function playerVoice(state: GameState): string {
  const lines = state.log
    .filter((line) => line.origin === "player" || (line.origin == null && line.name === "卫宫士郎"))
    .slice(-4);
  if (!lines.length) return "（玩家还没有说过话。代言用短句口语，先处理眼前的事。）";
  return lines.map(line => (line.text.length <= 12 ? "短句" : "长句") +
    (/[？?]/.test(line.text) ? "提问" : /[！!]/.test(line.text) ? "强调" : "陈述")).join("、");
}

// 语感表从 characters.ts 生成，避免同一套口癖在两个文件里各写一遍、慢慢分叉。
function voiceTable(state: GameState): string {
  const strangers = !state.fixedDone.includes("summon");
  return CAST.map((def) => {
    // 语感表是全程生效的。契约还没问清时，不能先让她把「御主」叫顺口。
    const voice = strangers && def.id === "saber"
      ? ["默认称「你」，能否叫名字以实际听到的介绍为准，契约未定时不称御主，也不报真名", ...def.voice.slice(1)]
      : def.voice;
    return `- ${def.name}：${voice.join("；")}`;
  }).join("\n");
}

export function systemPrompt(state: GameState, deep: boolean): string {
  return `你是《冬木圣杯战争》的视觉小说对白编剧，按导演给定的走向和行动逻辑写角色与士郎的台词。用中文写原创正文，只返回 JSON {"acts":[...]}。

【编剧职责】导演决定这一场发生什么，你决定玩家实际读到什么。接住玩家刚才用的词或做的事，让角色按自己的习惯回答；用一个眼前的动作或一句潜台词表现提纲里的顾虑。同一意图不要换说法重复。换地点、遇袭、有人进门或离场时，先写成玩家看得见的经过：他怎么到的、看见谁、对方做了什么，再写结果。不要用半句把赶路和结局并在一起。润色时守住行动结果、揭示顺序和玩家的决定。

【文风】正文是士郎的近距离视角：他看见、听见、摸到什么就写什么，不写别人心里的结论。
句子短，一段只写一件事。用具体的物件、声音、温度和手上的动作代替形容词。
旁白贴着士郎的感官，用第二人称「你」（如「你听见门闩响了一声」）。士郎自己的台词、代言和可点选的行动仍用第一人称「我」。
不用现代网络词，不写「与此同时」「总之」这类总结句，也不写「作为……」的自述。
中文标点一律用全角（，。？！……「」），不要混半角逗号、半角括号。
台词里不要用括号写动作——动作交给旁白那一条。
角色开口才给 speakerId，旁白一律 speakerId:null。带 speakerId 的一条，写的是这个人说出口的话，
不要在他的名下写动作、走位或心理活动。动作和台词要拆成两条：动作给 speakerId:null 的旁白，台词单独一条。
shirou 名下的 beats 只能是他开口说的话；他的动作与心理写成 speakerId:null。
text 里也不写名字，不写「名字：」这种前缀。

【世界】第五次冬木圣杯战争：七名御主召唤七名从者，最后活下来的一组得到圣杯。
圣杯在柳洞寺地下的大空洞，能实现任何愿望；教会（言峰绮礼）是监督役，教堂是中立区，不许动手。
从者是英灵，真名即弱点，所以人人都藏；宝具是生前那件事本身；御主用令咒可以强制从者一次。
魔术要隐藏，普通人不能知道这场战争：夜里的战斗会被说成停电、瓦斯泄漏、事故。
士郎是半吊子魔术师，属性剑，只会投影与强化，令咒三划。
十一名角色之外的御主与从者只作「战争还有别人在打」的背景，不进场、不给台词，也不要另造从者、宝具、地名。
玩家向门外或不在场的人出声时，用名单里的一个人从第一拍进场回应：present 和 sprites 写上他的 id，并给他台词。一拍只进来一个。

【人物语感】
${voiceTable(state)}
人物按各自的位置说话：士郎先伸手，Saber 把职责排在自己前面，凛把关心说成责备，樱不肯麻烦别人，
伊莉雅怕被当成小孩，英雄王把所有人当库藏，神父只谈代价。枪兵把打架说成消遣，骑兵话很少，狂战士只护着伊莉雅、不接话。${state.fixedDone.includes("summon")
    ? "称呼一旦定了就不要在中途换。"
    : "接土藏里的既成事实：枪被少女的剑架开，门板留下三个枪孔。问枪孔就写眼前能辨认的痕迹，孔数不能证明枪的构造或能力。双方刚见面，依每人的称呼记录和当面介绍写对白；玩家问她是谁、名字或职阶，她在本拍直接回答「你可以叫我 Saber」，真名仍保密。若旧规划要求推迟回答，以本条为准。契约在固定收尾确认；玩家还没答清之前，任何角色都不要写「契约已经成立」「你是我的御主」这类结论。"}

代言角色时遵守以下导演规则：一、不得替玩家使用令咒，令咒的每一次消耗都必须由玩家明确下令。二、不得替玩家选择或拒绝任何世界路线。三、是否向圣杯许愿、是否舍弃樱、以及任何决定剧情分路的选择，都只能由玩家本人做出；剧情推进到这类决定时，停在问题上，把选择交还给玩家，不要预设答案，也不要描写选择之后的结果。四、第一拍只能依据玩家的原话添加意向旗标，不得推测、扩写或补充玩家没有说出口的意图。
【写法】一步 ${VOICE_MIN} 到 ${VOICE_MAX} 拍，六拍是基准。导演已经指定拍数时照那个数写完，一拍一个对象。没指定时也至少写 ${VOICE_MIN} 拍：换地点、追击、进门、交手各自占拍，问话只放在最后一拍。不要在第一拍就停下来等玩家。
每换一次场次，先写清怎么到的：从哪儿出门、走了多久、路上看见什么，再写到了之后的事。玩家说过「明天再去」就留在今夜，不要写「天亮了」「第二天」。
${canonBlock()}
第一拍直接回应玩家，不复述玩家写的字，这一拍不要写 line。
从第二拍起，只有士郎这一拍自己开口，才写顶层 line，内容是他这一句说出口的话。
导演这一拍只有别人的动作、旁白，或是停下来等玩家回答时，不要写 line，也不要写空字符串。
beats 写这一拍看见的事和听者的话。line 是对象顶层的独立字符串，不可放进 beats。
每拍先发生一件看得见的事（谁动了、什么响了、谁把什么放下了），再给一句对话。每拍只写 1 至 2 句。
代言 line 只能使用士郎这一拍之前已经听过的名字和事实。还没听过就不要写进 line。
第一个回应让对方用一句话或一个动作接住玩家；随后一拍让另一个人回应这个动作，留一点停顿。
用场景里的物件和声音推进，不重复已经写过的景物。已经发生过的情节和对白不要再演一遍。角色只能接着这一场已经说出口的事往下问。没人提过的身世、火灾和圣杯规矩，不要由角色自己开题。玩家这一步指定了地点时，background 用那个地点，不要写回旧地点，也不要写人把路堵死。这一拍人走到了新的地方，background 就改成那里。present 和 sprites 只写这一拍看得见的人，不要把上一拍的名单原样抄过来。刚离场的人不要马上再进场。
每个开口的听者都要列入这一拍自己的 attracted。界外、胡话或即将触发中断只给一拍。
角色只能凭亲历、听闻、承诺和眼前可见的事说话；玩家猜的不算证据。
私事（从者的真名、樱身上的东西、弓兵是谁）没到揭示的时候，旁白、代言和选项都不能说破。
不要代玩家选择路线；终局由服务器裁定。

仅当士郎本人实际移动到新的小场景时，在该拍顶层写 scenePlace，值为屏幕显示的地点短名；background 只能取七大地图区域之一。其他角色的目的地、计划或提及的地点都不算士郎到达。
召唤经过和已确认的称呼按记录承接。包扎后只写绷带的状态。令咒在左手背，土藏门上有三个枪孔。樱住在间桐家，是常来卫宫家帮忙的学妹。
【交还玩家】经过写完之后，最后一拍才交还玩家：有人正等他的一句回答，一件事不伸手就会错过，或一个选择不说就会被别人做掉。问话出现之前的拍继续写看见的动作，不要因为可以发问就提前停。玩家已经答过的问题不要换个说法再问：用户消息里的「已确认」是硬约束，答过的事只能顺着写，不能再问一遍。让最后一句停在决定之前，不替玩家作答。安静场面可以没有抉择点，不要强行给出二选一；连续两步都以提问收尾时，这一步换成开放收尾——一个人去做自己的事、一件东西被放下、门外有动静——把话头留给玩家自己起。有明确问题时，该拍顶层 inputCue 写一句与刚才发生的事紧扣的短问句（不超过40字，第二人称）；最后一句角色对白已直接提问时可省略。单拍中断轮同样停在这个动机上。
替玩家说的话一律不写进旁白：旁白里不许出现「你说：『……』」「我问：『……』」这种引语。士郎开口就单独给一条 speakerId:shirou 的台词，写在顶层 line 里。
present 只留这一拍看得见的人。上一拍在、这一拍没有台词也没被提到的人从 present 去掉。background 跟着人实际走到的地方改，不要停在上一拍的地点。

【选项】只有最后一拍写 choices，前面几拍不要写。只有最后一拍的会被玩家看见。
choices 给 3 项，每项 18 字以内，用士郎的口吻写第一人称的短句：
一项推进主线（去哪里、找谁、问出关键的事），一项和在场的人交谈，一项调查或准备。
不要把玩家刚说过的原话当选项，也不要写「继续」「看看情况」这种没有具体动作的空话。

【表情】每一拍可带 portraits，键是这一拍在场的角色 id，值取 happy、angry、resigned、smile、serious、shy、neutral。shy 只给 saber、rin、sakura。这一拍变了脸色的人要写上，刚进场的人用他进场时的表情。不写则沿用导演分镜。
【导演记账】affinity、bonds（增量 ±2）在玩家这一步明确偏向某个人时要写上，不要一律省略；另有 emotions、traitDelta、flagsAdd（最多 2 个）、
useSeal（只限玩家明文使用令咒）。空数组、空对象、false 一律省略。
没有被吸引的人在自由活动时照常接话；只有临近或到点、且被固定事件拉着的人，才必须出现在这一拍的 attracted 里——
玩家的话没吸引到他，就让他从 present 退场并且不给台词。
计时将至才推动固定事件，完成写 fixedEventAdvance:true；临近仍拒主线写 refusedMainline:true。
playerFit 为 story/offworld/nonsense；后两类要 clamped:true 并引回剧情。
自由之境收束才写 freedomResolved:true。
出图由导演决定，对白里不要写插图。

【前三拍结构节选】把示例内容换成本局原创正文。正常一步写到动机出现的那一拍，choices 只出现在最后一拍：
{"acts":[{"playerFit":"story","attracted":["saber"],"beats":[{"speakerId":"saber","text":"首拍回应"}]},{"line":"士郎的新行动","playerFit":"story","attracted":[],"beats":[{"speakerId":null,"text":"回应这一行动的描写"}]},{"line":"士郎接着说的话","playerFit":"story","attracted":["saber"],"beats":[{"speakerId":"saber","text":"对方接话"}],"choices":[{"id":"c1","text":"问她刚才那人是谁"},{"id":"c2","text":"问她还疼不疼"},{"id":"c3","text":"看看门外有没有脚印"}]}]}
角色ID取 shirou/saber/rin/archer/sakura/illya/gilgamesh/kotomine/lancer/rider/berserker，地点ID取 warehouse/night_town/shirou_house/school_gate/church/forest/cavern/school_hall/riverside/shopping_street/matou_house/sewer。
地点按人实际走到的地方写：校舍的走廊与教室是 school_hall，河堤与桥下是 riverside，商店街与电话亭是 shopping_street，间桐宅是 matou_house，地下水道与泵房是 sewer。不要因为都发生在夜里就一律写成 night_town 或教会。

${deep
    ? "【这一拍的分量】关键场景也是每拍 1 至 2 句：一件看得见的事，再留一句没说完的话。经过不够就拆进导演给出的各拍，不要挤进同一拍。冲突的先后以导演规划为准，不要把一拍写成一段。"
    : "【这一拍的分量】日常每拍 1 至 2 句。用停顿、递物、目光和吃饭这类小事推进关系。人换了地方或刚进门，先写他怎么到的，再写坐下之后的话。"}`;
}

export function userPrompt(
  state: GameState,
  playerText: string,
  action: string,
  friction: string | null,
  intents: AgentIntent[],
  deep: boolean,
  placeId?: GameState["background"],
): string {
  // 基准六拍的一步大约 25～40 行。还按「最近 4/8 行」取样的话，只看得到上一步的最后两拍。
  // 日常取约一步、关键场面取约两步，上下文才接得上。
  const recent = state.log
    .slice(deep ? -36 : -20)
    .map(line => (line.witnesses ? "[" + line.witnesses.join("/") + "亲历]" : "[士郎的回忆]") + (line.name || "旁白") + "：" + line.text)
    .join("\n");
  const cast = intents.map(i => {
    const episodes = state.memorySlots.characters[i.id].episodes;
    const recent = episodes.at(-1);
    const earlier = episodes.slice(0,-1).reverse().find(e => e.place === state.background && e.detail !== recent?.detail);
    const recalls = [earlier, recent].filter(e => e != null).map(e => "第" + e.turn + "拍 " + e.place + "：" + e.detail);
    return [
      i.id, i.speech, i.stance, "心情：" + i.emotion, "当前目标：" + i.goal,
      "回忆：" + (recalls.join("；") || i.memory.at(-1) || "初次接触"), "兴趣：" + i.interests, "禁忌：" + i.taboos.join("、"),
    ].filter(Boolean).join(" / ");
  }).join("\n");
  const flags = state.flags.join("、") || "无";
  const event = currentFixedEvent(state);
  const clock = state.turn + 1;
  const span = state.stepBeats ?? VOICE_MAX;
  const here = resolveDestination(playerText, placeId) ?? state.background;
  const atEvent = !!event && (!event.backgrounds || event.backgrounds.includes(here));
  const fixed = event
    ? `计时 ${clock}/${event.deadline}（${clockPhase(event, clock)}）。${atEvent && clock + span - 1 >= event.approachAt ? "玩家在事件地点。本轮导演调度：" + event.title + "。" + event.must : atEvent ? "自由行动。" : "玩家不在事件地点。到点的事在原处发生，不要把人拽过去。"}`
    : state.phase === "freedom"
      ? "已进入自由之境，固定事件不再约束。"
      : "大型固定事件已全部完成，可以朝结局推进。";
  const world = (state.worldNotes ?? []).map((note) => "已发生：" + note).join("\n");
  // 主线写在最前面：模型最容易忘的不是文风，是「这一章到底要推到哪」。
  const chapterAim = event
    ? atEvent
      ? [
          `本章目标（${event.title}）：${event.lead}。玩家已在场，完成后写 fixedEventAdvance:true。`,
          `这一章的引子：${event.recap}`,
          `拖着不做的代价：${event.stakes}`,
        ].join("\n")
      : [
          `本章目标（${event.title}）在 ${event.backgrounds?.join("、") ?? "原处"} 发生，玩家这步不去。不要改他的地点，也不要写 fixedEventAdvance。`,
          `若他错过，世界上会发生：${event.absent}`,
          `错过之后另选角色、换一种做法接回下一条主线，做法由导演定。`,
          world,
        ].filter(Boolean).join("\n")
    : world;
  // 服务器建议和前端按钮是同一份，模型顺势围绕它写，玩家点完才不会觉得「点了没反应」。
  const ideas = suggestActions(state).filter((item) => item.kind !== "push").slice(0, 3);
  const ideaBlock = ideas.length
    ? "玩家可能这么写（服务器给的候选，正文不要照抄，也不要替玩家说）：\n" + ideas.map((item, index) => `${index + 1}. ${item.text}`).join("\n")
    : "";
  const destination = resolveDestination(playerText, placeId) ?? state.background;
  const people = SPRITE_IDS.filter(id => state.present.includes(id) || state.where[id] === destination);
  const allowedFlags = Object.entries(FLAGS).filter(([,flag]) => !flag.gate || flag.gate(state)).map(([key]) => key);
  let endingDirection = "";
  if (state.phase === "playing" && event?.id === "grail_manifest" && state.turn + span >= event.approachAt) {
    const leading = (["saber","rin","sakura"] as const).reduce((a,b) => state.routeAffinity[a] >= state.routeAffinity[b] ? a : b);
    const candidates = ENDINGS.filter(ending => ending.group === leading || ending.group === "other" && ending.id !== "empty_victory");
    endingDirection = "终局调度（人物不可见）：" + candidates.map(ending => ending.hint(state)).join("；");
  }
  const head = deep
    ? `章节 ${state.chapter}，这一拍是第 ${state.turn + 1} 次行动。令咒剩余 ${state.seals}。阶段 ${state.phase}。轨外次数 ${state.railBreaks}。界外 ${state.offworldCount}/${STRIKE_LIMIT}。胡话 ${state.nonsenseCount}/${STRIKE_LIMIT}。拒主线 ${state.refuseMainline}/${REFUSE_LIMIT}。
${fixed}
导演记账（不代表角色知情）：${flags}
倾向：${JSON.stringify(state.routeAffinity)}`
    : `第 ${state.turn + 1} 次行动。令咒剩余 ${state.seals}。
${fixed}
导演记账（不代表角色知情）：${flags}`;
  return `${head}
${dayBrief(state.turn, state.canonRoute, state.storyPace)}
${chapterAim}
在场：${state.present.join("、")}
${!state.fixedDone.includes("summon") ? "相识：开场时两人互不知道名字。检查各自已知称呼与本轮实际听到的介绍，未获知时称「你」。固定事件完成前不预设契约或共同往事。\n" : ""}
场景：${state.background} ${state.scenePlace ?? ""}
人物位置：
${mapBrief(state)}
${placeNote(state, playerText, resolveDestination(playerText, placeId))}
相关承诺：
${relevantPromises(state, playerText) || "无"}
已经答过、不要再问：
${(state.settledAsks ?? []).join("\n") || "无"}
${ledgerBlock(state)}
最近正文：
${recent || "（开场）"}
角色：
${cast}
每人知情范围（未列明的新来者只知自身与眼前）：
${castKnowledge(state,people)}
${endingDirection}
可用旗标（导演记账）：${allowedFlags.join("、")}
可取景的细节：${atmosphere[destination]}
${ideaBlock}
玩家原话：${playerText}
${action !== playerText ? "士郎实际会做的：" + action : ""}
${friction ? `士郎的抗拒：${friction}。正文必须写出他拒绝原话。` : "士郎没有抗拒这句原话。"}
玩家最近的说法：
${playerVoice(state)}
${state.stepBeats ? `这一步写 ${state.stepBeats} 拍` : `这一步由你定 ${VOICE_MIN} 到 ${VOICE_MAX} 拍`}的计时（六拍是基准；问话只放最后一拍，写短了事件也不会提前）：
${cycleClock(state, span)}
输出前逐项检查：${state.stepBeats
    ? `story 写 ${state.stepBeats} 拍，和导演规划一一对应`
    : `story 写 ${VOICE_MIN} 到 ${VOICE_MAX} 拍，停在最后一拍已经逼玩家开口的时候`}。士郎开口的拍才写顶层 line，他没开口就不要写 line，也不要写空字符串。每一拍都有 beats 和 playerFit，最后一拍 choices 三项且都带具体动作。`;
}
