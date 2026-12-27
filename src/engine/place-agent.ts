import { knowsName } from "./acquaintances.js";
import { CAST_BY_ID } from "../data/fate/characters.js";
import { clockPhase, currentFixedEvent } from "../data/fate/fixed-events.js";
import { PLACE_BY_ID, PLACES } from "../data/fate/places.js";
import type { BackgroundId, GameState, SpriteId } from "./types.js";
import { SPRITE_IDS } from "./types.js";

export type PlaceAction = "explore" | "train" | "rest";

const ACTION_LABEL: Record<PlaceAction, string> = {
  explore: "探索",
  train: "修炼",
  rest: "休息",
};

const TRAIN = /修炼|修行|锻炼|练习|练剑|训练/;
const REST = /休息|睡觉|歇一歇|歇会|吃饭|做饭|坐下|恢复一下|睡一/;
const EXPLORE = /探索|调查|搜寻|四处看看|看看周围|搜索|找线索/;

// 「到」不能从「看到 / 听到 / 想到」里切出来，否则问一句就会被送去别的地方。
const TRAVEL_VERB = /前往|走进|踏进|走到|赶到|回去|回到|(?<![看听想受得感遇])到|(?<![没不别莫])去/;

// 地名按 places.ts 的写法补了简称。正文里的「林子」也要能走到森林。
// 「体育仓库」不是土藏，不能因为里面有「仓库」就被送进工房。
// 「回家」单独判断：否定和追问（没回家、问她怎么回家）不是出发。
const TRAVEL_TARGET: { id: BackgroundId; re: RegExp }[] = [
  { id: "church", re: /教堂|教会/ },
  { id: "shirou_house", re: /卫宫宅|士郎家|卫宫家|我家里|去家里/ },
  { id: "school_hall", re: /校舍|走廊|教室|楼梯口|屋顶/ },
  { id: "school_gate", re: /穗群原|学园|学校门|学校|校门|弓道场/ },
  { id: "warehouse", re: /(?<!体育)仓库|土藏/ },
  { id: "forest", re: /森林|树林|林子|艾因兹贝伦/ },
  { id: "cavern", re: /大空洞|洞窟|洞穴|柳洞寺|山门|石阶/ },
  { id: "riverside", re: /河堤|河边|桥墩|河滩|大桥/ },
  { id: "shopping_street", re: /商店街|杂货店|药店|电话亭|后巷/ },
  { id: "matou_house", re: /间桐宅|间桐家|坡下(?:那|的)?(?:栋|房子)/ },
  { id: "sewer", re: /下水道|排水沟|泵房|竖井|地下(?:的)?水道/ },
  { id: "night_town", re: /住宅街|十字路口|夜路|路口/ },
];

function wantsHome(text: string): boolean {
  if (/[没不](?:回家|回屋)/.test(text) || /问.{0,16}(?:回家|回屋|去家里|我家里)/.test(text)) return false;
  if (/(?:看到|听到|想到)(?:回家|回屋|我家里)/.test(text)) return false;
  return /回家|回到家|回屋|去家里|我家里/.test(text);
}

const CALL_MARK = /叫|喊|唤|过来|来这里|叫来|找来/;
const CALL_NAME: { id: SpriteId; re: RegExp }[] = [
  { id: "saber", re: /saber|塞巴|阿尔托莉雅|骑士王/i },
  { id: "rin", re: /远坂凛|远坂|凛/ },
  { id: "archer", re: /archer|弓兵/i },
  { id: "sakura", re: /间桐樱|间桐|樱/ },
  { id: "illya", re: /伊莉雅|伊莉亚/ },
  { id: "gilgamesh", re: /吉尔伽美什|吉尔|金闪闪|英雄王/ },
  { id: "kotomine", re: /言峰|绮礼|神父|监督役/ },
  { id: "lancer", re: /枪兵/ },
  { id: "rider", re: /骑兵/ },
  { id: "berserker", re: /狂战士/ },
];

