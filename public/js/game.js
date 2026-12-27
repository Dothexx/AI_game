const frame = document.querySelector("#frame");
const titleScreen = document.querySelector("#title-screen");
const playScreen = document.querySelector("#play-screen");
const bg = document.querySelector("#bg");
const sprites = document.querySelector("#sprites");
const cg = document.querySelector("#cg");
const incentiveBanner = document.querySelector("#incentive-banner");
const chapterLabel = document.querySelector("#chapter-label");
const placeLabel = document.querySelector("#place-label");
const sealLabel = document.querySelector("#seal-label");
const phaseLabel = document.querySelector("#phase-label");
const eventMeterLabel = document.querySelector("#event-meter-label");
const eventMeterFill = document.querySelector("#event-meter-fill");
const rails = document.querySelector("#rails");
const notice = document.querySelector("#notice");
const choicesBox = document.querySelector("#choices");
const guidesBox = document.querySelector("#guides");
const nextStepEl = document.querySelector("#next-step");
const composer = document.querySelector("#composer");
const playerInput = document.querySelector("#player-input");
const actBtn = document.querySelector("#act-btn");
const nameplate = document.querySelector("#nameplate");
const line = document.querySelector("#line");
const caret = document.querySelector("#caret");
const overlay = document.querySelector("#overlay");
const panelTitle = document.querySelector("#panel-title");
const panelBody = document.querySelector("#panel-body");
const ending = document.querySelector("#ending");
const modal = document.querySelector("#modal");
const modalText = document.querySelector("#modal-text");
const toast = document.querySelector("#toast");
const modeLabel = document.querySelector("#mode-label");

const config = loadConfig();
let meta = null;
let sessionId = "";
let queue = [];
let logLines = [];
let currentText = "";
let cycleId = "";
let cursor = -1;
let turn = 0;
let retryAction = null;
let actionTiming = null;

function measureActionTime(metric) {
  if (actionTiming) performance.measure("fuyuki." + metric, {
    start: actionTiming.start, end: performance.now(), detail: { actionId: actionTiming.id },
  });
}
let pageGeneration = 0;
let activeLine = null;
let gallery = [];
let imageStates = new Map();
let imageWait = null;
let skipImageWait = false;
const skipImageButton = document.querySelector("#btn-skip-image");

function finishImageWait() {
  if (!imageWait) return;
  performance.measure("fuyuki.image-wait", {start: imageWait.start, end: performance.now(), detail: {cycleId}});
  imageWait = null;
  skipImageButton.classList.add("hidden");
}

function waitForImage(resume) {
  if (skipImageWait || !(picturePending() || currentShotHidden())) return false;
  if (!imageWait) imageWait = {start: performance.now(), resume};
  else if (resume === advance && queue.length > 0) imageWait.resume = advance;
  skipImageButton.classList.remove("hidden");
  for (const beat of playbackBeats) if (beat?.shot) watchShot(beat.shot);
  return true;
}

function resumeImageWait() {
  if (!imageWait || (!skipImageWait && (picturePending() || currentShotHidden()))) return;
  const {resume} = imageWait;
  finishImageWait();
  resume();
}

skipImageButton.addEventListener("click", () => {
  skipImageWait = true;
  resumeImageWait();
});
let imageErrors = new Map();
let imageTimer = 0;
let imageRequest = 0;
let readThrough = -1;

function stopSkip() {
  skip = false;
  document.querySelector("#btn-skip").classList.remove("on");
}

function checkpoint() {
  return { sessionId, cycleId, cursor };
}
let typing = false;
let typeTimer = 0;
let autoTimer = 0;
let noticeTimer = 0;
let toastTimer = 0;
let auto = false;
let skip = false;
let waiting = false;
let ended = false;
let pending = null;
let worldMap = null;
let diary = [];
let hintsRead = [];
let hintCatalog = [];
let pendingHints = [];
let playbackBeats = [];
const hintsBox = document.querySelector("#hints");
let saveMode = "load";
let showingCg = false;
let stageSprites = [];
let stageBg = "warehouse";
let breathLine = null;

let composerHint = "输入你要做的事，或想说的话";

const CLOCK_LABEL = { free: "自由", approach: "靠拢", due: "到点" };
const GUIDE_LABEL = { push: "主线", talk: "交谈", move: "前往", explore: "查看", train: "练习", rest: "休息", ask: "追问" };

function loadConfig() {
  const base = { speed: 22, autoWait: 1000, showRails: true };
  try {
    const saved = localStorage.getItem("fuyuki-config");
    if (!saved) return base;
    return { ...base, ...JSON.parse(saved) };
  } catch {
    return base;
  }
}

function saveConfig() {
  localStorage.setItem("fuyuki-config", JSON.stringify(config));
}

function fit() {
  const scale = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
  frame.style.flexShrink = "0";
  frame.style.transform = `scale(${scale})`;
}

window.addEventListener("resize", fit);
fit();

