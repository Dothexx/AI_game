import { imageStatus } from "../incentive.js";
import { availableScenes } from "../data/fate/interludes.js";
import { REFUSE_LIMIT, SPECIAL_ENDS, STRIKE_LIMIT } from "../data/fate/discipline.js";
import { ENDINGS, FREEDOM_CARD } from "../data/fate/endings.js";
import { clockPhase, currentFixedEvent } from "../data/fate/fixed-events.js";
import { MAP_LAYOUT, PLACE_BY_ID } from "../data/fate/places.js";
import { CHAPTER_NAMES } from "../data/fate/world.js";
import type { SpokenLine, StepShot } from "./director.js";
import { publicName } from "./acquaintances.js";
import { isOccupied } from "./place-agent.js";
import { playerDiary, type DiaryEntry, type OpeningDiary } from "./diary.js";
import { annotateHints, hintCatalog, type HintCard } from "../data/fate/hints.js";
import { composerPlaceholder, inputCue, nextStep, suggestActions, type Suggestion } from "./guides.js";
import { RAIL_NEED, TOUCH_NEED, touchedRoutes } from "./rails.js";
import type { GameState, SpriteId } from "./types.js";
import { SPRITE_IDS } from "./types.js";

export interface ClientPayload {
  cycleId: string;
  cursor: number;
  gallery: (StepShot & { turn: number; status: "pending" | "ready" | "failed" })[];
  sessionId: string;
  mode: "play" | "restore";
  beats: SpokenLine[];
  choices: GameState["lastChoices"];
  log: GameState["log"];
  playerLine: string | null;
  chapter: number;
  chapterName: string;
  seals: number;
  phase: GameState["phase"];
  affinity: GameState["routeAffinity"];
  rails: {
    breaks: number;
    need: number;
    touched: number;
    touchNeed: number;
    rejected: boolean;
    unlocked: boolean;
    offworld: number;
    offworldNeed: number;
    nonsense: number;
    nonsenseNeed: number;
    refuse: number;
    refuseNeed: number;
    clock: number;
    deadline: number | null;
    clockPhase: "free" | "approach" | "due" | null;
    fixedEvent: string | null;
  };
  meters: {
    eventTitle: string | null;
    remain: number | null;
    due: boolean;
    approach: boolean;
    eventFill: number;
  };
  placeName: string;
  diary: DiaryEntry[];
  hintsRead: string[];
  hintCatalog: HintCard[];
  pendingHints: HintCard[];
  map: {
    id: string | null;
    name: string;
    here: boolean;
    people: { id: SpriteId; name: string; busy: boolean }[];
  }[];
  ending: { id: string; title: string; blurb: string; kicker: string } | null;
  notice: string | null;
  quota: { mode: string; used: number; limit: number | null };
  ended: boolean;
  // 引导：next 是这一拍的主线目标（HUD 一行），suggestions 是可点的行动建议，
  // placeholder 是输入框的示例文字。三者都由服务器算，不依赖模型。
  guides: {
    cue: string | null;
    next: string | null;
    placeholder: string;
    suggestions: Suggestion[];
  };
}

function endingOf(state: GameState): ClientPayload["ending"] {
  if (state.freedomResolved) {
    return { id: FREEDOM_CARD.id, title: FREEDOM_CARD.title, blurb: FREEDOM_CARD.blurb, kicker: "自由之境" };
  }
  const special = SPECIAL_ENDS.find((item) => item.id === state.endingId);
  if (special) {
    return { id: special.id, title: special.title, blurb: special.blurb, kicker: special.kicker };
  }
  if (state.phase !== "ending" || !state.endingId) return null;
  const found = ENDINGS.find((ending) => ending.id === state.endingId);
  if (!found) return null;
  return { id: found.id, title: found.title, blurb: found.blurb, kicker: "结局" };
}

function asSpoken(beat: GameState["lastBeats"][number]): SpokenLine {
  return { ...beat, shot: null };
}

