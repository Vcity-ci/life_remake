import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Opt-in HTTP verification; the API key and the player's store are never copied.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mock = process.env.LIFE_CHECK_MOCK === '1';
const currentVersion = 28;
if (process.argv.includes('--server')) {
  const { default: OpenAI } = await import('openai');
  let sequence = 0, act = 0;
  for (const [prototype, api] of [[OpenAI.Chat.Completions.prototype, 'chat'], [OpenAI.Responses.prototype, 'responses']]) {
    const original = prototype.create;
    prototype.create = async function(request, ...args) {
      const number = ++sequence, started = Date.now();
      const target = path.join(process.env.LIFE_CHECK_OUTPUT, `model-${String(number).padStart(4, '0')}.json`);
      try {
        let result;
        if (mock) {
          const tools = request.tools?.map(tool => tool.function ?? tool) ?? [];
          let name = tools[0]?.name, value;
          if (!tools.length) result = api === 'responses'
            ? { output: [{ type: 'message', content: [{ type: 'output_text', text: '你从布衣走到开国，这段人生已经完成最初的志向。' }] }] }
            : { choices: [{ finish_reason: 'stop', message: { content: '你从布衣走到开国，这段人生已经完成最初的志向。' } }] };
          else {
            if (name === 'render_origin') value = { narrative: '你出生于西洲溪村，父母为你遮风挡雨。你身体结实，见到熟悉的人便露出笑容。' };
            else if (name === 'render_background_prose' && tools.length === 1) value = { narrative: '你在家人的照看下慢慢长大。' };
            else if (name === 'render_background_prose') {
              name = act < 2 ? 'render_choice_prose' : 'render_scene_prose';
              value = act === 0 ? { narrative: '伙伴们困在渡口，需要你决定怎样带大家离开。', checkStat: 'physique', difficulty: 'easy', decisionBrief: { question: '怎样带大家脱困？', stakes: '伙伴的安全' },
                options: ['safe', 'balanced', 'risky'].map(id => ({ id, label: id, description: '设法离开渡口' })) }
                : act === 1 ? { narrative: '敌军扼守关口，你需要决定怎样破关。', checkStat: 'intelligence', difficulty: 'normal', decisionBrief: { question: '怎样破关？', stakes: '本部的进军' },
                  options: ['safe', 'balanced', 'risky'].map(id => ({ id, label: id, description: '率部攻破关口' })) }
                : { narrative: act === 2 ? '你带领诸军统一九州，在天阙城建立新朝，成为开国之主。' : '你在建朝后的第一次朝会上同旧伙伴议定赈灾，随后亲自前往受灾郡县察看。', nextClock: 'advance' };
            }
            else if (name === 'render_decision_outcome') value = { narrative: act === 0 ? '你与部众已经在旧渡寨落脚，取得实际驻地。' : '你已统领西洲两城及关道，成为雄踞一方的义军势力。', nextClock: 'advance' };
            else if (name.startsWith('resolve_')) value = { effects: name === 'resolve_background_outcome' ? [] : [{ stat: 'intelligence', direction: 'up', band: 'light' }] };
            else if (name === 'observe_life') { value = { decision: act < 3 ? 'goal_completed' : 'ongoing', evidence: act === 0 ? '主角已取得实际驻地。' : act === 1 ? '主角已成为西洲一方义军。' : act === 2 ? '主角已统一九州，成为新朝开国之主。' : '主角继续其人生。' }; act++; }
            else if (name === 'sync_narrative_continuity') value = { participants: [], locationUpdates: [], abilityUpdates: [], relationshipUpdates: [], identityMerges: [], retirements: [] };
            else if (name === 'curate_narrative_memory') value = { summary: act === 1 ? '你已据旧渡寨，拥有实际驻地和部众。' : '你统领西洲两城及关道，拥有一方义军。' };
            else throw new Error('mock_tool_unexpected:' + name);
            result = api === 'responses' ? { output: [{ type: 'function_call', name, call_id: 'mock', arguments: JSON.stringify(value) }] }
              : { choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id: 'mock', type: 'function', function: { name, arguments: JSON.stringify(value) } }] } }] };
          }
        } else result = await original.call(this, request, ...args);
        await fs.writeFile(target, JSON.stringify({ milliseconds: Date.now() - started, mock, request, result }, null, 2));
        return result;
      } catch (error) {
        await fs.writeFile(target, JSON.stringify({ milliseconds: Date.now() - started, mock, request,
          error: { name: error.name, status: error.status, code: error.code } }, null, 2));
        throw error;
      }
    };
  }
  if (process.env.LIFE_CHECK_RESUME) {
    const { resolveAnonymousSession, saveRun } = await import(pathToFileURL(path.join(root, 'apps/backend/src/store.ts')).href);
    const { session, token } = await resolveAnonymousSession();
    const run = JSON.parse(await fs.readFile(path.resolve(process.env.LIFE_CHECK_RESUME), 'utf8'));
    if (run.narrative.version !== currentVersion || run.storyPackSnapshot?.version !== 5) throw new Error('resume_version_invalid');
    await saveRun(run, session.id);
    process.send?.({ cookie: `reroll_session=${token}` });
  }
  await import(pathToFileURL(path.join(root, 'apps/backend/src/index.ts')).href);
} else {
  const output = path.resolve(process.env.LIFE_CHECK_OUTPUT ?? path.join(root, 'storage', `life-restart-check-${Date.now()}`));
  await fs.mkdir(output, { recursive: true });
  const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'life-restart-'));
  await fs.symlink(path.join(root, 'data'), path.join(sandbox, 'data'), 'junction');
  await fs.symlink(path.join(root, 'skills'), path.join(sandbox, 'skills'), 'junction');
  const port = process.env.LIFE_CHECK_PORT ?? '4027';
  const server = spawn(process.execPath, ['--import', pathToFileURL(path.join(root, 'node_modules/tsx/dist/loader.mjs')).href,
    fileURLToPath(import.meta.url), '--server'], { cwd: sandbox, env: { ...process.env, PORT: port, DEPLOY_MODE: 'local', DEBUG_MODEL_CALLS: '0', LIFE_CHECK_OUTPUT: output },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
  let log = '', cookie = '', runId, status = 'incomplete', lastError;
  server.on('message', message => { if (typeof message.cookie === 'string') cookie = message.cookie; });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', data => { log += data.toString(); });
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function call(route, body) {
    const response = await fetch(`http://127.0.0.1:${port}` + route, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    const data = await response.json();
    if (!response.ok) throw new Error(route + ':' + JSON.stringify(data));
    return data;
  }
  async function snapshot() {
    const store = JSON.parse(await fs.readFile(path.join(sandbox, 'storage/anonymous-game-store.json'), 'utf8'));
    const run = store.runs.find(entry => entry.run.runId === runId)?.run;
    if (run) {
      await fs.writeFile(path.join(output, 'latest-run.json'), JSON.stringify(run, null, 2));
      await fs.writeFile(path.join(output, 'story.txt'), run.turnRecords.map(record => `[${record.age}岁] ${record.narrative}`).join('\n\n') + (run.endingSummary ? '\n\n[结局]\n' + run.endingSummary : ''));
    }
    return run;
  }
  try {
    for (let i = 0; ; i++) { try { await fetch(`http://127.0.0.1:${port}/health`); break; } catch { if (i > 60) throw new Error('server_start_failed'); await delay(500); } }
    await call('/api/meta/bootstrap');
    let key = 'mock-only', baseUrl = 'https://example.invalid';
    if (!mock) {
      const entries = (await fs.readFile(path.join(root, 'Material/ak.txt'), 'utf8')).split(/\r?\n/).filter(line => line.trim());
      const line = entries.find(line => /deepseek/i.test(line));
      const parts = line?.trim().split(/\s+/) ?? [];
      key = parts.find(part => part.startsWith('sk-'));
      baseUrl = parts.find(part => part.startsWith('https://'));
      if (!key || !baseUrl) throw new Error('deepseek_credential_missing');
    }
    const provider = { provider: 'openai-compatible', baseUrl, model: 'deepseek-v4-flash', apiPath: process.env.LIFE_CHECK_API ?? '/chat/completions', temperature: .9,
      maxTokens: 18240, timeoutMs: 60000, reasoningEffort: 'minimal', directorMode: 'auto' };
    await fs.writeFile(path.join(output, 'provider.json'), JSON.stringify({ ...provider, thinking: 'disabled', mock }, null, 2));
    await call('/api/game/env', { clientId: 'life-restart-verification', localApiKey: key, localProviderConfig: provider });
    const start = { clientId: 'life-restart-verification', worldId: 'ancient', storyPackId: process.env.LIFE_CHECK_PACK ?? 'ancient.sovereign-rise', difficultyId: 'casual',
      personaPrompt: '你出身西洲乡里小户，性情直率，珍惜家人与同伴，有改变乱世的志向。', talentPointTotal: 35,
      stats: { intelligence: 7, charisma: 7, family: 7, fortune: 7, physique: 7 }, selectedCardIds: ['e_noble_lineage'] };
    await fs.writeFile(path.join(output, 'start-settings.json'), JSON.stringify({ start, choices: 'check=balanced; survival=seek_help' }, null, 2));
    let payload = process.env.LIFE_CHECK_RESUME ? await call('/api/game/current') : await call('/api/game/start', start); runId = payload.run.runId;
    let afterGoalBaseline;
    for (let turn = 0; turn < Number(process.env.LIFE_CHECK_STEPS ?? 160); turn++) {
      const internal = await snapshot(), run = payload.run;
      await fs.writeFile(path.join(output, 'latest-public.json'), JSON.stringify(payload, null, 2));
      const progress = { turn, age: internal.age, act: internal.narrative.lifeActId, completedActs: internal.narrative.actCanon.length, ended: internal.ended, records: internal.turnRecords.length,
        choice: run.nextMilestoneChoice?.mode, pendingObservation: Boolean(internal.pendingLifeFinalization), pendingProse: Boolean(internal.pendingLifeTurn), goalCompleted: Boolean(internal.goalCompletion) };
      await fs.writeFile(path.join(output, 'progress.json'), JSON.stringify(progress, null, 2)); console.log(JSON.stringify(progress));
      if (internal.narrative.version !== currentVersion || internal.storyPackSnapshot.version !== 5 || internal.storyPackSnapshot.acts?.length !== 3 || internal.storyPackSnapshot.eventFlow || internal.narrative.actRuntime) throw new Error('frozen_module_reentered');
      if (run.ended) { status = 'complete'; break; }
      if (internal.age > 100 && !run.goalCompletion) { status = 'age-limit'; break; }
      if (process.env.LIFE_CHECK_REVIEW_CHOICE === '1' && run.nextMilestoneChoice) { status = 'review-choice'; break; }
      if (process.env.LIFE_CHECK_REVIEW_TURNS && internal.turnRecords.filter(record => record.kind !== 'origin').length >= Number(process.env.LIFE_CHECK_REVIEW_TURNS)) { status = 'review'; break; }
      if (process.env.LIFE_CHECK_REVIEW_ACT && internal.narrative.actCanon.length >= Number(process.env.LIFE_CHECK_REVIEW_ACT)
        && internal.narrative.episodes.some(episode => episode.actId === internal.narrative.lifeActId)) { status = 'review-act'; break; }
      if (await fs.stat(path.join(output, 'STOP')).catch(() => null)) { status = 'stopped-for-review'; break; }
      const body = { runId, requestId: `life:${turn}:${Date.now()}`, action: 'consume' };
      if (run.goalCompletion) {
        afterGoalBaseline ??= internal.turnRecords.length;
        if (!run.goalCompletion.continued) body.action = 'continue_life';
        else if (internal.turnRecords.length > afterGoalBaseline) body.action = 'finish_life';
      }
      if (body.action !== 'consume') { /* Explicit post-goal player operation. */ }
      else if (run.survivalCrisis) Object.assign(body, { action: 'resolve_survival', survivalChoice: 'seek_help', survivalCrisisId: run.survivalCrisis.id });
      else if (run.nextMilestoneChoice) {
        const choice = run.nextMilestoneChoice;
        if (choice.mode !== 'check') throw new Error('non_check_choice');
        const index = internal.nextMilestoneChoice.options.findIndex(option => option.id === 'balanced');
        if (index < 0) throw new Error('balanced_option_missing');
        const option = choice.options[index];
        Object.assign(body, { action: 'decide', decision: option.optionId ?? option.id, decisionAge: choice.age, sceneId: choice.sceneId, sceneRevision: choice.revision });
        await fs.appendFile(path.join(output, 'choices.jsonl'), JSON.stringify({ age: internal.age, mode: choice.mode ?? 'check', option: internal.nextMilestoneChoice.options[index] }) + '\n');
      }
      payload = await call('/api/game/step', body);
    }
    if (status === 'incomplete') throw new Error('verification_step_budget_reached');
  } catch (error) { status = 'failed'; lastError = String(error); console.error(lastError); process.exitCode = 1; }
  finally {
    const final = runId ? await snapshot().catch(() => undefined) : undefined;
    server.kill();
    await fs.writeFile(path.join(output, 'server.log'), log);
    await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ status, mock, runId, age: final?.age, ended: final?.ended,
      actId: final?.narrative.lifeActId, records: final?.turnRecords.length, error: lastError }, null, 2));
    console.log('ARTIFACTS ' + output);
  }
}