async function api(path, body, onPause) {
  const response = await fetch(path, body
    ? { method: "POST", headers: { "Content-Type": "application/json", Accept: onPause ? "application/x-ndjson" : "application/json" }, body: JSON.stringify(body) }
    : undefined);
  if (onPause && response.headers.get("content-type")?.includes("application/x-ndjson")) {
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) throw new Error("剧情传输中断，请重新发送这句话。");
        buffer += value;
        let end;
        while ((end = buffer.indexOf("\n")) >= 0) {
          const event = JSON.parse(buffer.slice(0, end));
          buffer = buffer.slice(end + 1);
          if (event.pause) onPause(event.pause);
          else if (event.status === 200) return event.body;
          else throw Object.assign(new Error(event.body.message), { code: event.body.error });
        }
      }
    } finally {
      reader.releaseLock();
    }
  }
  // 先读文本再解析：404 之类返回空 body 时，直接 json() 会抛
  // "Unexpected end of JSON input"，把真正的状态码盖掉。
  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = {};
    }
  }
  if (!response.ok) {
    const error = new Error(data.message || `请求失败（${response.status}）`);
    error.code = data.error;
    throw error;
  }
  return data;
}

// 原图 404 时退到剪影，两次都失败才隐藏，避免立绘位空着。
function paintImage(image, ...sources) {
  const urls = [...new Set(sources.filter(Boolean))];
  image.style.visibility = "";
  function loadNext() {
    const url = urls.shift();
    if (url) image.src = url;
    else {
      image.onerror = null;
      image.style.visibility = "hidden";
    }
  }
  image.onerror = loadNext;
  loadNext();
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("hidden"), 2600);
}

function showModal(message) {
  modalText.textContent = message;
  modal.classList.remove("hidden");
}

function setBusy(value) {
  waiting = value;
  for (const button of choicesBox.children) button.disabled = value || ended;
  for (const button of guidesBox.children) button.disabled = value || ended;
  playerInput.disabled = value || ended;
  actBtn.disabled = value || ended;
  playerInput.placeholder = ended ? "故事已经写下了" : composerHint;
}

function showTitle() {
  finishImageWait();
  actionTiming = null;
  pageGeneration++;
  clearTimeout(typeTimer);
  clearTimeout(autoTimer);
  clearTimeout(imageTimer);
  imageRequest++;
  stopSkip();
  playScreen.classList.add("hidden");
  titleScreen.classList.remove("hidden");
  closeOverlay();
  ending.classList.add("hidden");
  refreshMeta();
}

function enterPlay() {
  titleScreen.classList.add("hidden");
  playScreen.classList.remove("hidden");
}

let visibleTurn = 0;
function diaryEntries() {
  const seen = new Set(diary.map((entry) => entry.id));
  const extra = hintCatalog
    .filter((hint) => hintsRead.includes(hint.id) && !seen.has("hint:" + hint.id))
    .map((hint) => ({ id: "hint:" + hint.id, title: hint.title, text: hint.text }));
  return diary.concat(extra);
}

function renderDiary() {
  const top = panelBody.scrollTop;
  panelBody.replaceChildren();
  for (const entry of diaryEntries()) {
    const block = document.createElement("article");
    block.className = "diary-entry";
    const title = document.createElement("h3");
    title.textContent = entry.title;
    const text = document.createElement("p");
    text.textContent = entry.text;
    block.append(title, text);
    panelBody.append(block);
  }
  panelBody.scrollTop = top;
}

function renderHud(data) {
  if (Array.isArray(data.diary)) {
    diary = data.diary;
    if (!overlay.classList.contains("hidden") && panelTitle.textContent === "日记") renderDiary();
  }
  visibleTurn = data.rails.clock;
  chapterLabel.textContent = `第${data.chapter}章  ${data.chapterName}`;
  placeLabel.textContent = data.placeName || "";
  sealLabel.textContent = `令咒 ${data.seals}`;
  if (data.map) worldMap = data.map;
  const phaseNames = { freedom: "自由之境", ending: "终局", outcast: "中断" };
  phaseLabel.textContent = phaseNames[data.phase] || "";
  renderMeters(data.meters);
  rails.classList.toggle("hidden", !config.showRails);
  rails.replaceChildren();
  if (!config.showRails || !meta) return;
  for (const route of meta.routes) {
    const row = document.createElement("div");
    row.className = "rail";
    const label = document.createElement("span");
    label.textContent = route.label;
    const track = document.createElement("b");
    const fill = document.createElement("i");
    const value = data.affinity[route.id] || 0;
    fill.style.width = `${(value / 8) * 100}%`;
    track.append(fill);
    const num = document.createElement("span");
    num.textContent = String(value);
    row.append(label, track, num);
    rails.append(row);
  }
  const note = document.createElement("div");
  note.className = "rail-note";
  const rejected = data.rails.rejected ? "已说出拒绝" : "未拒绝结局";
  const timer = data.rails.deadline == null
    ? `计时 ${data.rails.clock}  固定事件已完成`
    : `计时 ${data.rails.clock}→${data.rails.deadline} ${CLOCK_LABEL[data.rails.clockPhase] || ""} ${data.rails.fixedEvent}`;
  note.textContent = `${timer}  拒主线 ${data.rails.refuse}/${data.rails.refuseNeed}  轨外 ${data.rails.breaks}/${data.rails.need}  三线 ${data.rails.touched}/${data.rails.touchNeed}  ${rejected}  界外 ${data.rails.offworld}/${data.rails.offworldNeed}  胡话 ${data.rails.nonsense}/${data.rails.nonsenseNeed}`;
  rails.append(note);
}

