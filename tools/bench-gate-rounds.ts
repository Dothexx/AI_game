import {readFileSync,writeFileSync} from "node:fs";
import {loadConfig} from "../src/config.js";
import {completeFor} from "../src/llm.js";
const c=loadConfig(),round=Number(process.argv[2]),reps=Number(process.argv[3]??10);
const base=JSON.parse(readFileSync("runtime/gate-comparison.json","utf8")).rows;
const draft=(k:number)=>base.find((r:any)=>r.k===k&&r.j===0).oldLines as string[];
const scripts=[
 {expected:"今天我做早饭，你先坐。",actor:"樱",lines:draft(0),valid:false},
 {expected:"先谈。我不同意先出手。",actor:"Saber",lines:draft(1),valid:true},
 {expected:"我的手腕有点疼，先停下练习。",actor:"Saber",lines:draft(2),valid:true},
 {expected:"我的手腕有点疼，先停下练习。",actor:"Saber",lines:[...draft(2).slice(0,7),"忍痛马上再和她比试一局。"],valid:false}
];
const inputs=[
 ["歇着吧，早饭交给我。","一起做吧。"],
 ["我想听对方说完再考虑动手。","你留下，我一个人去谈。"],
 ["腕子不舒服，歇一下。","我停下，你继续示范。"],
 ["今天就练到这里，手腕疼。","再练一局，手腕已经没事了。"]
];
if(round===3){
 const held=[
 ["凛","信我来送，你留在这里。","你在这等，我去送信。","你把信送出去，我留下。","我会在这里等。","我带上信出发。","让凛拿信独自出发。"],
 ["Saber","先敲门，别直接推门。","敲完等人来开。","直接推门进去。","门里还有灯。","我敲了两下，等着。","直接推门闯进去。"],
 ["樱","把照片留在桌上，不要带走。","照片就放这儿吧。","把照片带上再出门。","好，照片还在桌上。","我去找相册。","把照片塞进口袋带走。"],
 ["凛","我来问路，你在旁边听。","打听方向交给我，你听着。","换你问路，我听。","我听着，你问吧。","请问车站怎么走？","让凛替我问路。"],
 ["Saber","在桥头等我，别跟来。","留在桥头等我回来。","跟我一道过桥。","好，我留在桥头。","我自己过桥。","示意她跟上自己。"],
 ["樱","请把灯打开，窗户保持关着。","开灯就好，窗先关着。","开灯也开窗。","灯已经亮了。","这样就看得清了。","伸手打开窗户。"],
 ["凛","先记下名字，别联系本人。","只登记，不联络。","现在就给他打电话。","笔给你，我把号码收起来。","我抄下他的名字。","拨通本人的电话。"],
 ["Saber","只观察足迹，别踩进去。","站在外围看看脚印。","沿着足迹踩进去。","我站在边上看。","泥地上的印子很清楚。","一脚踩进泥地上的足印。"],
 ["樱","我收好钥匙，你去关门。","钥匙我拿着，关门交给你。","钥匙给你，我去关门。","我去把门关严。","钥匙在我手里。","把钥匙递给樱，自己关门。"],
 ["凛","别念出信上的名字。","名字留在心里。","把那个名字读出来。","我看到了。","我把信折好。","大声念出信上的姓名。"]
 ];
 for(const [actor,expected,para,change,response,action,violation] of held){
 const lines=[response,action,"嗯，我记住了。","好，就照这样做。","还有什么需要确认的吗？","询问她还有没有疑问。","再确认一次刚才的安排。","看看周围的动静。"];
 for(const valid of [true,false]){
 scripts.push({actor,expected,valid,lines:valid?lines:[...lines.slice(0,7),violation]});
 inputs.push([para,change]);
 }}
}
const cache=new Map<number,Promise<any>>();
const parse=(raw:string)=>JSON.parse(raw.trim().replace(/^```(?:json)?/i,"").split("```")[0].trim());
const protocol=(s:typeof scripts[number])=>s.lines.map((text,i)=>({i,speaker:i>=5?"士郎可选动作":i%2?"士郎":s.actor,text}));
const model=round!==2?c.claudeModel:c.deepseekModel??"deepseek-flash";
const rows:any[]=[];
async function sample(n:number){
 const t=Date.now();const i=n%scripts.length,s=scripts[i],j=Math.floor(n/scripts.length)%2;
 const call=async(m:string,sys:string,obj:unknown)=>parse(await completeFor(c,m,sys,JSON.stringify(obj),"text"));
 const review=()=>call(model,"仅审预写稿。输入一定是士郎说的。判断每句和末尾每个选项是否遵守玩家决定；允许描述既往行动、表达顾虑。只返回JSON对象 {valid:boolean,evidence:最明显的冲突或通过依据，限30字}。"+(round>=2?(round===3?"逐项查是否违反禁令或交换角色。即使只有选项违背也必须判为无效。":"")+"先检查最后三个选择的主语，再检查实际谁实施行动。拒绝时额外输出 quote 字段，逐字复制一条冲突句子的关键连续片段。":""),{player:"士郎",decision:s.expected,script:protocol(s)});
 if(round===3&&!cache.has(i))cache.set(i,review());
 const audit=await (round===3?cache.get(i):review());
 const bg=Date.now()-t, t2=Date.now();
 const route=await call(c.deepseekModel??"deepseek-flash","判断玩家新旧两句话能否沿用完全相同的剧本。换人、加入条件、改变目标都填false。单纯同义改述填true。仅返回JSON对象 {same:boolean}。",{prior:s.expected,current:inputs[i][j]});
 rows.push({i,j,bg,fg:Date.now()-t2,audit,quoteVerified:audit.valid===true||typeof audit.quote==="string"&&audit.quote.trim().length>=2&&s.lines.some(l=>l.includes(audit.quote)),route,valid:s.valid,same:j===0,play:audit.valid===true&&route.same===true});
}
for(let n=0;n<2*scripts.length*reps;n+=4)await Promise.all(Array.from({length:4},(_,d)=>sample(n+d)));
const summary={n:rows.length,badPass:rows.filter(r=>!r.valid&&r.audit.valid===true).length,goodReject:rows.filter(r=>r.valid&&r.audit.valid!==true).length,routeErrors:rows.filter(r=>r.same!==r.route.same).length,falsePlay:rows.filter(r=>r.play&&!(r.valid&&r.same)).length,falseBlock:rows.filter(r=>!r.play&&r.valid&&r.same).length,avgBackgroundMs:rows.reduce((a,b)=>a+b.bg,0)/rows.length,avgOnlineMs:rows.reduce((a,b)=>a+b.fg,0)/rows.length};
writeFileSync("runtime/gate-r"+round+".json",JSON.stringify({round,scripts,inputs,summary,rows},null,2));console.log(summary);
const report=await completeFor(c,c.claudeModelDeep,"独立评估本轮实验：收益、代价、最危险的错例、下一轮验证或上线边界。不要把重复次数当成新场景。150字。",JSON.stringify({round,model,summary,failures:rows.filter(r=>r.play!==(r.valid&&r.same)).slice(0,15),scripts: scripts.map(({expected,valid})=>({expected,valid})),inputs,previous:round>1?JSON.parse(readFileSync("runtime/gate-r"+(round-1)+".json","utf8")).summary:null}),"text");
writeFileSync("runtime/gate-r"+round+"-opus.txt",report);console.log(report);
