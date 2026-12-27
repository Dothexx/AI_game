// Claude 中转站这条路的离线测试：本机起一个假的 /v1/messages，验请求头、参数、
// 错误映射和回包兼容性。不碰外网，不花 token。
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { ROOT, loadConfig, normalizeClaudeBase, type AppConfig } from "../src/config.js";
import { QuotaError } from "../src/errors.js";
import { complete } from "../src/llm.js";
import { step } from "../src/engine/director.js";
import { initialState } from "../src/engine/store.js";

interface Relay {
  base: string;
  close: () => Promise<void>;
}

// 假的 Claude 中转站。行为按 model 名分流，好让每个用例只关心自己那一件事。
function startRelay(): Promise<Relay> {
  const hits: number[] = [];
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    const send = (status: number, payload: unknown): void => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    };

    const xkey = req.headers["x-api-key"];
    const auth = String(req.headers.authorization ?? "");
    const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : null;

    if (req.method === "GET" && req.url === "/v1/models") {
      send(200, { data: [{ id: "claude-sonnet-4-5-20250929" }, { id: "claude-opus-4-1" }] });
      return;
    }
    if (req.method !== "POST" || req.url !== "/v1/messages") {
      send(404, { error: { message: "no such route: " + req.url } });
      return;
    }
    if (xkey !== "good-key" && bearer !== "good-key") {
      send(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
      return;
    }

    const model = body?.model;
    if (model === "missing-model") {
      send(400, { error: { message: "model not found: missing-model" } });
      return;
    }
    if (model === "no-thinking" && body?.thinking) {
      send(400, { error: { message: "thinking is not supported for this model" } });
      return;
    }
    if (model === "truncated") {
      send(200, { content: [{ type: "text", text: "{\"acts\":[{\"cut" }], stop_reason: "max_tokens" });
      return;
    }
    if (model === "empty") {
      send(200, { content: [], stop_reason: "end_turn" });
      return;
    }
    if (model === "openai-shape") {
      // 有些站把 Anthropic 请求翻译后，回包还是 OpenAI 的 choices 结构。
      send(200, { choices: [{ message: { content: "{\"acts\":[]}" } }] });
      return;
    }
    if (model === "flaky") {
      hits.push(Date.now());
      if (hits.length === 1) {
        send(429, { error: { message: "rate limited" } });
        return;
      }
    }
    if (model === "broke") {
      // 余额不足被报成 429 的站不少（出图那次就是），不能当限流白重试。
      send(429, { error: { message: "insufficient credit balance" } });
      return;
    }
    send(200, {
      content: [{
        type: "text",
        text: JSON.stringify({
          xkey: typeof xkey === "string",
          bearer: bearer !== null,
          version: req.headers["anthropic-version"] ?? null,
          systemChars: typeof body?.system === "string" ? body.system.length : 0,
          userChars: typeof (body?.messages as { content?: unknown }[] | undefined)?.[0]?.content === "string"
            ? ((body?.messages as { content: string }[])[0].content.length)
            : 0,
          maxTokens: body?.max_tokens ?? null,
          model: body?.model ?? null,
          thinking: body?.thinking ?? null,
          temperature: body?.temperature ?? null,
        }),
      }],
      stop_reason: "end_turn",
    });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({
        base: "http://127.0.0.1:" + port,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

let relay: Relay;

before(async () => {
  relay = await startRelay();
});

after(async () => {
  await relay?.close();
});

function configFor(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    mode: "dev",
    apiKey: "",
    claudeBaseUrl: relay.base,
    claudeApiKey: "good-key",
    claudeModel: "echo",
    claudeModelDeep: "echo",
    claudeMaxTokens: 4096,
    claudeThinking: 0,
    claudeAuth: "both",
    imageApiKey: "",
    imageApiUrl: "",
    imageModel: "",
    imageSize: "",
    imageExtra: {},
    callQuota: null,
    ...overrides,
  };
}

async function echo(overrides: Partial<AppConfig> = {}, mode: "fast" | "deep" = "fast"): Promise<Record<string, unknown>> {
  const text = await complete(configFor(overrides), "系统提示词", "玩家输入", mode);
  return JSON.parse(text) as Record<string, unknown>;
}

test("默认两个鉴权头都带，system 走顶层参数，user 进 messages", async () => {
  const got = await echo();
  assert.equal(got.xkey, true);
  assert.equal(got.bearer, true);
  assert.equal(got.version, "2023-06-01");
  assert.equal(got.systemChars, 5);
  assert.equal(got.userChars, 4);
  assert.equal(got.maxTokens, 4096);
});

test("CLAUDE_AUTH 可以只留一种鉴权头", async () => {
  const onlyKey = await echo({ claudeAuth: "x-api-key" });
  assert.equal(onlyKey.xkey, true);
  assert.equal(onlyKey.bearer, false);

  const onlyBearer = await echo({ claudeAuth: "bearer" });
  assert.equal(onlyBearer.xkey, false);
  assert.equal(onlyBearer.bearer, true);
});

test("thinking 只在 deep 回合开，且 max_tokens 要大于预算", async () => {
  const fast = await echo({ claudeThinking: 2000 }, "fast");
  assert.equal(fast.thinking, null);

  const deep = await echo({ claudeThinking: 2000 }, "deep");
  assert.deepEqual(deep.thinking, { type: "enabled", budget_tokens: 2000 });
  assert.ok(Number(deep.maxTokens) > 2000);
});

test("日常回合用日常模型，deep 回合用导演模型", async () => {
  const both = { claudeModel: "daily-model", claudeModelDeep: "director-model" };
  const fast = await echo(both, "fast");
  assert.equal(fast.model, "daily-model");
  const deep = await echo(both, "deep");
  assert.equal(deep.model, "director-model");
});

test("中转站不认 thinking 就自动关掉重试一次", async () => {
  const got = await echo({ claudeModel: "no-thinking", claudeModelDeep: "no-thinking", claudeThinking: 2000 }, "deep");
  assert.equal(got.thinking, null);
});

test("错误都翻译成能照做的中文提示", async () => {
  await assert.rejects(() => complete(configFor({ claudeApiKey: "bad-key" }), "s", "u", "fast"), /鉴权失败/);
  await assert.rejects(() => complete(configFor({ claudeModel: "missing-model" }), "s", "u", "fast"), /HTTP 400：model not found/);
  await assert.rejects(() => complete(configFor({ claudeModel: "truncated" }), "s", "u", "fast"), /截断[\s\S]*请重试/);
  await assert.rejects(() => complete(configFor({ claudeModel: "empty" }), "s", "u", "fast"), /没有返回剧情正文/);
  await assert.rejects(
    () => complete(configFor({ claudeBaseUrl: relay.base + "/wrong" }), "s", "u", "fast"),
    /404[\s\S]*CLAUDE_BASE_URL/,
  );
  await assert.rejects(
    () => complete(configFor({ claudeBaseUrl: "http://127.0.0.1:1" }), "s", "u", "fast"),
    /连不上/,
  );
});

test("认得只回 OpenAI 结构的站", async () => {
  const text = await complete(configFor({ claudeModel: "openai-shape" }), "s", "u", "fast");
  assert.equal(text, "{\"acts\":[]}");
});

test("429 自动重试一次", async () => {
  const got = await echo({ claudeModel: "flaky" });
  assert.equal(got.xkey, true);
});

test("被报成 429 的余额不足要认出来，不当限流重试", async () => {
  await assert.rejects(
    () => complete(configFor({ claudeModel: "broke" }), "s", "u", "fast"),
    (err: unknown) => err instanceof QuotaError && /额度不足/.test(err.message),
  );
});

test("地址归一化：后台抄来的各种写法都削到域名", () => {
  assert.equal(normalizeClaudeBase("https://api.example.com/"), "https://api.example.com");
  assert.equal(normalizeClaudeBase("https://api.example.com/v1"), "https://api.example.com");
  assert.equal(normalizeClaudeBase("https://api.example.com/v1/messages"), "https://api.example.com");
  assert.equal(normalizeClaudeBase("https://api.example.com/v1/chat/completions"), "https://api.example.com");
  assert.equal(normalizeClaudeBase("https://api.example.com/api/v1"), "https://api.example.com/api");
});

// 下面两条要读项目根目录的 .env；没有 .env 的机器上跳过。
const hasEnv = fs.existsSync(path.join(ROOT, ".env"));

test("Claude 中转地址可读取，缺地址启动就报错", { skip: !hasEnv }, () => {
  try {
    process.env.CLAUDE_BASE_URL = "https://api.example.com/v1/messages/";
    process.env.CLAUDE_API_KEY = "sk-test";
    const config = loadConfig();
    assert.equal(config.claudeBaseUrl, "https://api.example.com");

    process.env.CLAUDE_BASE_URL = "";
    assert.throws(() => loadConfig(), /CLAUDE_BASE_URL/);
  } finally {
    delete process.env.CLAUDE_BASE_URL;
    delete process.env.CLAUDE_API_KEY;
  }
});

test("两个模型槽位分开读：CLAUDE_MODEL 与 CLAUDE_MODEL_DEEP", { skip: !hasEnv }, () => {
  try {
    process.env.CLAUDE_BASE_URL = "https://api.example.com";
    process.env.CLAUDE_API_KEY = "sk-test";
    process.env.CLAUDE_MODEL = "claude-sonnet-5-5";
    process.env.CLAUDE_MODEL_DEEP = "claude-opus-5-5";
    const config = loadConfig();
    assert.equal(config.claudeModel, "claude-sonnet-5-5");
    assert.equal(config.claudeModelDeep, "claude-opus-5-5");
    // 不写 deep 也不会变成空字符串——至少有一个能用的模型名
    delete process.env.CLAUDE_MODEL_DEEP;
    assert.ok(loadConfig().claudeModelDeep.length > 0);
  } finally {
    delete process.env.CLAUDE_BASE_URL;
    delete process.env.CLAUDE_API_KEY;
    delete process.env.CLAUDE_MODEL;
    delete process.env.CLAUDE_MODEL_DEEP;
  }
});

test("快速判断与导演同时使用服务端配置", { skip: !hasEnv }, () => {
  const config = loadConfig();
  assert.ok(config.apiKey && config.claudeApiKey);
  assert.ok(config.deepseekModel);
});

test("日常对白直出、失败切换和手动回退都只结算一次", async t => {
  const acts = ["", "我明白了。", "我去看看。"].map(line => ({
    line, playerFit: "story", attracted: ["saber"], beats: [{ speakerId: "saber", text: "慢一点。" }],
  }));
  for (const scenario of ["daily", "invalid", "network", "claude", "default", "override"] as const) {
    await t.test(scenario, async context => {
      const calls: string[] = [];
      context.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        calls.push(body.model);
        const judge = calls.length === 1;
        if (!judge && body.model === "flash" && scenario === "network") throw new TypeError("offline");
        const text = judge ? JSON.stringify({ pause: "风吹过门口。", replan: false })
          : body.model === "flash" && scenario === "invalid" ? "{}" : JSON.stringify({ acts });
        return Response.json(body.model === "flash" ? { choices: [{ message: { content: text } }] }
          : { content: [{ type: "text", text }] });
      });
      const config = configFor({ apiKey: "test", deepseekModel: "flash", claudeModel: "sonnet",
        stageModels: scenario === "override" ? {talk:"sonnet"} : undefined });
      const state = initialState();
      await step(config, state, "门外有什么？");
      assert.equal(state.turn, acts.length);
      assert.equal(state.steps, 1);
      const writers = scenario === "override" ? ["sonnet"] : ["echo"];
      // 不改线时导演仍会单独判断这一步出不出图，模型是规划槽的 echo。
      assert.deepEqual(calls, ["flash", "echo", ...writers]);
    });
  }
});