function renderMeters(meters) {
  if (!meters) return;
  if (!meters.eventTitle) {
    eventMeterLabel.textContent = "固定事件已完成";
    eventMeterFill.style.width = "100%";
  } else if (meters.due) {
    eventMeterLabel.textContent = `${meters.eventTitle}  就在这一拍`;
    eventMeterFill.style.width = "100%";
  } else {
    const head = meters.approach ? "靠近" : "计时";
    eventMeterLabel.textContent = `${head}  ${meters.eventTitle}  还差 ${meters.remain} 拍`;
    eventMeterFill.style.width = `${meters.eventFill}%`;
  }
}

function shotStatus(shot) {
  if (!shot) return "";
  return imageStates.get(shot.image) || "pending";
}

const shotLoads = new Map();
const shotFailureShown = new Set();

function noteShotFailure(shot) {
  if (!shot || shotStatus(shot) !== "failed" || shotFailureShown.has(shot.image)) return;
  const reason = imageErrors.get(shot.image);
  if (!reason) return;
  shotFailureShown.add(shot.image);
  showToast(reason);
}

// 只拦住带着这张图、图还没好的那一句。前面的台词照常走。
function shotWaiting(shot) {
  if (!shot?.image) return false;
  const status = shotStatus(shot);
  if (status === "failed") {
    noteShotFailure(shot);
    return false;
  }
  if (status !== "ready") return true;
  const loaded = shotLoads.get(shot.image);
  if (loaded === "failed") return false;
  return loaded !== "ready";
}

function picturePending() {
  return shotWaiting(activeLine?.shot) || shotWaiting(queue[0]?.shot);
}

function watchShot(shot) {
  if (!shot || shotStatus(shot) !== "ready" || shotLoads.has(shot.image)) return;
  shotLoads.set(shot.image, "pending");
  const img = new Image();
  img.onload = () => {
    shotLoads.set(shot.image, "ready");
    resumeImageWait();
  };
  img.onerror = () => {
    shotLoads.set(shot.image, "failed");
    resumeImageWait();
  };
  img.src = shot.image;
}

function shotOnScreen(shot) {
  return Boolean(shot)
    && showingCg
    && !cg.classList.contains("hidden")
    && cg.getAttribute("src") === shot.image
    && cg.complete
    && cg.naturalWidth > 0;
}

// 当前这句带着插图，但画面上还没有这张图。不能翻到下一句。
function currentShotHidden() {
  const shot = activeLine?.shot;
  if (!shot || shotStatus(shot) === "failed" || shotLoads.get(shot.image) === "failed") return false;
  return !shotOnScreen(shot);
}

function showShot(shot) {
  const status = shotStatus(shot);
  if (status !== "ready") {
    showingCg = false;
    cg.classList.add("hidden");
    incentiveBanner.classList.add("hidden");
    cg.removeAttribute("src");
    return;
  }
  if (shotOnScreen(shot)) return;
  showingCg = true;
  cg.onload = () => {
    cg.onload = null;
    cg.onerror = null;
    resumeImageWait();
  };
  cg.onerror = () => {
    cg.onload = null;
    cg.onerror = null;
    shotLoads.set(shot.image, "failed");
    resumeImageWait();
  };
  cg.src = shot.image;
  cg.classList.remove("hidden");
  incentiveBanner.textContent = shot.caption;
  incentiveBanner.classList.remove("hidden");
  if (cg.complete && cg.naturalWidth > 0) cg.onload();
}

async function refreshImages(retry) {
  clearTimeout(imageTimer);
  const request = ++imageRequest;
  if (!gallery.length) return;
  try {
    const data = await api("/api/images", { sessionId, retry });
    if (request !== imageRequest) return;
    imageStates = new Map(data.images.map(item => [item.image, item.status]));
    imageErrors = new Map(data.images.filter(item => item.error).map(item => [item.image, item.error]));
    for (const beat of playbackBeats) if (beat?.shot) watchShot(beat.shot);
    showShot(activeLine?.shot);
    renderSprites(stageSprites);
    if (!overlay.classList.contains("hidden") && panelTitle.textContent === "回想") renderLog();
    resumeImageWait();
    if (!data.images.some(item => item.status === "pending")) return;
  } catch (err) {
    if (request !== imageRequest) return;
    if (retry) showToast(err.message);
  }
  imageTimer = setTimeout(refreshImages, imageWait || picturePending() ? 700 : 1800);
}

function renderSprites(ids) {
  sprites.replaceChildren();
  if (showingCg) return;
  ids.forEach((id, index) => {
    const image = document.createElement("img");
    image.className = `sprite ch-${id} ${ids.length === 1 ? "only" : `pos-${index}`}`;
    image.alt = "";
    image.dataset.retried = "0";
    const mood = activeLine?.portraits?.[id];
    paintImage(image, meta.art.expressions?.[id]?.[mood], meta.art.portraits[id], meta.artFallback && meta.artFallback.portraits[id]);
    sprites.append(image);
  });
}