export function mentionedPeople(text: string): SpriteId[] {
  return CALL_NAME.filter(item => item.re.test(text)).map(item => item.id);
}

export function judgePlace(text: string): PlaceAction | null {
  if (TRAIN.test(text)) return "train";
  if (REST.test(text)) return "rest";
  if (EXPLORE.test(text)) return "explore";
  return null;
}

// 区域里的小地点。地点栏显示这个短名，background 仍用所属区域。
// 一张标签只属于一个区域：这样地点栏写「泵房」时，区域一定是地下水道。
// 长标签排在短标签前面，「间桐家的玄关」不会被「玄关」抢先。
const SCENE_LABELS: { id: BackgroundId; label: string; re: RegExp }[] = [
  { id: "matou_house", label: "间桐宅玄关", re: /间桐家?的?玄关/ },
  { id: "matou_house", label: "间桐宅走廊", re: /间桐家?的?走廊/ },
  { id: "matou_house", label: "地下门", re: /通往地下的门|地下那扇门/ },
  { id: "matou_house", label: "坡下", re: /坡道(?:下|底)/ },
  { id: "sewer", label: "排水沟", re: /排水沟|管沟/ },
  { id: "sewer", label: "泵房", re: /泵房/ },
  { id: "sewer", label: "竖井", re: /竖井|井底/ },
  { id: "sewer", label: "闸门", re: /闸门|铁栅/ },
  { id: "church", label: "告解室", re: /告解室/ },
  { id: "church", label: "言峰教会", re: /教会|教堂|礼拜堂/ },
  { id: "cavern", label: "山门", re: /山门/ },
  { id: "cavern", label: "柳洞寺", re: /柳洞寺|大空洞|石阶/ },
  { id: "warehouse", label: "土藏", re: /土藏|(?<!体育)仓库/ },
  { id: "school_hall", label: "保健室", re: /保健室/ },
  { id: "school_hall", label: "楼梯口", re: /楼梯口|楼梯间/ },
  { id: "school_hall", label: "教室", re: /教室|二年C班/ },
  { id: "school_hall", label: "走廊", re: /走廊/ },
  { id: "school_hall", label: "屋顶", re: /屋顶/ },
  { id: "school_gate", label: "校门", re: /校门|弓道场/ },
  { id: "school_gate", label: "学园", re: /穗群原|学园|学校/ },
  { id: "riverside", label: "堤岸", re: /河堤|堤岸/ },
  { id: "riverside", label: "桥墩下", re: /桥墩|桥下/ },
  { id: "riverside", label: "河滩", re: /河滩|浅滩/ },
  { id: "riverside", label: "冬木大桥", re: /大桥/ },
  { id: "shopping_street", label: "杂货店", re: /杂货店/ },
  { id: "shopping_street", label: "药店", re: /药店/ },
  { id: "shopping_street", label: "电话亭", re: /电话亭/ },
  { id: "shopping_street", label: "商店街", re: /商店街|后巷/ },
  { id: "night_town", label: "坡道", re: /坡道|坡上|坡顶|路口/ },
  { id: "night_town", label: "住宅街", re: /住宅街|街角/ },
  { id: "shirou_house", label: "厨房", re: /厨房/ },
  { id: "shirou_house", label: "卫宫宅", re: /卫宫宅|玄关|檐廊|院子/ },
  { id: "forest", label: "森林", re: /森林|林子|艾因兹贝伦/ },
];

// 某个区域允许出现的短名。地点栏只显示这里面的名字，别处的地点名一律打回。
export function labelsOf(id: BackgroundId): string[] {
  const labels = SCENE_LABELS.filter((item) => item.id === id).map((item) => item.label);
  return [...labels, PLACE_BY_ID[id].name];
}

export function validScenePlace(id: BackgroundId, label: string | undefined): string | undefined {
  if (!label) return undefined;
  return labelsOf(id).includes(label) ? label : undefined;
}

