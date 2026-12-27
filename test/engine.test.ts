import { detectScene, detectTravel, judgePlace, planPlace, placeNote, whoLeft } from "../src/engine/place-agent.js";
import fs from "node:fs";
import path from "node:path";
import { RUNTIME } from "../src/config.js";
import { planCast } from "../src/engine/character-agent.js";
import { createMemorySlots, upgradeMemorySlots } from "../src/engine/memory.js";
import { initialState } from "../src/engine/store.js";
import { availableScenes } from "../src/data/fate/interludes.js";
import { hearName } from "../src/engine/acquaintances.js";
import { knowledgeBrief, resolveKnowledge } from "../src/engine/knowledge.js";
import { relevantPromises, rememberPromise } from "../src/engine/promises.js";
import { setCursor } from "../src/engine/store.js";
import { sceneHud, toClient } from "../src/engine/view.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { CAST } from "../src/data/fate/characters.js";
import { ENDINGS, pickEnding } from "../src/data/fate/endings.js";
import { FIXED_EVENTS, clockPhase, currentFixedEvent, eventMet } from "../src/data/fate/fixed-events.js";
import { openingBeats, openingWhere } from "../src/data/fate/opening.js";
import { HOME } from "../src/data/fate/places.js";
import { CHAPTER_NAMES } from "../src/data/fate/world.js";
import { composerPlaceholder, guidedChoices, inputCue, nextStep, suggestActions } from "../src/engine/guides.js";
import {
  chapterOf,
  filterFlags,
  freedomReady,
  isExplicitRejection,
  presentRule,
  pullStep,
  wantsSeal,
} from "../src/engine/rails.js";
import { normalize, normalizePlan, readActs, recordPause, resolveCycle, shouldReplan, step, stripSpeakerPrefix } from "../src/engine/director.js";
import { playerDiary } from "../src/engine/diary.js";
import { playerVoice } from "../src/engine/prompt.js";
import { PLAN_LIMIT, VOICE_CYCLE } from "../src/data/fate/discipline.js";
import { buildReferencePrompt, collectRefs, sanitizeImagePrompt } from "../src/engine/refs.js";
import { BACKGROUND_IDS, type GameState } from "../src/engine/types.js";

// 这些都是纯函数，不碰模型也不碰磁盘，所以可以离线跑：npm test

function makeState(overrides: Partial<GameState> = {}): GameState {
  const characters = {} as GameState["characters"];
  for (const def of CAST) {
    characters[def.id] = {
      id: def.id,
      emotion: "平静",
      goal: def.goal,
      traits: { ...def.traits },
      bond: def.bond,
    };
  }
  return {
    id: "11111111-1111-4111-8111-111111111111",
    turn: 0,
    chapter: 1,
    phase: "playing",
    freedomTurns: 0,
    freedomResolved: false,
    endingId: null,
    seals: 3,
    background: "warehouse",
    where: { ...HOME },
    present: ["shirou", "saber"],
    routeAffinity: { saber: 0, rin: 0, sakura: 0, illya: 0, archer: 0, gil: 0, grail: 0 },
    flags: [],
    railBreaks: 0,
    fixedDone: ["summon"],
    offworldCount: 0,
    nonsenseCount: 0,
    refuseMainline: 0,
    characters,
    memorySlots: createMemorySlots(),
    log: [],
    lastBeats: [],
    lastChoices: [],
    ...overrides,
  };
}

function allFixedDone(): string[] {
  return FIXED_EVENTS.map((event) => event.id);
}

test("章节按拍分段（短档 48 拍，长档 96 拍）", () => {
  assert.equal(chapterOf(0), 1);
  assert.equal(chapterOf(47), 1);
  assert.equal(chapterOf(48), 2);
  assert.equal(chapterOf(95), 2);
  assert.equal(chapterOf(96), 3);
  assert.equal(chapterOf(143), 3);
  assert.equal(chapterOf(144), 4);
  assert.equal(chapterOf(191), 4);
  assert.equal(chapterOf(192), 5);
  // 长篇一章 96 拍，四日一章
  assert.equal(chapterOf(0, "extended"), 1);
  assert.equal(chapterOf(95, "extended"), 1);
  assert.equal(chapterOf(96, "extended"), 2);
});

test("固定事件的计时相位（靠近窗口是截止前 6 拍）", () => {
  const first = FIXED_EVENTS.find((event) => event.id === "first_contact");
  assert.ok(first);
  assert.equal(first.approachAt, 42);
  assert.equal(first.deadline, 48);
  assert.equal(clockPhase(first, 41), "free");
  assert.equal(clockPhase(first, 42), "approach");
  assert.equal(clockPhase(first, 47), "approach");
  assert.equal(clockPhase(first, 48), "due");
  assert.equal(clockPhase(first, 49), "due");
});

test("事件达成条件看场景和在场", () => {
  const manifest = FIXED_EVENTS.find((event) => event.id === "grail_manifest");
  assert.ok(manifest);
  assert.equal(eventMet(manifest, ["shirou", "saber"], "church"), true);
  assert.equal(eventMet(manifest, ["shirou", "saber"], "warehouse"), false);
  assert.equal(eventMet(manifest, ["shirou"], "church"), false);

  const contact = FIXED_EVENTS.find((event) => event.id === "first_contact");
  assert.ok(contact);
  assert.equal(eventMet(contact, ["shirou", "saber"], "warehouse"), false);
  assert.equal(eventMet(contact, ["shirou", "saber", "rin"], "warehouse"), false);
  assert.equal(eventMet(contact, ["shirou", "saber", "lancer"], "warehouse"), true);
});

test("当前固定事件按顺序推进，自由之境没有固定事件", () => {
  assert.equal(currentFixedEvent(makeState({ fixedDone: [] }))?.id, "summon");
  assert.equal(currentFixedEvent(makeState())?.id, "first_contact");
  assert.equal(currentFixedEvent(makeState({ fixedDone: allFixedDone() })), null);
  assert.equal(currentFixedEvent(makeState({ phase: "freedom" })), null);
});

test("互相排斥的旗标不能同时成立", () => {
  const owned = makeState({ flags: ["grail_sought"] });
  assert.equal(filterFlags(owned, ["grail_rejected"]).error, "互相排斥的旗标不能同时成立");
  assert.equal(filterFlags(makeState(), ["grail_rejected", "grail_sought"]).error, "互相排斥的旗标不能同时成立");
});

test("旗标受 gate 限制、每拍最多两个、拒绝世界另记", () => {
  assert.deepEqual(filterFlags(makeState({ chapter: 1 }), ["grail_rejected"]).accepted, []);
  assert.deepEqual(filterFlags(makeState({ chapter: 3 }), ["grail_rejected"]).accepted, ["grail_rejected"]);
  assert.equal(filterFlags(makeState(), ["know_rin", "illya_met", "gil_provoked"]).accepted.length, 2);
  assert.deepEqual(filterFlags(makeState(), ["reject_rails", "不存在的旗标"]).accepted, []);
  assert.deepEqual(filterFlags(makeState({ flags: ["know_rin"] }), ["know_rin"]).accepted, []);
});

