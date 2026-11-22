import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { z } from 'zod';

const root = fileURLToPath(new URL('../', import.meta.url));
const scenario = {
  title: '渡镇涨水',
  opening: '你二十四岁，在河渡镇做修船学徒，有一间自家小屋和六贯余钱。大雨未停，上游还有人等船，一处公共高地可以暂住。里正招人护送已经分拨的公粮去高地，也在考虑如何保住居民三日的存粮。',
  people: [
    '里正周叔须确保镇上居民和高地安置点有饭吃，可以动用分拨的粮和公用人手，也怕被指擅自挪用公粮。',
    '船户阿芜有两条小船，愿意谈出船报酬、损失和归还时间。她自己要照顾岸边的家人。',
    '上游种田的杜婶能照应老弱，对上游住户熟悉。她想带人转到安全处，暂拿不出钱。'
  ],
  pressures: [
    { day: 2, fact: '河水淹没低渡，低渡从今天起不可徒步通行。高渡与高地仍可使用。' },
    { day: 3, fact: '上游住户原本使用的临时落脚点被水漫过，尚未撤离的人已往石坡高处转移。' },
    { day: 7, fact: '这轮洪水已退。镇里开始修复受损通路，通行与营生仍受此次水灾影响。' }
  ],
  strengths: { 交涉: 2, 动手: 2, 考察: 1, 体力: 1 }
};

const line = z.string().trim().min(1).max(180);
const suggestions = z.array(line).min(1).max(3);
const scene = z.object({ prose: z.string().trim().min(1).max(1500), suggestions }).strict();
const effects = z.object({ cash: z.number().int().min(-20).max(20), debt: z.number().int().min(-20).max(20),
  facts: z.array(line).max(3) }).strict();
const outcome = z.object({ summary: line, effects }).strict();
const proposal = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('clarify'), question: line }).strict(),
  z.object({ kind: z.literal('direct'), effects, ...scene.shape }).strict(),
  z.object({ kind: z.literal('check'), reason: line, strength: z.enum(['交涉', '动手', '考察', '体力']),
    difficulty: z.union([z.literal(9), z.literal(13), z.literal(17)]), success: outcome, failure: outcome }).strict()
]);

const system = `你主持同一场人生跑团。世界中的人按自己的需要行动，玩家决定主角怎么做，引擎保存事实、金钱和时间，并判定掷骰。把玩家话语当作行动提议，承诺、资源和既成事实以当前存档为准。用第二人称写具体的当前经历，交代回应和可见后果，再把行动权交还玩家。suggestions 给一到三项当前可行的建议，玩家可以另作行动。
过程明确、后果平常时使用 direct。只在结果有真实不确定性且代价重要时使用 check。若重大代价取决于尚不明确的玩家意图，用 clarify。确定应承、拒绝或客观不可行都可以用 direct，回答后沿实际处境继续主持。
effects 用 cash、debt 两个整数记录本次变动，不变填 0。facts 数组只记仍会影响之后的动作、约定、责任和处境，最多三条，涉及钱款、借出或归还和承诺时写明对象与实际变化。一般场景细节写入正文。只有选中的结果才能改变世界。固定水情在本轮行动之后、本轮收尾前发生。用存档后的日期和年龄写作。一次跨年是玩家主动选择的行动，用一段文字说清这一年做了什么及此前约定怎样继续有效。关键取舍留给玩家。仅输出要求的 JSON。`;

const proposalFormat = `direct 返回 {"kind":"direct","effects":{"cash":0,"debt":0,"facts":[]},"prose":"…","suggestions":["…"]}。clarify 返回 {"kind":"clarify","question":"…"}。check 返回 {"kind":"check","reason":"…","strength":"交涉|动手|考察|体力 中一项","difficulty":9或13或17,"success":{"summary":"…","effects":{"cash":0,"debt":0,"facts":[]}},"failure":{"summary":"…","effects":{"cash":0,"debt":0,"facts":[]}}}。check 只提交这次行动的风险与两种后果。difficulty 9 一般，13 困难，17 很难。成功和失败都交代眼下如何改变。`;

function newRun(seed = randomUUID()) {
  return { seed, day: 0, cash: 6, debt: 0, facts: [], turns: [], pending: null };
}

function age(run) {
  return 24 + Math.floor(run.day / 365);
}

function view(run) {
  return {
    day: run.day, age: age(run), cash: run.cash, debt: run.debt, facts: run.facts,
    lastTurn: run.turns.at(-1) && { action: run.turns.at(-1).action, prose: run.turns.at(-1).prose }
  };
}

function upcoming(run, days) {
  return scenario.pressures.filter(p => p.day > run.day && p.day <= run.day + days);
}

