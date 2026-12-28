#!/usr/bin/env node
'use strict';
// 프로젝트 시작 설정: 만들 것·쓸 도구·출시 환경을 묻고 다음 파일을 만든다.
//   CLAUDE.md               AI가 지킬 작업 규칙 (기존 파일은 표시 구간만 넣거나 바꿈)
//   .claude/settings.json   deny/ask 권한 규칙 (기존 설정은 그대로 두고 규칙만 합침)
//   지침B.md                 창업자가 직접 보는 확인표 (이미 있으면 지침B.new.md)
//   .guardrail/config.json  답변 저장 (check.js가 출시 환경 기준 항목을 만들 때 씀)
//   .gitignore              .guardrail/ 과 .env 를 추가 (없을 때만)
//
// 사용법
//   대화형:  node src/init.js
//   한 번에: node src/init.js --product "예약 앱" --tools "Supabase, Stripe" --deploy "Vercel"
//            node src/init.js --answers '{"product":"…","tools":"…","deploy":"…"}'
//   옵션:    --project 폴더
//            --plugin      가드레일 플러그인을 쓰는 경우 (/guardrail:init이 넘김) → deny 규칙만
//            --with-hooks  플러그인 없이 settings.json에 훅을 직접 등록 → deny 규칙만
//            (둘 다 없으면 훅이 없는 것으로 보고 deny + ask 규칙을 넣음. ask는 훅이 없을 때의 안전장치)
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { selectItems, loadChecklist } = require('./lib/checklist');
const { POST_MATCHER } = require('./lib/tracked');

const TEMPLATES = path.join(__dirname, '..', 'templates');
const MARK_START = '<!-- guardrail:start -->';
const MARK_END = '<!-- guardrail:end -->';
const QUESTIONS = [
  ['product', '무엇을 만드나요? (예: 미용실 예약 웹앱)'],
  ['tools', '어떤 도구·서비스를 쓰나요? (예: Supabase, Stripe, OpenAI)'],
  ['deploy', '어디에 출시하나요? (예: Vercel, 앱스토어)'],
];

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith('--')) continue;
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) a[k.slice(2)] = true;
    else { a[k.slice(2)] = v; i++; }
  }
  return a;
}

function render(tpl, vars, flags) {
  let out = tpl.replace(/\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, (m, key, body) => (flags.includes(key) ? body : ''));
  out = out.replace(/\{\{(\w+)\}\}/g, (m, key) => (vars[key] !== undefined ? vars[key] : m));
  return out;
}

function mdCell(s) { return String(s).replace(/\|/g, '\\|').replace(/\n/g, ' '); }

function writeClaudeMd(projectDir, section) {
  const file = path.join(projectDir, 'CLAUDE.md');
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, `# 프로젝트 안내 (Claude용)\n\n${section}`, 'utf8');
    return '만듦';
  }
  const cur = fs.readFileSync(file, 'utf8');
  const s = cur.indexOf(MARK_START);
  const e = cur.indexOf(MARK_END);
  if (s >= 0 && e > s) {
    const next = cur.slice(0, s) + section.trimEnd() + cur.slice(e + MARK_END.length);
    fs.writeFileSync(file, next, 'utf8');
    return '가드레일 구간만 새로 씀';
  }
  fs.writeFileSync(file, cur.trimEnd() + '\n\n' + section, 'utf8');
  return '끝에 가드레일 구간 추가';
}

function hookCommand(script) {
  return { type: 'command', command: 'node', args: [path.join(__dirname, script)], timeout: 10 };
}

