import { firstContactMemories } from "./decisions.js";
import type { BackgroundId, GameState, PortraitMood, RawBeat, SpriteId } from "../../engine/types.js";
import { scenePressing } from "../../engine/guides.js";
import { clockPhase, currentFixedEvent } from "./fixed-events.js";

// 一次性可选互动。每段只用本地文本，推进一拍、加同伴羁绊、写入回忆。
// 触发器：在这个地点、这个人在场、章节够、还没做过。
//
// 写这些场景的依据是同一个人在原作里的固定习惯：Saber 的食欲和对现代生活的茫然、
// 凛的宝石与嘴硬、樱的厨房和弓道部、言峰的告解腔、英雄王对人的估价。
// 不写原作台词，也不要在这里揭示任何秘密（Saber 的真名、樱身上的东西、弓兵是谁）——
// 那些由 knowledge.ts 按旗标逐人解锁。

interface Interlude {
  requires?: string; id: string; place: BackgroundId; companion: SpriteId; chapter: number;
  mood?: PortraitMood; gestureMood?: PortraitMood;
  choice: string; cue: string; scene: string; reply: string; gesture: string; after: string;
}

const scenes: Interlude[] = [
  {id:"rin_pact",mood:"serious",gestureMood:"smile",place:"shirou_house",companion:"rin",chapter:3,
    choice:"问凛：战后能让Saber留下吗？",
    scene:"卫宫家的客厅里，凛把几张写满算式的纸铺在矮桌上，用茶杯压住一角。魔力的消耗、契约的维持、她自己的余量，一项项都已经算到最后一行。听到这个问题，她没有露出意外的神情，只是把笔放下，像是一直在等有人先开口。",
    reply:"这笔账我已经算过了。她若愿意留下，我战后供魔。负担不小，但我付得起，前提是她自己想留。",
    gesture:"她伸出手指，在你手背上敲了两下，算是盖了章，然后若无其事地把茶喝完。",
    after:"承诺就这样落在桌面上，和那几张算式压在一起。能不能留下，最后不由许诺的人决定，而要看 Saber 自己怎么选。",
    cue:"这个承诺，要现在就去告诉她吗？",
  },
  // —— 仓库（土藏，召唤之地，也是士郎的工房）
  {id:"latch",place:"warehouse",companion:"saber",chapter:2,choice:"一起修好仓库门闩",
    cue:"门外响了两下。开门前，你想先问她什么？",
    scene:"土藏的门闩落不到槽底，风每来一次，两片铁就碰出一声轻响。你在门里取来锉刀，Saber 从院子那边过来，在门外站定。",
    reply:"你去拿钉子的时候，这扇门交给我。",gesture:"你示意她从外面托住门板。她迟疑片刻，把原本留给剑柄的那只手也腾了出来。",after:"你锉平槽口，门闩这一次滑到底了。她隔着木板轻轻敲了两下，等你从里面开门。"},
  {id:"sidestep",requires:"measure",place:"warehouse",companion:"saber",chapter:2,
    choice:"趁回身空隙，从侧面踏进去",scene:"土藏里，两行粉笔印还在。你照着走，回身时留出那半步，侧身踏进空隙。",
    reply:"时机对了。可你落脚太重，我听得见。",gesture:"Saber 放低剑，在空隙里用粉笔补画了一个脚印。",
    after:"你踩着新脚印再走一遍，这次没出声。",cue:"下次换她先动，你打算站在哪儿？"},
  {id:"measure",place:"warehouse",companion:"saber",chapter:2,choice:"请她看昨夜的练习痕迹",
    cue:"她问你昨晚是不是在等她，现在你会怎么回答她？",
    scene:"土藏地上的粉笔线磨掉了半截。Saber 蹲下来，把断线和你鞋底最深的那道印对在一起，剑鞘横在膝上。",reply:"昨晚你在这里回头了。是在等我吗？",
    gesture:"你拿起粉笔，在原来的脚印旁画了第二双。她试着踩进去，两个人刚好错开半步。",after:"下一遍谁都没喊开始。你听见另一双鞋跟上来，第一次没有回头。"},

  // —— 卫宫宅（厨房、院子，还有走廊尽头那间没人再进去的房间）
  {id:"rice",mood:"smile",place:"shirou_house",companion:"sakura",chapter:1,choice:"和樱一起洗便当盒",
    cue:"明早多做的那份饭，你想往里面放点什么？",
    scene:"水槽里卡着一粒米。樱把饭盒的橡皮圈拆下来，在流水里捋平，你才发现边角已经裂了。",
    reply:"前辈，总用胶带贴的话，明天汤汁还是会流出来的。",gesture:"你从抽屉里翻出唯一一个新橡皮圈，想套在她的盒子上。她先接过去，套在了你的盒子上。新的只有这一个，两只盒盖便被你们换来换去。",after:"沥水架上，两只盒子倒扣着。你写了张「明早多做一份饭」的纸条，贴在米柜上。"},
  {id:"teacup",gestureMood:"smile",place:"shirou_house",companion:"saber",chapter:2,choice:"给值夜的人留杯茶",
    cue:"她又看了一眼锅里的饭。换班前，你要不要给她盛一碗？",
    scene:"厨房的灯只亮了一盏。Saber 端着茶碗坐在门槛上，剑靠在门边，热气一阵往屋里飘，一阵往外散。",
    reply:"原来坐在这里，能同时听见水开和院门响。",gesture:"你把身边的坐垫往外推了一点。她接过去垫在茶壶底下，认真得让你咳了一声才忍住笑。",after:"下一壶水响的时候换班。灶上还温着一锅饭，她看了一眼，又看了一眼，你决定假装没发现。"},
  {id:"guest",mood:"angry",gestureMood:"neutral",place:"shirou_house",companion:"rin",chapter:2,choice:"给留下来的人添一副碗筷",
    cue:"凛还蹲在门口系鞋带，你追到玄关，想对她说些什么？",
    scene:"凛把外套挂在玄关，掏出袖口的宝石数了三遍，才肯坐下。你在桌上添了一副碗筷，摆在最亮的位置。",
    reply:"先说好，我不吃第二碗。……你那是什么表情，收起来。",gesture:"你把锅端过来。她吃到一半忽然停下，问你这饭是不是每天都这样做。",after:"她洗完碗，把自己那份钱压在了盐罐下面。你攥着钱追到玄关，她已经蹲在门口系鞋带。"},

  // —— 穗群原学园（校舍、校门，还有弓道场）
  {id:"chalk",place:"school_gate",companion:"rin",chapter:2,choice:"帮凛找掉在校门口的东西",
    cue:"收下她写在值日表上的那声道谢，你想怎么回应凛？",
    scene:"铁栏外的水沟只剩细细一线水。凛伏在栏杆上往下看，头发垂下来，几乎碰到水面。",reply:"捡起来可别笑。我还以为丢的是宝石。",
    gesture:"你用两根树枝夹出一粒扣子。她翻起袖口，那里正好空了一个位置。",after:"她接过扣子，顺手把树枝也从你手里拿走，用值日表的一角包好扣子，又在纸边用工整的小字补了一句道谢。"},
  {id:"bow",gestureMood:"resigned",place:"school_gate",companion:"sakura",chapter:1,choice:"在弓道场陪她收完最后一组箭",
    cue:"樱回头看那块木牌时你没有问，此刻你想对她说些什么？",
    scene:"你走进弓道场时，灯只开了半排。樱正把弓弦一根一根卸下来，动作比你记忆里更快。这条线，你以前也站过。",
    reply:"前辈，靶那边我来收就好。你手上还有木屑呢。",gesture:"你把散在地上的箭一支支插回筒里，按她习惯的方向。她看见了，没有说话，只是把最后一支也递给你。",after:"走出道场时她回头看了一眼那块写着段位的木牌。你没有问，她也没有说。"},
  {id:"hinge",place:"school_gate",companion:"archer",chapter:2,choice:"请弓兵扶住松脱的校门",
    cue:"弓兵不解释垫片是从哪来的，你想对他说些什么？",
    scene:"校门轴上少了一枚垫片，你抬了两次门都没对准。弓兵不知什么时候站到了你身后，一只手托住门框，门的重量从你手臂上消失了。",reply:"腾出来的手是给你拧螺帽的。别光顾着看我。",
    gesture:"他把缺的那枚垫片放进你指间。你拧到最后半圈，他才卸力。你听出他一直在等你呼吸平稳。",after:"你在工具袋上拍了拍，示意已经收工。弓兵把手套上蹭的机油擦在自己的袖口，没有解释垫片是从哪来的。"},

  // —— 住宅街（夜路，停电）
  {id:"street",place:"night_town",companion:"saber",chapter:2,choice:"陪她等最后一班电车",
    cue:"她一直看着那些亮灯的厨房。你想告诉她，家里这时候是什么样子？",
    scene:"道口亮起两盏红灯，轨道还没有声音。她抬手拦住你，又看了一眼纹丝不动的栏杆。",reply:"这里的人听见铃声就肯停下，哪怕还不知道来的是什么。",
    gesture:"电车开过来，车窗一节节掠过，里面有人低头打盹。你告诉她，自己也坐过那排座位。",after:"最后一扇窗过去，她的手才放下。一路走到路口，她开始留意那些亮着灯的厨房。"},
  {id:"receipt",place:"night_town",companion:"rin",chapter:2,choice:"和凛核对街角的停电时间",
    cue:"看着那些要逐户敲开的门，你想先和凛商量些什么？",
    scene:"街角便利店的钟在停电时停了，比你的表慢了三分钟。凛在柜台上摊开一叠收银条，你替她压住边角，两人的影子被招牌照成了浅蓝。",reply:"别盯着停下的钟。看最后一个买热牛奶的人是几点结的账。",
    gesture:"你从皱成团的纸里挑出那一张。她在地图上圈了半条街，又把铅笔递给你，让你圈出有人住的那半边。",after:"原先像一道题的路线图上，第一次有了需要逐户敲开的门。"},

  // —— 森林（艾因兹贝伦城堡外的林子）
  {id:"frost",place:"forest",companion:"illya",chapter:2,choice:"和伊莉雅辨认林间脚印",
    cue:"脚印并排通向城堡。看见尖顶时，你想问身边的女孩什么？",
    scene:"薄霜压在落叶上。一串脚印绕过倒木，又折回原地。伊莉雅正踩着自己的旧脚印倒退，每一步都故意踩得很准。",reply:"猜猜哪串是去的？猜错了，你得陪我再走一次。",
    gesture:"你看见一个印子边缘缺了角，便说那是她转身回来等人时留下的。她突然蹲下去，把那一点缺口抹平。",after:"回去的路上她走在你旁边。这次霜上留下了两串并排的脚印，一直通到能看见城堡尖顶的地方。"},

  // —— 言峰教会（监督役的地盘，中立区）
  {id:"wax",place:"church",companion:"kotomine",chapter:2,choice:"留下来清理长椅上的蜡",
    cue:"老人已经坐下了。临走前，你还想向神父问哪件事？",
    scene:"礼拜堂最后一排坐着一位老人。前面那张长椅上凝着一小滩蜡，你拿指甲抠了半天，神父递来一把用钝了的木尺。",reply:"再急一点，木头上就会留下一道比蜡更难擦的印子。",
    gesture:"你把尺放平。他始终站在另一端扶着长椅，直到那块蜡完整地落进你掌心。",after:"你离开时回头看了一眼。原本坐在最后一排的老人已经换到了这张椅子上。"},
  {id:"coin",place:"church",companion:"gilgamesh",chapter:3,choice:"捡起台阶上的旧硬币",
    cue:"他把那个问题收了回去，你会怎样回答台阶上的金发男人？",
    scene:"教会门前，一枚旧硬币从台阶上滚下来，停在金发男人鞋尖前。那枚硬币的年份比这条街还老。他低头看了一会儿，没有捡，侧身给你让出位置。",reply:"你倒是说说，这样一枚东西，值得弯几次腰？",
    gesture:"你捡起硬币还没开口，一个孩子从街角跑了回来。你把硬币放进他手里，替他把破口袋向里翻了一层。",after:"男人还站在台阶上。等孩子跑远，他忽然笑了一声，把刚才的问题收了回去。"},

  // —— 枪兵、骑兵、狂战士。职阶可以进正文，真名不行。
  {id:"spear",place:"night_town",companion:"lancer",chapter:2,choice:"追上路灯下的持枪人",
    cue:"持枪的人靠在电线杆旁，没有动手。要不要问他为什么还不走？",
    scene:"深夜的住宅街只剩一盏路灯亮着。你追到灯下，枪兵已经靠在电线杆旁，枪扛在肩上，没有回头。",
    reply:"急什么。今晚我不想打，只想看看你。",
    gesture:"他用枪尾在地上点了三下。三个点的高低和间距，和土藏门板上的枪孔一模一样。",
    after:"他没有走，也没有再动枪。你这才发现，手心里全是汗。"},
  {id:"gate",place:"school_gate",companion:"rider",chapter:2,choice:"抬头看学园的楼顶",
    cue:"骑兵又站回了楼顶的栏杆外。要不要守在校门口等她下来？",
    scene:"放学后的学园很静，弓道场的灯还亮着。你抬头，楼顶栏杆外那个长发的人影一跃而下，无声地落在你面前。",
    reply:"这里不是你该来的地方。请回去吧。",
    gesture:"骑兵侧脸朝向弓道场，停了一瞬，又跃回了楼顶。",
    after:"樱从弓道场出来，朝你挥手。校门口只剩你们两个。"},
  {id:"giant",place:"forest",companion:"berserker",chapter:2,choice:"走进森林深处",
    cue:"薄霜上有一串巨大的脚印，一直通向城堡。要不要问那个巨人是谁？",
    scene:"你走进艾因兹贝伦森林的深处，冷气贴着地面。狂战士站在树间，像一块不会动的岩石。",
    reply:"……伊莉雅。",
    gesture:"伊莉雅从他身后探出头，抬手拦住你，示意有话就问她。",
    after:"你退回林间小路，薄霜上有一串巨大的脚印通向城堡。狂战士始终没有低头，背后那道视线一直没有移开。"},

  // —— 柳洞寺地下大空洞（大圣杯的祭坛）
  {id:"echo",place:"cavern",companion:"saber",chapter:2,choice:"跟她试一次洞里的回声",
    cue:"前面的台阶没有回声。你要试探下一步，还是和她约好回去的路？",
    scene:"岔路两边都在滴水。同一声水响先从左边传来，隔了半口气，又回到你们身后。",reply:"先别走远。你在这里叫我一次。",
    gesture:"你压低声音叫了她一声。她闭上眼，向右走了三步就停下，把手伸回刚好能碰到你的地方。",after:"你在交叉口系上一段布条。往下的石阶还连着一层，那里连回声都传不回来。你们在最后一级台阶前停下，谁也没有先迈步。"},
];

