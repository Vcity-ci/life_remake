import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import OpenAI from "openai";
import { createLocalIfLibrary, withLocalIfBackground } from "./local-if-library.js";
import { createLocalIfRouter } from "./local-if-router.js";
import { loadNarrativeWorldDefinition } from "./content.js";
import { loadNarrativeStoryPack } from "./story-packs.js";
import { LIFE_STORY_AUTHORING_SYSTEM, LIFE_STORY_SETTINGS_SYSTEM } from "./life-story-authoring.js";

async function fixture(t: {after: (fn: () => Promise<void>) => void}) {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),"local-if-test-"));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const world=(await loadNarrativeWorldDefinition("ancient",{lifeRestart:true}))!;
  const original=(await loadNarrativeStoryPack(world,"ancient.sovereign-rise",{lifeRestart:true}))!;
  const storyPack={...original,id:`local.${randomUUID()}`,revision:"1.0.0"};
  storyPack.acts=storyPack.acts.map((act,i)=>({...act,id:`${storyPack.id}.act-${i+1}`})) as typeof storyPack.acts;
  return {directory,world,original,preview:{storyPack,worldBackground:"孤岛诸城依靠风帆往来，青铜灯塔照亮海路。"},library:createLocalIfLibrary(directory)};
}

test("作品原子保存、并发重试与重启读取；不受匿名会话或发布目录影响",async t=>{
  const f=await fixture(t), before=JSON.stringify(f.original);
  const [a,b]=await Promise.all([f.library.save(f.preview),f.library.save(f.preview)]);
  assert.deepEqual(a,b); assert.deepEqual(await createLocalIfLibrary(f.directory).get(a.storyPack.id),a);
  assert.equal((await f.library.list())[0].source,"local");
  assert.deepEqual((await fs.readdir(f.directory)),[`${a.storyPack.id}.json`]);
  assert.equal(JSON.stringify((await loadNarrativeStoryPack(f.world,f.original.id,{lifeRestart:true}))!),before);
  await assert.rejects(f.library.save({...f.preview,storyPack:{...f.preview.storyPack,name:"另一次覆盖"}}),/already_exists/);
});

test("保存只接受IF5和作者背景，不接收凭据、旧字段、跨目录路径或世界错配",async t=>{
  const f=await fixture(t);
  await assert.rejects(f.library.save({...f.preview,apiKey:"never-stored"}));
  await assert.rejects(f.library.save({...f.preview,storyPack:{...f.preview.storyPack,id:"../overwrite"}}));
  await assert.rejects(f.library.save({...f.preview,storyPack:{...f.preview.storyPack,setting:"旧根素材"}}));
  await assert.rejects(f.library.save({...f.preview,storyPack:{...f.preview.storyPack,worldId:"unknown"}}));
  await assert.rejects(f.library.get("../data"),/not_found/);
  assert.deepEqual(await f.library.list(),[]);
});

test("自创背景按本局快照使用，删除作品后已取得内容不变，基础规则保持",async t=>{
  const f=await fixture(t), work=await f.library.save(f.preview);
  const snapshot=structuredClone(work), world=withLocalIfBackground(f.world,snapshot);
  assert.equal(world.storyBible,f.preview.worldBackground); assert.notEqual(f.world.storyBible,world.storyBible);
  assert.deepEqual(world.progression,f.world.progression);
  await f.library.delete(work.storyPack.id);
  assert.equal(await f.library.get(work.storyPack.id),undefined);
  assert.equal(withLocalIfBackground(f.world,snapshot).storyBible,f.preview.worldBackground);
});

for(const apiPath of ["/chat/completions","/responses"] as const) test("local创作HTTP复用原补缺请求，保存不重复生成："+apiPath,async t=>{
  const f=await fixture(t); let calls=0,released=0;
  const payload={name:"海路开拓者",tagline:"向风而行",summary:"探索岛链",style:"明快豪迈",acts:f.preview.storyPack.acts.map(({label,setting,development,goal})=>({label,setting,development,goal}))};
  t.mock.method(apiPath==="/responses"?OpenAI.Responses.prototype:OpenAI.Chat.Completions.prototype,"create",async(request:any)=>{
    calls++;
    assert.equal(request.instructions??request.messages[0].content,calls===1?LIFE_STORY_AUTHORING_SYSTEM:LIFE_STORY_SETTINGS_SYSTEM);
    const user=request.input?.[0].content??request.messages[1].content;
    assert.match(user,/孤岛诸城/);assert.match(user,/主角建立海上联盟。/);
    if(calls===1)assert.match(user,/从孤岛少年到联盟领袖/);
    assert.doesNotMatch(user,/已提交的实际经历|命运档案/);
    const name=calls===1?"plan_life_development":"create_life_settings";
    const {style:_style,...root}=payload;
    const raw=calls===1?{...root,acts:payload.acts.map(({setting:_setting,...act})=>act)}:{acts:payload.acts.map(({setting})=>({setting}))};
    return apiPath==="/responses"?{output:[{type:"function_call",name,call_id:"test",arguments:JSON.stringify(raw)}]}
      :{choices:[{message:{tool_calls:[{id:"test",type:"function",function:{name,arguments:JSON.stringify(raw)}}]}}]};
  });
  const app=express();app.use(express.json());app.use("/api/game/local-if",createLocalIfRouter({enabled:true,library:f.library,
    context:async()=>({apiKey:"mock-only",providerConfig:{provider:"openai-compatible",baseUrl:"https://example.invalid",model:"mock-model",apiPath,temperature:.9,maxTokens:4000,timeoutMs:1000},promptPack:{}}),
    acquireSlot:async()=>()=>{released++;}}));
  const server=app.listen(0,"127.0.0.1"); await once(server,"listening");t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  const url=`http://127.0.0.1:${(server.address() as {port:number}).port}/api/game/local-if`;
  const generated=await fetch(url+"/generate",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({worldId:"ancient",worldBackground:f.preview.worldBackground,finalGoal:"主角建立海上联盟。",lifeIdea:"从孤岛少年到联盟领袖",style:"作者文风"})});
  assert.equal(generated.status,200);const result=await generated.json() as typeof f.preview;
  assert.equal(result.storyPack.acts[2].goal,"主角建立海上联盟。");assert.equal(result.storyPack.style,"作者文风");
  assert.deepEqual(await f.library.list(),[]);
  for(let i=0;i<2;i++)assert.equal((await fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(result)})).status,201);
  assert.equal(calls,2);assert.equal(released,1);
  const detail=await (await fetch(url+"/"+result.storyPack.id)).json() as {world:{storyBible:string}};
  assert.equal(detail.world.storyBible,f.preview.worldBackground);
});

test("cloud在任何文件读取和模型调用之前拒绝全部本地作品接口",async t=>{
  const f=await fixture(t);
  for(const name of ["list","get","save","delete"] as const)t.mock.method(f.library,name,()=>{throw new Error("must_not_access_library");});
  const app=express();app.use(express.json());app.use("/api/game/local-if",createLocalIfRouter({enabled:false,library:f.library,
    context:async()=>{throw new Error("must_not_call_model");},acquireSlot:async()=>{throw new Error("must_not_acquire");}}));
  const server=app.listen(0,"127.0.0.1");await once(server,"listening");t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  const base=`http://127.0.0.1:${(server.address() as {port:number}).port}/api/game/local-if`;
  for(const [method,suffix] of [["GET",""],["GET","/anything"],["POST",""],["POST","/generate"],["DELETE","/anything"]]){
    const response=await fetch(base+suffix,{method});assert.equal(response.status,403);
    assert.match(await response.text(),/local_if_disabled/);
  }
});