test("代价和裂痕的靠近期就能记下选择，不必等章节号跳过去", () => {
  const early = makeState({ chapter: 2, turn: 10, fixedDone: ["summon"] });
  assert.deepEqual(filterFlags(early, ["grail_rejected"]).accepted, []);
  const approach = makeState({
    storyPace: "extended",
    chapter: 2,
    turn: 186,
    fixedDone: ["summon", "first_contact"],
  });
  assert.deepEqual(filterFlags(approach, ["grail_rejected"]).accepted, ["grail_rejected"]);
  const reveal = makeState({
    storyPace: "extended",
    chapter: 3,
    turn: 282,
    fixedDone: ["summon", "first_contact", "grail_cost"],
    routeAffinity: { saber: 0, rin: 0, sakura: 0, illya: 0, archer: 3, gil: 0, grail: 0 },
  });
  assert.deepEqual(filterFlags(reveal, ["archer_revealed"]).accepted, ["archer_revealed"]);
  reveal.routeAffinity.archer = 2;
  assert.deepEqual(filterFlags(reveal, ["archer_revealed"]).accepted, []);
});

test("单拍增量放到 ±2，超了截断并记轨外", () => {
  assert.deepEqual(pullStep(0), { value: 0, overflow: false });
  assert.deepEqual(pullStep(1), { value: 1, overflow: false });
  assert.deepEqual(pullStep(2), { value: 2, overflow: false });
  assert.deepEqual(pullStep(-2), { value: -2, overflow: false });
  assert.deepEqual(pullStep(5), { value: 2, overflow: true });
  assert.deepEqual(pullStep(-9), { value: -2, overflow: true });
  assert.deepEqual(pullStep(1.9), { value: 1, overflow: false });
  assert.deepEqual(pullStep(Number.NaN), { value: 0, overflow: true });
});

test("自由之境要同时满足轨外、三线、明确拒绝", () => {
  const base = makeState({
    railBreaks: 3,
    flags: ["reject_rails"],
    routeAffinity: { saber: 1, rin: 1, sakura: 1, illya: 0, archer: 0, gil: 0, grail: 0 },
  });
  assert.equal(freedomReady(base), true);
  assert.equal(freedomReady({ ...base, railBreaks: 2 }), false);
  assert.equal(freedomReady({ ...base, flags: [] }), false);
  assert.equal(freedomReady({ ...base, routeAffinity: { ...base.routeAffinity, sakura: 0 } }), false);
});

test("一拍只能从别的地点叫来一个开口的角色", () => {
  const where = { ...HOME };
  assert.deepEqual(presentRule(["shirou"], ["saber"], where, "warehouse", false), ["shirou", "saber"]);
  assert.deepEqual(presentRule(["shirou"], ["saber", "rin", "illya"], where, "warehouse", true), [
    "shirou",
    "saber",
    "rin",
    "illya",
  ]);
  // 两个人里只有一个人开口：没开口的那个剔掉，不整轮作废（重试一次 30~90 秒）
  assert.deepEqual(
    presentRule(["shirou", "saber"], ["saber", "rin", "illya"], where, "warehouse", false, ["illya"]),
    ["shirou", "saber", "illya"],
  );
  // 两个人都开口了，才认定是把两个人搬来了
  assert.throws(
    () => presentRule(["shirou", "saber"], ["saber", "rin", "illya"], where, "warehouse", false, ["rin", "illya"]),
    /一拍只能/,
  );
});

test("玩家原话里的拒绝与令咒", () => {
  assert.equal(isExplicitRejection("我不接受这些结局"), true);
  assert.equal(isExplicitRejection("我想进自由之境"), true);
  assert.equal(isExplicitRejection("今天天气不错"), false);
  assert.equal(wantsSeal("用令咒让 Saber 停下"), true);
  assert.equal(wantsSeal("回家做饭"), false);
});

test("十二条结局 + 自由之境，id 不重复", () => {
  assert.equal(ENDINGS.length, 12);
  assert.equal(new Set(ENDINGS.map((ending) => ending.id)).size, 12);
});

test("固定事件走完后一定有结局，不会停在半路", () => {
  for (let chapter = 1; chapter <= 5; chapter += 1) {
    const state = makeState({ chapter, fixedDone: allFixedDone() });
    const ending = pickEnding(state);
    assert.ok(ending, `第 ${chapter} 章没有任何结局可结`);
  }
  const blank = makeState({ chapter: 5, fixedDone: allFixedDone() });
  assert.equal(pickEnding(blank)?.id, "empty_victory");
});

test("权重高的结局优先", () => {
  const state = makeState({ chapter: 4, flags: ["know_saber_name", "grail_rejected"] });
  state.routeAffinity.saber = 5;
  state.characters.saber.bond = 6;
  assert.equal(pickEnding(state)?.id, "fate_promise");
  state.interludes = ["rin_pact"];
  assert.equal(pickEnding(state)?.id, "fate_stay");
});

test("凛羁绊刚好为 2 时走继承，压到 1 才走理想的尽头", () => {
  const state = makeState({ chapter: 4, flags: ["ideal_affirmed", "ideal_cracked", "archer_revealed"] });
  state.routeAffinity.archer = 3;
  state.routeAffinity.rin = 2;
  state.characters.rin.bond = 2;
  assert.equal(pickEnding(state)?.id, "ubw_inherit");
  state.characters.rin.bond = 1;
  assert.equal(pickEnding(state)?.id, "ubw_alone");
});

// 模型输出这一侧：把提示词里承诺的形状喂进来，确认解析端真的收得下。
function actRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    background: "warehouse",
    sprites: ["saber"],
    present: ["shirou", "saber"],
    beats: [
      { speakerId: null, text: "仓库里的灯晃了一下。" },
      { speakerId: "saber", text: "回答我。你就是召唤我的人？" },
    ],
    choices: [{ id: "c1", text: "先问她是谁" }],
    affinity: { saber: 1 },
    bonds: { saber: 1 },
    flagsAdd: [],
    traitDelta: { saber: { doubt: 1 } },
    emotions: { saber: "警惕" },
    clamped: false,
    useSeal: false,
    freedomResolved: false,
    playerFit: "story",
    fixedEventAdvance: false,
    attracted: ["saber"],
    refusedMainline: false,
    ...overrides,
  };
}

const extraLines = ["我先去门口。","我听见了。","我们一起走。"];
const extraActs = () => extraLines.map(line => actRecord({line}));

test("六拍的 acts 能被解析成导演输出", () => {
  const raw = JSON.stringify({ acts: [actRecord(), actRecord({ line: "我先把剑收起来" }), actRecord({ line: "那么先说说这里是什么地方" }), ...extraActs()] });
  const records = readActs(raw);
  assert.equal(records.length, 6);

  const state = makeState();
  const first = normalize(state, records[0], "先告诉我你是谁", 0);
  assert.equal(first.line, null);
  assert.equal(first.playerFit, "story");
  assert.deepEqual(first.affinity, { saber: 1 });

  const second = normalize(state, records[1], "我先把剑收起来", 1);
  assert.equal(second.line, "我先把剑收起来");
});

test("旧写法（根对象是扁平单拍）在解析这一步就被拒绝", () => {
  assert.throws(() => readActs(JSON.stringify({ background: "warehouse", beats: [] })), /acts 需要/);
  assert.throws(() => readActs(JSON.stringify({ acts: Array.from({length:13}, () => actRecord()) })), /acts 需要/);
});