export function availableScenes(state: GameState) {
  const event = currentFixedEvent(state);
  // 召唤刚结束的第一章，不插入修门闩、留茶、等电车这类已经熟识的日常。樱是本来就认识的后辈，洗便当和收箭可以留在第一章。
  if (!state.fixedDone.includes("summon") || state.lastChoices.some(choice => choice.id.startsWith("split:"))) return [];
  if (state.phase !== "playing" || !event || clockPhase(event,state.turn+1) !== "free" || scenePressing(state)) return [];
  return scenes.filter(s => s.place === state.background && state.present.includes(s.companion) &&
    (!s.requires || state.interludes?.includes(s.requires)) && state.chapter >= s.chapter && !state.interludes?.includes(s.id)).slice(0,2);
}

export function sceneBeats(s: Interlude): RawBeat[] {
  const start = { [s.companion]: s.mood ?? "neutral" };
  const gesture = s.gestureMood ? { [s.companion]: s.gestureMood } : start;
  return [
    { speakerId: null, text: s.scene, portraits: start },
    { speakerId: s.companion, text: s.reply, portraits: start },
    { speakerId: null, text: s.gesture, portraits: gesture },
    { speakerId: null, text: s.after, portraits: gesture },
  ];
}

// 每个地点留给导演的取景细节。写得越具体，正文越不容易变成通用夜景。
export const atmosphere: Record<BackgroundId,string> = {
  warehouse:"门缝里的风、工作台上没放回去的工具、地上那道粉笔圈擦剩的白印、架子上那条用旧布裹着的长东西",
  night_town:"末班车的余响、亮着厨房灯的窗户、巡逻自行车远去的铃声",
  school_gate:"放学后的鞋柜、球场最后几下落球声、弓道场收靶时竹靶相碰的轻响",
  shirou_house:"米饭的热气、玄关多出来的一双鞋、走廊尽头那间没有人再进去的房间",
  church:"长椅吱响、烛油冷下来留下的痕迹、告解室那扇总也关不严的木格窗",
  forest:"潮叶下面的旧脚印、枝条回弹的轻响、林深处城堡尖顶的反光",
  cavern:"转角处错半拍的回声、手掌下渗水的石壁、石阶上刻着没人认得的纹路",
  school_hall:"走廊尽头的绿色安全出口灯、黑板上没擦干净的粉笔字、楼梯口一排沾泥的室内鞋",
  riverside:"桥墩上一圈褐色的水痕、栏杆的铁锈蹭在手心、桥上卡车开过时的震动",
  shopping_street:"拉到底的卷帘门、电话亭玻璃上的指印、停电后一盏也没亮的路灯",
  matou_house:"玄关地板上一层没扫的灰、走廊里停了的座钟、地下门缝里渗出的潮气",
  sewer:"铁栅底下的水没过脚踝、砖缝里渗水一滴一滴落下、泵房里停转的电机",
};