function showBreath(text) {
  breathLine = { name: "", text };
  nameplate.classList.add("hidden");
  nameplate.dataset.id = "";
  typeLine(text);
}

function applyScene(beat) {
  stageBg = beat.background;
  stageSprites = beat.sprites.slice();
  bg.dataset.retried = "0";
  paintImage(bg, meta.art.backgrounds[beat.background], meta.artFallback && meta.artFallback.backgrounds[beat.background]);
  renderSprites(beat.sprites);
  if (beat.name) {
    nameplate.textContent = beat.name;
    nameplate.dataset.id = beat.speakerId || "";
    nameplate.classList.remove("hidden");
  } else {
    nameplate.classList.add("hidden");
    nameplate.dataset.id = "";
  }
}

function appendLog(name, text) {
  logLines.push({ name, text });
  if (!overlay.classList.contains("hidden") && panelTitle.textContent === "回想") renderLog();
}

function typeLine(text) {
  currentText = text;
  line.textContent = "";
  caret.classList.add("hidden");
  clearTimeout(typeTimer);
  if (skip || config.speed <= 0) {
    line.textContent = text;
    lineDone();
    return;
  }
  typing = true;
  let index = 0;
  const tick = () => {
    index += 1;
    line.textContent = text.slice(0, index);
    if (index >= text.length) lineDone();
    else typeTimer = setTimeout(tick, config.speed);
  };
  tick();
}

function lineDone() {
  typing = false;
  if (activeLine && !breathLine && cursor > readThrough) {
    readThrough = cursor;
    localStorage.setItem("fuyuki-read-" + cycleId, String(cursor));
  }
  caret.classList.toggle("hidden", queue.length === 0 && ended);
  if (activeLine?.shot && waitForImage(lineDone)) return;
  if (skip && queue.length > 0) {
    advance();
    return;
  }
  if (auto && queue.length > 0) {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(advance, config.autoWait);
  }
  if (queue.length === 0) settle();
}

function showQueued() {
  const beat = queue[0];
  if (!beat) {
    finishImageWait();
    settle();
    return;
  }
  if (waitForImage(showQueued)) return;
  queue.shift();
  cursor++;
  if (beat.inputEcho) {
    appendLog(beat.name, beat.text);
    showQueued();
    return;
  }
  if (actionTiming && !actionTiming.responded) {
    measureActionTime("first-response");
    actionTiming.responded = true;
  }
  activeLine = beat;
  if (skip && cursor > readThrough) stopSkip();
  if (beat.hud) renderHud(beat.hud);
  renderHints();
  localStorage.setItem("fuyuki-position-" + sessionId, JSON.stringify({cycleId, cursor}));
  void api("/api/reading", checkpoint()).catch(() => {});
  showShot(beat.shot || null);
  applyScene(beat);
  appendLog(beat.name, beat.text);
  typeLine(beat.text);
}

function settle() {
  if (!pending) return;
  const data = pending;
  pending = null;
  ended = Boolean(data.ended);
  composerHint = data.guides?.placeholder || "输入你要做的事，或想说的话";
  renderChoices(data.choices || []);
  renderGuides(data.guides || null);
  if (data.choices?.length || data.ended) stopSkip();
  if (data.notice) showNotice(data.notice);
  setBusy(false);
  if (!ended) measureActionTime("input-ready");
  actionTiming = null;
  if (data.ending) showEnding(data.ending);
  caret.classList.toggle("hidden", ended);
}

// 建议不是模型给的选项，而是服务器按地点、在场的人、当前主线算出来的短句。
// 点一下只填进输入框，不直接提交——让玩家看见「原来可以这样写」，再自己改。
function renderGuides(guides) {
  const next = guides?.next || "";
  nextStepEl.replaceChildren();
  for (const text of [guides?.cue, next]) {
    if (!text || ended) continue;
    const row = document.createElement("span");
    row.textContent = text;
    nextStepEl.append(row);
  }
  nextStepEl.classList.toggle("hidden", !nextStepEl.childElementCount);
  guidesBox.replaceChildren();
  if (ended) return;
  for (const item of guides?.suggestions ?? []) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "guide guide-" + item.kind;
    button.textContent = (GUIDE_LABEL[item.kind] || "建议") + "·" + item.text;
    button.addEventListener("click", () => {
      if (waiting || typing || queue.length > 0 || ended) return;
      playerInput.value = item.text;
      playerInput.focus();
      playerInput.setSelectionRange(item.text.length, item.text.length);
      showToast("已经填进输入框，点「行动」发出去（也可以先改几个字）");
    });
    guidesBox.append(button);
  }
}

function showNotice(text) {
  notice.textContent = text;
  notice.classList.remove("hidden");
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.classList.add("hidden"), 4200);
}

function renderChoices(items) {
  choicesBox.replaceChildren();
  if (ended) return;
  for (const choice of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = choice.text;
    button.addEventListener("click", () => submit("", choice.id));
    choicesBox.append(button);
  }
}

