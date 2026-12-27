import assert from "node:assert/strict";
import { test } from "node:test";
import { introduction, knowsName } from "../src/engine/acquaintances.js";
import { canVoice } from "../src/engine/knowledge.js";
import { initialState } from "../src/engine/store.js";
import { currentFixedEvent } from "../src/data/fate/fixed-events.js";
import { resolveCycle, step } from "../src/engine/director.js";
import { availableScenes, eventAftermath } from "../src/data/fate/interludes.js";
import { DECISION_CUE, OPENING_CHOICES, SPLIT_CHOICES } from "../src/data/fate/decisions.js";
import { playerDiary } from "../src/engine/diary.js";
import { ENDINGS } from "../src/data/fate/endings.js";
import { isExplicitRejection, wantsSeal } from "../src/engine/rails.js";
import type { BackgroundId, SpriteId } from "../src/engine/types.js";

const offline = { mode: "dev", callQuota: null } as const;
const reply = { beats: [{ speakerId: null, text: "屋外传来一阵风声。" }], playerFit: "story" };
const followups = ["我先听听。","再近一点。","我在这里。","我听见了。","一起走吧。"];
function cycle(first: Record<string, unknown> = {}) {
  return [{ ...reply, ...first }, ...followups.map(line => ({ ...reply, line }))];
}

test("玩家明确下令才能花令咒，代言触及决定即交回控制", () => {
  for (const text of ["令咒是什么？","我现在不用令咒","能不能用令咒让她停下","如果用令咒会怎样？","她说「用令咒命令我」。"]) {
    assert.equal(wantsSeal(text), false, text);
    const state = initialState();
    resolveCycle(state, cycle({ useSeal: true }), text);
    assert.equal(state.seals, 3, text);
  }
  const state = initialState();
  assert.equal(isExplicitRejection("自由之境是什么？"), false);
  assert.equal(isExplicitRejection("我不想进入自由之境。"), false);
  assert.equal(isExplicitRejection("她说「别替我决定」。"), false);
  const records = cycle({ useSeal: true });
  records[1] = { ...reply, line: "我动用令咒，命令你留在这里。", useSeal: true };
  resolveCycle(state, records, "我动用令咒，让她停下。");
  assert.equal(state.seals, 2);
  assert.equal(state.turn, 1);
  assert.equal(state.inputCue, DECISION_CUE);
  for (const extra of [{line:"别替我决定。"}, {line:"我留下。", flagsAdd:["sakura_abandoned"]}]) {
    const next = cycle();
    next[1] = { ...reply, ...extra };
    resolveCycle(state, next, "你的手还在流血吗？");
    assert.deepEqual(state.flags, []);
    assert.ok(!state.log.some(entry => entry.text === extra.line));
  }
});

test("两个开场选项都走本地，第二场冲突分别回应当晚的动作", async () => {
  for (const choice of OPENING_CHOICES) {
    const state = initialState();
    const typed = choice.id === "opening:cloth";
    const { lines } = await step(offline, state, typed ? "给她包扎伤口" : "", typed ? undefined : choice.id);
    assert.deepEqual(lines.slice(1).map(line => line.portraits?.saber),
      typed ? ["serious", "neutral"] : ["serious", "serious"]);
    assert.deepEqual(state.interludes, [choice.id]);
    assert.equal(state.turn, 1);
    assert.equal(state.log.find(entry => entry.origin === "player")?.text, typed ? "给她包扎伤口" : choice.text);
    const callback = eventAftermath("first_contact", [choice.id])[0].text;
    while (!state.fixedDone.includes("first_contact")) resolveCycle(state, cycle(), "我守在这里。");
    assert.ok(state.log.some(line => line.text === callback));
    assert.equal(state.interludes.length, 1);
  }
});

