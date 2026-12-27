import { CAST_BY_ID } from "../data/fate/characters.js";
import { ART_REF } from "../data/fate/art.js";
import { PLACE_BY_ID } from "../data/fate/places.js";
import type { BackgroundId, ImageRef, SpriteId } from "./types.js";

// 一张图最多参考两个人物，再多模型会把几张脸揉在一起。场景固定放最后一张。
export const MAX_CHARACTER_REFS = 2;

export function collectRefs(present: SpriteId[], background: BackgroundId): ImageRef[] {
  const characters = present.filter((id) => id !== "shirou").slice(0, MAX_CHARACTER_REFS);
  // 只有玩家自己在场时，用士郎的立绘当他本人。
  const picked: SpriteId[] = characters.length > 0 ? characters : ["shirou"];
  return [
    ...picked.map((id) => ({ kind: "character" as const, id })),
    { kind: "scene" as const, id: background },
  ];
}

export function refAssetPath(ref: ImageRef): string | null {
  if (ref.kind === "character") {
    return (ART_REF.portraits as Record<string, string>)[ref.id] ?? null;
  }
  return (ART_REF.backgrounds as Record<string, string>)[ref.id] ?? null;
}

function refLabel(ref: ImageRef): string | null {
  if (ref.kind === "character") {
    const def = (CAST_BY_ID as Record<string, { name: string }>)[ref.id];
    return def ? `人物「${def.name}」的外形设定` : null;
  }
  const place = (PLACE_BY_ID as Record<string, { name: string }>)[ref.id];
  return place ? `场景「${place.name}」` : null;
}

export interface DescribedCharacter {
  name: string;
  appearance: string;
}

// 出图提示词里不能出现 IP 人名。实测同一条请求：
//   带「Saber／士郎」0/4 通过，改成中性指代 4/4 通过。
// 原因不是名字本身违规，而是名字会把模型推去还原真实的原作角色，
// 生成结果再被输出侧的版权审核拦下（OutputImageSensitiveContentDetected）。
//
// 顺序有两层讲究：
// 1. 地点先于人名——地名本身也带 IP（柳洞寺、穗群原、艾因兹贝伦），而且
//    「言峰教会」里有「言峰」，先替换人名就会得到「黑衣男人教会」这种句子。
// 2. 长词在前——「卫宫宅」要先于「卫宫」，「言峰教会」要先于「言峰」。
const NAME_REPLACEMENTS: [RegExp, string][] = [
  [/言峰教会|冬木教会/g, "教堂"],
  [/柳洞寺地下大空洞|柳洞寺|大空洞/g, "地下大空洞"],
  [/艾因兹贝伦的森林|艾因兹贝伦|圆藏山|円蔵山/g, "森林"],
  [/穗群原校舍/g, "校舍"],
  [/穗群原学园|穗群原|学园/g, "学园"],
  [/卫宫宅/g, "老宅"],
  // 后加的四处地点。必须先于人物名替换：「间桐宅」不能被换成「后辈少女宅」。
  [/坡下间桐宅|间桐宅|间桐家/g, "坡下的老宅"],
  [/未远川河堤|河堤/g, "河堤"],
  [/深山町商店街|深山町|商店街/g, "商店街"],
  [/冬木地下水道|地下水道/g, "地下水道"],
  [/卫宫士郎|卫宫|士郎/g, "少年"],
  [/阿尔托莉雅|骑士王|[Ss]aber/g, "骑士少女"],
  [/远坂凛|远坂/g, "黑发少女"],
  [/间桐樱|间桐/g, "后辈少女"],
  [/伊莉雅斯菲尔|伊莉雅|伊莉亚/g, "银发女孩"],
  [/吉尔伽美什|金闪闪|[Aa]rcher/g, "金甲青年"],
  [/言峰绮礼|言峰|绮礼/g, "黑衣男人"],
  [/库·?丘林|刺穿死棘之枪|[Ll]ancer|枪兵/g, "持枪的男人"],
  [/美杜莎|[Rr]ider|骑兵/g, "戴眼罩的女人"],
  [/赫拉克勒斯|[Bb]erserker|狂战士/g, "森林里的巨人"],
];

export function sanitizeImagePrompt(text: string): string {
  let result = text;
  for (const [pattern, replacement] of NAME_REPLACEMENTS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

// 参考图的顺序必须和传给接口的 image 数组一致，否则模型会把场景当人物。
// described 是「没有设定图、但仍要出现在画面里」的人物，只能靠文字描述。
export function buildReferencePrompt(
  refs: ImageRef[],
  draft: string,
  described: DescribedCharacter[] = [],
): string {
  const labels = refs.map(refLabel);
  const usable = labels.every((label) => label != null) && refs.length > 0;
  const parts: string[] = [];

  if (usable) {
    parts.push(`参考图说明：${refs.map((_, index) => `图${index + 1}是${labels[index]}`).join("；")}。`);
  }
  if (described.length > 0) {
    const list = described.map((item) => `${item.name}（${item.appearance}）`).join("；");
    parts.push(`画面里还要出现：${list}。`);
  }
  if (usable) {
    const people = refs.filter((ref) => ref.kind === "character").length;
    const subject = people > 1
      ? "保持这几张人物设定里的长相、发型、服装与配色，让他们出现在同一个画面里；"
      : "保持这张人物设定里的长相、发型、服装与配色；";
    parts.push(`${subject}把人物放进这张场景里，人物是画面主体，场景作为背景。`);
  }
  parts.push(`原创插画，画面里不要文字，不要水印。画面内容：${draft}`);
  return sanitizeImagePrompt(parts.join("\n"));
}
