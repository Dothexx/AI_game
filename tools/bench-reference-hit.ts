import fs from "node:fs";
import path from "node:path";
import {loadConfig} from "../src/config.js";
import {completeFor} from "../src/llm.js";
import {canonScenes} from "../src/data/fate/canon.js";
import {extractJson,readActs} from "../src/engine/normalize.js";
import {releaseGone,recordPause,resolveCycle} from "../src/engine/director.js";
import {initialState} from "../src/engine/store.js";
import {resolveDestination} from "../src/engine/place-agent.js";

const config=loadConfig(), model=config.claudeModelDeep;
const dir="runtime/choice-direct-replay/trace", output="runtime/reference-hit-ab.json";
const saved=fs.readdirSync("runtime/sessions").filter(f=>f.endsWith(".json")).map(f=>JSON.parse(fs.readFileSync(path.join("runtime/sessions",f),"utf8")));
const cases=[];
for(const file of fs.readdirSync(dir).sort()){
 const entries=fs.readFileSync(path.join(dir,file),"utf8").trim().split("\n").map(l=>JSON.parse(l));
 const w=entries.find(e=>e.stage==="write"&&e.model===model&&!e.error);
 if(!w)continue;
 const p=w.prompt, marker="发散。参考：",start=p.lastIndexOf(marker)+marker.length,end=p.indexOf("\n",start);
 if(!p.includes(marker)||end<=start)continue;
 // Reference can contain a second selected scene on the following line.
 const refs=canonScenes.filter(s=>p.slice(start).startsWith(s.text)||p.slice(end+1).startsWith(s.text));
 if(!refs.length)throw Error("日志参考与本地剧本不符");
 const reference=refs.map(s=>s.text).join("\n");
 if(!p.slice(start).startsWith(reference))throw Error("参考顺序不一致");
 const split=p.search(/\n\n(?:章节 \d+，这一拍是第|第 \d+ 次行动)/);
 const input=p.match(/玩家原话：([^\n]*)/)?.[1];
 const judge=entries.find(e=>e.stage==="judge");
 const state=saved.find(s=>s.turn===judge.turn&&s.lastChoices?.[0]?.text===input);
 if(!state||split<0)throw Error("缺少配对状态");
 cases.push({file,state,judge:JSON.parse(extractJson(judge.raw)),plan:entries.filter(e=>e.stage==="plan"&&e.raw).map(e=>JSON.parse(extractJson(e.raw))).find(e=>e.plan),input,refs,system:p.slice(0,split),before:p.slice(split+2,start),after:p.slice(start+reference.length)});
}
const arms=["none","summary","full"] as const, rows:any[]=[];
async function run(index:number){
 const x=cases[index],row:any={input:x.input,trace:x.file,refs:x.refs.map(r=>r.id),results:{}};
 for(let i=0;i<3;i++){
 const arm=arms[(i+index)%3],ref=arm==="none"?"":x.refs.map(r=>r[arm==="summary"?"summary":"text"]).join("\n");
 const t=Date.now();let ms=0;
 try{
 const raw=await completeFor(config,model,x.system,x.before+ref+x.after,"text");ms=Date.now()-t;
 const s=structuredClone(x.state),d=initialState();
 s.where={...d.where,...s.where};s.characters={...d.characters,...s.characters};s.memorySlots.characters={...d.memorySlots.characters,...s.memorySlots.characters};
 releaseGone(s);s.steps=(s.steps??0)+1;s.canonRoute=x.judge.canonRoute??s.canonRoute;recordPause(s,x.judge.pause);
 if(x.plan){s.storyPlan=x.plan.plan;s.planSpan=s.stepBeats=x.plan.beats;s.planTurn=s.turn;s.portraitPlan=x.plan.frames}
 const acts=readActs(raw),result=resolveCycle(s,acts,x.input,resolveDestination(x.input)??undefined);
 row.results[arm]={ms,chars:raw.length,beats:acts.length,lines:result.lines.map(l=>[l.name,l.text]),choices:s.lastChoices};
 }catch(e){row.results[arm]={ms:ms||Date.now()-t,error:String(e)}}
 }
 rows.push(row);fs.writeFileSync(output,JSON.stringify(rows,null,2));
 const order=arms.map((_,n)=>arms[(n+index+1)%3]);
 const review=await completeFor(config,model,"盲评三份视觉小说游戏正文。士郎允许在玩家已有决定内代言。逐份按玩家意图与秘密、角色口吻、连贯推进、选项各0至2分。失败稿0分。只返回JSON对象含scores（三组四整数数组，按所给次序）和brief中文短评。",JSON.stringify({input:x.input,recent:x.state.log.slice(-12),samples:order.map(k=>({lines:row.results[k].lines,choices:row.results[k].choices,error:row.results[k].error}))}),"text");
 const g=JSON.parse(extractJson(review));row.scores=Object.fromEntries(order.map((arm,n)=>[arm,g.scores[n]]));row.review=g.brief;
 fs.writeFileSync(output,JSON.stringify(rows,null,2));console.log(index,arms.map(k=>row.results[k].ms),row.scores);
}
for(let i=0;i<cases.length;i+=3)await Promise.all(cases.slice(i,i+3).map((_,j)=>run(i+j)));