test("越界的数值会被截断并标记 clamped", () => {
  const state = makeState();
  const output = normalize(state, actRecord({ affinity: { saber: 9 } }), "试试", 0);
  assert.equal(output.affinity.saber, 2);
  assert.equal(output.clamped, true);
});

test("未知角色会被挡住；开口却没写入场的人由服务器补上", () => {
  const state = makeState();
  assert.throws(() => normalize(state, actRecord({ sprites: ["nobody"] }), "试试", 0), /未知角色/);
  const output = normalize(state, actRecord({
    sprites: ["saber"],
    beats: [
      { speakerId: null, text: "门外有人应了一声。" },
      { speakerId: "rin", text: "你在叫谁。" },
    ],
  }), "向门外的人影喊话", 0);
  assert.ok(output.present.includes("rin"));
  assert.ok(output.sprites.includes("rin"));
  assert.equal(output.beats.some((beat) => beat.speakerId === "rin" && beat.text === "你在叫谁。"), true);
  const faced = normalize(state, actRecord({ portraits: { saber: "angry", archer: "shy", rin: "nope" } }), "试试", 0);
  assert.equal(faced.portraits?.saber, "angry");
  assert.equal(faced.portraits?.archer, undefined);
  assert.equal(faced.portraits?.rin, undefined);
});

test("下调后的门槛在一次正常推进里够得着", () => {
  // 走剑线：两拍各 +2 就能到 fate_promise 要求的剑倾向 3，四拍能到 fate_stay 的 4。
  const state = makeState({ chapter: 4, flags: ["grail_rejected"] });
  state.routeAffinity.saber = 2;
  state.characters.saber.bond = 2;
  assert.equal(pickEnding(state)?.id, "empty_victory");
  state.routeAffinity.saber = 3;
  state.characters.saber.bond = 3;
  assert.equal(pickEnding(state)?.id, "fate_promise");
});


test("六拍按出现顺序结算状态，导演指定的插图只登记一张", () => {
  const state = makeState({ storyPace: "extended" });
  const records = [
    actRecord(),
    actRecord({ line:"我们先休息。" }), actRecord({ line:"等天亮再走。" }), ...extraActs(),
  ];
  const shot = {
    scene: "仓库门前，两个人停下脚步",
    characters: "骑士少女看着少年，手里还握着剑",
    atmosphere: "夜色冷，灯火暖",
    caption: "门前约定",
    cast: ["saber" as const],
    place: "warehouse" as const,
    at: 2,
    hold: 2,
  };
  const { lines } = resolveCycle(state, records, "我答应保护你", undefined, shot);
  assert.equal(state.turn, 6);
  assert.equal(state.gallery?.length, 1);
  assert.equal(lines[1].shot, null);
  assert.equal(lines[3].shot?.image, state.gallery?.[0].image);
  assert.equal(lines[8].shot?.image, state.gallery?.[0].image);
  assert.equal(lines[9].shot, null);
  assert.equal(lines.filter((line) => line.shot).length, 6);
  assert.match(state.gallery?.[0].prompt ?? "", /仓库门前/);
  assert.deepEqual(lines.filter(line => line.hud).map(line => line.hud!.rails.clock), [0,1,1,2,2,3,3,4,4,5,5,6]);
  assert.equal(lines[1].hud?.affinity.saber, 1);
  assert.equal(state.routeAffinity.saber, 6);
  assert.deepEqual(state.memorySlots.characters.saber.promises, ["我答应保护你"]);
  state.playback = {id:"cycle-1", cursor:0, lines};
  setCursor(state,"cycle-1",4);
  const restored = toClient(state, {mode:"restore", quota:{mode:"dev",used:0,limit:null},notice:null});
  assert.equal(restored.cursor,4);
  assert.deepEqual(restored.beats,lines);
  assert.throws(() => setCursor(state,"wrong-cycle",1));
});

test("跨场景只带入相关人物的明确承诺", () => {
  const state = makeState();
  rememberPromise(state,"我答应保护你");
  state.present = ["shirou","rin"];
  assert.equal(relevantPromises(state,"看看这里"),"");
  assert.match(relevantPromises(state,"我们去找Saber"),/我答应保护你/);
  state.present = ["shirou","saber"];
  assert.match(relevantPromises(state,"你还记得吗"),/我答应保护你/);
  rememberPromise(state,"我没答应给你圣杯");
  assert.equal(state.memorySlots.characters.saber.promises?.length,1);
});

test("日常互动本地结算一次，玩家原话只进回想", async () => {
  const state = initialState();
  state.fixedDone.push("summon");
  hearName(state, state.present, "saber");
  state.chapter = 2;
  const scene = availableScenes(state)[0];
  assert.equal(scene.id, "latch");
  const result = await step({mode:"dev",apiKey:"offline",imageApiKey:"offline",callQuota:null},state,"","scene:latch");
  assert.equal(state.turn,1);
  assert.equal(state.log.filter(line => line.text === scene.choice).length,1);
  assert.equal(result.lines[0].inputEcho,true);
  assert.equal(result.lines.filter(line => !line.inputEcho).length,4);
  assert.ok(result.lines.some(line => line.speakerId === "saber"));
  assert.ok(!availableScenes(state).some(s => s.id === scene.id));
});

test("玩家输入即便被模型逐字重复也只留一条记录", () => {
  const state = makeState();
  const text = "你听见门口的声音了吗？";
  const record = actRecord({beats:[{speakerId:"shirou",text},{speakerId:"saber",text:"我去看看。"}]});
  const result = resolveCycle(state,[record,actRecord({line:"门还开着。"}),actRecord({line:"先别走远。"}),...extraActs()],text);
  assert.equal(result.lines.filter(line => line.text === text && !line.inputEcho).length,0);
  assert.equal(state.log.filter(line => line.text === text).length,1);
  assert.ok(result.lines.some(line => line.text === "门还开着。" && !line.inputEcho));
});

test("秘密逐人解锁，离场者要等知情人当面转述", () => {
  const state = makeState();
  const output = normalize(state,actRecord({beats:[{speakerId:"saber",text:"我是亚瑟王。"}]}),"你是谁",0);
  const early = resolveKnowledge(state,output,["know_saber_name"],"你是亚瑟王吗？");
  assert.deepEqual(early.flags,[]);
  assert.ok(!early.scene.some(line => line.text.includes("亚瑟王")));
  state.chapter=2;
  const reveal = resolveKnowledge(state,output,["know_saber_name"],"你愿意告诉我吗");
  assert.equal(reveal.scene[0].text,"我是亚瑟王。");
  assert.match(knowledgeBrief(state,"shirou"),/听闻/);
  assert.doesNotMatch(knowledgeBrief(state,"rin"),/亚瑟王/);
  state.present=["shirou","rin"];
  const other = {...output, present:state.present,beats:[{speakerId:"rin" as const,text:"Saber是亚瑟王。"}]};
  assert.ok(!resolveKnowledge(state,other,[],"你怎么想").scene.some(line => line.text.includes("亚瑟王")));
  resolveKnowledge(state,other,[],"Saber是亚瑟王，这是她自己告诉我的。");
  assert.match(knowledgeBrief(state,"rin"),/听闻/);
  assert.doesNotMatch(knowledgeBrief(state,"sakura"),/亚瑟王/);
});