function showEnding(card) {
  document.querySelector("#ending-kicker").textContent = card.kicker;
  document.querySelector("#ending-title").textContent = card.title;
  document.querySelector("#ending-blurb").textContent = card.blurb;
  ending.classList.remove("hidden");
}

function startPayload(data, timing = null) {
  actionTiming = timing;
  pageGeneration++;
  clearTimeout(autoTimer);
  clearTimeout(typeTimer);
  activeLine = null;
  breathLine = null;
  typing = false;
  retryAction = null;
  gallery = data.gallery ?? [];
  imageStates = new Map(gallery.map(item => [item.image, item.status || "pending"]));
  finishImageWait();
  skipImageWait = false;
  cycleId = data.cycleId;
  turn = data.rails.clock;
  readThrough = Number(localStorage.getItem("fuyuki-read-" + cycleId) ?? -1);
  sessionId = data.sessionId;
  hintsRead = data.hintsRead || [];
  hintCatalog = data.hintCatalog || [];
  pendingHints = data.pendingHints || [];
  playbackBeats = data.beats || [];
  sessionStorage.setItem("fuyuki-session", sessionId);
  localStorage.setItem("fuyuki-last-session", sessionId);
  enterPlay();
  ended = false;
  choicesBox.replaceChildren();
  guidesBox.replaceChildren();
  nextStepEl.classList.add("hidden");
  composerHint = data.guides?.placeholder || "输入你要做的事，或想说的话";
  let start = data.mode === "restore" ? data.cursor : 0;
  if (data.mode === "restore") {
    try {
      const saved = JSON.parse(localStorage.getItem("fuyuki-position-" + sessionId) || "null");
      if (saved?.cycleId === cycleId && Number.isInteger(saved.cursor)) start = Math.max(start, saved.cursor);
    } catch { /* 服务端书签仍可恢复阅读位置。 */ }
  }
  start = Math.max(0, Math.min(start, data.beats.length - 1));
  cursor = start - 1;
  let hud = data;
  for (const beat of data.beats.slice(0, start + 1)) if (beat.hud) hud = beat.hud;
  renderHud(hud);
  logLines = data.log.slice(0, Math.max(0, data.log.length - data.beats.length + start));
  queue = data.beats.slice(start);
  pending = data;
  setBusy(true);
  showQueued();
  void refreshImages();
}

function advance() {
  clearTimeout(autoTimer);
  if (!ending.classList.contains("hidden") || !overlay.classList.contains("hidden") || !modal.classList.contains("hidden")) return;
  if (!typing && waitForImage(advance)) return;
  if (typing) {
    clearTimeout(typeTimer);
    line.textContent = currentText;
    lineDone();
    return;
  }
  if (queue.length > 0) showQueued();
}

async function submit(text, choiceId, place) {
  if (waiting || ended || queue.length > 0 || typing) return;
  const spoken = (text ?? playerInput.value).trim();
  if (!choiceId && !spoken && !place) {
    showToast("先写一句士郎会说的话，或者点一个选项 / 建议。");
    playerInput.focus();
    return;
  }
  const generation = pageGeneration;
  const focus = document.activeElement;
  const prev = {
    text: currentText,
    name: nameplate.textContent,
    named: !nameplate.classList.contains("hidden"),
    id: nameplate.dataset.id || "",
  };
  setBusy(true);
  toast.classList.add("hidden");
  toast.textContent = "";
  const command = { sessionId, expectedTurn: turn, text: spoken, choiceId: choiceId || null, place: place || null };
  const signature = JSON.stringify(command);
  if (retryAction?.signature !== signature) retryAction = {signature, id: crypto.randomUUID()};
  const timing = { id: retryAction.id, start: performance.now(), responded: false };
  showBreath("……");
  try {
    const data = await api("/api/act", { ...command, actionId: retryAction.id }, pause => {
      if (generation === pageGeneration) showBreath(pause);
    });
    if (generation !== pageGeneration) return;
    playerInput.value = "";
    startPayload(data, timing);
  } catch (error) {
    if (generation !== pageGeneration) return;
    if (error.code === "stale") {
      try {
        const latest = await api("/api/session/" + sessionId);
        if (generation === pageGeneration) { startPayload(latest); showToast(error.message); }
        return;
      } catch (restoreError) { error = restoreError; }
    }
    clearTimeout(typeTimer);
    typing = false;
    breathLine = null;
    currentText = prev.text;
    line.textContent = prev.text;
    nameplate.textContent = prev.name;
    nameplate.dataset.id = prev.id;
    nameplate.classList.toggle("hidden", !prev.named);
    setBusy(false);
    if (focus?.isConnected) focus.focus();
    else playerInput.focus();
    if (error.code === "quota") showModal(error.message);
    else showToast(error.message);
  }
}

