import {loadConfig} from "../src/config.js";
import {completeFor} from "../src/llm.js";
import {canonScenes} from "../src/data/fate/canon.js";
import {writeFileSync} from "node:fs";
const c=loadConfig(), son=c.claudeModel, flash=c.deepseekModel??"deepseek-flash";
const rows:any[]=[];
for(const [idx,input,actor] of [[1,"樱，今天别替我做早饭了，我来。","sakura"],[11,"Saber，我不接受先出手。先听听对方怎么说。","saber"]] as const){
 const ctx=JSON.stringify({reference:canonScenes[idx].text,input,actor,导演:"照玩家意思推进。对方有自己的顾虑，用动作体现。最后给玩家具体选择。",原创语气样例:["前辈，那把刀昨天刚磨过。","我听见了。请先站到我身后。","门开着，我在这里等。"]});
 const json='只输出JSON {"acts":[{"beats":[{"speakerId":"角色id","text":"对白"}]},{"line":"士郎接话","beats":[{"speakerId":"角色id","text":"对白"}]},{"line":"士郎接话","beats":[{"speakerId":"角色id","text":"对白"}],"choices":[{"id":"c1","text":"行动"},{"id":"c2","text":"行动"},{"id":"c3","text":"行动"}]}]}';
 for(const arm of (idx===1?["flash","compact","sonnet","mixed"]:["mixed","sonnet","compact","flash"])){
 let start=performance.now();try{
 const prompt="写中文视觉小说三拍，每拍让指定角色回应，尊重玩家选择，第三拍留具体选择。";
 let skeleton="";
 if(arm==="mixed") skeleton=await completeFor(c,son,prompt+"只写三行：角色代号|情绪|核心台词（每句至多20字）。",ctx,"text");
 const compact=arm==="compact";
 const raw=await completeFor(c,arm==="flash"||arm==="mixed"?flash:son,prompt+(compact?"只输出JSON数组 [第一拍对白,第二拍士郎接话,第二拍对白,第三拍士郎接话,第三拍对白,选项1,选项2,选项3]，八项均为非空字符串。":json),ctx+skeleton,"text");
 const ms=Math.round(performance.now()-start);
 const data=JSON.parse(raw.replace(/^\s*```(?:json)?|```\s*$/g,"").trim());
 const lines=compact?data:[data.acts[0].beats[0].text,...data.acts.slice(1).flatMap((a:any)=>[a.line,a.beats[0].text]),...data.acts[2].choices.map((q:any)=>q.text)];
 if(lines.length!==8||lines.some((v:any)=>typeof v!=="string"||!v.trim())) throw Error("结构无效");
 rows.push({idx,arm,ms,lines,chars:raw.length+skeleton.length});
 }catch(e){rows.push({idx,arm,error:String(e).slice(0,100),ms:Math.round(performance.now()-start)})}
 console.log(idx,arm,rows.at(-1).ms,rows.at(-1).error??"ok");
 writeFileSync("runtime/dialogue-bench.json",JSON.stringify(rows,null,2));
 }
}