test("长篇新档按384拍走完五个事件，短档用一半的截止", () => {
  const state=initialState();
  // 一轮输入推六拍。长篇召唤之夜在第 48 拍问完，其后 96/192/288/384。短档下一件是 48。
  assert.equal(currentFixedEvent(state)?.deadline,48);
  assert.equal(currentFixedEvent(makeState())?.deadline,48);
  const milestones:number[]=[];
  while (state.phase === "playing" && state.turn < 384) {
    const fixed=state.fixedDone.length;
    const simple={beats:[{speakerId:null,text:"灯芯轻轻响了一声。"}],playerFit:"story"};
    resolveCycle(state,[simple,{...simple,line:"先看看灯。"},{...simple,line:"把窗关上吧。"},...extraLines.map(line => ({...simple,line}))],"我守在这里");
    if (state.fixedDone.length>fixed) milestones.push(state.turn);
  }
  assert.deepEqual(milestones,[48,96,192,288,384]);
  assert.equal(state.phase,"ending");
  assert.equal(state.characters.saber.goal,"守住入口，确认御主是否安全");
  assert.deepEqual(state.missedFixed, ["grail_cost", "three_split", "grail_manifest"]);
  assert.equal(state.memorySlots.characters.saber.witnessedEvents?.length, 2);
  assert.equal(state.memorySlots.characters.sakura.witnessedEvents?.length ?? 0,0);
});

test("新游戏为十一名人物与十二个地点分配独立空槽", async () => {
  const first = initialState();
  const next = initialState();
  assert.equal(Object.keys(next.memorySlots.characters).length, 11);
  assert.equal(Object.keys(next.memorySlots.places).length, 12);
  first.fixedDone.push("summon");
  hearName(first, first.present, "saber");
  first.chapter = 2;
  await step({ mode:"dev",apiKey:"offline",imageApiKey:"offline",callQuota:null }, first, "", "scene:latch");
  assert.match(planPlace(first,"检查门闩").memory.join(" "), /门闩/);
  assert.deepEqual(planPlace(first,"看看这里","forest").memory, []);
  assert.match(placeNote({...first,background:"forest"},"去仓库","warehouse"), /仓库现场记录/);
  assert.match(planCast(first).find(agent => agent.id === "saber")!.memory.join(" "), /钉子/);
  assert.deepEqual(first.memorySlots.characters.rin.episodes, []);
  assert.deepEqual(next.memorySlots, createMemorySlots());
});

test("角色阅历随快照迁移，旧章节目标不会作为初始设定载入", () => {
  const state = initialState();
  const legacy = JSON.parse(JSON.stringify(state));
  delete legacy.memorySlots;
  legacy.characters.saber.memory = ["一起修过门闩"];
  legacy.characters.saber.goal = "过时的章节目标";
  legacy.promises = {saber:["明天见"]};
  upgradeMemorySlots(legacy);
  assert.deepEqual(legacy.memorySlots.characters.saber.memory, ["一起修过门闩"]);
  assert.deepEqual(legacy.memorySlots.characters.saber.promises, ["明天见"]);
  assert.equal(legacy.characters.saber.goal, state.characters.saber.goal);
  assert.deepEqual(legacy.memorySlots.places, state.memorySlots.places);
  assert.ok(!("promises" in legacy));
  assert.ok(!("memory" in legacy.characters.saber));
});

test("只推进章节和时钟不会给人物注入秘密或节点指令", () => {
  const state=initialState();
  state.present=["shirou","saber","archer","illya"];
  const before=planCast(state);
  state.chapter=4;
  state.turn=12;
  assert.deepEqual(planCast(state),before);
  assert.doesNotMatch(knowledgeBrief(state,"archer"),/未来的士郎/);
  assert.doesNotMatch(knowledgeBrief(state,"illya"),/容器/);
});

test("吸引只在临近固定事件时约束人，日常回合不再拦话", () => {
  const acts = () => [
    actRecord({ attracted: [] }),
    actRecord({ attracted: [], line: "我想先把这里的事问清楚。" }),
    actRecord({ attracted: [], line: "你把剑先收起来。" }), ...extraActs(),
  ];
  // 第 1 拍：first_contact 还是 free，saber 没被列入 attracted 也照常说
  const free = makeState({ turn: 0, storyPace: "extended" });
  assert.doesNotThrow(() => resolveCycle(free, acts(), "先告诉我你是谁", undefined));

  // 短档最初的敌手从第 42 拍靠近。这一步的后几拍跨进去，没被吸引就不能开口
  const pulled = makeState({ turn: 39 });
  assert.throws(() => resolveCycle(pulled, acts(), "先告诉我你是谁", undefined), /没有吸引到/);
});

test("代言超过 80 字在标点处截断，不再整轮作废", () => {
  const state = makeState();
  const long = "我想把这里的事说清楚。".repeat(9);
  assert.ok(long.length > 80, "构造的长句要真的超长");
  const records = [actRecord(), actRecord({ line: long }), actRecord({ line: "那就先这样。" }), ...extraActs()];
  const { lines } = resolveCycle(state, records, "先告诉我你是谁", undefined);
  const voice = lines.find(line => line.text.startsWith("我想把这里"));
  assert.ok(voice, "代言没有被写进对白（可能被 canVoice 换掉了）");
  assert.ok(voice.text.length <= 80, `代言长度 ${voice.text.length} 超过 80 字`);
  assert.ok(voice.text.endsWith("。"), "应该在句号处收住，而不是硬截断");
});

test("出图参考图：士郎不计入人物设定，最多两张人物，场景固定放最后", () => {
  assert.deepEqual(collectRefs(["shirou", "saber"], "warehouse"), [
    { kind: "character", id: "saber" },
    { kind: "scene", id: "warehouse" },
  ]);
  assert.deepEqual(collectRefs(["shirou", "saber", "rin", "sakura"], "church"), [
    { kind: "character", id: "saber" },
    { kind: "character", id: "rin" },
    { kind: "scene", id: "church" },
  ]);
  // 只有玩家自己在场时，用士郎本人当人物设定
  assert.deepEqual(collectRefs(["shirou"], "forest"), [
    { kind: "character", id: "shirou" },
    { kind: "scene", id: "forest" },
  ]);
});

test("参考图说明按图序逐张指认，顺序错位就会画错人", () => {
  const text = buildReferencePrompt(
    [{ kind: "character", id: "saber" }, { kind: "scene", id: "church" }],
    "士郎在教堂前与她说话",
  );
  assert.match(text, /图1是人物「骑士少女」的外形设定/);
  assert.match(text, /图2是场景「教堂」/);
  assert.match(text, /画面内容：少年在教堂前与她说话/);
  assert.match(text, /不要水印/);

  // 认不出的 id 直接退回纯文生图，不要给出一个错位的图序说明
  const broken = buildReferencePrompt([{ kind: "character", id: "nobody" }], "某个人");
  assert.doesNotMatch(broken, /图1/);
  assert.match(broken, /某个人/);
});

