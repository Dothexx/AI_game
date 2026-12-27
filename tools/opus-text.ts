import fs from "node:fs";
import path from "node:path";
import { loadConfig, ROOT } from "../src/config.js";
import { completeFor } from "../src/llm.js";

// 用导演模型（默认 Opus）写游戏里需要新增、改写或润色的文本，结果落到 runtime/text/<job>.json。
// 用法：npx tsc -p tsconfig.build.json && node dist/tools/opus-text.js <job> [--dry]
//
// 之所以单独做成工具：这些文本是美术、地点、推进旁白和设定事实的源数据，
// 由人改一次之后就不该再动；跑一次模型只为了让措辞统一，不让它每次开新局都现写。

interface Job {
  title: string;
  system: string;
  user: string;
}

const STYLE = `你是《冬木圣杯战争》这部非商业视觉小说的文本作者。用中文写，句子短，一段只写一件事。
用具体的物件、声音、温度和手上的动作代替形容词。不写别人心里的结论，只写能看见、能听见的东西。
不用现代网络词，不写「与此同时」「总之」「作为……」这类总结句。中文标点一律用全角（，。？！……「」）。
不写角色的内心独白，不替玩家做决定。`;

const JOBS: Record<string, Job> = {
  ping: {
    title: "连通测试",
    system: "只返回 JSON。",
    user: '返回 {"ok":"在"}。',
  },

  // 推进旁白：模型连续两次没有交出合格正文、或正文里出现占位句时，用这里的句子往前推一拍。
  // 每一条都要真的往前挪一步，不能只是「空气凝固」。
  advance: {
    title: "推进旁白模板",
    system: `${STYLE}
你在给一个跑团的服务器写「兜底旁白」。玩家的输入已经发生了，但写手这一拍没交上合格的正文。
这些句子会在没有任何上下文的情况下单独出现在屏幕上，所以不许提到具体的人名、地名或上一句对白。
不许写「你还拼不出一个确切的答案」「话到了嘴边，又停住了」这类占位句。
每一条都要让玩家感到时间往前走了一格，并且给他一个可以接着写的动作或声音。`,
    user: `写 10 条兜底旁白，每条 18 到 34 字，第二人称「你」。
分三类，各写几条：
1. 有人在场时的接续（对方没有立刻答话，而是在做一件具体的小事）；
2. 只剩你一个人时的接续（环境里有一件具体的东西动了、响了、变了）；
3. 场面正在逼你表态时的接续（时间、脚步、火光这类压力往前挪一寸）。
只输出 JSON {"lines":[{"id":"kebab-id","kind":"present|alone|pressed","text":"..."}]}。id 用英文小写连字符。`,
  },

  // 追问被打回时，角色换一个动作继续。写手第二次仍然在问已经答过的问题，就用这里的动作把它换掉。
  stalls: {
    title: "角色停顿动作",
    system: `${STYLE}
你在给每个角色写「把追问换成动作」的短句：她本来要再问一遍，却没有问，改为做一件看得见的事。
这些句子会插在角色台词的位置上，所以不能写引语，也不能写「她终于明白」这类结论。
每条 14 到 30 字，第三人称，从这个角色的习惯动作出发。`,
    user: `角色：Saber（骑士王，把职责排在自己前面，握剑的手会替她说话）、远坂凛（把关心说成责备）、间桐樱（不肯麻烦别人）、Archer（冷眼看人，靠在墙边）、枪兵（把打架说成消遣）、骑兵（话很少，戴着眼罩）、言峰绮礼（只谈代价）、吉尔伽美什（把所有人当库藏）、伊莉雅（怕被当成小孩）。
每个角色写 3 条。只输出 JSON {"stalls":[{"id":"saber","lines":["...","...","..."]}]}，id 用 saber/rin/sakura/archer/lancer/rider/kotomine/gilgamesh/illya。`,
  },

  // 新地点：地点栏、地图说明和「可取景的细节」。这三段都会直接进提示词，所以要写得能被验证。
  places: {
    title: "新增地点描述",
    system: `${STYLE}
你在给地图补四个区域。每个区域要写清：能在这里做什么（探索/练习/休息哪几样），以及看得见的细节。
细节必须能被玩家用眼睛验证：门、灯、水、气味、地上的东西。不写比喻堆砌。`,
    user: `四个区域：
1. school_hall（穗群原学园·校舍）：放学后的走廊、教室、楼梯口，夜里熄灯。
2. riverside（河堤与桥）：住宅街外的堤岸、桥墩、浅水和栏杆。
3. shopping_street（商店街）：卷帘门、杂货店、药店、电话亭，停电时一片黑。
4. matou_house（间桐宅）：坡道下那栋没有灯的房子，玄关、走廊、地下的门。
每个区域给：
- name：地点栏显示的四到六个字；
- offers：一句话说明能做什么（模仿「可以在校舍和弓道场探索，在无人处练习，或在长椅上休息。夜里校舍熄了灯。」这种句式，30 到 50 字）；
- atmosphere：三到五条可取的细节，每条 8 到 16 字，写成名词短语或短句；
- labels：三到五个小地点短名（像「告解室」「商店街」这种两到四个字），并说明它在正文里通常怎么写。
只输出 JSON {"places":[{"id":"school_hall","name":"","offers":"","atmosphere":["",""],"labels":[{"label":"","hint":""}]}]}。`,
  },

  // 地下的排水沟：三处停电的现场都在这一带，实测里人明明在井底，地点栏还写着教会。
  sewer: {
    title: "地下水道",
    system: `${STYLE}
你在给地图补一个地下区域：冬木的地下水道与泵房，停电那晚的救人现场就在这里。
写清能在这里做什么、看得见的细节。细节要能被玩家用眼睛验证：水、铁栅、砖缝、阀门。不写比喻堆砌。`,
    user: `区域：sewer（地下水道·泵房）。
给：
- name：地点栏显示的四到六个字；
- offers：一句话说明能做什么（句式照「可以在管沟里探索，这里不能久留，也没有能休息的地方。」，30 到 50 字）；
- atmosphere：三到五条可取的细节，每条 8 到 16 字；
- labels：三到五个小地点短名（如「排水沟」「泵房」「竖井」），并说明它在正文里通常怎么写。
只输出 JSON {"places":[{"id":"sewer","name":"","offers":"","atmosphere":["",""],"labels":[{"label":"","hint":""}]}]}。`,
  },

  // 设定事实：土藏里那把被布裹着的东西，是枪兵回来后要看的剑。写清楚它是什么、谁留下的、为什么在这里。
  canon: {
    title: "土藏旧剑与身体事实",
    system: `${STYLE}
你在给一部 Fate 同人游戏补设定条目。这些条目会写进提示词的「既定事实」，模型不许改写数字与左右。
写得克制：不解释宝具原理，不提前揭示真名，只写士郎能看见、能摸到、能说出口的部分。`,
    user: `写四组设定：
1. warehouse_blade：土藏里那把用旧布裹着的长东西。切嗣留下的，士郎从小见过却没打开过；布上有灰，绳子打的是外行结。枪兵要看的正是它。写 60 到 100 字，三条要点，每条一句。
2. wounds：Saber 手上那道伤的位置与变化（握剑那只手的掌背，剑柄磨开一道，包扎后不再滴血，用力时会裂开）。写三条，每条一句，明确左右。
3. seals：令咒在左手背，三道红痕，只有玩家亲口下令才减少一划。写两条。
4. gun_holes：土藏门板上的枪孔数量与朝向（三个，木刺朝里），以及后来可以有一道新的划痕但不能随手变成四个或六个。写两条。
只输出 JSON {"warehouse_blade":{"text":"","points":["",""]},"wounds":["",""],"seals":["",""],"gun_holes":["",""]}。`,
  },

  // 提示词里给玩家的「未解的事」候选句。追问要有落点，不能空问。
  threads: {
    title: "未解的事",
    system: `${STYLE}
你在给玩家写「可以问出口的一句话」。每句都是士郎会说的话，第一人称，不超过 16 字，指向一件还没答案的事。
不要写「我想知道……」这种心理句，要写成能直接打进输入框的问句。`,
    user: `按这些线各写 3 句：
1. saber_identity：她是谁、从哪来、为什么应召；
2. lancer_reason：持枪的人为什么一再回来、背后是谁；
3. saber_wound：她手上的伤；
4. sakura_night：樱为什么这么晚还在卫宫家、袖口下压着什么；
5. grail_rule：圣杯的规矩、七个御主在争什么；
6. church_register：教会的登记意味着什么。
只输出 JSON {"threads":[{"id":"saber_identity","lines":["",""]}]}。`,
  },
};

