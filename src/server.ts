import { submitAction, StaleTurnError } from "./engine/actions.js";
import { startImage, imageStatus, imageError } from "./incentive.js";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { PORT, ROOT, loadConfig } from "./config.js";
import { ART, ART_FALLBACK } from "./data/fate/art.js";
import { SPECIAL_ENDS } from "./data/fate/discipline.js";
import { ENDINGS, FREEDOM_CARD } from "./data/fate/endings.js";
import { CHAPTER_NAMES, GROUPS, ROUTE_LABELS } from "./data/fate/world.js";
import { hintById } from "./data/fate/hints.js";
import {
  createSession, recordCursor, restoreCursor, setCursor,
  getSession,
  hasContinue,
  loadSlot,
  persist,
  readCodex,
  saveMeta,
  writeSlot,
} from "./engine/store.js";
import { releaseGone, type SpokenLine } from "./engine/director.js";
import { toClient } from "./engine/view.js";
import { BadRequestError, EndedError, LlmError, QuotaError } from "./errors.js";
import { quotaSnapshot } from "./quota.js";
import { imageModelChoices, loadStageModels, modelChoices, saveStageModels, stageAssignments } from "./engine/stages.js";

const PUBLIC_DIR = path.join(ROOT, "public");
const config = loadConfig();
loadStageModels(config);

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

function send(res: http.ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) {
    res.end(JSON.stringify({ status, body }) + "\n");
    return;
  }
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function fail(res: http.ServerResponse, err: unknown): void {
  if (err instanceof StaleTurnError) {
    send(res, 409, { error: "stale", message: err.message });
    return;
  }
  if (err instanceof QuotaError) {
    send(res, 402, { error: "quota", message: err.message });
    return;
  }
  if (err instanceof EndedError) {
    send(res, 409, { error: "ended", message: err.message });
    return;
  }
  if (err instanceof BadRequestError) {
    send(res, 400, { error: "bad", message: err.message });
    return;
  }
  if (err instanceof LlmError) {
    send(res, 502, { error: "llm", message: err.message });
    return;
  }
  if (err instanceof SyntaxError) {
    send(res, 400, { error: "bad", message: "请求不是 JSON" });
    return;
  }
  console.error(err);
  send(res, 500, { error: "bad", message: "服务器出错了" });
}

async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 65536) throw new BadRequestError("请求过大");
    chunks.push(buffer);
  }
  if (size === 0) return {};
  const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  if (typeof parsed !== "object" || parsed == null || Array.isArray(parsed)) {
    throw new BadRequestError("请求不是 JSON");
  }
  return parsed as Record<string, unknown>;
}

function metaBody() {
  const unlocked = readCodex().unlocked;
  return {
    quota: quotaSnapshot(config),
    hasContinue: hasContinue(),
    chapters: CHAPTER_NAMES.slice(1),
    routes: ROUTE_LABELS,
    groups: GROUPS,
    endings: ENDINGS.map((ending) => ({
      id: ending.id,
      title: ending.title,
      group: ending.group,
      blurb: unlocked.includes(ending.id) ? ending.blurb : null,
    })),
    freedom: {
      id: FREEDOM_CARD.id,
      title: FREEDOM_CARD.title,
      blurb: unlocked.includes(FREEDOM_CARD.id) ? FREEDOM_CARD.blurb : null,
    },
    specials: SPECIAL_ENDS.map((item) => ({
      id: item.id,
      title: item.title,
      blurb: unlocked.includes(item.id) ? item.blurb : null,
    })),
    unlocked,
    art: ART,
    artFallback: ART_FALLBACK,
  };
}

function clientOf(
  state: Parameters<typeof toClient>[0],
  mode: "play" | "restore",
  notice: string | null,
  lines?: SpokenLine[],
) {
  releaseGone(state);
  return toClient(state, { mode, notice, quota: quotaSnapshot(config), lines });
}