test("出图提示词必须去掉 IP 人名，否则输出会被版权审核拦下", () => {
  const text = buildReferencePrompt(
    [{ kind: "character", id: "saber" }, { kind: "scene", id: "shirou_house" }],
    "Saber 举剑挡在士郎身前，远坂凛和间桐樱在仓库门口看着",
  );
  for (const name of ["Saber", "士郎", "卫宫", "远坂", "间桐"]) {
    assert.ok(!text.includes(name), `提示词里还留着「${name}」：${text}`);
  }
  // 中性词和画面描述不能被误伤
  assert.match(text, /骑士少女/);
  assert.match(text, /举剑挡在少年身前/);
  assert.match(text, /黑发少女和/);
  assert.match(text, /后辈少女在仓库门口看着/);
  assert.match(text, /场景「老宅」/);
});

test("地名也带 IP，替换顺序要压在人名之前", () => {
  // 言峰教会 → 教堂：先替「言峰」会得到「黑衣男人教会」
  const church = buildReferencePrompt(
    [{ kind: "character", id: "saber" }, { kind: "scene", id: "church" }],
    "Saber 在言峰教会门口站着，身后是柳洞寺地下大空洞",
  );
  assert.match(church, /场景「教堂」/);
  assert.ok(!church.includes("黑衣男人教会"), church);
  for (const leaked of ["言峰", "柳洞寺", "穗群原", "艾因兹贝伦", "卫宫宅", "円蔵山", "圆藏山"]) {
    assert.ok(!church.includes(leaked), `提示词里还留着「${leaked}」：${church}`);
  }
  assert.match(church, /地下大空洞/);

  const places: [string, string][] = [
    ["church", "教堂"],
    ["cavern", "地下大空洞"],
    ["forest", "森林"],
    ["school_gate", "学园"],
    ["shirou_house", "老宅"],
    ["warehouse", "仓库"],
    ["night_town", "住宅街"],
  ];
  for (const [id, expected] of places) {
    const text = buildReferencePrompt([{ kind: "scene", id }], "空景");
    assert.match(text, new RegExp(`场景「${expected}」`), `${id} 的地名没有被换成「${expected}」：${text}`);
  }
});

// —— 玩家引导 ——
// 「不知道输入什么」是自由输入游戏的死因。建议是本地算出来的，
// 所以必须保证：每处都有、都短、而且能被地点判定认出来（点了真的会推进那种事）。

test("问句和『看到』不会被送去别的地方，林子和回家仍然认得", () => {
  assert.equal(detectTravel("让凛先去学校，我留下。"), null);
  assert.equal(detectTravel("明天去教堂。"), null);
  assert.equal(detectTravel("你走进了教堂。"), "church");
  assert.equal(detectTravel("问樱今天怎么没回家"), null);
  assert.equal(detectTravel("我看到教堂的灯"), null);
  assert.equal(detectTravel("听到言峰教会的钟"), null);
  assert.equal(detectTravel("我想到学校看看"), null);
  assert.equal(detectTravel("去体育仓库修门"), null);
  assert.equal(detectTravel("去林子找伊莉雅"), "forest");
  assert.equal(detectTravel("我想回家"), "shirou_house");
  assert.equal(detectTravel("去我家里休息"), "shirou_house");
  assert.equal(detectTravel("你和我一起去我家里休息，先把伤养好"), "shirou_house");
  assert.equal(detectTravel("你去不去家里"), null);
  assert.deepEqual(whoLeft("他收枪，脚尖在院墙上一点，翻上檐角。", ["shirou", "saber", "lancer"]), ["lancer"]);
  assert.deepEqual(whoLeft("他把红枪扛回肩上，向后退进夜里。", ["shirou", "saber", "lancer"]), ["lancer"]);
  assert.deepEqual(whoLeft("御主，持枪的男人还在附近的黑暗里，没有走远。", ["shirou", "saber", "lancer"]), []);
  assert.equal(detectTravel("去仓库"), "warehouse");
  assert.equal(detectTravel("在林子四处看看脚印"), null);
  assert.equal(judgePlace("在林子四处看看脚印"), "explore");
});

test("每个地点都给出可点的建议，且都能被地点判定认出来", () => {
  const base = initialState();
  for (const place of BACKGROUND_IDS) {
    const state = structuredClone(base);
    state.background = place;
    state.where.shirou = place;
    const items = suggestActions(state);
    assert.ok(items.length >= 2, `${place} 只给了 ${items.length} 条建议`);
    assert.ok(items.length <= 4, `${place} 给了 ${items.length} 条建议，太多`);
    const ids = new Set(items.map((item) => item.id));
    assert.equal(ids.size, items.length, `${place} 的建议 id 有重复`);
    for (const item of items) {
      assert.ok(item.text.length <= 18, `${place} 的建议超过 18 字：${item.text}`);
      if (item.kind === "explore" || item.kind === "train" || item.kind === "rest") {
        assert.equal(judgePlace(item.text), item.kind, `「${item.text}」不会被地点判定认成 ${item.kind}`);
      }
    }
  }
});

test("主线临近时，第一建议一定是主线动作", () => {
  const state = initialState();
  state.fixedDone.push("summon");
  state.storyPace = undefined; // 短档：48 拍一章，first_contact 第 42 拍开始靠近
  state.turn = 42;
  state.chapter = chapterOf(state.turn);
  const event = currentFixedEvent(state);
  assert.ok(event);
  assert.equal(clockPhase(event, state.turn + 1), "approach");
  const items = suggestActions(state);
  assert.equal(items[0].kind, "push");
  assert.equal(items[0].text, event.lead);
});

test("学园和森林轮得到休息，交谈建议本身不是赶路", () => {
  for (const place of ["school_gate", "forest"] as const) {
    const seen = new Set<string>();
    for (let step = 0; step < 4; step += 1) {
      const state = initialState();
      state.background = place;
      state.where.shirou = place;
      state.steps = step;
      for (const item of suggestActions(state)) {
        if (item.kind === "rest") seen.add(item.text);
        if (item.kind === "talk") assert.equal(detectTravel(item.text), null, item.text);
      }
    }
    assert.equal(seen.size, 1, `${place} 没有休息建议`);
  }
});

test("开场令咒在召唤时出现，校门地图上是樱而不是凛", () => {
  const beats = openingBeats();
  assert.equal(beats[0].text.includes("令咒"), false);
  assert.equal(beats.some((beat) => beat.text.includes("体育仓库")), false);
  assert.ok(beats.some(beat => beat.background === "warehouse" && beat.text.includes("三道红痕")));
  assert.ok(beats.every(beat => !beat.text.includes("令咒")));
  assert.match(beats.at(-1)?.text ?? "", /血/);
  assert.equal(beats.find(beat => beat.speakerId === "saber")?.name, "少女");
  const fresh = initialState();
  assert.equal(fresh.fixedDone.includes("summon"), false);
  assert.equal(fresh.characters.saber.bond, 0);
  assert.equal(fresh.characters.saber.goal.includes("御主"), false);
  const talk = suggestActions(fresh).find((item) => item.kind === "talk");
  assert.ok(talk && !talk.text.includes("Saber"), talk?.text);
  assert.equal(currentFixedEvent(fresh)?.id, "summon");
  const school = beats.find((beat) => beat.sprites.includes("sakura"));
  assert.ok(school);
  const where = openingWhere(school);
  assert.equal(where.sakura, "school_gate");
  assert.equal(where.shirou, "school_gate");
  assert.notEqual(where.rin, "school_gate");
  assert.notEqual(where.archer, "school_gate");
});

