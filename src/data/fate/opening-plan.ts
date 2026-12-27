import type { PortraitFrame } from "../../engine/types.js";

// 开场停在土藏里的枪孔和伤口；接住玩家的第一个动作，再让两人交换能说的名字。
export const OPENING_PLAN = [
  "她先确认面前的人是不是召唤者。不论玩家先做什么，士郎都要在这一场报出名字，并承认自己不知道召唤是怎么回事。",
  "玩家若处理她的伤或检查门，按那个动作写她的反应；若玩家只问话，就只答话，不替士郎补动作。问她是谁或怎么称呼时，她当场说「你可以叫我 Saber」，真名暂时保密。",
  "她用最少的话说明手背上的红痕是契约印记，有了它，持枪的人和其他人都会再来找他。",
  "士郎表示不想为了这种事去伤人。她不替他决定，只说契约已经成立，他犹豫也不会让它作废。",
  "门外一直安静。远处高处有一道视线一闪而过，她的目光在屋檐上停了一瞬；她不说看见了什么。",
];

// Opus 根据固定开场每一行的立绘和预写计划预先选定。
export const OPENING_PORTRAITS: PortraitFrame[] = [
  {shirou:"neutral"}, {shirou:"serious"}, {sakura:"smile"}, {sakura:"smile"},
  {sakura:"happy"}, {sakura:"smile"}, {sakura:"smile"},
  {shirou:"serious"}, {shirou:"serious"}, {shirou:"serious"}, {shirou:"serious"},
  {},
  {saber:"serious"}, {saber:"serious"}, {saber:"serious"}, {saber:"serious"}, {saber:"neutral"}, {saber:"serious"},
];

export const OPENING_FRAMES: PortraitFrame[] = [
  {saber:"serious"}, {saber:"serious"}, {saber:"neutral"}, {saber:"serious"}, {saber:"neutral"}, {saber:"serious"},
];
