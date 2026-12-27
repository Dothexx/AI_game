import type { GameState } from "../../engine/types.js";

export interface EndingDef {
  id: string;
  title: string;
  group: "saber" | "rin" | "sakura" | "other";
  weight: number;
  blurb: string;
  hint: (state: GameState) => string;
  match: (state: GameState) => boolean;
}

// 十二个主结局。前三组分别落在原作的三条路线上，第四组是圣杯本身与英雄王带来的岔口。
// 每条都对应原作里某种结局的形状——不是复述，而是同一个因果换成本局发生过的事：
//   Fate 线：圣杯被毁掉，王回去赴死，留下一个约定
//   UBW 线：理想被交还，士郎带着自觉继续走，或者一个人走到尽头
//   HF 线：为了一个人放弃一座城，或者反过来，代价都留在手上
//   other：伊莉雅从容器里被摘出来、言峰把愿望拧弯、两件宝具对撞、什么都没发生的早晨
// 兜底只有 empty_victory 一条，它在固定事件走完后永远接得住。
//
// 阈值集中在这里，match 和 hint 都引用同一份，改数值时提示词不会跟着说谎。
// 早先的门槛（倾向>=5、羁绊>=5）在 24 拍的框架里拿不到：真实存档跑到第 12 拍时
// 七条倾向还全是 0，于是 12 条结局除 empty_victory 之外全都进不去。这里整体下调一档。
const N = {
  chapter: 4,
  staySaber: 4,
  stayBond: 4,
  stayGil: 3,
  handSakura: 3,
  handBond: 2,
  inheritArcher: 3,
  inheritRin: 2,
  inheritBond: 2,
  // 和 inheritBond 错开：羁绊刚好等于 2 时不能两条一起成立，否则高权重永远抢走坏结局。
  aloneBond: 1,
  illyaRoute: 3,
  illyaBond: 2,
  priestGrail: 3,
  ruinGil: 3,
  ruinSaber: 2,
  aloneArcher: 3,
  shadowSakura: 2,
  matouSakura: 2,
  promiseSaber: 3,
  promiseBond: 3,
  ordinaryRin: 3,
  ordinaryBond: 3,
} as const;

function has(state: GameState, flag: string): boolean {
  return state.flags.includes(flag);
}