test("当面询问即可得知 Saber 职阶，召唤收尾只确认契约", () => {
  const state = initialState();
  const text = "你可以叫我 Saber。真名暂且留着。";
  const early = { ...reply, attracted: ["saber"], beats: [{ speakerId: "saber", text }] };
  resolveCycle(state, cycle(early), "你是谁？");
  assert.ok(!state.fixedDone.includes("summon"));
  assert.ok(state.log.some(line => line.text === text));
  assert.ok(state.memorySlots.characters.shirou.contacts.names.includes("saber"));
  while (!state.fixedDone.includes("summon")) resolveCycle(state, cycle(), "我听着。");
  assert.ok(state.log.some(line => line.text.includes("从此刻起，你是我的御主")));
  assert.ok(!state.log.some(line => line.text === eventAftermath("summon").at(-1)!.text));
});

test("凛在承诺落定时换表情，门闩回忆只回响在修过门的路线", async () => {
  const state = initialState();
  state.fixedDone = ["summon", "first_contact", "grail_cost"];
  state.chapter = 3;
  state.background = "shirou_house";
  state.present = ["shirou", "rin"];
  state.portraitPlan = [{ rin: "angry" }];
  const clue = () => playerDiary(state).some(entry => entry.id === "rin-pact-clue");
  state.memorySlots.characters.shirou.contacts.names.push("rin");
  assert.ok(clue());
  assert.ok(!playerDiary(state, "school").some(entry => entry.id === "rin-pact-clue"));
  const { lines } = await step(offline, state, "", "scene:rin_pact");
  assert.ok(!clue());
  assert.deepEqual(lines.slice(1).map(line => line.portraits?.rin), ["serious", "serious", "smile", "smile"]);
  assert.ok(eventAftermath("grail_manifest", ["latch"]).some(line => line.text.includes("两声轻敲")));
  assert.ok(eventAftermath("grail_manifest", []).every(line => !line.text.includes("两声轻敲")));
});

test("裂痕处当即交回控制，三种行动的地图和回忆分开", async () => {
  for (const choice of SPLIT_CHOICES) {
    const state = initialState();
    while (!state.fixedDone.includes("three_split")) {
      const going = currentFixedEvent(state)?.id === "three_split";
      resolveCycle(state, cycle(), going ? "去街上" : "我守在这里。", going ? "night_town" : undefined);
    }
    assert.deepEqual(state.lastChoices, SPLIT_CHOICES);
    assert.equal(state.background, "night_town");
    if (choice.id === "split:search") {
      state.where.sakura = "shirou_house";
      state.present = state.present.filter(id => id !== "sakura");
      const away = structuredClone(state);
      away.where.sakura = "school_gate";
      const home = await step(offline, state, "", choice.id);
      assert.ok(home.lines.some(line => line.speakerId === "sakura" && line.text.includes("电话")));
      const elsewhere = await step(offline, away, "", choice.id);
      assert.ok(elsewhere.lines.every(line => line.speakerId !== "sakura"));
    } else {
      await step(offline, state, "", choice.id);
    }
    assert.ok(state.interludes?.includes(choice.id));
    assert.equal(state.background, choice.id === "split:search" ? "shirou_house" : "night_town");
    assert.equal(state.present.includes("saber"), choice.id !== "split:apart");
  }
});

