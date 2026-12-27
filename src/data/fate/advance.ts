// 兜底推进旁白。写手连续两次没交出合格正文，或者两步都没有推进时，从这里取一句往前挪。
// 这些句子会单独出现，所以不写人名、地名，也不承接上一句对白；每一句都必须让时间往前走一格。
// 文本由导演模型（Opus）写，人工核过后定稿；改措辞可以直接改这里。
export type AdvanceKind = "present" | "alone" | "pressed";

export const ADVANCE_LINES: { id: string; kind: AdvanceKind; text: string }[] = [
  { id: "teacup-half-turn", kind: "present", text: "对方没有接你的话，低头把茶杯转了半圈，杯底在桌面上磕出一声轻响。" },
  { id: "gloves-folded", kind: "present", text: "对面的人把手套一根指头一根指头摘下来，叠好，放在你手边。" },
  { id: "match-burns-down", kind: "present", text: "对方划着一根火柴，没去点烟，看它烧到指尖才甩灭，抬眼看你。" },
  { id: "window-latch", kind: "present", text: "对方起身去关窗，插销卡了两下才扣上，背对着你站了一会儿。" },
  { id: "clock-strikes", kind: "alone", text: "墙上的挂钟走过整点，咔哒一声，你听见楼下有门被推开。" },
  { id: "candle-bends", kind: "alone", text: "窗缝漏进一股冷风，你面前的蜡烛火苗歪向一边，压得只剩豆大。" },
  { id: "pocket-heats", kind: "alone", text: "口袋里的东西忽然发烫，隔着布料贴在你腿上，像一块刚出炉的石头。" },
  { id: "handle-presses-down", kind: "pressed", text: "走廊尽头的脚步声停了，停在你门外，门把手慢慢往下压了半寸。" },
  { id: "fire-one-street-closer", kind: "pressed", text: "远处的火光又近了一条街，热风扑到你脸上，带着焦木头的味道。" },
  { id: "blade-out-one-inch", kind: "pressed", text: "你手里怀表的秒针又走完一圈，对方的拇指把剑顶出鞘口一寸。" },
];

// 按场面挑一句。pressed 给有人逼问的场面，present 给还有人站在屋里的时候，alone 给只剩自己。
export function advanceLine(kind: AdvanceKind, seed: number): string {
  const pool = ADVANCE_LINES.filter((line) => line.kind === kind);
  const list = pool.length ? pool : ADVANCE_LINES;
  return list[Math.abs(seed) % list.length].text;
}
