import fs from "node:fs";
import {loadConfig} from "../src/config.js";
import {completeFor} from "../src/llm.js";
import {compactSystem,dailySystem,expandRow,expandDialogue} from "./bench-compact-format.js";
import {readActs,extractJson} from "../src/engine/normalize.js";
const direct=process.argv.includes("--opus"); const pro=process.argv.includes("--pro");
const daily=process.argv.includes("--daily");
const c=loadConfig(),dir="runtime/trace/",cases:any[]=[];
for(const f of fs.readdirSync(dir).sort((a,b)=>fs.statSync(dir+b).mtimeMs-fs.statSync(dir+a).mtimeMs)){
 for(const l of fs.readFileSync(dir+f,"utf8").trim().split("\n")){
 const x=JSON.parse(l);if(daily&&x.model!=="deepseek-flash")continue; if(x.stage!=="write"||x.error||typeof x.prompt!=="string"||!x.prompt.includes("【前三拍结构节选】"))continue;
 const pos=x.prompt.search(/第 \d+ 次行动。令咒剩余/);
 if(pos<0||cases.some(y=>y.turn===x.turn))continue;
 cases.push({turn:x.turn,system:x.prompt.slice(0,pos).trim(),user:x.prompt.slice(pos),trace:f});if(cases.length===6)break;
 }if(cases.length===6)break;
}
const revision="先读玩家原话和最近一次交谈。第一个角色用一句具体回应兑现玩家刚做的事；中间每一拍只写一个新变化；最后提出一个尚未解决的问题。选项从三个不同的实际行动中取，不重复刚问过的事。士郎从未获得的名字、身份、动机不能出现在正文或选项。角色可以拒绝，不能替玩家反悔。按导演拍数提交，省略沿用值和空字段，避免用多次相同的停顿填拍。";
const rows:any[]=[];
async function run(i:number){
 const x=cases[i],out:any={turn:x.turn,trace:x.trace};
 for(const arm of (i%2?["compact","base"]:["base","compact"])){
 const t=Date.now();
 try{
 const raw=await completeFor(c,direct&&arm==="compact"?c.claudeModelDeep:pro&&arm==="compact"?"deepseek-v4-pro":daily?(c.deepseekModel??"deepseek-flash"):c.claudeModel,arm==="base"||direct?x.system:pro?x.system+"\n"+revision:daily?dailySystem(x.system):compactSystem(x.system),x.user+(direct&&arm==="compact"?"\n落实玩家这句里谁做什么、谁留下。角色可以不同意，不替士郎改口。每拍推进一件新事，末尾三个选项要能改变下一步，别让玩家重复已经回答的问题。":""),"text");
 const data=JSON.parse(extractJson(raw)); const acts=readActs(JSON.stringify({...data,acts:data.acts.map(expandRow)})).map(expandDialogue);
 if(!acts.every(a=>Array.isArray(a.beats)&&a.beats.every(b=>typeof b.text==="string")))throw Error("正文结构错误");
 out[arm]={ms:Date.now()-t,chars:raw.length,acts};
 }catch(e){out[arm]={ms:Date.now()-t,error:String(e)}}
 }
 rows.push(out);fs.writeFileSync(direct?"runtime/dialogue-opus-live.json":pro?(daily?"runtime/dialogue-pro-flash.json":"runtime/dialogue-pro-sonnet.json"):daily?"runtime/dialogue-daily-ab.json":"runtime/dialogue-live-ab.json",JSON.stringify(rows,null,2));console.log(i,out.base.ms,out.compact.ms);
 const visible=(a:any)=>a.acts?.map(({line,beats,choices}:any)=>({line,beats,choices}))??a.error;
 const payload={context:x.user,A:visible(out[i%2?"compact":"base"]),B:visible(out[i%2?"base":"compact"])};
 const grade=await completeFor(c,c.claudeModelDeep,"独立盲评同场视觉小说两稿。按玩家意图与知识边界、人物语感、跨拍推进、最终选项各0到2。格式不加分，不因长短加分。只返回JSON对象含a和b（各四个分数）、reason。",JSON.stringify(payload),"text");
 const g=JSON.parse(extractJson(grade));out.grade={base:i%2?g.b:g.a,compact:i%2?g.a:g.b,reason:g.reason};fs.writeFileSync(direct?"runtime/dialogue-opus-live.json":pro?(daily?"runtime/dialogue-pro-flash.json":"runtime/dialogue-pro-sonnet.json"):daily?"runtime/dialogue-daily-ab.json":"runtime/dialogue-live-ab.json",JSON.stringify(rows,null,2));
}
if(cases.length!==6)throw Error("需要六份不同拍数的线上记录");
for(let i=0;i<6;i+=3)await Promise.all([run(i),run(i+1),run(i+2)]);