test("有在场的人就给交谈建议，有人可找就给前往建议", () => {
  const state = initialState(); // 仓库，Saber 在场
  const items = suggestActions(state);
  assert.ok(items.some((item) => item.kind === "talk"), "没有交谈建议");
  assert.ok(items.some((item) => item.kind === "move"), "没有前往建议");
  const moveItem = items.find((item) => item.kind === "move");
  assert.ok(moveItem && /^去.+找.+/.test(moveItem.text), String(moveItem?.text));
});

test("下一拍提示指向当前固定事件，输入框示例跟着建议走", () => {
  const state = initialState();
  const event = currentFixedEvent(state);
  assert.ok(event);
  const next = nextStep(state);
  assert.ok(next && next.includes(event.title), String(next));
  assert.ok(next && next.includes(event.lead), String(next));
  assert.match(composerPlaceholder(state), /^试着写：/);
  assert.equal(nextStep(makeState({ phase: "ending", endingId: "empty_victory" })), null);
});

test("模型不给选项时，兜底选项同样是 3 条以内的短句", () => {
  const state = initialState();
  const choices = guidedChoices(state);
  assert.ok(choices.length > 0 && choices.length <= 3);
  for (const choice of choices) {
    assert.ok(choice.text.length <= 18, choice.text);
    assert.match(choice.id, /^g[1-3]$/);
  }
});

test("士郎名下的第三人称叙述会被改成第一人称动作", () => {
  const state = makeState();
  const record = actRecord({
    beats: [
      { speakerId: "shirou", text: "士郎把耳朵贴近门板，压低声音。" },
      { speakerId: "shirou", text: "我从门边退开半步。" },
      { speakerId: "saber", text: "Saber 挡在门口。" },
    ],
  });
  const output = normalize(state, record, "听听门外", 0);
  assert.deepEqual(output.beats.map((beat) => beat.text), [
    "把耳朵贴近门板，压低声音。",
    "我从门边退开半步。",
    "Saber 挡在门口。",
  ]);
});

test("代言句首的「士郎」也会去掉，读起来才是第一人称", () => {
  const state = makeState();
  const records = [
    actRecord(),
    actRecord({ line: "士郎把布按在她手背上。" }),
    actRecord({ line: "士郎压低声音问她。" }), ...extraActs(),
  ];
  const result = resolveCycle(state, records, "先告诉我你是谁");
  const voiced = result.lines.filter((line) => !line.inputEcho && line.speakerId === "shirou").map((line) => line.text);
  assert.deepEqual(voiced, ["把布按在她手背上。", "压低声音问她。", ...extraLines]);
});

test("模型写在台词里的名字前缀要削掉，但不能削坏正文", () => {
  assert.equal(stripSpeakerPrefix("卫宫士郎：伤口没事，就是擦破的。"), "伤口没事，就是擦破的。");
  assert.equal(stripSpeakerPrefix("Saber：「布可以给我。」"), "「布可以给我。」");
  assert.equal(stripSpeakerPrefix("【远坂凛】听好了。"), "听好了。");
  assert.equal(stripSpeakerPrefix("旁白: 灯泡轻轻晃了一下。"), "灯泡轻轻晃了一下。");
  assert.equal(stripSpeakerPrefix("凛：这不算什么。"), "这不算什么。");
  // 句子中间的名字、以及本来就正常的正文都不动
  assert.equal(stripSpeakerPrefix("我问 Saber：门外是什么声音"), "我问 Saber：门外是什么声音");
  assert.equal(stripSpeakerPrefix("门闩这一次滑到底了。"), "门闩这一次滑到底了。");
});

test("建议会随拍数轮换，不会每拍都给同一句", () => {
  const state = initialState();
  const first = suggestActions(state).map((item) => item.text).join("|");
  state.steps = 1;
  const second = suggestActions(state).map((item) => item.text).join("|");
  state.steps = 2;
  const third = suggestActions(state).map((item) => item.text).join("|");
  assert.notEqual(first, second, "第 1 拍和第 2 拍的建议完全一样");
  assert.notEqual(second, third, "第 2 拍和第 3 拍的建议完全一样");
});

test("每提交一次行动，拍数 +1", async () => {
  const state = initialState();
  state.fixedDone.push("summon");
  state.chapter = 2;
  assert.equal(state.steps, 0);
  const result = await step({ mode: "dev", apiKey: "offline", imageApiKey: "offline", callQuota: null } as never, state, "", "scene:latch");
  assert.ok(result);
  assert.equal(state.steps, 1);
});

test("章节标题和固定事件落在同一拍上", () => {
  for (const event of FIXED_EVENTS) {
    if (event.deadline === 0) continue;
    assert.equal(CHAPTER_NAMES[chapterOf(event.deadline)], event.title,
      `${event.title} 到点时章节名对不上：${CHAPTER_NAMES[chapterOf(event.deadline)]}`);
    // 长篇把截止翻倍，章节长度也翻倍，两边必须仍然对齐
    assert.equal(CHAPTER_NAMES[chapterOf(event.deadline * 2, "extended")], event.title,
      `${event.title} 在长篇节奏下章节名对不上`);
  }
});

// —— 三段流水线：暂停判断 → 导演规划 → 对话生成 ——
// 这三段都是网络调用，测试只钉住纯逻辑那几层：计划校验、重排冷却、暂停入库、配额单位。

test("导演规划：容许引号与多句，超限截断而不是判非法", () => {
  assert.deepEqual(normalizePlan(["Saber 收下布，却不离开门口半步"]), ["Saber 收下布，却不离开门口半步"]);
  // 这两句以前会被判非法（一句里出现句号后还有字），一判就是整轮失败
  assert.equal(normalizePlan(["Saber 说「别动。」然后侧身挡在门前"]).length, 1);
  assert.equal(normalizePlan(["他问：你知道圣杯战争吗？士郎答不上来。"]).length, 1);
  assert.equal(normalizePlan(Array.from({ length: 14 }, (_, i) => `第 ${i + 1} 步`)).length, PLAN_LIMIT);
  const long = normalizePlan(["很长的计划".repeat(40)]);
  assert.ok(long[0].length <= 130, `单句没有被截断：${long[0].length}`);
  assert.throws(() => normalizePlan([]), /空/);
  assert.throws(() => normalizePlan("不是数组"), /数组/);
  assert.throws(() => normalizePlan([{ text: "对象" }]), /空/);
});

test("改线即时重排，到点事件主动重排", () => {
  const state = initialState();
  state.storyPace = undefined;
  state.fixedDone = ["summon", "first_contact"]; // 下一件事 grail_cost，短档截止 96
  state.turn = 0;
  state.planTurn = 0;
  // 开场计划不是对着这句玩家的话排的，第一句对不上就可以改
  assert.equal(shouldReplan(state, true), true);
  assert.equal(shouldReplan(state, false), false, "快模型说不改就一定不改");
  // 3 拍计划也允许立即改线
  state.turn = 6;
  state.planTurn = 6;
  state.planSpan = 3;
  assert.equal(shouldReplan(state, true), true);
  // 这 3 拍走完就可以改，不必再等满 6 拍
  state.turn = 9;
  assert.equal(shouldReplan(state, true), true);
  // 9 拍计划同样允许立即改线
  state.planSpan = 9;
  state.turn = 12;
  assert.equal(shouldReplan(state, true), true);
  state.turn = 15;
  assert.equal(shouldReplan(state, true), true);
  // 这一轮里撞上截止点（96）时，即使判断说不用改也强制重排
  state.planTurn = 96 - VOICE_CYCLE;
  state.turn = 96 - VOICE_CYCLE;
  assert.equal(shouldReplan(state, false), true);
});

