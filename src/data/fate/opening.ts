import type { BackgroundId, Beat, SpriteId } from "../../engine/types.js";
import { HOME } from "./places.js";

// 开场本地剧本，不调用模型。顺序固定：士郎的身世 → 校门边的樱 → 放学回家 → 土藏召唤。
// 人设与 characters.ts 的士郎一致；把玩家视角写成「你」，是因为之后每一句输入都属于这个人。
// 令咒写在它出现的那一句，不在校门提前说手上已经有。

export function openingWhere(beat: Beat): Record<SpriteId, BackgroundId> {
  const where: Record<SpriteId, BackgroundId> = { ...HOME, shirou: beat.background };
  for (const id of beat.sprites) where[id] = beat.background;
  // 校门这段只有士郎和樱。凛与 Archer 还没进这一场，不要标在鞋柜旁边。
  if (beat.background === "school_gate") {
    where.sakura = "school_gate";
    if (!beat.sprites.includes("rin")) where.rin = "night_town";
    if (!beat.sprites.includes("archer")) where.archer = "night_town";
  }
  return where;
}

export function openingBeats(): Beat[] {
  return [
    {
      speakerId: null,
      name: "",
      background: "school_gate",
      sprites: ["shirou"],
      text: "你是卫宫士郎，穗群原学园二年级。十年前，卫宫切嗣从大火里把你抱了出来。后来，他成了你的养父。",
    },
    {
      speakerId: null,
      name: "",
      background: "school_gate",
      sprites: ["shirou"],
      text: "放学铃早就响过了。你拎着工具袋往回走，鞋柜那扇门今天又卡住了。",
    },
    {
      speakerId: null,
      name: "",
      background: "school_gate",
      sprites: ["sakura"],
      text: "弓道场收了最后一面靶。你蹲在鞋柜旁拧那颗总也拧不紧的螺丝，一只便当袋悄悄放在了你的膝边，袋底还是热的。",
    },
    {
      speakerId: "sakura",
      name: "间桐樱",
      background: "school_gate",
      sprites: ["sakura"],
      text: "前辈，说好今天是我收拾。你连鞋柜的活也要跟我抢吗？",
    },
    {
      speakerId: "shirou",
      name: "卫宫士郎",
      background: "school_gate",
      sprites: ["sakura"],
      text: "那就劳驾间桐师傅扶一下柜门。我只有两只手，还差一只。",
    },
    {
      speakerId: null,
      name: "",
      background: "school_gate",
      sprites: ["sakura"],
      text: "樱笑着替你托住门。柜门合拢时不再刮擦地砖，后辈们拎着鞋子跑过去，谁也没留意。她抬手替你挡了一下柜角，袖口滑下去半寸，又很快压好了。你觉得这样就很好。",
    },
    {
      speakerId: null,
      name: "",
      background: "school_gate",
      sprites: ["sakura"],
      text: "你说了声明天见。樱把便当往你的工具袋里塞了塞，站在校门口看着你走。学园外面的路灯已经亮了，住宅街还是平时放学的样子。",
    },
    {
      speakerId: null,
      name: "",
      background: "night_town",
      sprites: ["shirou"],
      text: "走到转角，窗里洗碗的水声停了，狗也不叫了。你抬头。墙头上站着一个蓝衣的人，手里一杆长枪，枪尖一点红光贴着屋檐。他不追上来，只是跟着你走，始终差半步。",
    },
    {
      speakerId: null,
      name: "",
      background: "night_town",
      sprites: ["shirou"],
      text: "枪落下来的时候没有喊声。你侧身躲开，枪尖割断工具袋的带子，钳子砸在石板上。他啧了一声，枪已经再次对准你的后心。",
    },
    {
      speakerId: "shirou",
      name: "卫宫士郎",
      background: "night_town",
      sprites: ["shirou"],
      text: "再快一点。到了土藏就有东西能挡。",
    },
    {
      speakerId: null,
      name: "",
      background: "night_town",
      sprites: ["shirou"],
      text: "你撞开院门往里跑。红光擦过肩头，衣料热了一下。那个人还在屋顶上，不紧不慢。土藏的门在院子尽头。你不敢回头。",
    },
    {
      speakerId: null,
      name: "",
      background: "warehouse",
      sprites: [],
      text: "你撞开土藏的门，脚下一滑。亮起来的不是你练习时那几道歪斜的粉笔线。那些线擦了又画，从没亮过；这一道是陌生的旧阵，纹路细密，像一直埋在水泥底下，只是被灰盖住了。",
    },
    {
      speakerId: "saber",
      name: "少女",
      background: "warehouse",
      sprites: ["saber"],
      text: "退到我身后。",
    },
    {
      speakerId: null,
      name: "",
      background: "warehouse",
      sprites: ["saber"],
      text: "蓝衣的人跟着踏进门。枪比人先到，红光在窄门里几乎贴着你的脸。她把剑横在你和枪尖之间。",
    },
    {
      speakerId: null,
      name: "",
      background: "warehouse",
      sprites: ["saber"],
      text: "枪尖离你的喉咙只剩一掌，被一道看不见的锋刃架开，火星溅在你脸上。持枪的人骂了一声，退进门外的夜色。你撑着地，左手背忽然烫得像被烙铁按住。三道红痕一点点浮了出来。",
    },
    {
      speakerId: "shirou",
      name: "卫宫士郎",
      background: "warehouse",
      sprites: ["saber"],
      text: "你是谁？刚才那个人又是什么？",
    },
    {
      speakerId: "saber",
      name: "少女",
      background: "warehouse",
      sprites: ["saber"],
      text: "先别问这些。他还会回来。",
    },
    {
      speakerId: null,
      name: "",
      background: "warehouse",
      sprites: ["saber"],
      text: "她握剑的那只手背被划开一道口子，血顺着指节滴在阵纹上。土藏的门板上留着三个深深的枪孔，木刺全朝里翻着。门外没有脚步声了。",
    },
  ];
}
