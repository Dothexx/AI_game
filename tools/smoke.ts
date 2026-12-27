import fs from "node:fs";
import path from "node:path";
import { loadConfig, ROOT } from "../src/config.js";
import { createSession, getSession, persist } from "../src/engine/store.js";
import { submitAction } from "../src/engine/actions.js";

// 短程实测：不经过浏览器，直接按剧本喂几句玩家原话，把每一步的画面字段打出来。
// 两份 playtest 记录里的问题（追问打转、地点栏对不上、提示过期、占位句）都能在这里复现或消失。
// 用法：node --env-file=.env dist/tools/smoke.js [步数]
// 产物写到 runtime/smoke/ 下，不碰真实存档。

const inputs = [
  "我把工具袋拎起来，问她手上的伤要不要先包一下。",
  "是，我就是你的御主，刚才也答过你了。那你到底叫什么？",
  "先别急着出去。土藏门上的枪孔，我先数一遍。",
  "明天天亮我再去外面看脚印，今晚先把院门闩上守着。",
];

process.env.GAME_RUNTIME_DIR ||= path.join(ROOT, "runtime", "smoke");
fs.mkdirSync(process.env.GAME_RUNTIME_DIR, { recursive: true });

const config = loadConfig();
// 出图会拖慢实测，除非显式要求。
if (!process.env.GAME_NO_IMAGE) process.env.GAME_NO_IMAGE = "1";

const limit = Number(process.argv[2] ?? inputs.length);
const session = createSession();
persist(session);

for (let index = 0; index < limit; index += 1) {
  // 每一步都重新取一次状态：submitAction 会在副本上结算再落盘，手里那份已经过期了。
  const state = getSession(session.id);
  const text = inputs[index % inputs.length];
  const started = performance.now();
  let result;
  try {
    result = await submitAction(config, {
      sessionId: state.id,
      text,
      expectedTurn: state.turn,
      actionId: "smoke-" + index,
    });
  } catch (err) {
    console.log(`\n[第${index + 1}步] 失败：${err instanceof Error ? err.message : String(err)}`);
    break;
  }
  const after = getSession(session.id);
  const payload = result as unknown as {
    rails?: { clock?: number };
    placeName?: string;
    chapterName?: string;
    map?: { here?: boolean; people?: { name?: string }[] }[];
    guides?: { cue?: string | null; next?: string | null; suggestions?: { text?: string }[] };
    beats?: { name?: string; text?: string }[];
    diary?: { title?: string; text?: string }[];
    ending?: { title?: string } | null;
  };
  const here = payload.map?.find((cell) => cell.here)?.people?.map((person) => person.name ?? "") ?? [];
  const lines = (payload.beats ?? []).slice(-4).map((beat) => `${beat.name || "旁白"}：${beat.text}`);
  console.log(`\n===== 第${index + 1}步  输入：${text}`);
  console.log(`拍=${payload.rails?.clock}  章=${payload.chapterName}  地点=${payload.placeName}  在场=${here.join("、") || "无"}`);
  console.log("画面：\n" + lines.join("\n"));
  console.log(`上方目标：${payload.guides?.next ?? "（无）"}`);
  console.log(`输入提示：${payload.guides?.cue ?? "（无）"}`);
  console.log("建议：" + (payload.guides?.suggestions ?? []).map((item) => item.text).join(" / "));
  console.log("账本：已确认=" + (after.ledger?.settled ?? []).map((item) => item.topic).join("、") +
    " 离场=" + Object.keys(after.ledger?.away ?? {}).join("、") +
    " 已完成=" + (after.ledger?.done ?? []).join("、") +
    " 场次=" + (after.ledger?.schedule?.slot ?? "无"));
  console.log("固定事件：" + after.fixedDone.join("、") + "  错过：" + (after.missedFixed ?? []).join("、"));
  console.log("字数：" + ((payload.beats ?? []).map((beat) => beat.text ?? "").join("").length) + " 字，" +
    Math.round((performance.now() - started) / 1000) + " 秒");
  if (payload.ending?.title) console.log("结局：" + payload.ending.title);
}