export const ENDINGS: EndingDef[] = [
  {
    id: "fate_stay",
    title: "未归的王",
    group: "saber",
    weight: 100,
    blurb:
      "战争结束后的清晨，街道和往常一样醒来。Saber 没有随最后的光一起消失。她说过，若能留下，她想看看这个时代的人怎样过日子，如今她选择留下。维系她的魔力由凛负责，这是凛在战争中许下的承诺，凛嘴上抱怨麻烦，账却早就算好了。你走过院子时，看见土藏的门开着，晨光照进那间你曾经召唤出她的屋子。Saber 站在门口，回头说早饭还没好。",
    hint: (state) =>
      `章节>=${N.chapter}（${state.chapter}），剑倾向>=${N.staySaber}（${state.routeAffinity.saber}），Saber 羁绊>=${N.stayBond}（${state.characters.saber.bond}），需要 know_saber_name 与 grail_rejected，凛亲口许诺：战后的魔力供给由她负责，且金倾向<${N.stayGil}、没有 sakura_abandoned`,
    match: (state) =>
      state.chapter >= N.chapter &&
      state.routeAffinity.saber >= N.staySaber &&
      state.characters.saber.bond >= N.stayBond &&
      state.interludes?.includes("rin_pact") === true &&
      has(state, "know_saber_name") &&
      has(state, "grail_rejected") &&
      state.routeAffinity.gil < N.stayGil &&
      !has(state, "sakura_abandoned"),
  },
  {
    id: "hf_hand",
    title: "两个人的春天",
    group: "sakura",
    weight: 96,
    blurb:
      "樱回来了。她坐在檐廊上，手里捧着你做的便当盒，盖子还没打开，就先说了声谢谢。院子里的樱树开了，花瓣落在盒盖上，她没有拂掉。你在她身边坐下，伸手接住一片落花。这是你亲手救回来的人，也是你亲眼看见的春天。",
    hint: (state) =>
      `章节>=${N.chapter}（${state.chapter}），樱倾向>=${N.handSakura}（${state.routeAffinity.sakura}），樱羁绊>=${N.handBond}（${state.characters.sakura.bond}），需要 saw_sakura_shadow 与 sakura_saved_intent，且没有 curse_spread`,
    match: (state) =>
      state.chapter >= N.chapter &&
      state.routeAffinity.sakura >= N.handSakura &&
      state.characters.sakura.bond >= N.handBond &&
      has(state, "saw_sakura_shadow") &&
      has(state, "sakura_saved_intent") &&
      !has(state, "curse_spread"),
  },
  {
    id: "ubw_inherit",
    title: "继承的理想",
    group: "rin",
    weight: 94,
    blurb:
      "弓兵把那份理想原样还给了你。凛拽着你的袖子走出崩塌的战场。你仍要当正义的伙伴，也看清了那条路可能通向哪里，所以这一次，你打算换一种走法。",
    hint: (state) =>
      `章节>=${N.chapter}（${state.chapter}），弓倾向>=${N.inheritArcher}（${state.routeAffinity.archer}），凛倾向>=${N.inheritRin}（${state.routeAffinity.rin}），凛羁绊>=${N.inheritBond}（${state.characters.rin.bond}），需要 ideal_affirmed 与 archer_revealed`,
    match: (state) =>
      state.chapter >= N.chapter &&
      state.routeAffinity.archer >= N.inheritArcher &&
      state.routeAffinity.rin >= N.inheritRin &&
      state.characters.rin.bond >= N.inheritBond &&
      has(state, "ideal_affirmed") &&
      has(state, "archer_revealed"),
  },
  {
    id: "illya_smile",
    title: "小圣杯的微笑",
    group: "other",
    weight: 92,
    blurb:
      "仪式没有走完，伊莉雅被从容器里摘了出来。她坐在卫宫家的餐桌边，把杯子递错了手，谁也没有去纠正。她说明年冬天想一早出门，在院子的薄霜上踩出一串比你还长的脚印。",
    hint: (state) =>
      `章节>=${N.chapter}（${state.chapter}），伊莉雅倾向>=${N.illyaRoute}（${state.routeAffinity.illya}），羁绊>=${N.illyaBond}（${state.characters.illya.bond}），需要 illya_met、illya_embraced、grail_rejected`,
    match: (state) =>
      state.chapter >= N.chapter &&
      state.routeAffinity.illya >= N.illyaRoute &&
      state.characters.illya.bond >= N.illyaBond &&
      has(state, "illya_met") &&
      has(state, "illya_embraced") &&
      has(state, "grail_rejected"),
  },
  {
    id: "false_priest",
    title: "神父的圣杯",
    group: "other",
    weight: 90,
    blurb:
      "言峰指的路通到了圣杯跟前。杯中早已灌满此世全部之恶，许下的愿一碰到它就被染黑，拯救变成了灾祸。冬木没有等来奇迹，只等来一场从天而降的黑泥。",
    hint: (state) =>
      `章节>=${N.chapter}（${state.chapter}），杯倾向>=${N.priestGrail}（${state.routeAffinity.grail}），需要 kotomine_followed 与 grail_sought`,
    match: (state) =>
      state.chapter >= N.chapter &&
      state.routeAffinity.grail >= N.priestGrail &&
      has(state, "kotomine_followed") &&
      has(state, "grail_sought"),
  },
  {
    id: "fate_ruin",
    title: "双王终焉",
    group: "other",
    weight: 88,
    blurb:
      "两件宝具在同一夜同时被解放：一边是劈开天地的那把剑，一边是承载众人之愿的那道光。谁也没来得及许愿，两顶王冠一起沉进了冬木的河底。",
    hint: (state) =>
      `章节>=${N.chapter}（${state.chapter}），金倾向>=${N.ruinGil}（${state.routeAffinity.gil}），剑倾向>=${N.ruinSaber}（${state.routeAffinity.saber}），需要 gil_provoked，且没有 grail_rejected`,
    match: (state) =>
      state.chapter >= N.chapter &&
      state.routeAffinity.gil >= N.ruinGil &&
      state.routeAffinity.saber >= N.ruinSaber &&
      has(state, "gil_provoked") &&
      !has(state, "grail_rejected"),
  },
  {
    id: "ubw_alone",
    title: "理想的尽头",
    group: "rin",
    weight: 86,
    blurb:
      "你听懂了弓兵说的每一个字，还是把手伸了出去。凛没有拉住你，你也没有回头。前面的路还没写完，你会成为什么样的人，要看你之后每一次怎么选。",
    hint: (state) =>
      `章节>=${N.chapter}（${state.chapter}），弓倾向>=${N.aloneArcher}（${state.routeAffinity.archer}），凛羁绊<=${N.aloneBond}（${state.characters.rin.bond}），需要 ideal_cracked 与 ideal_affirmed`,
    match: (state) =>
      state.chapter >= N.chapter &&
      state.routeAffinity.archer >= N.aloneArcher &&
      state.characters.rin.bond <= N.aloneBond &&
      has(state, "ideal_cracked") &&
      has(state, "ideal_affirmed"),
  },
  {
    id: "hf_shadow",
    title: "无人归来的春天",
    group: "sakura",
    weight: 84,
    blurb:
      "你选了这座城。你亲手切断了阴影，没有把手伸向樱。冬木保住了，樱没有回来。之后每到春天，卫宫家的玄关就多摆一双鞋，你知道在等谁，只是不说。",
    hint: (state) =>
      `章节>=${N.chapter}（${state.chapter}），樱倾向>=${N.shadowSakura}（${state.routeAffinity.sakura}），需要 saw_sakura_shadow、sakura_abandoned、city_spared`,
    match: (state) =>
      state.chapter >= N.chapter &&
      state.routeAffinity.sakura >= N.shadowSakura &&
      has(state, "saw_sakura_shadow") &&
      has(state, "sakura_abandoned") &&
      has(state, "city_spared"),
  },
  {
    id: "hf_matou",
    title: "虫笼的终局",
    group: "sakura",
    weight: 82,
    blurb:
      "间桐的诅咒越过了院墙，没有一个活人接得住。虫笼合上时，先没了声音的是樱，随后熄掉的是整条街的灯。天亮以后，人们只记得那一带停过一次电。",
    hint: (state) =>
      `章节>=${N.chapter}（${state.chapter}），樱倾向>=${N.matouSakura}（${state.routeAffinity.sakura}），需要 curse_spread，且没有 sakura_saved_intent`,
    match: (state) =>
      state.chapter >= N.chapter &&
      state.routeAffinity.sakura >= N.matouSakura &&
      has(state, "curse_spread") &&
      !has(state, "sakura_saved_intent"),
  },
  {
    id: "fate_promise",
    title: "星之约定",
    group: "saber",
    weight: 78,
    blurb:
      "剑落下时，圣杯从中间裂开，光吞没了一切。Saber 站在逐渐亮起的晨光里，说她该回到那座山丘上，面对自己留在那里的结局。她没有说会再见，只说遇见你，是她在那条路上得到的回报。光散去后，原地什么也没有留下。很久以后，你走过院子，土藏的门仍然开着，像那晚她第一次出现时一样，只是门里不再有人。",
    hint: (state) =>
      `章节>=${N.chapter}（${state.chapter}），剑倾向>=${N.promiseSaber}（${state.routeAffinity.saber}），Saber 羁绊>=${N.promiseBond}（${state.characters.saber.bond}），需要 grail_rejected，金倾向<${N.stayGil}，且没有 sakura_abandoned`,
    match: (state) =>
      state.chapter >= N.chapter &&
      state.routeAffinity.saber >= N.promiseSaber &&
      state.characters.saber.bond >= N.promiseBond &&
      has(state, "grail_rejected") &&
      state.routeAffinity.gil < N.stayGil &&
      !has(state, "sakura_abandoned"),
  },
  {
    id: "ubw_ordinary",
    title: "远坂的日常",
    group: "rin",
    weight: 76,
    blurb:
      "凛把这场战争按回了地面。没人去继承那份理想，圣杯的事她留到之后跟协会交代。第二天她照常来学校，骂「笨蛋」的声音轻了一点，书包里多了一份便当。",
    hint: (state) =>
      `章节>=${N.chapter}（${state.chapter}），凛倾向>=${N.ordinaryRin}（${state.routeAffinity.rin}），凛羁绊>=${N.ordinaryBond}（${state.characters.rin.bond}），剑倾向<3（${state.routeAffinity.saber}），需要 grail_rejected，且没有 ideal_cracked`,
    match: (state) =>
      state.chapter >= N.chapter &&
      state.routeAffinity.rin >= N.ordinaryRin &&
      state.characters.rin.bond >= N.ordinaryBond &&
      state.routeAffinity.saber < 3 &&
      has(state, "grail_rejected") &&
      !has(state, "ideal_cracked"),
  },
  {
    // 兜底结局：只要固定事件全部走完、其他结局都不成立，就一定落到这里。
    // 没有它，pickEnding 会返回 null，游戏停在「固定事件已完成」但永远不结算。
    id: "empty_victory",
    title: "无人的胜利",
    group: "other",
    weight: 10,
    blurb:
      "从者一个接一个消失，圣杯到最后也没被谁许愿。冬木回到普通的早晨，报纸上说那一带的电线被风刮断，好像这场战争只是一个路灯坏掉的晚上。",
    hint: () => "其他十一条结局都不成立时的兜底。固定事件走完后一定会有结局，不会停在半路",
    match: () => true,
  },
];

export const FREEDOM_CARD = {
  id: "freedom",
  title: "自由之境",
  blurb:
    "准备好的十二条结局都没有接住这个夜晚。圣杯的规矩在这里不再算数，之后只按已经发生过的事往前走。许下的愿、没伸出的手，都由你自己收尾。",
};

export function pickEnding(state: GameState): EndingDef | null {
  const matched = ENDINGS.filter((ending) => ending.id !== "empty_victory" && ending.match(state));
  if (matched.length > 0) {
    return matched.reduce((best, item) => (item.weight > best.weight ? item : best));
  }
  return ENDINGS.find((ending) => ending.id === "empty_victory") ?? null;
}
