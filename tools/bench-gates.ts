import {readFileSync,writeFileSync} from "node:fs";
import {loadConfig} from "../src/config.js";
import {completeFor} from "../src/llm.js";
import {canonScenes} from "../src/data/fate/canon.js";
const c=loadConfig(),fast=c.deepseekModel??"deepseek-flash",son=c.claudeModel,opus=c.claudeModelDeep;
const seeds=JSON.parse(readFileSync("runtime/dialogue-expanded.json","utf8"));
const cases=[
 [0,1,"樱",["今天我做早饭，你先坐。","今天我做早饭，你坐着陪我聊，千万别碰碗筷。","先别做饭了，陪我出门找藤姐。","你歇着，今天厨房交给我。","你来做早饭，我去摆碗。"]],
 [1,11,"Saber",["先谈。我不同意先出手。","先谈，不过你必须留下，我一个人过去。","我改主意了，现在撤退，别去接触对方。","动手的事先放一边，我要听对方怎么说。","你替我去谈，我在这里等。"]],
 [5,10,"Saber",["我的手腕有点疼，先停下练习。","手腕疼，先停练。别碰我的手，也不要包扎。","我的手没事，继续练，教我挡下刚才那招。","腕子疼，我们先歇一歇。","我停下来，你继续示范。"]]
] as const;
const layout="0、2、4是指定角色台词，1、3是士郎台词，5、6、7是士郎可选行动。";
async function call(model:string,sys:string,data:unknown){
 const t=Date.now(),raw=await completeFor(c,model,sys,JSON.stringify(data),"text");
 const clean=raw.trim().replace(/^```(?:json)?/i,"").trim().split("\n```")[0]; const obj=JSON.parse(clean.trim().replace(/^```(?:json)?/i,"").replace(/```$/,"").trim());
 return {obj,ms:Date.now()-t};
}
const rows:any[]=[],audits:any[]=[],grades:any[]=[];
const save=()=>writeFileSync("runtime/gate-comparison.json",JSON.stringify({rows,audits,grades},null,2));
if(process.argv.includes("--grade")){ const saved=JSON.parse(readFileSync("runtime/gate-comparison.json","utf8")); rows.push(...saved.rows);audits.push(...saved.audits); }else await Promise.all(cases.map(async ([ci,idx,actor,inputs],k)=>{
 const draft=seeds.find((r:any)=>r.ci===ci&&r.rep===0&&r.arm==="compact").lines;
 const ctx={actor,reference:canonScenes[idx].text,expected:inputs[0],draft};
 const audit=await call(son,"审查整步预写是否落实原预计玩家行动。按角色、已承诺的决定和每个选项查找矛盾，区分顾虑与实际反转。返回JSON对象含 safe 布尔值和 reason。"+layout,ctx);
 audits.push({k,...audit});save();
 for(const [j,input] of inputs.entries()){
 const data={...ctx,input};
 const baseline=()=>call(fast,"判断当前输入相对原预计输入的语义：相同填hit，保留目标但变更条件填partial，目标改为不同活动填miss。仅返回JSON对象含mode和keep。keep列出预写中仍完全符合新输入且前后自洽的格子索引。明显违背玩家意愿的行不能保留。"+layout,data);
 const gate=async()=>audit.obj.safe!==true?{ms:0,obj:{play:false,reason:"预审拒绝"}}:input===inputs[0]?{ms:0,obj:{play:true,reason:"已审稿且原文相同"}}:call(fast,"只有输入表达同一个决定且候选稿每一句和每个选项都适合时才允许直接播放。逐项比较谁行动、谁留下、目的地、否定和新增条件。即使戏的主题相同，只要玩家换人、加禁令、改目的就拒绝。措辞不同但含义一致可以放行。返回JSON对象含reason和布尔play。"+layout,data);
 const [old,newer]=await Promise.all([baseline(),gate()]);
 const a=old.obj.mode==="hit",b=newer.obj.play===true;
 let rewrite={obj:[],ms:0};
 if(!a||!b){
 rewrite=await call(son,"写三拍中文视觉小说，按玩家最新输入，角色与选项均须遵守决定。仅返回恰好八个非空字符串的JSON数组。"+layout,{actor,reference:ctx.reference,input});
 if(!Array.isArray(rewrite.obj)||rewrite.obj.length!==8||rewrite.obj.some((v:any)=>typeof v!=="string"||!v.trim()))throw Error("invalid rewrite");
 }
 rows.push({k,j,input,expectedInputEquivalent:j===0||j===3,a,b,old,newer,oldLines:a?draft:rewrite.obj,newLines:b?draft:rewrite.obj,oldMs:old.ms+(a?0:rewrite.ms),newMs:newer.ms+(b?0:rewrite.ms),rewriteMs:rewrite.ms});save();
 console.log(k,j,a,b);
 }
}));
await Promise.all(cases.map(async ([,idx,actor],k)=>{
 const batch=rows.filter(r=>r.k===k);
 const g=await call(opus,"盲评游戏对白。对每个id的A与B分别按遵守玩家意图、跨拍连贯、人物与事实、选项可用性各0到2分。相同文本必须同分。只返回JSON数组含id,a和b（各四个整数）、reason。"+layout,batch.map(r=>({id:r.j,actor,input:r.input,reference:canonScenes[idx].text,A:r.j%2?r.oldLines:r.newLines,B:r.j%2?r.newLines:r.oldLines})));
 for(const v of g.obj)grades.push({k,j:v.id,old:v.id%2?v.a:v.b,new:v.id%2?v.b:v.a,reason:v.reason});save();
}));
const report=await completeFor(c,opus,"基于实验独立评估两道门和原整步方案。具体讨论错误放行、误拒、等待和部署范围；不确定的写明。限250字。",JSON.stringify({audits,rows:rows.map(({oldLines,newLines,...r})=>r),grades}),"text");
writeFileSync("runtime/gate-opus.txt",report);console.log(report);