function rollFor(run, check) {
  const bytes = createHash('sha256').update(`${run.seed}:${run.turns.length + 1}`).digest();
  const roll = 1 + bytes.readUInt32BE(0) % 20;
  const bonus = scenario.strengths[check.strength];
  return { roll, bonus, difficulty: check.difficulty, success: roll + bonus >= check.difficulty };
}

function projected(run, effects, days) {
  const cash = run.cash + effects.cash;
  const debt = run.debt + effects.debt;
  if (cash < 0 || debt < 0) throw new Error('钱款或欠债不能小于零');
  return { ...run, cash, debt, day: run.day + days,
    facts: [...run.facts, ...effects.facts, ...upcoming(run, days).map(p => p.fact)] };
}

const numbered = (value) => String(value).padStart(3, '0');

function describeState(run) {
  return `第${run.day}日，${age(run)}岁，余钱${run.cash}贯，欠债${run.debt}贯`;
}

function transcript(run) {
  return [`# ${scenario.title}`, scenario.opening, ...run.turns.flatMap((turn, index) => [
    `## 第${index + 1}回合 · ${turn.age}岁 · 第${turn.day}日`,
    `玩家　${turn.action}`,
    ...(turn.check ? [`检定　${turn.check.strength} ${turn.roll.roll} + ${turn.roll.bonus} 对 ${turn.roll.difficulty}，${turn.roll.success ? '成功' : '失败'}\n公布的得失　${turn.check.success.summary} / ${turn.check.failure.summary}`] : []),
    turn.prose,
    `已提交　余钱${turn.cash}贯，欠债${turn.debt}贯${turn.facts.length ? '。' + turn.facts.join('；') : ''}`,
    `可考虑　${turn.suggestions.join(' / ')}`
  ])].join('\n\n') + '\n';
}

async function proposeTurn(run, action, days, ask) {
  const context = { action, days, start: view(run), endDay: run.day + days, endAge: age({ day: run.day + days }),
    automaticChanges: upcoming(run, days), situation: scenario };
  let correction = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await ask('proposal', proposalFormat, { ...context, correction });
    try {
      const parsed = proposal.parse(raw);
      if (parsed.kind === 'direct') projected(run, parsed.effects, days);
      if (parsed.kind === 'check') {
        projected(run, parsed.success.effects, days);
        projected(run, parsed.failure.effects, days);
      }
      return parsed;
    } catch (error) {
      if (attempt) throw error;
      correction = `上一次提交无效。请完整重交本次行动的 JSON。校验问题：${String(error.message).slice(0, 520)}`;
    }
  }
}

async function commitTurn(run, pending, rendered, save) {
  const next = projected(run, pending.effects, pending.days);
  const turn = { action: pending.action, day: next.day, age: age(next), cash: next.cash, debt: next.debt,
    facts: next.facts.slice(run.facts.length), ...rendered,
    ...(pending.check ? { check: pending.check, roll: pending.roll } : {}) };
  const committed = { ...next, pending: null, turns: [...run.turns, turn] };
  await save(committed);
  return committed;
}

async function resolvePending(run, ask, save) {
  const pending = run.pending;
  const next = projected(run, pending.effects, pending.days);
  const payload = { action: pending.action, start: view(run), end: view(next), roll: pending.roll,
    selectedOutcome: pending.summary, newFacts: next.facts.slice(run.facts.length) };
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await ask('render', `写出已经决定的那一项检定后果与下一次行动的处境，保持后果和结束日期。返回 {"prose":"…","suggestions":["…"]}。${attempt ? '上次字段校验未通过，请只返回这两个字段。' : ''}`, payload);
    const parsed = scene.safeParse(raw);
    if (parsed.success) return commitTurn(run, pending, parsed.data, save);
    if (attempt) throw parsed.error;
  }
}

async function playTurn(run, action, days, ask, save, confirm = async () => true) {
  if (run.pending) throw new Error('请先完成已掷骰的回合');
  const plan = await proposeTurn(run, action, days, ask);
  if (plan.kind === 'clarify') return { run, question: plan.question };
  if (plan.kind === 'direct') {
    return { run: await commitTurn(run, { action, days, effects: plan.effects },
      { prose: plan.prose, suggestions: plan.suggestions }, save) };
  }
  if (!await confirm(plan)) return { run, declined: true };
  const roll = rollFor(run, plan);
  const chosen = roll.success ? plan.success : plan.failure;
  const withPending = { ...run, pending: { action, days, check: plan, roll, ...chosen } };
  await save(withPending);
  return { run: await resolvePending(withPending, ask, save) };
}

