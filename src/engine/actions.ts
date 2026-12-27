import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { readJson, writeJsonAtomic } from "../atomic.js";
import { RUNTIME, type AppConfig } from "../config.js";
import { FREEDOM_CARD } from "../data/fate/endings.js";
import { PLACE_BY_ID } from "../data/fate/places.js";
import { BadRequestError } from "../errors.js";
import { startImage } from "../incentive.js";
import { quotaSnapshot } from "../quota.js";
import { step } from "./director.js";
import { getSession, persist, unlockEnding } from "./store.js";
import { isBackgroundId } from "./types.js";
import { toClient, type ClientPayload } from "./view.js";

export class StaleTurnError extends Error {}

const actionQueue = new Map<string, Promise<void>>();
async function serializeAction<T>(id: string, run: () => Promise<T>): Promise<T> {
  const previous = actionQueue.get(id) ?? Promise.resolve();
  const result = previous.then(run);
  const tail = result.then(() => {}, () => {});
  actionQueue.set(id, tail);
  try { return await result; }
  finally { if (actionQueue.get(id) === tail) actionQueue.delete(id); }
}

export async function submitAction(config: AppConfig, body: Record<string, unknown>, onPause?: (text: string) => void): Promise<ClientPayload> {
  const session = getSession(String(body.sessionId ?? ""));
  const expected = body.expectedTurn ?? session.turn;
  const id = body.actionId ?? randomUUID();
  if (typeof id !== "string" || !/^[a-zA-Z0-9-]{1,64}$/.test(id) || typeof expected !== "number" || !Number.isInteger(expected)) {
    throw new BadRequestError("行动编号或回合无效");
  }
  const place = body.place || undefined;
  if (place !== undefined && !isBackgroundId(place)) throw new BadRequestError("没有这个地点");
  const choice = body.choiceId == null ? undefined : String(body.choiceId);
  let text = String(body.text ?? "").trim();
  if (place && !choice && !text) text = "前往" + PLACE_BY_ID[place].name;
  const signature = JSON.stringify([expected, text, choice, place]);
  return serializeAction(session.id, async () => {
    const key = createHash("sha256").update(id).digest("hex");
    const receiptPath = path.join(RUNTIME, "actions", session.id, key + ".json");
    const receipt = readJson<{ request: string; response: ClientPayload }>(receiptPath);
    if (receipt) {
      if (receipt.request !== signature) throw new BadRequestError("行动编号已用于其他输入");
      return receipt.response;
    }
    const current = getSession(session.id);
    const draft = structuredClone(current);
    // 上次已提交状态，但在写回执前中断时，只补齐落盘与图鉴等后续工作。
    if (current.playback?.id !== id || current.playback.request !== signature) {
      if (current.turn !== expected || current.playback?.id === id) {
        throw new StaleTurnError("本局已推进，已载入当前进度");
      }
      const result = await step(config, draft, text, choice, place, onPause);
      const notice = result.justUnlockedFreedom ? "轨道松开了。你踏进自由之境，下一步往哪走，由你决定。" : null;
      draft.playback = { id, request: signature, lines: result.lines, cursor: 0, notice };
    }
    const playback = draft.playback!;
    persist(draft);
    if (draft.endingId) unlockEnding(draft.endingId);
    if (draft.freedomResolved) unlockEnding(FREEDOM_CARD.id);
    const response = toClient(draft, {
      mode: "play", quota: quotaSnapshot(config), notice: playback.notice ?? null,
    });
    writeJsonAtomic(receiptPath, { request: signature, response });
    for (const job of draft.gallery ?? []) {
      if (job.turn > expected) void startImage(config, job);
    }
    return response;
  });
}