// From a new session each time. Replay recorded-shaped model decisions through the real
// validators, gates and event clock. No setting end-state flags or bonds on the save.
type Turn = {
  at: number; input: string; with?: SpriteId; place?: BackgroundId;
  affinity?: Record<string, number>; bond?: number; flags?: string[]; clamped?: boolean;
};
const saber: Turn = {at:96, input:"你愿意告诉我你的真名吗？", with:"saber", affinity:{saber:2}, bond:2, flags:["know_saber_name"]};
const king: Turn = {at:120, input:"我陪你走到最后。", with:"saber", affinity:{saber:2}, bond:2};
const reject: Turn = {at:216, input:"我不会向圣杯许愿。", flags:["grail_rejected"]};
const shadow: Turn = {at:96, input:"我想问清那道影子的事。", with:"sakura", affinity:{sakura:2}, bond:2, flags:["saw_sakura_shadow"]};
const rin: Turn = {at:96,input:"让我和你一道巡夜。", with:"rin", affinity:{rin:2}, bond:2};
const archer: Turn = {at:120,input:"我想知道这条路的代价。", with:"archer", affinity:{archer:2}, flags:["ideal_cracked"]};
const answer: Turn = {at:168,input:"即便如此，我还是要当正义的伙伴。", with:"archer", affinity:{archer:2}, flags:["ideal_affirmed"]};
const reveal: Turn = {at:312,input:"你愿意说说你自己的过去吗？",with:"archer",flags:["archer_revealed"]};
const routes: Record<string, Turn[]> = {
  fate_promise:[saber,king,reject],
  fate_stay:[saber,king,{...rin,at:192,input:"让我和凛一道巡夜。",place:"shirou_house"},reject],
  ubw_inherit:[rin,archer,answer,reveal],
  ubw_alone:[archer,answer],
  ubw_ordinary:[rin,{...rin,at:144},reject],
  hf_hand:[shadow,{...shadow,at:144,input:"代价由我来付，我要救她。",flags:["sakura_saved_intent"]}],
  hf_shadow:[shadow,{at:144,input:"这次我选择这座城。",flags:["sakura_abandoned"]},{at:168,input:"我来守街口。",flags:["city_spared"]}],
  hf_matou:[shadow,{at:144,input:"先救街上的人。",flags:["curse_spread"]}],
  illya_smile:[{at:96,input:"我想和你谈谈。",with:"illya",affinity:{illya:2},bond:2,flags:["illya_met"]},
    {at:144,input:"跟我回家吧。",with:"illya",affinity:{illya:2},flags:["illya_embraced"]},reject],
  false_priest:[{at:192,input:"我接受神父的指引。",with:"kotomine",affinity:{grail:2},flags:["kotomine_followed"]},
    {at:216,input:"我要圣杯实现我的愿望。",affinity:{grail:2},flags:["grail_sought"]}],
  fate_ruin:[king,{at:144,input:"我迎上他的目光。",with:"gilgamesh",affinity:{gil:2},flags:["gil_provoked"]},
    {at:168,input:"我不会退。",with:"gilgamesh",affinity:{gil:2}}],
  empty_victory:[],
};
for (const ending of ENDINGS) test("新档回放 · " + ending.title, async () => {
  const steps = routes[ending.id];
  assert.ok(steps, ending.id);
  const state = initialState();
  const firstFlags = new Map<string, number>();
  const path: string[] = [];
  let next = 0;
  while (state.phase === "playing" && state.turn < 384) {
    if (ending.id === "fate_stay" && availableScenes(state).some(scene => scene.id === "rin_pact")) {
      await step(offline, state, "", "scene:rin_pact");
      path.push("scene:rin_pact");
      continue;
    }
    const action = steps[next]?.at <= state.turn ? steps[next++] : undefined;
    const place = action?.place ?? (action?.with && state.where[action.with]);
    const effect = action ? { background:place ?? state.background, affinity:action.affinity ?? {},
      present:action.with ? ["shirou",action.with] : state.present,
      bonds:action.with && action.bond ? {[action.with]:action.bond} : {}, flagsAdd:action.flags ?? [] } : {};
    const input = action?.input ?? "我守在这里。";
    const turn = state.turn;
    resolveCycle(state, cycle(effect), input, place);
    path.push(turn + " " + input);
    for (const flag of state.flags) if (!firstFlags.has(flag)) firstFlags.set(flag, turn + 1);
    if (state.fixedDone.includes("grail_cost") && !state.fixedDone.includes("grail_manifest")) {
      assert.ok(!state.memorySlots.characters.shirou.knowledge.some(fact => fact.fact === "pollution"));
    }
  }
  assert.equal(state.endingId, ending.id, JSON.stringify({path, flags:[...firstFlags], affinity:state.routeAffinity}));
  const sawGrail = !state.missedFixed?.includes("grail_manifest");
  assert.equal(state.memorySlots.characters.shirou.knowledge.some(fact => fact.fact === "pollution"), sawGrail);
  if (!sawGrail) assert.ok(state.worldNotes?.some(note => note.includes("黑泥")));
});

