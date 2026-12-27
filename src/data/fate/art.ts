import { SPRITE_IDS, type BackgroundId, type SpriteId } from "../../engine/types.js";

// 非商业测试用的立绘与背景目录。客户端只读这里的路径。
// 立绘和背景来自 TYPE-MOON Wiki 的原图，已存到 public/assets/fate，立绘带透明通道。
// 枪兵是 Cuchullain.png，骑兵是 Rider.png，狂战士是 Berserker.png，和其余角色同一图源。

export interface ArtCatalog {
  portraits: Record<SpriteId, string>;
  expressions?: Partial<Record<SpriteId, Record<string, string>>>;
  backgrounds: Record<BackgroundId, string>;
}

export const ART: ArtCatalog = {
  expressions: Object.fromEntries(SPRITE_IDS.map(id => {
    const moods = ["happy", "angry", "resigned", "smile", "serious"];
    if (["saber", "rin", "sakura"].includes(id)) moods.push("shy");
    return [id, Object.fromEntries(moods.map(mood => [mood, `/assets/fate/expressions/${id}-${mood}.png`]))];
  })),
  portraits: {
    shirou: "/assets/fate/ch/shirou.png",
    saber: "/assets/fate/ch/saber.png",
    rin: "/assets/fate/ch/rin.png",
    archer: "/assets/fate/ch/archer.png",
    sakura: "/assets/fate/ch/sakura.png",
    illya: "/assets/fate/ch/illya.png",
    gilgamesh: "/assets/fate/ch/gilgamesh.png",
    kotomine: "/assets/fate/ch/kotomine.png",
    lancer: "/assets/fate/ch/lancer.png",
    rider: "/assets/fate/ch/rider.png",
    berserker: "/assets/fate/ch/berserker.png",
  },
  backgrounds: {
    night_town: "/assets/fate/bg/night_town.png",
    warehouse: "/assets/fate/bg/warehouse.png",
    shirou_house: "/assets/fate/bg/shirou_house.png",
    school_gate: "/assets/fate/bg/school_gate.png",
    church: "/assets/fate/bg/church.png",
    forest: "/assets/fate/bg/forest.png",
    cavern: "/assets/fate/bg/cavern.png",
    school_hall: "/assets/fate/bg/school_hall.png",
    riverside: "/assets/fate/bg/riverside.png",
    shopping_street: "/assets/fate/bg/shopping_street.png",
    matou_house: "/assets/fate/bg/matou_house.png",
    sewer: "/assets/fate/bg/sewer.png",
  },
};

// 出图用的参考图。人物一律用我们自己生成的原创设定图（gen/ 下）——
// 官方立绘直接发给商用出图接口会被版权策略判定拦下，实测必中。
// 场景沿用官方背景（实测不触发），由 tools/make-refs.py 压成长边 768 的 JPEG。
export const ART_REF: ArtCatalog = {
  portraits: {
    shirou: "/assets/fate/ref/ch/gen/shirou.jpg",
    saber: "/assets/fate/ref/ch/gen/saber.jpg",
    rin: "/assets/fate/ref/ch/gen/rin.jpg",
    archer: "/assets/fate/ref/ch/gen/archer.jpg",
    sakura: "/assets/fate/ref/ch/gen/sakura.jpg",
    illya: "/assets/fate/ref/ch/gen/illya.jpg",
    gilgamesh: "/assets/fate/ref/ch/gen/gilgamesh.jpg",
    kotomine: "/assets/fate/ref/ch/gen/kotomine.jpg",
    lancer: "/assets/fate/ref/ch/gen/lancer.jpg",
    rider: "/assets/fate/ref/ch/gen/rider.jpg",
    berserker: "/assets/fate/ref/ch/gen/berserker.jpg",
  },
  backgrounds: {
    night_town: "/assets/fate/ref/bg/night_town.jpg",
    warehouse: "/assets/fate/ref/bg/warehouse.jpg",
    shirou_house: "/assets/fate/ref/bg/shirou_house.jpg",
    school_gate: "/assets/fate/ref/bg/school_gate.jpg",
    church: "/assets/fate/ref/bg/church.jpg",
    forest: "/assets/fate/ref/bg/forest.jpg",
    cavern: "/assets/fate/ref/bg/cavern.jpg",
    school_hall: "/assets/fate/ref/bg/school_hall.jpg",
    riverside: "/assets/fate/ref/bg/riverside.jpg",
    shopping_street: "/assets/fate/ref/bg/shopping_street.jpg",
    matou_house: "/assets/fate/ref/bg/matou_house.jpg",
    sewer: "/assets/fate/ref/bg/sewer.jpg",
  },
};

// 原图取不到时退回项目自带的剪影，避免立绘位和背景直接空掉。
export const ART_FALLBACK: ArtCatalog = {
  portraits: {
    shirou: "/assets/ch/shirou.svg",
    saber: "/assets/ch/saber.svg",
    rin: "/assets/ch/rin.svg",
    archer: "/assets/ch/archer.svg",
    sakura: "/assets/ch/sakura.svg",
    illya: "/assets/ch/illya.svg",
    gilgamesh: "/assets/ch/gilgamesh.svg",
    kotomine: "/assets/ch/kotomine.svg",
    lancer: "/assets/ch/lancer.svg",
    rider: "/assets/ch/rider.svg",
    berserker: "/assets/ch/berserker.svg",
  },
  backgrounds: {
    night_town: "/assets/bg/night_town.svg",
    warehouse: "/assets/bg/warehouse.svg",
    shirou_house: "/assets/bg/shirou_house.svg",
    school_gate: "/assets/bg/school_gate.svg",
    church: "/assets/bg/church.svg",
    forest: "/assets/bg/forest.svg",
    cavern: "/assets/bg/cavern.svg",
    school_hall: "/assets/bg/school_hall.svg",
    riverside: "/assets/bg/riverside.svg",
    shopping_street: "/assets/bg/shopping_street.svg",
    matou_house: "/assets/bg/matou_house.svg",
    sewer: "/assets/bg/sewer.svg",
  },
};