// 旁白写「你走到河堤」这类到达时，返回区域和地点栏短名。问句、改天再去，都不算到达。
export function detectScene(text: string): { id: BackgroundId; label: string } | null {
  if (/[?？]/.test(text) || /(?:明天|明晚|改天|下次)/.test(text)) return null;
  if (!/(?:我|你们|你)[^。！？；]{0,18}(?:走到|赶到|来到|回到|踏进|走进|到了|站在|停在)/u.test(text)) return null;
  const hits = SCENE_LABELS.filter((item) => item.re.test(text));
  if (!hits.length) return null;
  if (new Set(hits.map((item) => item.id)).size > 1) return null;
  // 同一区域里命中多个标签时，取最具体的那个：写了「桥墩下」就不要只记成「堤岸」。
  const best = hits.reduce((a, b) => (b.label.length > a.label.length ? b : a));
  return { id: best.id, label: best.label };
}

export function detectTravel(text: string): BackgroundId | null {
  if (/[?？]|去不去|要不要去/.test(text)) return null;
  if (/(?:明天|明晚|改天|下次|等会儿再|如果).{0,12}(?:去|回家|前往)|(?:让|叫)(?:她|他|Saber|凛|樱).{0,4}(?:去|回家)|^你(?:先|自己|独自)?去/i.test(text)) return null;
  const marker = text.search(TRAVEL_VERB);
  if (marker < 0) return wantsHome(text) ? "shirou_house" : null;
  const hits = TRAVEL_TARGET.filter((item) => item.re.test(text.slice(marker)));
  if (hits.length === 1) return hits[0].id;
  if (hits.length === 0 && (wantsHome(text) || /回去|回到家/.test(text.slice(marker)))) return "shirou_house";
  return null;
}

export function resolveDestination(text: string, placeId?: BackgroundId): BackgroundId | null {
  if (placeId) return placeId;
  return detectTravel(text);
}

// 正文写人已经走远，但模型常常不改 present。只认「人离开这一场」，不认目光移开、物件离开。
const LEFT = /退进(?:了)?夜|没入夜|翻上檐|跃上檐|消失在|走远|远走|远去|离开了|(?:没再回头|不再回头|头也不回)[^。！？]{0,30}(?:走|消失|出门)|脚步声?[^。！？]{0,6}远/;
// 离场句经常只写「他」。收枪、红枪只在离场句里用来认人，不拿来做呼叫。
const EXIT_CUE: { id: SpriteId; re: RegExp }[] = [
  { id: "lancer", re: /枪兵|持枪|红枪|收枪/ },
  { id: "rin", re: /远坂|双马尾/ },
  { id: "saber", re: /Saber|塞巴/i },
  { id: "archer", re: /Archer|弓兵/i },
  { id: "sakura", re: /间桐樱/ },
  { id: "illya", re: /伊莉雅|伊莉亚/ },
  { id: "gilgamesh", re: /吉尔伽美什|英雄王/ },
  { id: "kotomine", re: /言峰|神父/ },
  { id: "rider", re: /骑兵/ },
  { id: "berserker", re: /狂战士/ },
];

export function whoLeft(text: string, present: readonly SpriteId[]): SpriteId[] {
  // 「没有走远」里含「走远」，先拿掉否定，避免把还在附近的人算成离场。
  const scene = text.replace(/没(?:有)?(?:走远|远走|远去|离开)/g, "");
  if (!LEFT.test(scene)) return [];
  const named = new Set<SpriteId>(mentionedPeople(scene));
  for (const cue of EXIT_CUE) {
    if (cue.re.test(scene)) named.add(cue.id);
  }
  return [...named].filter((id) => id !== "shirou" && present.includes(id));
}

export function detectCall(text: string): SpriteId | null {
  if (!CALL_MARK.test(text)) return null;
  if (/去|前往|走到/.test(text) && !/过来|来这里|叫来|找来/.test(text)) return null;
  const hits = CALL_NAME.filter((item) => item.re.test(text));
  if (hits.length !== 1) return null;
  return hits[0].id;
}