test("暂停文本进历史，但不被当成玩家说过的话", () => {
  const state = makeState({ log: [] });
  recordPause(state, "门外的铁栅栏被风碰了一下。");
  state.log.push({ name: "卫宫士郎", text: "问 Saber 门外是什么声音", origin: "player" });
  state.log.push({ name: "卫宫士郎", text: "我先把布递过去。", origin: "voice" });
  assert.equal(state.log[0].origin, "pause");
  assert.equal(state.log[0].witnesses?.length, state.present.length);
  // 只统计玩家真打的那一句：长句、陈述；代言和暂停都不算
  assert.equal(playerVoice(state), "长句陈述");
});

test("配额按一次玩家输入扣，不按模型调用", async () => {
  const file = path.join(RUNTIME, "quota.json");
  const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  try {
    fs.mkdirSync(RUNTIME, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ used: 0 }), "utf8");
    const state = initialState();
    state.fixedDone.push("summon");
    state.chapter = 2;
    // 本地互动（不调模型）也照样算一次输入
    const scene = availableScenes(state)[0];
    assert.ok(scene);
    const config = { mode: "prod", callQuota: 1 } as never;
    await step(config, state, "", "scene:" + scene.id);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).used, 1);
    await assert.rejects(() => step(config, state, "", "scene:" + scene.id), /额度已用尽/);
  } finally {
    if (before == null) fs.rmSync(file, { force: true });
    else fs.writeFileSync(file, before, "utf8");
  }
});

test("人走到河堤时地点栏跟着改，没出场的人不留在名单里", () => {
  assert.deepEqual(detectScene("你们走到河堤，栏杆上有新划痕。"), { id: "riverside", label: "堤岸" });
  assert.equal(detectScene("明天去河堤看看？"), null);
  const state = makeState({
    background: "shirou_house",
    present: ["shirou", "saber", "sakura", "gilgamesh"],
    where: { ...makeState().where, shirou: "shirou_house", saber: "shirou_house", sakura: "shirou_house", gilgamesh: "shirou_house" },
  });
  const beat = (line?: string) => ({
    playerFit: "story",
    present: ["shirou", "saber", "sakura", "gilgamesh"],
    beats: [{ speakerId: null, text: "你们走到河堤，栏杆上有一道新划痕。" }],
    ...(line ? { line } : {}),
  });
  resolveCycle(state, [beat(), beat("先别靠近。"), beat("我看着栏杆。"), beat("风很大。"), beat("先站着。"), beat("我看着水。")], "我走到河堤。");
  assert.equal(state.background, "riverside");
  assert.equal(sceneHud(state).placeName, "堤岸");
  assert.equal(state.present.includes("gilgamesh"), false);
  assert.equal(state.present.includes("sakura"), false);
  assert.equal(state.present.includes("saber"), true);
});

test("同一个问题被岔开两次后，下一屏不再把它当台词，而是换成动作", () => {
  const ask = (question: string, mark: string) => [
    { playerFit: "story", beats: [{ speakerId: null, text: mark + "门边的风停了一下。" }] },
    { playerFit: "story", line: mark + "我看着门。", beats: [{ speakerId: null, text: mark + "门缝里的风还在。" }] },
    { playerFit: "story", line: mark + "我站着。", beats: [{ speakerId: null, text: mark + "灯芯轻轻响了一声。" }] },
    { playerFit: "story", line: mark + "先别动。", beats: [{ speakerId: null, text: mark + "外面没有脚步。" }] },
    { playerFit: "story", line: mark + "我等着。", beats: [{ speakerId: null, text: mark + "剑还横在门前。" }] },
    { playerFit: "story", line: mark + "我听着。", beats: [{ speakerId: "saber", text: question }] },
  ];
  const state = makeState({ storyPace: "extended", turn: 0, fixedDone: [] });
  resolveCycle(state, ask("召唤我的人，是不是你？", "其一"), "我去把门带上。");
  resolveCycle(state, ask("这道印记是不是你的？", "其二"), "我去烧壶水。");
  resolveCycle(state, ask("你是我的御主吗？", "其三"), "我去把鞋摆正。");
  // 第三次追问不再出现：那一拍被换成她的一个动作，场面照样往前走。
  const shown = state.lastBeats.map((beat) => beat.text).join("\n");
  assert.doesNotMatch(shown, /你是我的御主吗/);
  assert.ok(state.lastBeats.length >= 1);
});

test("玩家刚刚承认契约后，不许换个说法再问", () => {
  const state = makeState({ storyPace: "extended", turn: 0, fixedDone: [] });
  resolveCycle(state, [
    actRecord(),
    actRecord({ line: "我先看着门。" }),
    actRecord({ line: "先别出声。" }),
    ...extraActs(),
  ], "是我召的，刚才也答过你了。");
  const shown = state.lastBeats.map((beat) => beat.text).join("\n");
  // 契约已经答过：这一屏不能再出现同一类追问（问句会被换成她的动作）。
  assert.doesNotMatch(shown, /是不是你|你是我的御主|承认这份契约/);
  assert.ok(state.ledger?.settled?.some((item) => item.topic === "contract"), "契约应该记进账本");
});

test("令咒写成右手或一道仍然作废，占位句改成推进旁白", () => {
  const state = makeState({ storyPace: "extended" });
  const bad = (text: string) => [{ beats: [{ speakerId: null, text }], playerFit: "story" }, { beats: [{ speakerId: null, text: "风停了一下。" }], playerFit: "story", line: "我看着。" }, { beats: [{ speakerId: null, text: "灯还亮着。" }], playerFit: "story", line: "先这样。" }, ...extraActs()];
  assert.throws(() => resolveCycle(state, bad("右手背上的红痕又烫了一下。"), "我看看手。"), /左手背/);
  // 占位句不再作废整步：它会被替换成一句真的往前走的旁白，屏幕上不会出现那句话。
  const lenient = makeState({ storyPace: "extended" });
  resolveCycle(lenient, bad("你还拼不出一个确切的答案。"), "我看看手。");
  const shown = lenient.lastBeats.map((beat) => beat.text).join("\n");
  assert.doesNotMatch(shown, /你还拼不出一个确切的答案/);
  assert.ok(lenient.lastBeats.length >= 1);
});

test("人在现场错过的事不会写成士郎不在场，日记也不收这条", () => {
  const away = makeState({
    background: "church",
    where: { ...makeState().where, shirou: "church" },
    turn: 95,
    fixedDone: ["summon"],
    storyPace: "extended",
  });
  const missed = { beats: [{ speakerId: null, text: "长椅上的烛油又冷了一点。" }], playerFit: "story" };
  resolveCycle(away, [missed, { ...missed, line: "我坐着。" }, { ...missed, line: "先别走。" }, ...extraLines.map((line) => ({ ...missed, line }))], "我留在教会。");
  assert.ok(away.missedFixed?.includes("first_contact"));
  assert.ok(away.worldNotes?.some((note) => note.includes("没有等到发问的人")));
  assert.equal(playerDiary(away).some((entry) => entry.text.includes("我不在场") || entry.text.includes("士郎不在土藏")), false);

  const here = makeState({
    background: "warehouse",
    turn: 95,
    fixedDone: ["summon"],
    storyPace: "extended",
    present: ["shirou", "saber"],
  });
  resolveCycle(here, [missed, { ...missed, line: "我坐着。" }, { ...missed, line: "先别走。" }, ...extraLines.map((line) => ({ ...missed, line }))], "我守在土藏。");
  assert.equal(here.missedFixed?.includes("first_contact") ?? false, false);
  assert.ok(here.fixedDone.includes("first_contact"));
  assert.equal(here.worldNotes?.some((note) => note.includes("不在土藏")) ?? false, false);
});

