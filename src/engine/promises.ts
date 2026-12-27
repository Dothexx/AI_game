import { CAST_BY_ID } from "../data/fate/characters.js";
import { mentionedPeople } from "./place-agent.js";
import type { GameState } from "./types.js";

export function rememberPromise(state: GameState, text: string): void {
  if (!/(?:我|我们)(?:向.{1,8})?(?:答应|承诺|保证|发誓|一定会保护)/.test(text)) return;
  let people = mentionedPeople(text);
  if (!people.length && /你/.test(text)) {
    const others = state.present.filter(id => id !== "shirou");
    if (others.length === 1) people = others;
  }
  for (const id of people.filter(id => state.present.includes(id))) {
    const slot = state.memorySlots.characters[id];
    slot.promises = [...slot.promises.filter(line => line !== text), text].slice(-8);
  }
}

export function relevantPromises(state: GameState, text: string): string {
  const people = new Set([...state.present, ...mentionedPeople(text)]);
  return [...people].flatMap(id => state.memorySlots.characters[id].promises.map(line => CAST_BY_ID[id].name + "：" + line)).join("\n");
}
