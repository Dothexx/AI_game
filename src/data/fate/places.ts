import type { BackgroundId, SpriteId } from "../../engine/types.js";

// 地点与人物的初始落点。地图使用这十二处，不再另起一套地名。
// 七处按原作落位：穗群原学园在山脚，住宅街在中间，柳洞寺与圆藏山在山上，
// 卫宫家的土藏是召唤之地，言峰教会是监督役的地盘，森林深处是艾因兹贝伦的城堡。
// 另外五处是实测记录里反复出现、原先只能借用别处地名的场面：校舍走廊与教室、
// 河堤与桥、商店街、间桐宅、地下水道。它们各有一张背景图，地点栏不再写着教会却人在井底。

export interface PlaceDef {
  id: BackgroundId;
  name: string;
  offers: string;
}

export const PLACES: PlaceDef[] = [
  {
    id: "night_town",
    name: "住宅街",
    offers: "可以沿街探索。这一带的停电和魔力反应都有规律可循。路边既不能修炼，也不能躺下休息。",
  },
  {
    id: "warehouse",
    name: "仓库",
    offers: "卫宫家的土藏，也是士郎的工房。可以查看召唤留下的痕迹，练习投影与强化，或在角落休息。里面那条用旧布裹着的长东西是切嗣留下的，谁也没解开过。",
  },
  {
    id: "shirou_house",
    name: "卫宫宅",
    offers: "可以在厨房做饭，在院子里练剑，或回房间休息。玄关的鞋总会多出一双。",
  },
  {
    id: "school_gate",
    name: "穗群原学园",
    offers: "可以在校门和弓道场探索，在无人处练习，或在长椅上休息。夜里校门关了，很少有人还留在这里。",
  },
  {
    id: "church",
    name: "言峰教会",
    offers: "可以探索礼拜堂和告解室。这里是战争的中立区，可以坐下歇一会儿，却不适合放开手脚修炼。",
  },
  {
    id: "forest",
    name: "艾因兹贝伦的森林",
    offers: "可以在林间探索、练剑，或靠着树休息。林子深处是艾因兹贝伦的城堡。",
  },
  {
    id: "cavern",
    name: "柳洞寺地下大空洞",
    offers: "可以往深处探索。大圣杯的祭坛还在更下面。这里不能久留，也不适合休息。",
  },
  {
    id: "school_hall",
    name: "穗群原校舍",
    offers: "可以在走廊和教室探索，在空教室里练习，或在楼梯口坐下休息。夜里整栋楼熄了灯。",
  },
  {
    id: "riverside",
    name: "未远川河堤",
    offers: "可以在堤岸和桥墩下探索，在河滩空地练习，或靠着栏杆休息。涨水的夜里浅滩没过脚踝。",
  },
  {
    id: "shopping_street",
    name: "深山町商店街",
    offers: "可以沿卷帘门和店铺探索，在后巷空地练习，或在电话亭旁的长椅休息。停电时整条街一片黑。",
  },
  {
    id: "matou_house",
    name: "坡下间桐宅",
    offers: "可以在玄关和走廊探索。这里不能练习，也没有能休息的地方。地下那扇门一直关着。",
  },
  {
    id: "sewer",
    name: "地下水道",
    offers: "可以在管沟和泵房探索，这里不能久留，也没有能休息的地方。停电那晚的水从竖井里往上涨。",
  },
];

export const PLACE_BY_ID = Object.fromEntries(PLACES.map((place) => [place.id, place])) as Record<BackgroundId, PlaceDef>;

// 地图按三列排：学园一侧、町与宅、教会与山。
export const MAP_LAYOUT: (BackgroundId | null)[] = [
  "school_gate",
  "school_hall",
  "riverside",
  "night_town",
  "shopping_street",
  "shirou_house",
  "warehouse",
  "matou_house",
  "church",
  "forest",
  "sewer",
  "cavern",
];

// 开局时每个人在哪里。言峰与英雄王都在教会：监督役住在那儿，上届留下来的从者也住在那儿。
// 樱在卫宫宅，因为她比谁都更早到那间厨房。
export const HOME: Record<SpriteId, BackgroundId> = {
  shirou: "warehouse",
  saber: "warehouse",
  rin: "school_gate",
  archer: "school_gate",
  sakura: "shirou_house",
  illya: "forest",
  gilgamesh: "church",
  kotomine: "church",
  lancer: "night_town",
  rider: "school_gate",
  berserker: "forest",
};
