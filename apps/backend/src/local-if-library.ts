import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { LocalIfPreview, LocalIfWork, NarrativeWorldDefinition, PublicStoryPackOption } from "@reroll/shared";
import { loadNarrativeWorldDefinition } from "./content.js";
import { validateNarrativeStoryPack, toPublicStoryPackOption } from "./story-packs.js";
import { resolveProjectRoot } from "./project-root.js";

const text = z.string().min(1).max(40000).refine(value => Boolean(value.trim()));
const act = z.object({ id: text, label: text, setting: text, development: text, goal: text }).strict();
const pack = z.object({ version: z.literal(5), id: z.string().regex(/^local\.[0-9a-f-]{36}$/), revision: text,
  worldId: text, name: text, tagline: text, summary: text, style: text.optional(), acts: z.tuple([act, act, act]) }).strict();
export const localIfPreviewSchema = z.object({ storyPack: pack, worldBackground: text.optional() }).strict();
export const localIfAuthoringSchema = z.object({ worldId: z.string().min(1).max(160), finalGoal: text,
  worldBackground: text.optional(), lifeIdea: z.string().max(40000).optional(), encounters: z.string().max(40000).optional(), style: text.optional() }).strict();

export function withLocalIfBackground(world: NarrativeWorldDefinition, content?: { worldBackground?: string }): NarrativeWorldDefinition {
  return { ...structuredClone(world), ...(content?.worldBackground !== undefined ? { storyBible: content.worldBackground } : {}) };
}

export function createLocalIfLibrary(directory = path.join(resolveProjectRoot(import.meta.url), "storage/local-if")) {
  const file = (id: string): string => {
    if (!/^local\.[0-9a-f-]{36}$/.test(id)) throw new Error("local_if_not_found");
    return path.join(directory, `${id}.json`);
  };
  async function validate(input: unknown): Promise<LocalIfPreview> {
    const parsed = localIfPreviewSchema.parse(input);
    const world = await loadNarrativeWorldDefinition(parsed.storyPack.worldId, { lifeRestart: true });
    if (!world) throw new Error("local_if_world_not_found");
    return { ...parsed, storyPack: validateNarrativeStoryPack(parsed.storyPack, world, { lifeRestart: true }) };
  }
  async function get(id: string): Promise<LocalIfWork | undefined> {
    let raw: string;
    try { raw = await fs.readFile(file(id), "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
    const { createdAt, ...content } = JSON.parse(raw);
    if (!Number.isFinite(createdAt)) throw new Error("local_if_record_invalid");
    const valid = await validate(content);
    if (valid.storyPack.id !== id) throw new Error("local_if_record_invalid");
    return { ...valid, createdAt };
  }
  return {
    get,
    async list(): Promise<Array<PublicStoryPackOption & { source: "local"; createdAt: number }>> {
      const entries = await fs.readdir(directory).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return []; throw error;
      });
      const works = await Promise.all(entries.filter(name => /^local\.[0-9a-f-]{36}\.json$/.test(name)).map(async name => {
        try { return await get(name.slice(0, -5)); }
        catch { console.error("[local-if:invalid-record]", { file: name }); return undefined; }
      }));
      return works.filter((work): work is LocalIfWork => Boolean(work)).sort((a,b) => b.createdAt-a.createdAt)
        .map(work => ({ ...toPublicStoryPackOption(work.storyPack), source: "local", createdAt: work.createdAt }));
    },
    async save(input: unknown): Promise<LocalIfWork> {
      const valid = await validate(input);
      const previous = await get(valid.storyPack.id);
      if (previous) {
        if (JSON.stringify({ storyPack: previous.storyPack, worldBackground: previous.worldBackground }) !== JSON.stringify(valid)) throw new Error("local_if_already_exists");
        return previous;
      }
      const work = { ...valid, createdAt: Date.now() };
      await fs.mkdir(directory, { recursive: true });
      const temporary = path.join(directory, `${randomUUID()}.tmp`);
      try {
        await fs.writeFile(temporary, JSON.stringify(work, null, 2), { flag: "wx" });
        // A hard link publishes the complete file atomically and never overwrites an existing work.
        try { await fs.link(temporary, file(valid.storyPack.id)); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; return await this.save(valid); }
      } finally { await fs.unlink(temporary).catch(() => undefined); }
      return work;
    },
    async delete(id: string): Promise<void> { await fs.unlink(file(id)).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; }); }
  };
}
