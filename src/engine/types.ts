import type { SpokenLine, StepShot } from "./director.js";
export const SPRITE_IDS = [
  "shirou",
  "saber",
  "rin",
  "archer",
  "sakura",
  "illya",
  "gilgamesh",
  "kotomine",
  "lancer",
  "rider",
  "berserker",
] as const;

export type SpriteId = (typeof SPRITE_IDS)[number];

export const BACKGROUND_IDS = [
  "night_town",
  "warehouse",
  "shirou_house",
  "school_gate",
  "church",
  "forest",
  "cavern",
  // 下面五处是把实测里反复出现的「地点栏和画面对不上」补上的：
  // 校舍走廊与教室、河堤与桥、商店街、间桐宅、地下水道。
  "school_hall",
  "riverside",
  "shopping_street",
  "matou_house",
  "sewer",
] as const;

export type BackgroundId = (typeof BACKGROUND_IDS)[number];

export const ROUTE_KEYS = ["saber", "rin", "sakura", "illya", "archer", "gil", "grail"] as const;

export type RouteKey = (typeof ROUTE_KEYS)[number];

export const TRAIT_KEYS = ["doubt", "pride", "warmth", "darkness", "sarcasm", "trust"] as const;

export type TraitKey = (typeof TRAIT_KEYS)[number];

export interface CharacterDef {
  id: SpriteId;
  name: string;
  title: string;
  core: string;
  speech: string;
  // voice：标志性的说法与口癖，直接进系统提示词的「语感表」。
  // 写的是「怎么说话」，不是「发生了什么」，所以可以长期稳定，也方便模型记。
  voice: string[];
  taboos: string[];
  interests: string;
  goal: string;
  traits: Record<TraitKey, number>;
  bond: number;
}

export interface CharacterState {
  id: SpriteId;
  emotion: string;
  goal: string;
  traits: Record<TraitKey, number>;
  bond: number;
}
 
export interface Episode {
  turn: number;
  place: BackgroundId;
  people: SpriteId[];
  detail: string;
}

export interface CharacterMemory {
  contacts: { met: SpriteId[]; names: SpriteId[] };
  memory: string[];
  episodes: Episode[];
  witnessedEvents: string[];
  knowledge: { fact: string; turn: number; source: "目击" | "听闻" }[];
  promises: string[];
}

export interface MemorySlots {
  characters: Record<SpriteId, CharacterMemory>;
  places: Record<BackgroundId, Episode[]>;
}

export type PortraitMood = "neutral" | "happy" | "angry" | "resigned" | "smile" | "serious" | "shy";
export type PortraitFrame = Partial<Record<SpriteId, PortraitMood>>;

export interface Beat {
  portraits?: PortraitFrame;
  speakerId: SpriteId | null;
  name: string;
  text: string;
  background: BackgroundId;
  sprites: SpriteId[];
}

export interface Choice {
  id: string;
  text: string;
}

// 日志行的来源。一步里第一拍的士郎台词是玩家原话（player），后面几拍里他开口才是代言（voice）。
// 旁白和其他角色是 scene。暂停文本是 pause，不代任何角色，也不能拿去采样玩家口吻。
export type LogOrigin = "player" | "voice" | "scene" | "pause";

export interface LogLine {
  witnesses?: SpriteId[];
  name: string;
  text: string;
  origin?: LogOrigin;
}

export type Phase = "playing" | "freedom" | "ending" | "outcast";

export type PlayerFit = "story" | "offworld" | "nonsense";

// 导演为这一步定的插图。场景、人物、氛围是给画图模型的；cast 和 place 用来选参考图。
// at 是从第几拍出现（这一步内从 1 计），hold 是连续留在画面上的拍数。
export interface DirectorShot {
  scene: string;
  characters: string;
  atmosphere: string;
  caption: string;
  cast: SpriteId[];
  place: BackgroundId;
  at: number;
  hold: number;
}

// 出图参考图：人物外观用立绘，场景用背景图。路径统一由 art.ts 提供。
export interface ImageRef {
  kind: "character" | "scene";
  id: string;
}