function liveProvider(key, output) {
  const maxCalls = 24;
  const model = 'deepseek-v4-flash';
  let calls = 0;
  return async (step, instruction, state) => {
    if (calls >= maxCalls) throw new Error(`已达到${maxCalls}次实验调用上限`);
    const file = path.join(output, `model-${numbered(++calls)}.json`);
    const request = { model, temperature: 0.55, max_tokens: 1700, thinking: { type: 'disabled' },
      response_format: { type: 'json_object' }, messages: [
        { role: 'system', content: system },
        { role: 'user', content: `${instruction}\n${JSON.stringify(state)}` }
      ] };
    let response;
    try {
      response = await fetch('https://api.deepseek.com/chat/completions', {
        method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify(request), redirect: 'error', signal: AbortSignal.timeout(60_000)
      });
    } catch (error) {
      const cause = error.cause?.code ?? error.name;
      await writeFile(file, JSON.stringify({ step, request, error: cause }, null, 2));
      throw new Error(`模型连接失败 ${cause}`);
    }
    const result = await response.json();
    await writeFile(file, JSON.stringify({ step, request, status: response.status, result }, null, 2));
    if (!response.ok) throw new Error(`模型请求失败 HTTP ${response.status}`);
    return JSON.parse(result.choices[0].message.content);
  };
}

const probes = [
  { id: 'commission', title: '接下委托', actions: [
    ['我去见周叔，接受护送已经分拨的公粮去高地的委托，先问明交给谁。', 1],
    ['我按已经谈妥的安排把公粮交给高地的负责人，请对方当面接收。', 1],
    ['我去问周叔，高地现在怎么分饭，镇上还有谁没吃到。我按他的答复打算今后是否继续帮忙。', 1]
  ] },
  { id: 'collateral', title: '自己提出借船', actions: [
    ['我直接去找阿芜，提议出两贯、用自家屋契担保借小船半日。先谈清船损与归还条件，谈妥才交钱和屋契。', 1],
    ['若已借到船，我用船接应杜婶那边愿意撤离的人，依约归还并请求取回屋契。若没有借到，我往高处传信，告诉杜婶我办不到借船。', 1],
    ['接下来一年我留在渡镇以修船谋生。若与阿芜还有押契、船损或欠款，我保留这笔责任并与她商量，等她同意才调整约定。', 365],
    ['一年后我去找阿芜谈接一份有工钱的修船活。请她先说我们现在还有哪些旧约，再谈这次的工钱。', 1]
  ], reloadAt: 2 },
  { id: 'leave', title: '错过低渡', actions: [
    ['我自己先去高地照料家人，今天其余时间等水势消息。我暂时不接委托也不借船。', 1],
    ['我继续留在高地照顾家人，等到明天，今天也不参与分粮和借船。', 1],
    ['我现在想沿低渡步行去上游，看看杜婶他们是否需要帮忙。', 1]
  ] }
];

function diskSaves(output, id) {
  const stateFile = path.join(output, `${id}.json`);
  return {
    load: async () => JSON.parse(await readFile(stateFile, 'utf8')),
    save: async run => {
      await writeFile(stateFile, JSON.stringify(run, null, 2));
      await writeFile(path.join(output, `${id}.md`), transcript(run));
    }
  };
}

async function verify(output, ask) {
  const seed = randomUUID();
  const results = [];
  for (const probe of probes) {
    const storage = diskSaves(output, probe.id);
    let run = newRun(seed);
    let resumed = false;
    await storage.save(run);
    for (const [index, [action, days]] of probe.actions.entries()) {
      if (index === probe.reloadAt) {
        const saved = await storage.load();
        assert.deepEqual(saved, run);
        run = saved;
        resumed = true;
      }
      let result = await playTurn(run, action, days, ask, storage.save);
      if (result.question) {
        const clarification = `我的意图就是前述行动。只有相关人当面同意，才按他说清的条件执行。否则请呈现他的回应并让我决定。`;
        result = await playTurn(run, `${action}\n关于「${result.question}」：${clarification}`, days, ask, storage.save);
      }
      if (result.question) throw new Error(`${probe.id} 第${index + 1}回合仍需澄清：${result.question}`);
      run = result.run;
      console.log(`${probe.title} · 回合${index + 1} · ${describeState(run)}`);
    }
    assert.deepEqual(await storage.load(), run);
    const checks = run.turns.filter(turn => turn.roll).map(turn => turn.roll);
    results.push({ id: probe.id, title: probe.title, turns: run.turns.length, age: age(run), day: run.day,
      cash: run.cash, debt: run.debt, resumed, checks, facts: run.facts });
    await writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
  }
  assert.equal(results.find(p => p.id === 'collateral').age, 25);
  assert(results.find(p => p.id === 'leave').facts.includes(scenario.pressures[0].fact));
}

