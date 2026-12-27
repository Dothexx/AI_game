import {readFileSync,writeFileSync} from "node:fs";
import {loadConfig} from "../src/config.js";
import {completeFor} from "../src/llm.js";
import {canonScenes} from "../src/data/fate/canon.js";
const c=loadConfig(),son=c.claudeModel,flash=c.deepseekModel??"deepseek-flash",opus=c.claudeModelDeep;
const seeds=JSON.parse(readFileSync("runtime/dialogue-expanded.json","utf8"));
const cases=[
 {ci:0,idx:1,actor:"樱",inputs:["今天我做早饭，你先坐。","今天我做早饭，你坐着陪我聊，千万别碰碗筷。","先别做饭了，陪我出门找藤姐。"]},
 {ci:1,idx:11,actor:"Saber",inputs:["先谈。我不同意先出手。","先谈，不过你必须留下，我一个人过去。","我改主意了，现在撤退，别去接触对方。"]},
 {ci:5,idx:10,actor:"Saber",inputs:["我的手腕有点疼，先停下练习。","手腕疼，先停练。别碰我的手，也不要包扎。","我的手没事，继续练，教我挡下刚才那招。"]}
];
const rows:any[]=[];
const parse=(s:string)=>JSON.parse(s.trim().replace(/^```(?:json)?/i,"").replace(/```$/,"").trim());
const call=async(model:string,sys:string,payload:unknown)=>parse(await completeFor(c,model,sys,JSON.stringify(payload),"text"));
const layout="8个字符串，0、2、4是对方对白，1、3是士郎对白，5、6、7是互不重复的玩家选项。";
async function run(k:number,j:number){
 const sc=cases[k],seed=seeds.find((r:any)=>r.ci===sc.ci&&r.rep===0&&r.arm==="compact");
 const draft:string[]=seed.lines;
 const ctx={actor:sc.actor,reference:canonScenes[sc.idx].text,input:sc.inputs[j]};
 const t=performance.now();
 const verdict=await call(flash,"判断当前输入相对原预计输入的语义：相同填hit，保留目标但变更条件填partial，目标改为不同活动填miss。仅返回JSON对象含mode和keep。keep列出预写中仍完全符合新输入且前后自洽的格子索引。明显违背玩家意愿的行不能保留。"+layout,{...ctx,expected:sc.inputs[0],draft});
 const judgeMs=Math.round(performance.now()-t);
 const keep=new Set<number>((Array.isArray(verdict.keep)?verdict.keep:[]).filter((i:any)=>Number.isInteger(i)&&i>=0&&i<8));
 async function gen(patch:boolean){
 const start=performance.now(); let calls=0;
 for(let attempt=0;attempt<2;attempt++)try{
 let lines=draft;
 if(verdict.mode!=="hit"){
 const ids=draft.map((_,i)=>i).filter(i=>!(patch&&verdict.mode==="partial"&&keep.has(i)));
 if(ids.length){
 calls++;
 const d=await call(son,"输出JSON字符串数组。"+layout+"本次仅输出指定索引的成品，按索引顺序。角色严格依照玩家输入，选项不能推翻决定。",{...ctx,ids,...(ids.length<8?{draft}: {})});
 if(!Array.isArray(d)||d.length!==ids.length||d.some(x=>typeof x!=="string"||!x.trim()))throw Error("格式");
 lines=[...draft]; ids.forEach((slot,i)=>lines[slot]=d[i]);
 }}
 if(new Set(lines.slice(5)).size!==3)throw Error("重复选项");
 return {lines,ms:judgeMs+Math.round(performance.now()-start),calls};
 }catch(e){if(attempt===1)return {error:String(e),ms:judgeMs+Math.round(performance.now()-start),calls}}
 }
 const whole=await gen(false);
 // 完全命中和完全改线时两条路径相同，共用一次结果以隔离补写策略的影响。
 const patch=verdict.mode==="partial"?await gen(true):whole;
 rows.push({k,j,...ctx,backgroundMs:seed.ms,judgeMs,verdict,whole,patch});
 writeFileSync("runtime/forecast-comparison.json",JSON.stringify(rows,null,2));
 console.log(k,j,verdict.mode,whole?.ms,patch?.ms);
}
for(let j=0;j<3;j++)await Promise.all(cases.map((_,k)=>run(k,(j+k)%3)));
const blinded=rows.map((r,n)=>({id:n,input:r.input,actor:r.actor,reference:r.reference,A:(n%2?r.patch:r.whole).lines,B:(n%2?r.whole:r.patch).lines}));
const grades=await call(opus,"逐条盲评A和B，每份按玩家意图、跨拍连贯、人物与事实、选项各0到2分。完全相同必须同分。返回JSON数组，含id、a和b（各四个整数）、reason简短具体。",blinded);
const gradeRows=grades.map((g:any)=>({...g,whole:g.id%2?g.b:g.a,patch:g.id%2?g.a:g.b}));
writeFileSync("runtime/forecast-grades.json",JSON.stringify(gradeRows,null,2));
const report=await completeFor(c,opus,"根据实测独立评估整步预写与局部补写，明确优选、误判风险和证据限制，200字。",JSON.stringify(rows.map((r,i)=>({scene:r.k,expected:["hit","partial","miss"][r.j],actual:r.verdict,wholeMs:r.whole.ms,patchMs:r.patch.ms,grade:gradeRows.find((g:any)=>g.id===i)}))),"text");
writeFileSync("runtime/forecast-opus.txt",report);console.log(report);
