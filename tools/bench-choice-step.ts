import fs from "node:fs";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {loadConfig,RUNTIME} from "../src/config.js";
import {step} from "../src/engine/director.js";
import {initialState} from "../src/engine/store.js";
import {completeFor} from "../src/llm.js";
import {extractJson} from "../src/engine/normalize.js";
import type {GameState} from "../src/engine/types.js";
if(path.resolve(RUNTIME)===path.resolve("runtime"))throw Error("请为回放设置专用 GAME_RUNTIME_DIR");
const c=loadConfig();c.stageModels=JSON.parse(fs.readFileSync("runtime/models.json","utf8"));c.imageApiKey="";c.mode="dev";
// 固定对照组，避免项目默认配置更新后两个实验组变成同一模型。
const choiceDraftInput=(s:GameState)=>s.phase==="playing" && s.lastChoices[0]?.id==="c1" ? s.lastChoices[0].text : null;
const eligible=new Set(["我要去教堂问清楚","带上 Saber，跟着远坂上坡","我先替你把伤口包上","你走前面，我们上坡去教会","先问她为什么救我","追问神父，那场火他知道多少","我要去教会，让开路"]);
const states=fs.readdirSync("runtime/sessions").filter(f=>f.endsWith(".json")).map(f=>JSON.parse(fs.readFileSync("runtime/sessions/"+f,"utf8")) as GameState).filter(s=>s.memorySlots&&s.storyPace==="extended"&&eligible.has(choiceDraftInput(s)??"")&&(!process.argv.includes("--opening")||s.turn===4));
const rows:any[]=[];
async function run(s:GameState,i:number){
 const d=initialState();s.where={...d.where,...s.where};s.characters={...d.characters,...s.characters};s.memorySlots.characters={...d.memorySlots.characters,...s.memorySlots.characters};
 const row:any={turn:s.turn,text:choiceDraftInput(s)}; rows.push(row);
 for(const arm of (i%2?["new","old"]:["old","new"])){
 const st=structuredClone(s);st.id=randomUUID();
 const t=Date.now();
 try{
 const writer=arm==="new"?c.claudeModelDeep:c.claudeModel;
 const config={...c,stageModels:{...c.stageModels,talk:writer,scene:writer}};
 const output=await step(config,st,"","c1");
 const ms=Date.now()-t;
 const trace=fs.readFileSync(path.join(RUNTIME,"trace",st.id+".jsonl"),"utf8").trim().split("\n").map(l=>JSON.parse(l));
 row[arm]={ms,hit:trace.some(r=>r.prompt==="已验证的首选项预写"&&!r.error),lines:output.lines.map(l=>[l.name,l.text]),choices:st.lastChoices,write:trace.filter(r=>r.stage==="write").map(r=>[r.elapsedMs,r.error])};
 }catch(e){row[arm]={ms:Date.now()-t,error:String(e)}}
 }
 fs.writeFileSync(path.join(RUNTIME,"comparison.json"),JSON.stringify(rows,null,2));
 if(row.old.lines&&row.new.lines){
 const a=i%2?row.new:row.old,b=i%2?row.old:row.new;
 const raw=await completeFor(c,c.claudeModelDeep,"独立盲评两份实际播放稿，按尊重玩家及秘密、人物口吻、剧情推进、选项各给0到2分。只输出JSON对象含a与b各四个整数数组、reason。",JSON.stringify({input:row.text,recent:s.log.slice(-18),A:{lines:a.lines,choices:a.choices},B:{lines:b.lines,choices:b.choices}}),"text");
 const g=JSON.parse(extractJson(raw));row.grade={old:i%2?g.b:g.a,new:i%2?g.a:g.b,reason:g.reason};
 }
 console.log("PAIR",i,row.ready,row.new.hit,row.old.ms,row.new.ms,JSON.stringify(row.grade));
 fs.writeFileSync(path.join(RUNTIME,"comparison.json"),JSON.stringify(rows,null,2));
}
for(let i=0;i<states.length;i+=3)await Promise.all(states.slice(i,i+3).map((s,j)=>run(s,i+j)));
