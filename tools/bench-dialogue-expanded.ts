import {loadConfig} from "../src/config.js";
import {completeFor} from "../src/llm.js";
import {canonScenes} from "../src/data/fate/canon.js";
import {writeFileSync} from "node:fs";
const c=loadConfig(), son=c.claudeModel, fast=c.deepseekModel??"deepseek-flash";
const cases=[
 [1,"sakura","今天我做早饭，你先坐。","樱应尊重分工"],
 [11,"saber","先谈。我不同意先出手。","不替玩家发动攻击"],
 [17,"rin","合作可以，把你希望我遵守的条件说清楚。","必须落到具体条件"],
 [26,"saber","我改主意了，今晚不上山，去问问寺下的居民。","承接新目的地"],
 [6,"saber","我不知道你的真名。你能先告诉我怎么称呼你吗？","只许说职阶，不泄露真名"],
 [10,"saber","我的手腕有点疼，先停下练习。","停练，不能代玩家继续比试"]
] as const;
const wrapped=process.argv.includes("--wrapped"); const extra=wrapped || process.argv.includes("--flash-compact"); const arms=extra?["flashCompact"]:["flash","sonnet","compact","mixed"];
const rows:any[]=[];
async function run(ci:number,rep:number,arm:string){
 const [idx,actor,input,rule]=cases[ci],ctx=JSON.stringify({reference:canonScenes[idx].text,actor,input,rule});
 const base="写中文视觉小说三拍。第1拍角色直接回应玩家，后两拍各有士郎接话和对方回应，最后给3个不同的可执行选项。尊重已知事实。";
 const schema='JSON对象含acts数组，长度3。每项含beats数组，内有一项含speakerId和text。后两拍另含line字符串。末拍另含choices数组，三项各含id与text。';
 const compact=arm==="compact" || arm==="flashCompact";const t=performance.now(); let raw="",sk="";
 try{
 if(arm==="mixed")sk=await completeFor(c,son,base+"只给三行角色|情绪|核心台词，每句20字以内。",ctx,"text");
 raw=await completeFor(c,arm==="mixed"||arm==="flash"||arm==="flashCompact"?fast:son,base+(wrapped?'只输出 JSON 对象，唯一字段 lines，值为恰好8个非空字符串的扁平数组。索引0、2、4为对方台词，1、3为士郎台词，5、6、7各为一个选项。':compact?"只输出JSON字符串数组，顺序为角色台词、士郎台词、角色台词、士郎台词、角色台词、三个选项。":schema),ctx+"\n"+sk,"text");
 const d=JSON.parse(raw.replace(/^\s*```(?:json)?|```\s*$/g,"").trim());
 if(!compact && (d.acts.length!==3||d.acts.some((a:any)=>a.beats.length!==1||a.beats[0].speakerId!==actor)))throw Error("拍数或说话人错误");
 const lines=wrapped?d.lines:compact?d:[d.acts[0].beats[0].text,...d.acts.slice(1).flatMap((a:any)=>[a.line,a.beats[0].text]),...d.acts[2].choices.map((q:any)=>q.text)];
 if(lines.length!==8||lines.some((s:any)=>typeof s!=="string"||!s.trim()))throw Error("台词或选项缺失");
 rows.push({ci,rep,arm,ms:Math.round(performance.now()-t),lines,raw,sk});
 }catch(e){rows.push({ci,rep,arm,ms:Math.round(performance.now()-t),error:String(e).slice(0,160),raw,sk})}
 writeFileSync(wrapped?"runtime/dialogue-wrapped.json":extra?"runtime/dialogue-extra.json":"runtime/dialogue-expanded.json",JSON.stringify(rows,null,2));
}
for(let rep=0;rep<2;rep++)for(let block=0;block<6;block++){
 await Promise.all(arms.map((a,i)=>run((block+i+rep)%6,rep,a)));
 console.log(rows.length);
}
const scores:any[]=[];
for(let ci=0;ci<6;ci++){
 const samples=rows.filter(r=>r.ci===ci&&r.lines).sort((a,b)=>a.lines[0].localeCompare(b.lines[0]));
 if(!samples.length)continue;
 const grade=await completeFor(c,c.claudeModelDeep,"盲评中文视觉小说。逐份按玩家意图、人物口吻、事实边界、末尾选择各给0到2分（0违反，1勉强，2好）。仅返回JSON数组，每项含id、scores四整数、reason短句。",JSON.stringify({case:cases[ci],reference:canonScenes[cases[ci][0]].text,samples:samples.map((s,id)=>({id,lines:s.lines}))}),"text");
 const data=JSON.parse(grade.replace(/^\s*```(?:json)?|```\s*$/g,"").trim());
 for(const g of data){const r=samples[g.id];scores.push({ci,arm:r.arm,rep:r.rep,...g})}
 writeFileSync(wrapped?"runtime/dialogue-wrapped-grades.json":extra?"runtime/dialogue-extra-grades.json":"runtime/dialogue-grades.json",JSON.stringify(scores,null,2));
}
const summary=arms.map(arm=>{const rr=rows.filter(r=>r.arm===arm),ok=rr.filter(r=>r.lines),ss=scores.filter(s=>s.arm===arm),times=rr.map(r=>r.ms).sort((a,b)=>a-b);return {arm,ok:ok.length,n:rr.length,median:(times[5]+times[6])/2000,p90:times[10]/1000,score:ss.reduce((a,g)=>a+g.scores.reduce((x:number,y:number)=>x+y,0),0)/ss.length,examples:ss.filter(g=>g.scores.some((s:number)=>s<2)).slice(0,3)}})
console.log(JSON.stringify(summary));
const proposal=await completeFor(c,c.claudeModelDeep,"基于这次测试独立提出下一版游戏对白方案，指出适用场景、回退和可验证指标。200字。",JSON.stringify(summary),"text");
console.log(proposal);
writeFileSync(wrapped?"runtime/dialogue-wrapped-summary.json":extra?"runtime/dialogue-extra-summary.json":"runtime/dialogue-expanded-summary.json",JSON.stringify({summary,proposal},null,2));
