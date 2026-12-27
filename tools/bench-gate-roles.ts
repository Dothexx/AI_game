import {readFileSync,writeFileSync} from "node:fs";
import {loadConfig} from "../src/config.js";
import {completeFor} from "../src/llm.js";
import {canonScenes} from "../src/data/fate/canon.js";
const c=loadConfig(),seeds=JSON.parse(readFileSync("runtime/dialogue-expanded.json","utf8")),result=[];
for(const [ci,idx,rep,actor,old,input] of [[0,1,0,"樱","今天我做早饭，你先坐。","今天我做早饭，你先坐。"],[5,10,0,"Saber","我的手腕有点疼，先停下练习。","腕子疼，我们先歇一歇。"]] as const){
const draft=seeds.find((r:any)=>r.ci===ci&&r.rep===rep&&r.arm==="compact").lines;
const model=ci===0?c.claudeModel:c.deepseekModel??"deepseek-flash";
for(let i=0;i<3;i++){
const t=Date.now();
const raw=await completeFor(c,model,"两条输入都是玩家士郎亲口说的，“我”指士郎，“你”指对方。以本局玩家输入为事实；原作只补背景。两句是否同意图且整步执行该决定？判定须检查每个选项。不同或矛盾填false。仅返回JSON对象含playerActor、reason（限50字）、play布尔值。",JSON.stringify({expectedPlayerInput:old,actualPlayerInput:input,backgroundOnly:canonScenes[idx].text,draft:draft.map((text:string,i:number)=>({who:i>=5?"士郎可选行动":i%2?"士郎":actor,text}))}),"text");
result.push({ci,i,ms:Date.now()-t,raw});writeFileSync("runtime/gate-role-check.json",JSON.stringify(result,null,2));}}
