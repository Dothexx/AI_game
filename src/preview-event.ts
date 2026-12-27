import { storyEvents } from "./data/fate/fixed-events.js";
import { ENDINGS } from "./data/fate/endings.js";
import { CAST_BY_ID } from "./data/fate/characters.js";
import { PLACE_BY_ID } from "./data/fate/places.js";
import { initialState } from "./engine/store.js";
import { resolveCycle } from "./engine/director.js";
import { chapterOf } from "./engine/rails.js";

const before = initialState();
const schedule = storyEvents(before.storyPace);
const events = schedule.filter(event => event.deadline > 0);
const event = events.find(item => item.id === (process.argv[2] ?? "grail_manifest"));
if (!event) throw new Error("可预览事件：" + events.map(item => item.id).join("、"));
before.turn = event.deadline - 1;
before.chapter = chapterOf(before.turn, before.storyPace);
before.fixedDone = schedule.filter(item => item.deadline < event.deadline).map(item => item.id);
before.routeAffinity.saber = 2;
before.characters.saber.bond = 2;
console.log(event.title + " · 第" + before.turn + "拍后，两条路径从相同状态开始（离线预设）");
for (const reject of [true, false]) {
  const state = structuredClone(before);
  const text = reject ? "我和 Saber 到教堂拒绝圣杯" : "我想去洞窟看看";
  const place = reject ? "church" : "cavern";
  const record = {
    background: place, sprites: ["saber"], present: ["shirou", "saber"],
    beats: [{speakerId:null, text:"两个人站在入口。"}], choices: [],
    affinity: reject ? {saber:1} : {}, bonds: reject ? {saber:1} : {},
    flagsAdd: reject && event.id === "grail_manifest" ? ["grail_rejected"] : [],
    traitDelta:{}, emotions:{}, clamped:false, useSeal:false, freedomResolved:false,
    playerFit:"story", fixedEventAdvance:false, attracted:["saber"], refusedMainline:false,
  };
  const records = [record, {...record, line:"我等你说完。", flagsAdd:[]}, ...["我们走吧。","我看看前面。","等我一下。","你听到了吗？"].map(line => ({...record, line, flagsAdd:[]}))];
  resolveCycle(state, records, text, place);
  console.log(text, {
    场景: PLACE_BY_ID[state.background].name,
    在场: state.present.map(id => CAST_BY_ID[id].name),
    旗标:state.flags, 已完成事件:state.fixedDone, 剑倾向:state.routeAffinity.saber,
    满足条件的结局:ENDINGS.filter(item => item.id !== "empty_victory" && item.match(state)).map(item => item.title),
    实际结局: ENDINGS.find(item => item.id === state.endingId)?.title ?? "尚未结算",
  });
}
