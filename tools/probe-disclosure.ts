import assert from "node:assert/strict";
import { initialState } from "../src/engine/store.js";
import { normalize } from "../src/engine/normalize.js";
import { resolveKnowledge } from "../src/engine/knowledge.js";
import type { GameState, SpriteId } from "../src/engine/types.js";

function speak(state:GameState, who:SpriteId, text:string, input:string){
  state.present=["shirou",who];
  const output=normalize(state,{playerFit:"story",attracted:[who],beats:[{speakerId:who,text}]},input,0);
  return resolveKnowledge(state,output,[],input);
}
const samples:[
  SpriteId,string,string,boolean
][]=[
 ["kotomine","教会是中立地。在这里，双方都得收手。","这里能动手吗？",true],
 ["kotomine","圣杯会以人命为代价。","它怎样实现愿望？",false],
 ["saber","那是雨后溅在靴子上的黑泥。","靴子上是什么？",true],
 ["saber","那是雨后溅在靴子上的泥。","靴子上是什么？",true],
 ["saber","那是黑泥，圣杯早就被污染了。","杯里是什么？",false],
 ["saber","你可以叫我 Saber。","你是谁？",true],
 ["saber","我是亚瑟王。","你的真名呢？",false],
 ["kotomine","代价由许愿的人承担。你肯签字吗？","登记是什么意思？",true],
];
for(const [who,line,input,expected] of samples){
 const s=initialState();
 const out=speak(s,who,line,input);
 console.log(JSON.stringify({line,expected,actual:!out.interrupted,display:out.scene[0].text}));
}
for(const intro of ["我叫Archer。","我叫 Archer。","你可以叫我 Archer。"]){
 const s=initialState();
 const first=speak(s,"archer",intro,"怎么称呼你？");
 const second=speak(s,"saber","Archer 还在门外。","刚才的人呢？");
 // Saber must actually witness the introduction in this comparison.
 const shared=initialState();shared.present=["shirou","saber","archer"];
 const output=normalize(shared,{playerFit:"story",attracted:["archer"],beats:[{speakerId:"archer",text:intro}]},"怎么称呼你？",0);
 output.present=shared.present;
 resolveKnowledge(shared,output,[],"怎么称呼你？");
 console.log(JSON.stringify({intro,selfIntroShown:!first.interrupted,absentBlocked:second.interrupted,witnessCanAnswer:!speak(shared,"saber","Archer 还在门外。","刚才的人呢？").interrupted}));
 assert.ok(second.interrupted);
}