test("逼问收尾时不给休息建议，休息提示也不盖过场面", () => {
  const state = makeState({
    background: "shirou_house",
    chapter: 2,
    turn: 10,
    fixedDone: ["summon"],
    present: ["shirou", "saber"],
    where: { ...makeState().where, shirou: "shirou_house", saber: "shirou_house" },
    lastBeats: [{ speakerId: "saber", name: "Saber", text: "是现在出门，还是留下？", background: "shirou_house", sprites: ["saber"] }],
    inputCue: "能在家里歇口气、为谁准备点什么？",
  });
  assert.equal(suggestActions(state).some((item) => item.kind === "rest"), false);
  assert.equal(availableScenes(state).some((scene) => scene.id === "teacup"), false);
  assert.equal(inputCue(state), null);
});

test("没见过金发男人时，笔记不写正面对上", () => {
  const state = makeState({ flags: ["gil_provoked"] });
  assert.equal(playerDiary(state).some((entry) => entry.text.includes("正面对上")), false);
});

test("三条裂痕的下一步写明是哪三边，错过的上一件会交代一声", () => {
  const state = makeState({
    turn: 100,
    fixedDone: ["summon", "first_contact", "grail_cost"],
    missedFixed: ["grail_cost"],
    storyPace: "extended",
  });
  const line = nextStep(state);
  assert.match(line ?? "", /停电/);
  assert.match(line ?? "", /上一件「圣杯的代价」已经过去/);
});

// —— 两份实测记录里的共性问题 ——

const six = (text: string, line?: string) => [
  { playerFit: "story", beats: [{ speakerId: null, text }] },
  { playerFit: "story", line: "我看着她。", beats: [{ speakerId: null, text: "灯影在墙上挪了半寸。" }] },
  { playerFit: "story", line: "我没说话。", beats: [{ speakerId: null, text: "风从门缝里进来。" }] },
  { playerFit: "story", line: "我等着。", beats: [{ speakerId: null, text: "院子里没有别的动静。" }] },
  { playerFit: "story", line: "先这样。", beats: [{ speakerId: null, text: "她把剑收回鞘里。" }] },
  { playerFit: "story", line: line ?? "我先看看门。", beats: [{ speakerId: "saber", text: "御主，你打算怎么做？" }] },
];

test("召唤之夜按「当面确认契约」完成，不要求人还站在土藏里", () => {
  const state = makeState({
    fixedDone: [],
    storyPace: "extended",
    background: "shirou_house",
    where: { ...makeState().where, shirou: "shirou_house", saber: "shirou_house" },
    lastBeats: [{ speakerId: "saber", name: "Saber", text: "卫宫士郎。我以剑士之职阶应召而来。我再问你一次：你是我的御主吗？", background: "shirou_house", sprites: ["saber"] }],
  });
  resolveCycle(state, six("玄关的灯亮着，她把剑横在门边。"), "是，我是你的御主。我不会拿这几道印记逼你做不愿意的事。");
  assert.ok(state.fixedDone.includes("summon"), "契约当面答完了，召唤之夜就该完成");
  assert.equal(state.missedFixed?.includes("summon") ?? false, false);
  assert.ok(state.ledger?.settled?.some((item) => item.topic === "contract"));
});

test("地点栏不会显示别的区域的短名", () => {
  const state = makeState({
    background: "sewer",
    where: { ...makeState().where, shirou: "sewer", saber: "sewer" },
    scenePlace: "言峰教会",
  });
  const record = {
    playerFit: "story",
    background: "sewer",
    scenePlace: "言峰教会",
    present: ["shirou", "saber"],
    beats: [{ speakerId: null, text: "水没过脚踝，砖缝里一股冷气。" }],
  };
  resolveCycle(state, [record, { ...record, line: "我往前淌。" }, { ...record, line: "别出声。" }, { ...record, line: "我听着。" }, { ...record, line: "往前走。" }, { ...record, line: "我摸着墙。" }], "我下到排水沟里。");
  assert.notEqual(sceneHud(state).placeName, "言峰教会");
  assert.equal(sceneHud(state).placeName, "地下水道");
});

test("被留在家里的人不会因为名单里还有名字就继续出现", () => {
  const base = makeState();
  const state = makeState({
    background: "school_gate",
    present: ["shirou", "saber"],
    where: { ...base.where, shirou: "school_gate", saber: "shirou_house" },
    ledger: { settled: [], done: [], body: [], away: { saber: { place: "shirou_house", turn: 3 } } },
  });
  const record = {
    playerFit: "story",
    background: "school_gate",
    present: ["shirou", "saber"],
    beats: [{ speakerId: null, text: "校门关着，风把公告栏的纸掀起一角。" }],
  };
  resolveCycle(state, [record, { ...record, line: "我往里走。" }, { ...record, line: "我没回头。" }, { ...record, line: "我停下来。" }, { ...record, line: "我看看墙。" }, { ...record, line: "我先站着。" }], "我一个人去学校。");
  assert.equal(state.present.includes("saber"), false, "她留在家里，名单里不该有她");
});

test("玩家说过明天，正文就不能跳到第二天", () => {
  const state = makeState({ storyPace: "extended", present: ["shirou", "saber"] });
  const record = {
    playerFit: "story",
    background: "shirou_house",
    present: ["shirou", "saber"],
    beats: [{ speakerId: null, text: "第二天早上，院子里起了雾。" }],
  };
  resolveCycle(state, [record, { ...record, line: "我起了床。" }, { ...record, line: "我先洗脸。" }, { ...record, line: "我推开窗。" }, { ...record, line: "我下楼。" }, { ...record, line: "我去厨房。" }], "明天我再去土藏看看，今晚先睡。");
  assert.equal(state.ledger?.schedule?.slot, "tomorrow");
  assert.equal(state.lastBeats.some((beat) => /第二天|早上/.test(beat.text)), false);
});

test("固定事件没走完时不会在半路结算结局", () => {
  const state = makeState({
    turn: 288,
    storyPace: "extended",
    fixedDone: allFixedDone(),
    chapter: 4,
  });
  const record = {
    playerFit: "story",
    background: "shirou_house",
    beats: [{ speakerId: null, text: "夜还没走完。" }],
  };
  resolveCycle(state, [record, { ...record, line: "我坐着。" }, { ...record, line: "我等着。" }, { ...record, line: "我不走。" }, { ...record, line: "我听着。" }, { ...record, line: "我看灯。" }], "我在屋里等天亮。");
  assert.notEqual(state.phase, "ending", "第 288 拍不该结算，圣杯显现还没到窗口");
});



