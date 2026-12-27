/** 紧凑对白仍逐拍传递全部结算字段；只缩写正文与选项的重复结构。 */
export const compactDirections = `【对白交付】仍用 {"acts":[...]}。每拍 beats 里的每项写成 [speakerId,text]，旁白用 [null,text]；choices 直接写三个短字符串。其余结算字段按原规则。
玩家是士郎。先在心里确定本句是谁要求谁做什么；每拍和最后三个选择都承接这个决定。角色可以不同意，不能替士郎改口。未开口的秘密只写可见动作。
一拍推进一个变化。优先用人物能说出口的一句短话，动作已在停顿或上一拍出现就略去。一句话回应一个具体动作。末项用行动打开新的选择，别重复刚问过的问题。每拍最多两条 beats。日常沿用在场、地点、表情；只输出本拍发生变化的状态字段，听者的 attracted 仍逐拍写。不要输出解释。`;
export function compactSystem(system:string){
  return system.replace(/【前三拍结构节选】[\s\S]*?(?=角色ID取)/,compactDirections+"\n");
}
export function expandDialogue(act:Record<string,unknown>){
  if(Array.isArray(act.beats))act.beats=act.beats.map(b=>{
    if(!Array.isArray(b))return b;
    if(b.length!==2 || !(b[0]===null || typeof b[0]==="string") || typeof b[1]!=="string")throw Error("紧凑对白需要说话人与正文");
    return {speakerId:b[0],text:b[1]};
  });
  if(Array.isArray(act.choices))act.choices=act.choices.map((q,i)=>typeof q==="string"?{id:"c"+(i+1),text:q}:q);
  return act;
}

export function dailySystem(system:string){
  return compactSystem(system) + `
【本次传输格式】顶层 JSON 对象含 acts。每拍以数组 [line或null, beats, delta] 返回。beats 是 [说话人ID或null, 一句正文] 的数组；delta 是本拍全部结算字段的对象，包括需要的 attracted、末拍 choices 等。沿用值与空字段省略。不要额外包裹 beats 或重复名牌。举例 {"acts":[[null,[["saber","先让我看看。"]],{"attracted":["saber"]}]]}。例子只说明格式，实际拍数听导演。每拍一句有用的话就可以停，避免反复抬手、点头、沉默；每个选项必须推进一步。不要重演已知的自我介绍。
`;
}
export function expandRow(item:unknown){
  if(!Array.isArray(item))return item;
  const [line,beats,delta={}]=item;
  if(item.length<2||item.length>3||!(line===null||typeof line==="string")||!Array.isArray(beats)||!delta||typeof delta!=="object"||Array.isArray(delta))throw Error("对白拍格式错误");
  return {...delta,...(line===null?{}:{line}),beats};
}