export function isOccupied(state: GameState, id: SpriteId): boolean {
  if (id === "shirou" || state.phase !== "playing") return false;
  const event = currentFixedEvent(state);
  if (!event) return false;
  const phase = clockPhase(event, state.turn + 1);
  if (phase === "free") return false;
  return event.bindings.some((item) => item.characterId === id);
}

export function callBlocked(state: GameState, id: SpriteId, destination: BackgroundId): boolean {
  if (!isOccupied(state, id)) return false;
  if (state.where[id] === destination) return false;
  const event = currentFixedEvent(state);
  if (!event) return false;
  return clockPhase(event, state.turn + 1) === "approach";
}

export interface PlaceIntent {
  id: BackgroundId;
  name: string;
  action: PlaceAction | null;
  actionLabel: string | null;
  offers: string;
  memory: string[];
}

export function planPlace(state: GameState, text: string, id: BackgroundId = state.background): PlaceIntent {
  const place = PLACE_BY_ID[id];
  const action = judgePlace(text);
  return {
    id: place.id,
    name: place.name,
    action,
    actionLabel: action ? ACTION_LABEL[action] : null,
    offers: place.offers,
    memory: state.memorySlots.places[id].slice(-3).map(e => "第" + e.turn + "拍（" + e.people.join("/") + "亲历）：" + e.detail),
  };
}

export function mapBrief(state: GameState): string {
  return PLACES.map((place) => {
    const people = SPRITE_IDS.filter((id) => state.where[id] === place.id).map((id) => {
      const known = id === "shirou" || knowsName(state, "shirou", id);
      const name = known ? CAST_BY_ID[id].name : `${id}（士郎不知其名，正文不要写出${CAST_BY_ID[id].name}）`;
      return isOccupied(state, id) ? `${name}（事件占用）` : name;
    });
    const here = place.id === state.background ? "［士郎在这里］" : "";
    return `${place.name}${here}：${people.join("、") || "无人"}`;
  }).join("\n");
}

export function placeNote(state: GameState, text: string, destination: BackgroundId | null): string {
  const place = planPlace(state, text);
  const event = currentFixedEvent(state);
  const due = event != null && state.phase === "playing" && clockPhase(event, state.turn + 1) === "due";
  const lines = [`当前地点 ${place.name}：${place.offers}`];
  const away = destination != null && destination !== place.id;
  for (const site of [place, ...(away ? [planPlace(state, text, destination)] : [])]) {
    if (site.memory.length) lines.push(site.name + "现场记录：" + site.memory.join("；"));
  }
  if (destination) {
    lines.push(`玩家要前往${PLACE_BY_ID[destination].name}，background 必须是 ${destination}。这一步就到，不要安排人把路堵死。`);
  } else {
    lines.push("玩家没有指定换地点。");
  }
  if (due && event?.backgrounds && !event.backgrounds.includes(destination ?? state.background)) {
    lines.push(`固定事件「${event.title}」到点，但玩家不在场。事件在原处发生，不要把人拽去 ${event.backgrounds[0]}。`);
  }
  if (place.action && !destination) {
    lines.push(`地点判定为${place.actionLabel}。留在${place.name}，background 保持 ${place.id}，正文写这件事。`);
  } else if (place.action && destination) {
    lines.push(`到达${PLACE_BY_ID[destination].name}之后，正文写${place.actionLabel}。`);
  } else if (!place.action) {
    lines.push("这一拍不是探索、修炼或休息。");
  }
  const called = detectCall(text);
  const scene = destination ?? state.background;
  if (!called) lines.push("玩家没有呼叫角色。");
  else if (callBlocked(state, called, scene)) {
    lines.push(`${CAST_BY_ID[called].name}被固定事件占用，不能叫到这里，present 里不要放 ${called}。`);
  } else {
    lines.push(`玩家呼叫了${CAST_BY_ID[called].name}，present 必须包含 ${called}。`);
  }
  return lines.join("\n");
}