test("新档回放 · 自由之境", () => {
  const state = initialState();
  for (const route of ["saber","rin","sakura"]) {
    resolveCycle(state, cycle({ affinity:{[route]:1}, clamped:true }), "我想走出写好的路线。");
  }
  assert.equal(state.phase,"freedom");
  resolveCycle(state, cycle({ freedomResolved:true }), "我决定留在这里。");
  if (!state.freedomResolved) resolveCycle(state, cycle({ freedomResolved:true }), "我决定留在这里。");
  assert.ok(state.freedomResolved);
});

test("玩家亲口使用序数令咒、明确拒绝路线，才改变决定", () => {
  for (const text of ["我以第一道令咒命令你停下。", "凭令咒命令你停下。"]) {
    const state = initialState();
    resolveCycle(state, cycle({useSeal:true}), text);
    assert.equal(state.seals, 2, text);
  }
  for (const text of ["如果我以第一道令咒命令你呢？","他说「凭令咒命令你」。","我不用第一道令咒。","凭令咒也拦不住他。"]) {
    assert.equal(wantsSeal(text), false, text);
  }
  assert.equal(isExplicitRejection("管它什么路线，我拒绝这些结局。"), true);
  for (const text of ["管它什么路线，我不拒绝这些结局。","如果我拒绝这些结局，会怎样？","她说「我拒绝这些结局」。"]) {
    assert.equal(isExplicitRejection(text), false, text);
  }
});

test("土藏脚印解锁后续演练，只能进行一次", async () => {
  const state = initialState();
  state.turn = 96;
  state.chapter = 2;
  state.fixedDone = ["summon", "first_contact"];
  state.background = "warehouse";
  state.present = ["shirou", "saber"];
  const choices = () => availableScenes(state).map(scene => scene.id);
  assert.ok(!choices().includes("sidestep"));
  await step(offline, state, "", "scene:measure");
  assert.ok(choices().includes("sidestep"));
  const result = await step(offline, state, "", "scene:sidestep");
  assert.ok(result.lines.some(line => line.text.includes("落脚太重")));
  assert.equal(state.turn, 98);
  assert.ok(!choices().includes("sidestep"));
});

test("日常泥污能说，来源不明或明确属于圣杯的黑泥仍受保密约束", () => {
  const state = initialState();
  assert.ok(canVoice(state, "saber", "那是雨后溅在靴子上的黑泥。"));
  for (const text of ["那是黑泥。", "圣杯里流出的黑泥沾在靴子上。", "那是此世全部之恶。"]) {
    assert.equal(canVoice(state, "saber", text), false, text);
  }
});

test("称呼只从本人的明确介绍传给实际听者", () => {
  for (const [text, learned] of [
    ["我叫 Archer。", true], ["你好，我叫Archer。", true], ["你可以叫我 Archer。", true],
    ["称呼我为 Archer 就行。你呢？", true], ["你可以叫我 Archer 吗？", false],
    ["我不叫 Archer。", false], ["也许我是 Archer。", false], ["她说：「我叫 Archer。」", false],
    ["你可以叫我 Saber。", false],
  ] as const) {
    const state = initialState();
    introduction(state, "archer", text, ["shirou", "archer"]);
    assert.equal(knowsName(state, "shirou", "archer"), learned, text);
    assert.equal(knowsName(state, "saber", "archer"), false);
  }
});
test("士郎沉默的连续拍推进时钟，只回显一次玩家输入", () => {
  const state = initialState();
  const records = Array.from({ length: 6 }, () => ({ ...reply }));
  const result = resolveCycle(state, records, "我听着。");
  assert.equal(state.turn, 6);
  assert.equal(result.lines.filter(line => line.speakerId === "shirou").length, 1);
  assert.ok(result.lines.every(line => line.text.trim()));
});

test("后续代演校验失败时整步状态保持原样", () => {
  const state = initialState();
  const before = structuredClone(state);
  const records = cycle();
  records[4] = { ...reply, line: followups[0] };
  assert.throws(() => resolveCycle(state, records, "我听着。"), /重复/);
  assert.deepEqual(state, before);
});