function renderLog() {
  panelBody.replaceChildren();
  for (const item of logLines) {
    const row = document.createElement("p");
    row.className = "log-line";
    if (item.name) {
      const name = document.createElement("b");
      name.textContent = item.name;
      row.append(name);
    }
    row.append(document.createTextNode(item.text));
    panelBody.append(row);
  }
  for (const item of gallery) {
    const status = imageStates.get(item.image);
    if (item.turn > (activeLine?.hud?.rails.clock ?? visibleTurn)) continue;
    const entry = document.createElement("figure");
    const caption = document.createElement("figcaption");
    caption.textContent = "第" + item.turn + "拍 · " + item.caption;
    entry.append(caption);
    if (status === "ready") {
      const img = document.createElement("img");
      img.src = item.image;
      img.alt = item.caption;
      img.style.maxWidth = "100%";
      entry.append(img);
    } else if (status === "failed") {
      const reason = imageErrors.get(item.image);
      if (reason) {
        const why = document.createElement("figcaption");
        why.textContent = "生成失败：" + reason;
        why.style.color = "var(--muted)";
        why.style.fontSize = "13px";
        why.style.lineHeight = "1.5";
        entry.append(why);
      }
      const button = document.createElement("button");
      button.textContent = "重试插图";
      button.onclick = () => { button.disabled = true; void refreshImages(item.image); };
      entry.append(button);
    } else caption.append(" · 绘制中");
    panelBody.append(entry);
  }
  panelBody.scrollTop = panelBody.scrollHeight;
}

function renderMap() {
  panelBody.replaceChildren();
  const board = document.createElement("div");
  board.className = "map";
  for (const place of worldMap) {
    const node = document.createElement("div");
    node.className = "map-node";
    if (!place.id) {
      node.classList.add("empty");
      board.append(node);
      continue;
    }
    if (place.here) node.classList.add("here");
    const title = document.createElement("strong");
    title.textContent = place.here ? `${place.name}  所在` : place.name;
    const people = document.createElement("p");
    people.className = "map-people";
    if (place.people.length === 0) people.textContent = "无人";
    else {
      place.people.forEach((person, index) => {
        if (index > 0) people.append(document.createTextNode("、"));
        const name = document.createElement("span");
        name.textContent = person.busy ? `${person.name}（占用）` : person.name;
        if (person.busy) name.className = "busy";
        people.append(name);
      });
    }
    node.append(title, people);
    if (!place.here && !ended) {
      const go = document.createElement("button");
      go.type = "button";
      go.className = "map-go";
      go.textContent = "前往";
      go.addEventListener("click", () => {
        if (waiting || ended || queue.length > 0 || typing) return;
        closeOverlay();
        submit("", null, place.id);
      });
      node.append(go);
    }
    board.append(node);
  }
  const hint = document.createElement("p");
  hint.className = "ending-row";
  hint.textContent = "查看、练习、休息可以留在原地连续进行。想叫人过来，直接写进行动里。标着“占用”的人正被固定事件牵住。";
  panelBody.append(board, hint);
}

function shownHints() {
  const cards = [];
  const seen = new Set(hintsRead);
  const push = (hint) => {
    if (!hint || seen.has(hint.id)) return;
    seen.add(hint.id);
    cards.push(hint);
  };
  for (const hint of pendingHints) push(hint);
  for (const beat of playbackBeats.slice(0, cursor + 1)) {
    for (const hint of beat.hints || []) push(hint);
  }
  return cards;
}

function renderHints() {
  hintsBox.replaceChildren();
  for (const hint of shownHints()) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = hint.label;
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      void openHint(hint);
    });
    hintsBox.append(button);
  }
}

async function openHint(hint) {
  openPanel(hint.title);
  const text = document.createElement("p");
  text.className = "diary-entry";
  text.textContent = hint.text;
  panelBody.append(text);
  if (hintsRead.includes(hint.id)) return;
  const previous = hintsRead;
  hintsRead = hintsRead.concat(hint.id);
  renderHints();
  try {
    const data = await api("/api/hint", { sessionId, id: hint.id });
    hintsRead = data.hintsRead || hintsRead;
  } catch (error) {
    hintsRead = previous;
    renderHints();
    showToast(error.message);
  }
}

function openPanel(title) {
  panelTitle.textContent = title;
  overlay.classList.remove("hidden");
}

function closeOverlay() {
  overlay.classList.add("hidden");
  panelBody.replaceChildren();
}

async function openSaves(mode) {
  saveMode = mode;
  const data = await api("/api/saves");
  openPanel(mode === "save" ? "存档" : "读档");
  panelBody.replaceChildren();
  for (const slot of data.saves) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "slot";
    const index = document.createElement("span");
    index.textContent = slot.slot === "quick" ? "快速" : `记录 ${slot.slot}`;
    const detail = document.createElement("span");
    if (slot.empty) detail.textContent = "空";
    else if (!slot.savedAt) detail.textContent = slot.preview || "这份记录读不出来";
    else {
      const when = new Date(slot.savedAt).toLocaleString();
      detail.textContent = `第${slot.chapter}章  ${when}  ${slot.preview || ""}`;
    }
    button.append(index, detail);
    button.addEventListener("click", () => useSlot(slot));
    panelBody.append(button);
  }
}