// includeAsk: 훅이 없을 때만 true. 훅이 있으면 ask는 훅이 띄우고(쉬운 설명 포함),
// settings의 ask 규칙은 오히려 가드레일 설명을 가리므로 넣지 않는다.
function mergeSettings(projectDir, template, { withHooks = false, includeAsk = true } = {}) {
  const dir = path.join(projectDir, '.claude');
  const file = path.join(dir, 'settings.json');
  fs.mkdirSync(dir, { recursive: true });
  let cur = {};
  if (fs.existsSync(file)) {
    try {
      cur = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (_) {
      const alt = path.join(dir, 'settings.guardrail.new.json');
      fs.writeFileSync(alt, JSON.stringify(template, null, 2) + '\n', 'utf8');
      return `기존 파일을 읽을 수 없어 건드리지 않음 → ${path.relative(projectDir, alt)}에 따로 저장`;
    }
  }
  const before = JSON.stringify(cur);
  const details = [];
  if (!cur.$schema) { cur.$schema = template.$schema; details.push('$schema (설정 파일 형식 안내 주소)'); }
  cur.permissions = cur.permissions || {};
  let added = 0;
  const label = { deny: 'deny(막기)', ask: 'ask(물어보기)' };
  const warnings = [];
  if (!includeAsk && Array.isArray(cur.permissions.ask)) {
    const leftover = cur.permissions.ask.filter((r) => template.permissions.ask.includes(r));
    if (leftover.length) warnings.push(`주의: 이미 있는 ask 규칙 ${leftover.length}개가 가드레일 설명을 가릴 수 있어요 (예: ${leftover.slice(0, 2).join(', ')}). 직접 지우는 것을 권해요.`);
  }
  for (const key of includeAsk ? ['deny', 'ask'] : ['deny']) {
    const list = Array.isArray(cur.permissions[key]) ? cur.permissions[key] : [];
    for (const r of template.permissions[key]) {
      if (list.includes(r)) continue;
      list.push(r); added++;
      details.push(`${label[key]} ${r}`);
    }
    cur.permissions[key] = list;
  }
  if (withHooks) {
    cur.hooks = cur.hooks || {};
    const want = {
      PreToolUse: hookCommand('hook-pre.js'),
      PostToolUse: hookCommand('hook-post.js'),
      PostToolUseFailure: hookCommand('hook-post.js'),
    };
    for (const [event, h] of Object.entries(want)) {
      const groups = Array.isArray(cur.hooks[event]) ? cur.hooks[event] : [];
      const exists = groups.some((g) => (g.hooks || []).some((x) => (x.args || []).some((a) => a === h.args[0])));
      if (!exists) {
        groups.push({ matcher: event === 'PreToolUse' ? '*' : POST_MATCHER, hooks: [h] });
        details.push(`훅 ${event} → node ${h.args[0]}`);
      }
      cur.hooks[event] = groups;
    }
  }
  const mode = includeAsk ? 'deny + ask, 가드레일 훅 없이 쓰는 경우' : 'deny만, 확인 창은 가드레일 훅이 띄움';
  if (JSON.stringify(cur) === before) return { summary: `바꾼 것 없음 (이미 같은 규칙이 있음 · ${mode})`, details: warnings };
  fs.writeFileSync(file, JSON.stringify(cur, null, 2) + '\n', 'utf8');
  const hooksAdded = details.filter((d) => d.startsWith('훅 ')).length;
  return { summary: `규칙 ${added}개 추가${hooksAdded ? `, 훅 ${hooksAdded}개 등록` : ''} (${mode} · 기존 설정은 그대로)`, details: [...details, ...warnings] };
}

function writeGuideB(projectDir, content) {
  const file = path.join(projectDir, '지침B.md');
  if (fs.existsSync(file)) {
    const alt = path.join(projectDir, '지침B.new.md');
    fs.writeFileSync(alt, content, 'utf8');
    return '이미 있어서 지침B.new.md로 저장 (비교 후 직접 바꿔 주세요)';
  }
  fs.writeFileSync(file, content, 'utf8');
  return '만듦';
}

function ensureGitignore(projectDir) {
  const file = path.join(projectDir, '.gitignore');
  const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const have = new Set(cur.split(/\r?\n/).map((l) => l.trim()));
  const want = ['.guardrail/', '.env', '.env.*', '!.env.example'];
  const missing = want.filter((l) => !have.has(l));
  if (!missing.length) return { summary: '바꾼 것 없음 (이미 들어 있음)', details: [] };
  const block = (cur && !cur.endsWith('\n') ? '\n' : '') + (cur ? '\n' : '') + '# 가드레일: 비밀 파일과 작업 기록은 올리지 않기\n' + missing.join('\n') + '\n';
  fs.writeFileSync(file, cur + block, 'utf8');
  const why = { '.guardrail/': '가드레일 작업 기록', '.env': '비밀 키 파일', '.env.*': '비밀 키 파일(.env.local 등)', '!.env.example': '예시 파일은 올려도 됨' };
  return {
    summary: `${cur ? '끝에' : '새로 만들고'} ${missing.length}줄 추가 (기존 내용은 그대로)`,
    details: missing.map((l) => `${l}  — ${why[l]}`),
  };
}

// withHooks: settings.json에 훅을 직접 등록 (플러그인 없이 쓸 때)
// plugin: 플러그인이 훅을 제공함 (/guardrail:init 스킬이 넘김)
// 훅이 있으면(둘 중 하나) ask 규칙은 넣지 않는다.
function generate(projectDir, answers, { withHooks = false, plugin = false } = {}) {
  const product = String(answers.product || '').trim() || '(적지 않음)';
  const tools = String(answers.tools || '').trim() || '(적지 않음)';
  const deploy = String(answers.deploy || '').trim() || '(적지 않음)';
  const checklist = loadChecklist();
  const sel = selectItems({ tools: answers.tools, deploy: answers.deploy }, checklist);
  const flags = [...sel.toolKeys, ...sel.deployKeys];
  const vars = { product, tools, deploy };

  fs.mkdirSync(projectDir, { recursive: true });
  const results = {};

  const claudeSection = render(fs.readFileSync(path.join(TEMPLATES, 'CLAUDE.md.tmpl'), 'utf8'), vars, flags);
  results['CLAUDE.md'] = writeClaudeMd(projectDir, claudeSection);

  const settingsTpl = JSON.parse(fs.readFileSync(path.join(TEMPLATES, 'settings.json'), 'utf8'));
  results['.claude/settings.json'] = mergeSettings(projectDir, settingsTpl, { withHooks, includeAsk: !(withHooks || plugin) });

  const rows = sel.items.map((it) => `| ${mdCell(it.when)} | ${mdCell(it.check)} | ${mdCell(it.why)} |`).join('\n');
  const guide = render(fs.readFileSync(path.join(TEMPLATES, 'guide-b.md.tmpl'), 'utf8'), { ...vars, rows }, flags);
  results['지침B.md'] = writeGuideB(projectDir, guide);

  const gdir = path.join(projectDir, '.guardrail');
  fs.mkdirSync(gdir, { recursive: true });
  const config = { product, tools, deploy, toolKeys: sel.toolKeys, deployKeys: sel.deployKeys, created: new Date().toISOString() };
  fs.writeFileSync(path.join(gdir, 'config.json'), JSON.stringify(config, null, 2) + '\n', 'utf8');
  results['.guardrail/config.json'] = '저장';

  results['.gitignore'] = ensureGitignore(projectDir);
  return { results, config, items: sel.items.length };
}

async function ask(questions) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const q = (s) => new Promise((r) => rl.question(`${s}\n> `, r));
  const out = {};
  for (const [key, text] of questions) out[key] = (await q(text)).trim();
  rl.close();
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const projectDir = path.resolve(typeof args.project === 'string' ? args.project : (process.env.CLAUDE_PROJECT_DIR || process.cwd()));
  let answers = {};
  if (typeof args.answers === 'string') answers = JSON.parse(args.answers);
  for (const [key] of QUESTIONS) if (typeof args[key] === 'string') answers[key] = args[key];
  const missing = QUESTIONS.filter(([key]) => answers[key] === undefined);
  if (missing.length) {
    if (!process.stdin.isTTY) {
      process.stderr.write('답변이 부족해요. --product, --tools, --deploy 를 함께 주세요.\n');
      process.exitCode = 1;
      return;
    }
    Object.assign(answers, await ask(missing));
  }
  const { results, config, items } = generate(projectDir, answers, { withHooks: Boolean(args['with-hooks']), plugin: Boolean(args.plugin) });
  const lines = [`가드레일 설정을 마쳤어요. (${projectDir})`, ''];
  for (const [f, r] of Object.entries(results)) {
    const { summary, details = [] } = typeof r === 'string' ? { summary: r } : r;
    lines.push(`- ${f}: ${summary}`);
    for (const d of details) lines.push(`    + ${d}`);
  }
  lines.push('', `감지한 도구: ${config.toolKeys.join(', ') || '없음'} / 출시 환경: ${config.deployKeys.join(', ') || '없음'}`);
  lines.push(`지침B.md 확인 항목: ${items}개`);
  process.stdout.write(lines.join('\n') + '\n');
}

if (require.main === module) {
  main().catch((e) => { process.stderr.write(`설정 중 문제가 생겼어요: ${e.message}\n`); process.exitCode = 1; });
}
module.exports = { generate, render };
