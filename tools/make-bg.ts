import fs from "node:fs";
import path from "node:path";
import { ROOT, loadConfig } from "../src/config.js";
import { stageModel } from "../src/engine/stages.js";

// 补背景图。下载这条路在当前的网络里走不通（Fandom / Wikimedia / raw.githubusercontent 都连不上），
// 现有的立绘与背景本来就是用同一套出图接口做的，所以这里继续用它：风格统一，也不用担心版权来源不明。
// 用法：node dist/tools/make-bg.js <id> [<id> ...]
// 输出：public/assets/fate/bg/<id>.png（public/assets/fate 不进版本库）

const SCENES: Record<string, { scene: string; light: string }> = {
  school_hall: {
    scene: "日本高中的夜间走廊，木质地板反着安全出口的绿光，一排教室门关着，窗里是操场的夜色，尽头楼梯口摆着几双室内鞋",
    light: "夜里，只有安全出口灯和窗外路灯，冷绿与冷蓝，无人",
  },
  riverside: {
    scene: "城市边缘的河堤与桥下，混凝土堤岸、锈栏杆、桥墩上有一圈水痕，浅滩里搁着碎石，远处住宅街的灯零星亮着",
    light: "深夜，桥上路灯成串，水面反光很弱，阴沉",
  },
  shopping_street: {
    scene: "日本小镇商店街的夜间街景，卷帘门全部拉到一半，药店与杂货店的招牌熄着，路口有一座旧电话亭，地面湿",
    light: "停电，整条街只有月光和远处车灯，深蓝发黑",
  },
  matou_house: {
    scene: "坡道下一栋老旧日式宅邸的玄关内景，木地板积灰，鞋柜半开，走廊深处挂着一座停摆的座钟，窗帘全拉紧",
    light: "没有开灯，只有门缝透进来的一线月光，阴冷发青",
  },
  sewer: {
    scene: "城市地下水道的管沟与泵房，圆形砖砌隧道、铁栅栏、墙上的阀门与电缆、地面积水映着手电光圈",
    light: "手电与应急灯，湿气，黑暗向深处收",
  },
};

async function request(config: ReturnType<typeof loadConfig>, id: string, refs: string[] = []): Promise<string> {
  const spec = SCENES[id];
  if (!spec) throw new Error("没有这个场景：" + id);
  const images: string[] = [];
  for (const ref of refs) {
    const file = path.join(ROOT, "public", "assets", "fate", "ref", "bg", ref + ".jpg");
    if (!fs.existsSync(file)) {
      console.error(`[${id}] 参考图不存在，跳过：${file}`);
      continue;
    }
    images.push("data:image/jpeg;base64," + fs.readFileSync(file).toString("base64"));
  }
  const prompt = [
    "日式动画视觉小说风格的背景图，没有人物，没有文字，没有水印，画面干净可以当对话背景。",
    images.length
      ? `参考图给的是同一部作品里的另外几处场景。只沿用它们的画风、上色方式、色调与光线处理，不要照抄构图、门窗位置或任何具体物体。`
      : "",
    spec.scene + "。",
    "光线与氛围：" + spec.light + "。",
    "构图：横向平面视角，视线高度接近站着的人的胸口，近景留出地面，远处的消失点略偏一侧。",
    "上色：柔和的厚涂，色块干净，暗部保留细节，不要照片写实，不要三维渲染感。",
  ].filter(Boolean).join("\n");
  const body: Record<string, unknown> = { model: stageModel(config, "image"), prompt, size: config.imageSize };
  if (images.length > 1) body.image = images;
  else if (images.length === 1) body.image = images[0];
  Object.assign(body, config.imageExtra);
  const response = await fetch(config.imageApiUrl, {
    method: "POST",
    headers: { Authorization: "Bearer " + config.imageApiKey, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(240_000),
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status} ${text.slice(0, 300)}`);
  const data = JSON.parse(text) as { data?: { b64_json?: string; url?: string }[] };
  const item = data.data?.[0];
  if (item?.b64_json) return item.b64_json;
  if (item?.url) {
    const image = await fetch(item.url, { signal: AbortSignal.timeout(120_000) });
    if (!image.ok) throw new Error("图片下载失败 HTTP " + image.status);
    return Buffer.from(await image.arrayBuffer()).toString("base64");
  }
  throw new Error("响应里没有图片：" + text.slice(0, 200));
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const refIndex = argv.indexOf("--ref");
  const refs = refIndex >= 0 ? (argv[refIndex + 1] ?? "").split(",").filter(Boolean) : [];
  const ids = argv.filter((item, index) => !item.startsWith("--") && (refIndex < 0 || index !== refIndex + 1));
  if (!ids.length) {
    console.log("用法：node dist/tools/make-bg.js <id> [<id> ...] [--ref <参考背景 id,以逗号分隔>]\n可选：" + Object.keys(SCENES).join("、"));
    return;
  }
  const config = loadConfig();
  const dir = path.join(ROOT, "public", "assets", "fate", "bg");
  fs.mkdirSync(dir, { recursive: true });
  for (const id of ids) {
    const target = path.join(dir, id + ".png");
    if (fs.existsSync(target) && !process.env.FORCE) {
      console.log("已存在，跳过：" + id + "（要重画就设 FORCE=1）");
      continue;
    }
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        console.log(`[${id}] 第${attempt}次请求…${refs.length ? "（参考 " + refs.join("、") + "）" : ""}`);
        const encoded = await request(config, id, refs);
        const bytes = Buffer.from(encoded.replace(/^data:image\/\w+;base64,/, ""), "base64");
        if (bytes.length < 4096) throw new Error("图片数据太小：" + bytes.length);
        fs.writeFileSync(target + ".tmp", bytes);
        fs.renameSync(target + ".tmp", target);
        console.log(`[${id}] 写入 ${target}  ${bytes.length} 字节`);
        break;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[${id}] 失败：${message}`);
        if (attempt === 3) process.exitCode = 1;
        else await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }
  }
}

await main();
