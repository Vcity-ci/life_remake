import express from "express";
import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import { completeLifeStoryPack, type NarrativeContext } from "./ai.js";
import { loadNarrativeWorldDefinition } from "./content.js";
import { createLocalIfLibrary, localIfAuthoringSchema, withLocalIfBackground } from "./local-if-library.js";

interface Dependencies {
  enabled: boolean;
  library: ReturnType<typeof createLocalIfLibrary>;
  context: (req: express.Request) => Promise<NarrativeContext>;
  acquireSlot: () => Promise<() => void>;
}

export function createLocalIfRouter({ enabled, library, context, acquireSlot }: Dependencies): express.Router {
  const router = express.Router();
  router.use((_req, res, next) => {
    if (!enabled) { res.status(403).json({ error: "local_if_disabled", message: "创作广场仅在本地版开放。" }); return; }
    next();
  });
  const handle = (action: express.RequestHandler): express.RequestHandler => (req,res,next) => {
    Promise.resolve(action(req,res,next)).catch(error => {
      const code = error instanceof Error ? error.message : "local_if_failed";
      if (error instanceof ZodError || /life_story_pack_invalid/.test(code)) { res.status(400).json({error:"local_if_invalid",message:"作品内容不完整或格式无效，请检查后重试。"}); return; }
      const messages: Record<string,string> = {
        local_if_not_found:"本地作品不存在。", local_if_world_not_found:"所选世界不可用。",
        local_if_already_exists:"这个作品已经保存，请另存新作品。", missing_game_environment_config:"请先在设置中连接模型服务。"
      };
      res.status(code === "local_if_not_found" ? 404 : code === "local_if_already_exists" ? 409 : messages[code] ? 400 : 503)
        .json({error: messages[code] ? code : "local_if_failed",message:messages[code] ?? "创作暂未完成，请保留当前内容后重试。"});
    });
  };
  router.get("/",handle(async (_req,res) => { res.json({ works: await library.list() }); }));
  router.post("/generate",handle(async (req,res) => {
    const input=localIfAuthoringSchema.parse(req.body);
    const base=await loadNarrativeWorldDefinition(input.worldId,{lifeRestart:true});
    if(!base)throw new Error("local_if_world_not_found");
    const ctx=await context(req), release=await acquireSlot();
    try {
      const storyPack=await completeLifeStoryPack({id:`local.${randomUUID()}`,revision:"1.0.0",finalGoal:input.finalGoal,
        lifeIdea:input.lifeIdea,encounters:input.encounters,draft:input.style ? {style:input.style} : undefined},withLocalIfBackground(base,input),ctx);
      res.json({storyPack,...(input.worldBackground !== undefined ? {worldBackground:input.worldBackground} : {})});
    } finally { release(); }
  }));
  router.post("/",handle(async(req,res)=>{ res.status(201).json(await library.save(req.body)); }));
  router.get("/:id",handle(async(req,res)=>{
    const work=await library.get(req.params.id); if(!work)throw new Error("local_if_not_found");
    const base=work.worldBackground !== undefined ? await loadNarrativeWorldDefinition(work.storyPack.worldId,{lifeRestart:true}) : undefined;
    res.json({...work,...(base ? {world:withLocalIfBackground(base,work)} : {})});
  }));
  router.delete("/:id",handle(async(req,res)=>{ await library.delete(req.params.id); res.status(204).end(); }));
  return router;
}