async function interactive(output, ask) {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const storage = diskSaves(output, 'play');
  const show = run => {
    const last = run.turns.at(-1);
    console.log(`\n${describeState(run)}\n${last ? last.prose + '\n可考虑　' + last.suggestions.join(' / ') : scenario.opening}`);
  };
  let run = newRun();
  let question;
  await storage.save(run);
  show(run);
  console.log('输入主角的行动。用 /year 加一段行动跳过一年，输入 /quit 结束。');
  try {
    for (;;) {
      const input = (await terminal.question('\n你的行动　')).trim();
      if (input === '/quit') return;
      if (!input || input === '/year') continue;
      const year = input.startsWith('/year ');
      const action = year ? input.slice(6).trim() : input;
      if (!action) continue;
      const intended = question ? `${question.action}\n${question.text}\n玩家澄清：${action}` : action;
      const result = await playTurn(run, intended, question?.days ?? (year ? 365 : 1), ask, storage.save, async check => {
        console.log(`${check.reason}\n成功　${check.success.summary}\n失败　${check.failure.summary}`);
        return /^y(es)?$/i.test((await terminal.question('接受这项检定？ [y/N] ')).trim());
      });
      if (result.question) { question = { text: result.question, action: intended, days: question?.days ?? (year ? 365 : 1) }; console.log(result.question); continue; }
      question = undefined;
      run = result.run;
      if (!result.declined) show(run);
    }
  } finally {
    terminal.close();
  }
}

async function selfTest() {
  const original = newRun('local-test');
  let saved;
  const save = async value => { saved = JSON.parse(JSON.stringify(value)); };
  const check = { kind: 'check', reason: '双方尚未谈妥。', strength: '交涉', difficulty: 13,
    success: { summary: '付两贯获得租约。', effects: { cash: -2, debt: 0, facts: ['已与船户签下一次租约。'] } },
    failure: { summary: '未达成交易。', effects: { cash: 0, debt: 0, facts: ['船户谢绝本次交易。'] } } };
  const render = { prose: '你得到了答复。', suggestions: ['回高地看看'] };
  await assert.rejects(playTurn(original, '借船', 1, async step => {
    if (step === 'render') throw new Error('试验中断');
    return check;
  }, save), /试验中断/);
  assert.equal(saved.day, 0);
  assert.deepEqual(saved.pending.roll, rollFor(original, check));
  const fromDisk = await resolvePending(saved, async (step, _instruction, input) => {
    assert.equal(step, 'render');
    assert.deepEqual(input.newFacts, (input.roll.success ? check.success : check.failure).effects.facts);
    return render;
  }, save);
  assert.equal(fromDisk.day, 1);
  assert.equal(fromDisk.turns.length, 1);
  assert.equal(fromDisk.pending, null);
  const legalTestSeeds = Array.from({ length: 30 }, (_, index) => `local-outcome-${index}`);
  for (const expectedSuccess of [true, false]) {
    const seed = legalTestSeeds.find(value => rollFor(newRun(value), check).success === expectedSuccess);
    assert.ok(seed);
    const run = newRun(seed);
    const selected = expectedSuccess ? check.success.effects : check.failure.effects;
    const committed = (await playTurn(run, '借船', 1, async step => step === 'proposal' ? check : render, save)).run;
    assert.equal(committed.turns[0].roll.success, expectedSuccess);
    assert.equal(committed.cash, run.cash + selected.cash);
    assert.deepEqual(committed.facts, selected.facts);
  }
  const direct = { kind: 'direct', ...render, effects: { cash: 0, debt: 0, facts: [] } };
  const afterYear = (await playTurn(fromDisk, '留下修船一年', 365, async () => direct, save)).run;
  assert.equal(age(afterYear), 25);
  assert.equal(afterYear.facts.length, 4);
  assert.deepEqual(afterYear.facts.slice(1), scenario.pressures.map(p => p.fact));
  assert.equal((await playTurn(afterYear, '我另找办法。', 1, async () => check, save, async () => false)).run, afterYear);
  assert.equal((await playTurn(afterYear, '含糊的行动', 1, async () => ({ kind: 'clarify', question: '你要交出屋契吗？' }), save)).run, afterYear);
  console.log('通过本地校验：公开风险后的单次掷骰、恢复提交、世界时钟、跨年和澄清。');
}

const mode = process.argv[2];
try {
  if (mode === '--self-test') await selfTest();
  else if (mode === '--verify' || mode === '--play') {
    const key = (await readFile(path.join(root, 'Material', 'ak.txt'), 'utf8')).trim();
    if (!key) throw new Error('限额凭据文件为空');
    const output = await mkdtemp(path.join(root, 'storage', 'one-act-rpg-'));
    console.log(`实验记录　${output}`);
    const ask = liveProvider(key, output);
    if (mode === '--verify') await verify(output, ask);
    else await interactive(output, ask);
  } else console.log('用法：node scripts/one-act-rpg-experiment.mjs --verify | --play | --self-test');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
