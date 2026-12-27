import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test, after } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fuyuki-character-saves-"));
process.env.GAME_RUNTIME_DIR = dir;
const { createSession, getSession, writeSlot, loadSlot, persist } = await import("../src/engine/store.js");
const { normalize } = await import("../src/engine/director.js");
const { resolveKnowledge, canVoice } = await import("../src/engine/knowledge.js");
after(() => fs.rmSync(dir, {recursive:true, force:true}));

test("角色只从实际听到的介绍获知称呼，新局不会继承", () => {
  const first = createSession();
  assert.ok(canVoice(first, "shirou", "间桐樱呢？"));
  assert.ok(!canVoice(first, "shirou", "Saber，你受伤了。"));
  assert.ok(!canVoice(first, "saber", "士郎，把门关上。"));
  const output = normalize(first, { beats:[{speakerId:"saber", text:"士郎，把门关上。"}],
    playerFit:"story", attracted:["saber"] }, "我去拿布。", 0);
  const blocked = resolveKnowledge(first, output, [], "我去拿布。");
  assert.doesNotMatch(blocked.scene[0].text, /士郎/);
  resolveKnowledge(first, output, [], "我叫卫宫士郎。");
  assert.ok(canVoice(first, "saber", "士郎，把门关上。"));
  assert.ok(!canVoice(first, "shirou", "Saber，你受伤了。"));
  assert.ok(!canVoice(first, "kotomine", "士郎，把门关上。"));
  assert.ok(!canVoice(createSession(), "saber", "士郎，把门关上。"));
});

test("两份快照从磁盘恢复各自的角色状态，读档后推进不回写原槽", () => {
  const original = createSession();
  writeSlot("1", original);
  const old = structuredClone(original);
  original.characters.saber.bond = 6;
  original.characters.saber.emotion = "安心";
  original.characters.saber.goal = "守住入口";
  original.characters.saber.traits.trust = 7;
  const slot = original.memorySlots.characters.saber;
  slot.contacts.names.push("shirou");
  slot.knowledge.push({fact:"king", turn:2, source:"目击"});
  slot.promises.push("天亮前回来");
  slot.episodes.push({turn:2, place:"warehouse", people:["shirou","saber"], detail:"包扎伤口"});
  writeSlot("2", original);
  const saved = structuredClone(original);
  const cold = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e",
    'import {loadSlot} from "./src/engine/store.ts"; const s=loadSlot("2"); console.log(JSON.stringify([s.characters,s.memorySlots]));'
  ], {encoding:"utf8", env:{...process.env, GAME_RUNTIME_DIR:dir}});
  assert.deepEqual(JSON.parse(cold), [saved.characters, saved.memorySlots]);
  const second = loadSlot("2");
  const first = loadSlot("1");
  assert.notEqual(first.id, second.id);
  assert.deepEqual(first.characters, old.characters);
  assert.deepEqual(first.memorySlots, old.memorySlots);
  assert.deepEqual(second.characters, saved.characters);
  assert.deepEqual(second.memorySlots, saved.memorySlots);
  second.memorySlots.characters.saber.promises.length = 0;
  persist(second);
  assert.deepEqual(loadSlot("2").memorySlots, saved.memorySlots);
  assert.deepEqual(getSession(first.id).memorySlots, old.memorySlots);
  assert.deepEqual(loadSlot("1").characters, old.characters);
});

test("缺少相识记录的旧档，按本人的在场经历和召唤事件补齐", () => {
  const state = createSession();
  state.fixedDone.push("summon");
  state.memorySlots.characters.shirou.episodes.push({turn:3, place:"forest", people:["shirou","illya"], detail:"远远打过照面"});
  writeSlot("3", state);
  const file = path.join(dir, "saves", "3.json");
  const old = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const id of Object.keys(old.state.characters)) delete old.state.memorySlots.characters[id].contacts;
  fs.writeFileSync(file, JSON.stringify(old));
  const restored = loadSlot("3");
  assert.deepEqual(restored.characters, state.characters);
  assert.ok(restored.memorySlots.characters.shirou.contacts.met.includes("illya"));
  assert.ok(canVoice(restored, "shirou", "Saber，你听见了吗？"));
  assert.ok(!canVoice(restored, "shirou", "伊莉雅，你听见了吗？"));
  assert.ok(!canVoice(restored, "kotomine", "士郎，你听见了吗？"));
});

test("土藏选择重发只提交一次，读档保留当晚的动作", async () => {
  const { submitAction } = await import("../src/engine/actions.js");
  const session = createSession();
  const request = {sessionId:session.id, actionId:"opening-cloth", expectedTurn:0, choiceId:"opening:cloth"};
  const offline = {mode:"dev", callQuota:null} as const;
  const [first, duplicate] = await Promise.all([submitAction(offline, request), submitAction(offline, request)]);
  assert.equal(first.cycleId, duplicate.cycleId);
  const state = getSession(session.id);
  assert.equal(state.turn, 1);
  assert.deepEqual(state.interludes, ["opening:cloth"]);
  writeSlot("3", state);
  const loaded = loadSlot("3");
  assert.deepEqual(loaded.interludes, state.interludes);
  assert.deepEqual(loaded.playback?.lines, first.beats);
  assert.ok(!loaded.lastChoices.some(choice => choice.id.startsWith("opening:")));
});