async function useSlot(slot, mode = saveMode) {
  try {
    if (mode === "save") {
      if (!sessionId) return;
      await api("/api/save", { ...checkpoint(), slot: slot.slot });
      closeOverlay();
      showToast(slot.slot === "quick" ? "已快速保存" : "已保存");
      return;
    }
    if (slot.empty) {
      showToast("这个记录是空的");
      return;
    }
    const data = await api("/api/load", { slot: slot.slot });
    closeOverlay();
    startPayload(data);
  } catch (error) {
    showToast(error.message);
  }
}

async function openModels() {
  openPanel("模型");
  panelBody.replaceChildren();
  const wait = document.createElement("p");
  wait.className = "model-note";
  wait.textContent = "正在读取可用模型…";
  panelBody.append(wait);
  try {
    const data = await api("/api/models");
    panelBody.replaceChildren();
    const note = document.createElement("p");
    note.className = "model-note";
    note.textContent = "改完就生效。文字从下一句开始，出图从下一张开始。";
    panelBody.append(note);
    for (const stage of data.stages) {
      const row = document.createElement("label");
      row.className = "config-row";
      const text = document.createElement("span");
      text.textContent = stage.label;
      const input = document.createElement("select");
      const pool = stage.choices?.length ? stage.choices : [stage.model];
      const names = pool.includes(stage.model) ? pool : [stage.model, ...pool];
      for (const name of names) {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        if (name === stage.model) option.selected = true;
        input.append(option);
      }
      input.addEventListener("change", async () => {
        input.disabled = true;
        try {
          await api("/api/models", { models: { [stage.id]: input.value } });
          showToast(stage.label + "改为 " + input.value);
        } catch (error) {
          showToast(error.message);
        } finally {
          input.disabled = false;
        }
      });
      const detail = document.createElement("p");
      detail.className = "model-note";
      detail.textContent = stage.detail;
      row.append(text, input);
      panelBody.append(row, detail);
    }
  } catch (error) {
    wait.textContent = error.message;
  }
}

function openConfig() {
  openPanel("设定");
  panelBody.replaceChildren();
  panelBody.append(
    slider("文字速度", "speed", 0, 40, 40 - config.speed, (value) => {
      config.speed = 40 - value;
      saveConfig();
    }),
    slider("自动等待", "wait", 400, 1800, config.autoWait, (value) => {
      config.autoWait = value;
      saveConfig();
    }),
  );
  const row = document.createElement("label");
  row.className = "config-row";
  const text = document.createElement("span");
  text.textContent = "显示路线约束";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = config.showRails;
  input.addEventListener("change", () => {
    config.showRails = input.checked;
    saveConfig();
    rails.classList.toggle("hidden", !config.showRails);
  });
  row.append(text, input);
  const note = document.createElement("p");
  note.className = "ending-row";
  note.textContent = "测试版没有音频。正式模式额度用尽时会提示充值。";
  panelBody.append(row, note);
}

function slider(label, key, min, max, value, onChange) {
  const row = document.createElement("label");
  row.className = "config-row";
  const text = document.createElement("span");
  text.textContent = label;
  const input = document.createElement("input");
  input.type = "range";
  input.min = String(min);
  input.max = String(max);
  input.value = String(value);
  input.addEventListener("input", () => onChange(Number(input.value)));
  row.append(text, input);
  row.dataset.key = key;
  return row;
}

function renderCodex() {
  if (!meta) return;
  openPanel("结局一览");
  panelBody.replaceChildren();
  for (const group of meta.groups) {
    const heading = document.createElement("h3");
    heading.className = "group-label";
    heading.textContent = group.label;
    panelBody.append(heading);
    for (const ending of meta.endings.filter((item) => item.group === group.id)) {
      const row = document.createElement("p");
      row.className = ending.blurb ? "ending-row open" : "ending-row";
      const title = document.createElement("strong");
      title.textContent = ending.title;
      row.append(title, document.createTextNode(ending.blurb || "尚未抵达"));
      panelBody.append(row);
    }
  }
  const freedom = document.createElement("p");
  freedom.className = meta.freedom.blurb ? "ending-row open" : "ending-row";
  const title = document.createElement("strong");
  title.textContent = meta.freedom.title;
  freedom.append(title, document.createTextNode(meta.freedom.blurb || "尚未抵达"));
  const heading = document.createElement("h3");
  heading.className = "group-label";
  heading.textContent = "自由之境";
  panelBody.append(heading, freedom);
  const interrupt = document.createElement("h3");
  interrupt.className = "group-label";
  interrupt.textContent = "中断";
  panelBody.append(interrupt);
  for (const item of meta.specials) {
    const row = document.createElement("p");
    row.className = item.blurb ? "ending-row open" : "ending-row";
    const name = document.createElement("strong");
    name.textContent = item.title;
    row.append(name, document.createTextNode(item.blurb || "尚未触发"));
    panelBody.append(row);
  }
}