export interface GameState {
  // 这一局的账本：已确认的问答、已离场的人、身体与物件的死事实、玩家说定的时间安排。
  // 由 ledger.ts 维护；存档里缺这一段时按空账本补齐。
  ledger?: import("./ledger.js").Ledger;
  scenePlace?: string;
  canonRoute?: string;
  inputCue?: string;
  storyPlan?: string[];
  portraitPlan?: PortraitFrame[];
  // 上一次重排发生在第几拍。冷却长度是 planSpan，也就是那次计划自己的拍数。
  planTurn?: number;
  // 上次规划覆盖的拍数。走完这些拍，快模型才可以再申请改线。
  planSpan?: number;
  // 导演为这一步定的拍数。规划给出的数字收进 3 到 12，没写数字就按六拍。用过即清。
  // 只有规划没跑成、这里仍空着时，才由写手在 3 到 12 里自定。
  stepBeats?: number;
  // 玩家点开过的信息差提示。点开之后才写进日记，没点过的不记。
  hintsRead?: string[];
  // 这一步里新出现的人物或概念，由快模型按当时的人物状态写成的提示。
  hintCards?: { id: string; label: string; title: string; text: string }[];
  // 快模型没写成的提示。下一拍再写一次，两次都不成就把这条去掉。
  hintDue?: { id: string; label: string; title: string; note: string; beat: string; tries: number }[];
  // 已经放弃的提示。避免同一个新人物反复去问快模型。
  hintSpent?: string[];
  // 已经在画面上出现过的人。用来判断这一步是不是第一次见到。
  seenCast?: SpriteId[];
  // 玩家已经答过的问句。格式是「问句 → 原话」，或「contract → 原话」「name → 原话」。
  settledAsks?: string[];
  // 上一屏收尾仍在追问的那一类。同一个问题被岔开两次后，下一屏不许再问。
  askTopic?: string;
  askCount?: number;
  id: string;
  // 已结算的拍数，也是剧情时钟。文档里的「行动次数」就是这个数。一步会连加 3 到 12。
  turn: number;
  // 玩家提交次数。建议轮换用它，不要拿 turn 取模：一步按基准会给 turn 加上 6。
  steps?: number;
  chapter: number;
  phase: Phase;
  storyPace?: "extended";
  interludes?: string[];
  freedomTurns: number;
  freedomResolved: boolean;
  endingId: string | null;
  seals: number;
  background: BackgroundId;
  where: Record<SpriteId, BackgroundId>;
  present: SpriteId[];
  routeAffinity: Record<RouteKey, number>;
  flags: string[];
  railBreaks: number;
  fixedDone: string[];
  // 到点没做成的固定事件。人在现场记成没问完，人不在才记成缺席。
  missedFixed?: string[];
  // 已经发生、导演不能重演的世界事实。
  worldNotes?: string[];
  offworldCount: number;
  nonsenseCount: number;
  refuseMainline: number;
  characters: Record<SpriteId, CharacterState>;
  log: LogLine[];
  playback?: { id: string; cursor: number; lines: SpokenLine[]; request?: string; notice?: string | null };
  gallery?: (StepShot & { origin: string; turn: number; prompt: string; refs?: ImageRef[] })[];
  memorySlots: MemorySlots;
  lastBeats: Beat[];
  lastChoices: Choice[];
}

export interface RawBeat {
  portraits?: PortraitFrame;
  speakerId: SpriteId | null;
  text: string;
  // 这一句画面上还站着的人。人走远的那一句起不再沿用整拍的立绘。
  sprites?: SpriteId[];
}

export interface DirectorOutput {
  scenePlace?: string;
  inputCue?: string;
  background: BackgroundId;
  sprites: SpriteId[];
  present: SpriteId[];
  beats: RawBeat[];
  choices: Choice[];
  affinity: Partial<Record<RouteKey, number>>;
  bonds: Partial<Record<SpriteId, number>>;
  flagsAdd: string[];
  traitDelta: Partial<Record<SpriteId, Partial<Record<TraitKey, number>>>>;
  emotions: Partial<Record<SpriteId, string>>;
  // 这一拍对白自己定的表情。盖在导演分镜上，缺了就沿用分镜。
  portraits?: PortraitFrame;
  clamped: boolean;
  railDeviation?: boolean;
  useSeal: boolean;
  freedomResolved: boolean;
  playerFit: PlayerFit;
  fixedEventAdvance: boolean;
  // 这一拍靠一段对话把固定事件做完了（玩家亲口答了核心那一问），不要求人还站在事件地点。
  dialogueAdvance?: boolean;
  // 这一拍本来在追问一件已经问过的事，被就地换成了动作。记下来，下一拍才知道还在绕圈。
  askRepeat?: string;
  // 这一拍到点，但玩家不在事件地点。commit 时记成错过，不改玩家现在的场面。
  fixedEventMiss?: string;
  attracted: SpriteId[];
  refusedMainline: boolean;
  line: string | null;
}

export interface AgentIntent {
  id: SpriteId;
  name: string;
  emotion: string;
  goal: string;
  speech: string;
  taboos: string[];
  stance: string;
  interests: string;
  memory: string[];
}

export function isSpriteId(value: unknown): value is SpriteId {
  return typeof value === "string" && (SPRITE_IDS as readonly string[]).includes(value);
}

export function isBackgroundId(value: unknown): value is BackgroundId {
  return typeof value === "string" && (BACKGROUND_IDS as readonly string[]).includes(value);
}

export function isRouteKey(value: unknown): value is RouteKey {
  return typeof value === "string" && (ROUTE_KEYS as readonly string[]).includes(value);
}

export function isTraitKey(value: unknown): value is TraitKey {
  return typeof value === "string" && (TRAIT_KEYS as readonly string[]).includes(value);
}