function readJob(name: string): Job {
  const job = JOBS[name];
  if (!job) throw new Error("没有这个任务：" + name + "。可用：" + Object.keys(JOBS).join("、"));
  return job;
}

// 从模型回复里取出 JSON（允许 ```json 围栏）。
function extractJson(raw: string): unknown {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("模型没有返回 JSON：" + raw.slice(0, 200));
  return JSON.parse(body.slice(start, end + 1));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const jobName = args.find((item) => !item.startsWith("--")) ?? "ping";
  const dry = args.includes("--dry");
  const job = readJob(jobName);
  const config = loadConfig();
  console.log(`[${jobName}] ${job.title} · 模型 ${config.claudeModelDeep}`);
  if (dry) {
    console.log(job.user);
    return;
  }
  const raw = await completeFor(config, config.claudeModelDeep, job.system, job.user, "plan");
  const data = extractJson(raw);
  // 输出目录不用 runtime/：沙箱下 runtime 里只允许写已有子目录。content/ 是生成文本的中转站，
  // 人工过一遍再并进 src/data/fate/。
  const outIndex = args.indexOf("--out");
  const out = outIndex >= 0 && args[outIndex + 1]
    ? path.resolve(ROOT, args[outIndex + 1])
    : path.join(ROOT, "content", jobName + ".json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(data, null, 2) + "\n", "utf8");
  console.log("写入 " + out);
  console.log(JSON.stringify(data).slice(0, 400));
}

await main();
