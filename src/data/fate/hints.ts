import type { GameState, LogLine, SpriteId } from "../../engine/types.js";

// 士郎开场就知道、玩家要等画面才碰上的事。文本按 characters.ts 里士郎当时能知道的部分写。
// 火和切嗣在开场第一句，樱和凛在本人出场，土藏在他第一次说起那个仓库。
// 不写他还不知道的秘密。点开之后才进日记。

export interface HintCard {
  id: string;
  label: string;
  title: string;
  text: string;
}

interface HintDef extends HintCard {
  hit: (beat: HintProbe) => boolean;
}

interface HintProbe {
  text: string;
  sprites: readonly SpriteId[];
  speakerId: SpriteId | null;
}

const HINTS: HintDef[] = [
  {
    id: "fire",
    label: "那场火",
    title: "那场火",
    text: "十年前那场火，是切嗣把我从里面救出来的。后来他收养了我，也教过我一点魔术。他临终那夜说，他曾经想成为正义的伙伴。我答应他，由我来替他做到。火是怎么烧起来的，我到现在也不知道。",
    hit: (beat) => /大火|十年前|切嗣/.test(beat.text),
  },
  {
    id: "sakura",
    label: "间桐樱",
    title: "间桐樱",
    text: "樱是学校的后辈，弓道部的王牌，叫我前辈。她常来家里做饭、打扫。厨房里的东西，家里哪里该修，她都清楚。她身体不舒服的时候会自己忍着，有难处也不交给别人。",
    hit: (beat) => beat.speakerId === "sakura" || beat.sprites.includes("sakura"),
  },
  {
    id: "rin",
    label: "远坂凛",
    title: "远坂凛",
    text: "远坂凛。穗群原学园里没人不认识她。优等生。远坂家的女儿。我跟她几乎没说过话。",
    hit: (beat) => beat.speakerId === "rin" || beat.sprites.includes("rin"),
  },
  {
    id: "workshop",
    label: "土藏",
    title: "土藏",
    text: "土藏是家里的仓库。我在那里练投影和强化。那几道粉笔线，我擦了又画，从来没亮过。我自己知道，我算不上正经的魔术师。",
    hit: (beat) => /土藏|粉笔|投影|强化/.test(beat.text),
  },
];

export function hintCatalog(): HintCard[] {
  return HINTS.map(cardOf);
}

export function hintById(id: string): HintCard | undefined {
  const found = HINTS.find((item) => item.id === id);
  return found ? cardOf(found) : undefined;
}

function cardOf(hint: HintDef): HintCard {
  return { id: hint.id, label: hint.label, title: hint.title, text: hint.text };
}

function probeOf(beat: { text: string; sprites?: readonly SpriteId[]; speakerId?: SpriteId | null; witnesses?: readonly SpriteId[] }): HintProbe {
  return {
    text: beat.text,
    sprites: beat.sprites ?? beat.witnesses ?? [],
    speakerId: beat.speakerId ?? null,
  };
}

// 本段对白若已经写进 log 的末尾，就从 log 里摘掉，避免开场整段被当成「已经演过」。
function priorLog(state: GameState, lines: { text: string }[]): LogLine[] {
  const log = state.log;
  let end = log.length;
  for (let index = lines.length - 1; index >= 0 && end > 0; index -= 1) {
    if (log[end - 1]?.text !== lines[index].text) break;
    end -= 1;
  }
  return log.slice(0, end);
}

// 给这一段对白标上首次出现的提示，并返回更早的正文里已经出现、还没点开的那些。
export function annotateHints<T extends { text: string; sprites?: readonly SpriteId[]; speakerId?: SpriteId | null; hints?: HintCard[] }>(
  state: GameState,
  lines: T[],
): HintCard[] {
  const read = new Set(state.hintsRead ?? []);
  const opened = new Set<string>();
  const pending: HintCard[] = [];
  const take = (beat: HintProbe, keep: (card: HintCard) => void) => {
    for (const hint of HINTS) {
      if (opened.has(hint.id) || read.has(hint.id)) {
        if (hint.hit(beat)) opened.add(hint.id);
        continue;
      }
      if (!hint.hit(beat)) continue;
      opened.add(hint.id);
      keep(cardOf(hint));
    }
  };
  for (const line of priorLog(state, lines)) take(probeOf(line), (card) => pending.push(card));
  for (const line of lines) {
    const found = (line.hints ?? []).filter((card) => !HINTS.some((hint) => hint.id === card.id));
    take(probeOf(line), (card) => {
      if (!found.some((item) => item.id === card.id)) found.push(card);
    });
    delete line.hints;
    if (found.length) line.hints = found;
  }
  return pending;
}