async function refreshMeta() {
  meta = await api("/api/meta");
  document.querySelector("#title-screen .bg").src = meta.art.backgrounds.night_town;
  const quota = meta.quota.limit == null ? "开发模式，使用 .env 的 API Key" : `正式模式，剩余 ${Math.max(0, meta.quota.limit - meta.quota.used)} 次`;
  modeLabel.textContent = quota;
  document.querySelector("#btn-previous").classList.toggle("hidden", !previousSession());
  document.querySelector("#btn-continue").disabled = !meta.hasContinue && !sessionStorage.getItem("fuyuki-session");
}

document.querySelector("#btn-new").addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const data = await api("/api/new", {});
    const previous = sessionStorage.getItem("fuyuki-session") || localStorage.getItem("fuyuki-last-session");
    rememberPrevious(previous);
    startPayload(data);
  } catch (error) {
    showToast(error.message);
  } finally {
    button.disabled = false;
  }
});

function rememberPrevious(id) {
  if (!id) return;
  sessionStorage.setItem("fuyuki-previous", id);
  localStorage.setItem("fuyuki-previous", id);
}

function previousSession() {
  return sessionStorage.getItem("fuyuki-previous") || localStorage.getItem("fuyuki-previous");
}

document.querySelector("#btn-previous").addEventListener("click", async () => {
  const previous = previousSession();
  try {
    const data = await api("/api/session/" + encodeURIComponent(previous));
    const current = sessionStorage.getItem("fuyuki-session");
    if (current !== data.sessionId) rememberPrevious(current);
    startPayload(data);
  } catch (error) {
    if (error.code === "bad") {
      for (const storage of [sessionStorage, localStorage]) {
        if (storage.getItem("fuyuki-previous") === previous) storage.removeItem("fuyuki-previous");
      }
      document.querySelector("#btn-previous").classList.toggle("hidden", !previousSession());
    }
    showToast(error.message);
  }
});

document.querySelector("#btn-continue").addEventListener("click", async () => {
  const savedId = sessionStorage.getItem("fuyuki-session");
  try {
    if (savedId) {
      try {
        startPayload(await api(`/api/session/${savedId}`));
        return;
      } catch (error) {
        if (error.code !== "bad") throw error;
      }
    }
    startPayload(await api("/api/load", { slot: "auto" }));
  } catch (error) {
    showToast(error.message || "没有可继续的记录");
  }
});

document.querySelector("#btn-load-title").addEventListener("click", () => openSaves("load"));
document.querySelector("#btn-codex").addEventListener("click", renderCodex);
document.querySelector("#btn-config-title").addEventListener("click", openConfig);
document.querySelector("#btn-models").addEventListener("click", () => { void openModels(); });
document.querySelector("#panel-close").addEventListener("click", closeOverlay);
document.querySelector("#btn-auto").addEventListener("click", () => {
  auto = !auto;
  document.querySelector("#btn-auto").classList.toggle("on", auto);
  if (auto && !typing && queue.length > 0) advance();
});
document.querySelector("#btn-skip").addEventListener("click", () => {
  skip = !skip;
  document.querySelector("#btn-skip").classList.toggle("on", skip);
  if (skip && (typing && cursor > readThrough || !queue.length && !typing)) stopSkip();
  if (skip) advance();
});
document.querySelector("#btn-log").addEventListener("click", () => {
  openPanel("回想");
  renderLog();
});
document.querySelector("#btn-diary").addEventListener("click", () => {
  openPanel("日记");
  renderDiary();
});
document.querySelector("#btn-map").addEventListener("click", () => {
  if (!worldMap) return;
  openPanel("冬木");
  renderMap();
});
document.querySelector("#btn-save").addEventListener("click", () => openSaves("save"));
document.querySelector("#btn-load").addEventListener("click", () => openSaves("load"));
document.querySelector("#btn-qsave").addEventListener("click", () => useSlot({ slot: "quick", empty: false }, "save"));
document.querySelector("#btn-qload").addEventListener("click", () => useSlot({ slot: "quick", empty: false }, "load"));
document.querySelector("#btn-config").addEventListener("click", openConfig);
document.querySelector("#btn-title").addEventListener("click", showTitle);
document.querySelector("#ending-close").addEventListener("click", showTitle);
document.querySelector("#modal-close").addEventListener("click", () => modal.classList.add("hidden"));

composer.addEventListener("submit", (event) => {
  event.preventDefault();
  submit(playerInput.value);
});

playScreen.addEventListener("click", (event) => {
  if (event.target.closest("button, input, #composer, #toolbar, #overlay, #ending, #modal")) return;
  advance();
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeOverlay();
    return;
  }
  if (event.key !== " " && event.key !== "Enter") return;
  // 输入框是和玩家打字的主界面，焦点默认就在里面。原来这里一律 return，
  // 结果空格推进在正常状态下从来不会生效（文档里那条「向 body 发空格」的绕路就是这么来的）。
  // 现在只有输入框里真有内容时才让给输入。
  const target = event.target;
  const field = target instanceof Element ? target.closest("button, input, textarea") : null;
  if (field instanceof HTMLInputElement && field.id === "player-input" && field.value.trim() !== "") return;
  if (field && !(field instanceof HTMLInputElement && field.id === "player-input")) return;
  event.preventDefault();
  advance();
});

refreshMeta().catch((error) => {
  modeLabel.textContent = error.message;
});