export function toClient(
  state: GameState,
  options: {
    mode: "play" | "restore";
    notice: string | null;
    quota: ClientPayload["quota"];
    lines?: SpokenLine[];
  },
): ClientPayload {
  const beats = options.lines ?? state.playback?.lines ?? state.lastBeats.map(asSpoken);
  const pendingHints = annotateHints(state, beats);
  const placed = new Set(beats.flatMap((beat) => (beat.hints ?? []).map((hint) => hint.id)));
  const read = new Set(state.hintsRead ?? []);
  for (const card of state.hintCards ?? []) {
    if (!read.has(card.id) && !placed.has(card.id)) pendingHints.push(card);
  }
  return {
    ...sceneHud(state),
    sessionId: state.id, mode: options.mode, beats,
    hintsRead: state.hintsRead ?? [],
    hintCatalog: [...hintCatalog(), ...(state.hintCards ?? [])],
    pendingHints,
    cycleId: state.playback?.id ?? (state.turn === 0 ? "opening" : state.id + "-" + state.turn),
    cursor: state.playback?.cursor ?? (state.turn === 0 ? 0 : Math.max(0, beats.length - 1)),
    gallery: (state.gallery ?? []).map((item) => ({
      image: item.image, caption: item.caption, scene: item.scene, characters: item.characters, atmosphere: item.atmosphere, turn: item.turn,
      status: imageStatus(item),
    })),
    choices: [...state.lastChoices, ...availableScenes(state).map(s => ({ id: "scene:" + s.id, text: s.choice }))], log: state.log, playerLine: null,
    ending: endingOf(state),
    notice: options.notice,
    quota: options.quota,
    ended: state.phase === "ending" || state.phase === "outcast" || state.freedomResolved,
    guides: {
      cue: inputCue(state),
      next: nextStep(state),
      placeholder: composerPlaceholder(state),
      suggestions: suggestActions(state),
    },
  };
}

export function sceneHud(state: GameState, opening?: OpeningDiary) {
  const event = currentFixedEvent(state);
  const remain = event ? Math.max(0, event.deadline - state.turn) : null;
  const nextPhase = event ? clockPhase(event, state.turn + 1) : null;
  return {
    chapter: state.chapter,
    chapterName: CHAPTER_NAMES[state.chapter] ?? "",
    seals: state.seals,
    phase: state.phase,
    affinity: { ...state.routeAffinity },
    rails: {
      breaks: state.railBreaks,
      need: RAIL_NEED,
      touched: touchedRoutes(state),
      touchNeed: TOUCH_NEED,
      rejected: state.flags.includes("reject_rails"),
      unlocked: state.phase === "freedom",
      offworld: state.offworldCount,
      offworldNeed: STRIKE_LIMIT,
      nonsense: state.nonsenseCount,
      nonsenseNeed: STRIKE_LIMIT,
      refuse: state.refuseMainline,
      refuseNeed: REFUSE_LIMIT,
      clock: state.turn,
      deadline: event?.deadline ?? null,
      clockPhase: event ? clockPhase(event, state.turn + 1) : null,
      fixedEvent: event?.title ?? null,
    },
    placeName: state.scenePlace ?? PLACE_BY_ID[state.background].name,
    diary: playerDiary(state, opening),
    map: MAP_LAYOUT.map((id) => {
      if (!id) return { id: null, name: "", here: false, people: [] };
      const people = SPRITE_IDS.filter((sprite) => state.where[sprite] === id).map((sprite) => ({
        id: sprite,
        name: publicName(state, sprite),
        busy: isOccupied(state, sprite),
      }));
      return { id, name: PLACE_BY_ID[id].name, here: id === state.background, people };
    }),
    meters: {
      eventTitle: event?.title ?? null,
      remain,
      due: nextPhase === "due",
      approach: nextPhase === "approach",
      eventFill: event && event.deadline > 0 ? Math.min(100, Math.round((state.turn / event.deadline) * 100)) : 100,
    },
  };
}