function serveStatic(res: http.ServerResponse, pathname: string): void {
  const requested = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const target = path.resolve(PUBLIC_DIR, requested);
  const relative = path.relative(PUBLIC_DIR, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    res.writeHead(404);
    res.end();
    return;
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, {
    "Content-Type": MIME[path.extname(target)] ?? "application/octet-stream",
    "Cache-Control": "no-cache",
  });
  fs.createReadStream(target).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  try {
    if (req.method === "GET" && url.pathname === "/api/meta") {
      send(res, 200, metaBody());
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/models") {
      const choices = await modelChoices(config);
      const images = await imageModelChoices(config);
      send(res, 200, { stages: stageAssignments(config, choices, images), choices });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/models") {
      const body = await readBody(req);
      const choices = await modelChoices(config);
      const images = await imageModelChoices(config);
      try {
        saveStageModels(config, body.models, choices, images);
      } catch (err) {
        throw new BadRequestError(err instanceof Error ? err.message : "模型设置无效");
      }
      send(res, 200, { stages: stageAssignments(config, choices, images), choices });
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/saves") {
      send(res, 200, { saves: saveMeta() });
      return;
    }
    if (req.method === "GET" && url.pathname.startsWith("/api/session/")) {
      const state = getSession(decodeURIComponent(url.pathname.slice("/api/session/".length)));
      send(res, 200, clientOf(restoreCursor(state), "restore", null));
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/new") {
      const state = createSession();
      send(res, 200, clientOf(state, "play", null));
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/act") {
      const body = await readBody(req);
      const onPause = req.headers.accept === "application/x-ndjson" ? (pause: string) => {
        if (res.destroyed) return;
        res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" });
        res.write(JSON.stringify({ pause }) + "\n");
      } : undefined;
      send(res, 200, await submitAction(config, body, onPause));
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/hint") {
      const body = await readBody(req);
      const state = getSession(String(body.sessionId ?? ""));
      const hintId = String(body.id ?? "");
      const hint = hintById(hintId) ?? state.hintCards?.find((card) => card.id === hintId);
      if (!hint) throw new BadRequestError("没有这条提示");
      const read = state.hintsRead ?? [];
      if (!read.includes(hint.id)) state.hintsRead = [...read, hint.id];
      persist(state);
      send(res, 200, { hintsRead: state.hintsRead ?? [] });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/reading") {
      const body = await readBody(req);
      recordCursor(getSession(String(body.sessionId)), body.cycleId, body.cursor);
      send(res, 200, { ok: true });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/images") {
      const body = await readBody(req);
      const state = getSession(String(body.sessionId));
      const jobs = state.gallery ?? [];
      const retry = jobs.find(job => job.image === body.retry);
      if (retry) startImage(config, retry);
      send(res, 200, { images: jobs.map(job => ({ image: job.image, status: imageStatus(job), error: imageError(job) })) });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/save") {
      const body = await readBody(req);
      const state = getSession(String(body.sessionId ?? ""));
      const snapshot = structuredClone(state);
      if (body.cycleId != null) setCursor(snapshot, body.cycleId, body.cursor);
      writeSlot(String(body.slot ?? ""), snapshot);
      send(res, 200, { ok: true, saves: saveMeta() });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/load") {
      const body = await readBody(req);
      const state = loadSlot(String(body.slot ?? ""));
      send(res, 200, clientOf(state, "restore", null));
      return;
    }
    if (req.method === "GET") {
      serveStatic(res, decodeURIComponent(url.pathname));
      return;
    }
    send(res, 404, { error: "bad", message: "没有这个接口" });
  } catch (err) {
    fail(res, err);
  }
});

server.listen(PORT, "127.0.0.1", () => {
  const quota = config.callQuota == null ? "不限额" : `额度 ${config.callQuota}`;
  const images = process.env.GAME_NO_IMAGE === "1" ? "不出图" : "出图开着";
  console.log(`冬木圣杯战争测试服已启动  ${config.mode}  ${quota}  ${images}  http://127.0.0.1:${PORT}`);
});
