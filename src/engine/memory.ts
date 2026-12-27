import { historicalContacts, openingContacts } from "./acquaintances.js";
import { SPECIAL_EVENTS } from "../data/fate/world.js";
import { CAST_BY_ID } from "../data/fate/characters.js";
import { BACKGROUND_IDS, SPRITE_IDS, type BackgroundId, type CharacterMemory, type CharacterState,
  type Episode, type GameState, type MemorySlots, type SpriteId } from "./types.js";

export function createMemorySlots(): MemorySlots {
  const characters = {} as Record<SpriteId, CharacterMemory>;
  const places = {} as Record<BackgroundId, Episode[]>;
  for (const id of SPRITE_IDS) characters[id] = { contacts: openingContacts(id), memory: [], episodes: [], witnessedEvents: [], knowledge: [], promises: [] };
  for (const id of BACKGROUND_IDS) places[id] = [];
  return { characters, places };
}

export function appendEpisode(slot: Episode[], episode: Episode): void {
  slot.push(episode);
  if (slot.length > 24) slot.splice(0, slot.length - 24);
}

// 仅在读取旧格式快照时执行。旧档没有记录地点观察，不从角色的私有回忆倒推。
export function upgradeMemorySlots(state: GameState): void {
  if (state.memorySlots) return;
  const legacy = state as GameState & { promises?: Partial<Record<SpriteId, string[]>> };
  const slots = createMemorySlots();
  for (const id of SPRITE_IDS) {
    const character = state.characters[id] as CharacterState & Partial<CharacterMemory> & { goalLocked?: boolean };
    const { contacts, promises, memory, episodes, knowledge, witnessedEvents, goalLocked, ...current } = character;
    slots.characters[id] = {
      contacts: contacts ?? historicalContacts(state, id, episodes ?? [], witnessedEvents ?? []),
      memory: memory ?? [], episodes: episodes ?? [], knowledge: knowledge ?? [],
      witnessedEvents: witnessedEvents ?? [], promises: [...new Set([...(promises ?? []), ...(legacy.promises?.[id] ?? [])])],
    };
    const earnedGoal = SPECIAL_EVENTS.some(event => event.characterId === id && state.flags.includes(event.flag) && event.goal === current.goal);
    if (!goalLocked && !earnedGoal) current.goal = CAST_BY_ID[id].goal;
    state.characters[id] = current;
  }
  delete legacy.promises;
  state.memorySlots = slots;
}