// 召唤之夜的收尾是两人第一次报出能说的名字。前面几拍还互不相识，这一拍不能再跳过。
// 其余四件的第二句也交给 Saber：她都在场。
const aftermath: Record<string, [string,string]> = {
  summon: ["她转过身，剑尖还对着你，问你叫什么。你报出名字，她又看了一眼门上的枪孔，才把剑尖放低半寸。", "我以 Saber 之职阶应召而来，真名暂且留着。从此刻起，你是我的御主。"],
  first_contact: ["对面的气息退远了，你问他的那句话还悬在夜里。你这才发现自己一直攥着拳，指甲在掌心压出四道白印。", "御主，下次要上前问话，先站到我身后半步。我得知道你会往哪边走。"],
  grail_cost: ["教会的门在身后合上，那页登记还摊在桌上。坡道上的风很冷，凛走在前面，脚步比来时慢了些。神父说有代价，却没说是什么，你把这句话在心里又过了一遍，没有说出口。", "他不肯说的那部分，我也不会替他补上。契约还在，你走哪条路，我的剑都在你身边。"],
  three_split: ["路口的信号灯灭了，三条街都黑着。你站在中间，听见每一边都有人在等。", "你去哪里，我就护送到哪里。只是今晚，我只能跟着一条路。"],
  grail_manifest: ["黑泥从光里渗出来，带着你记了十年的焦味。你终于知道那场火是从哪里来的。", "这不是我要找的杯子。"],
};

export function eventAftermath(id: string, visited: string[] = [], knowsSaber = false): RawBeat[] {
  const scene = aftermath[id];
  if (!scene) return [];
  const beats: RawBeat[] = [];
  if (id === "first_contact") {
    for (const [choice, text] of Object.entries(firstContactMemories)) {
      if (visited.includes(choice)) beats.push({ speakerId: null, text });
    }
  }
  if (id === "grail_manifest" && visited.includes("latch")) {
    beats.push({ speakerId: null, text: "身侧传来两声轻敲。和那晚修好门闩时一样，你不用回头就知道她在哪边。" });
  }
  return [...beats, {speakerId:null,text:scene[0]}, {speakerId:"saber",text:id === "summon" && knowsSaber ? "契约已经成立。从此刻起，你是我的御主。" : scene[1]}];
}
