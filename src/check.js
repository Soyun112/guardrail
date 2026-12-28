#!/usr/bin/env node
'use strict';
// 배포 전 확인 목록을 마크다운으로 만든다.
//   사용법: node src/check.js [--project 폴더] [--review 코드점검결과.txt] [--out 파일.md]
//   --review를 안 주면 .guardrail/security-review.txt가 있을 때 그것을 읽는다.
// 항목마다 '왜 나왔나'를 붙인다: 기록 / 코드 점검 / 출시 환경
const fs = require('fs');
const path = require('path');
const { readLog, guardrailDir } = require('./lib/io');
const { OUTCOME } = require('./lib/pairing');
const { loadChecklist } = require('./lib/checklist');
const { loadRules } = require('./lib/rules');
const { collectItems, reqText, code } = require('./lib/items');

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k.startsWith('--')) { a[k.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true; }
  }
  return a;
}

// 순수 함수: 입력 → 마크다운
function buildReport({ entries = [], config = null, review = null, rules = loadRules(), checklist = loadChecklist(), now = new Date() }) {
  const titles = Object.fromEntries(rules.rules.map((r) => [r.id, r.title]));
  const { records, items } = collectItems({ entries, config, review, titles, checklist });

  // 요약
  const count = (o) => records.filter((r) => r.outcome === o).length;
  const lines = [];
  lines.push('# 배포 전 확인 목록', '');
  lines.push(`만든 시각: ${now.toISOString().slice(0, 16).replace('T', ' ')} (UTC)`, '');
  lines.push('## 요약', '');
  const tracked = records.length - count(OUTCOME.NOT_TRACKED);
  lines.push(`- 결과를 기록한 요청 ${tracked}개: 실행됨 ${count(OUTCOME.RAN)} · 거절 ${count(OUTCOME.REJECTED)} · 차단됨 ${count(OUTCOME.BLOCKED)} · 실패/중단 ${count(OUTCOME.FAILED) + count(OUTCOME.INTERRUPTED)}${count(OUTCOME.UNKNOWN) ? ` · 결과 모름 ${count(OUTCOME.UNKNOWN)}` : ''}`);
  if (count(OUTCOME.NOT_TRACKED)) lines.push(`- 읽기처럼 결과를 기록하지 않는 요청 ${count(OUTCOME.NOT_TRACKED)}개는 위 숫자에서 뺐어요.`);
  lines.push(`- 확인할 항목 ${items.length}개`);
  if (!config) lines.push('- 출시 환경 정보가 없어요. `/guardrail:init`을 먼저 하면 환경에 맞는 항목이 추가돼요.');
  if (!review) lines.push('- 코드 점검 결과가 없어요. `/security-review` 결과를 `.guardrail/security-review.txt`로 저장하면 함께 반영돼요.');
  lines.push('');

  lines.push('## 확인 목록', '');
  if (!items.length) lines.push('_확인할 항목이 없어요._');
  for (const it of items) {
    lines.push(`- [ ] **${it.text}**`);
    for (const r of it.reasons) lines.push(`  - 왜 나왔나: ${r}`);
  }
  lines.push('');

  const stopped = records.filter((r) => r.pre && (r.outcome === OUTCOME.BLOCKED || r.outcome === OUTCOME.REJECTED));
  if (stopped.length) {
    lines.push('## 막았거나 거절한 요청', '');
    lines.push('AI가 하려다 못 한 일이에요. 꼭 필요한 일이었는지 한 번 보세요.', '');
    lines.push('| 결과 | 등급 | 규칙 | 요청 |', '|---|---|---|---|');
    for (const r of stopped) {
      lines.push(`| ${r.outcome} | ${r.pre.grade || '-'} | ${r.pre.rule_id ? `${r.pre.rule_id} ${titles[r.pre.rule_id] || ''}` : '-'} | ${code(reqText(r.pre) || r.pre.tool || '')} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function readConfig(projectDir) {
  try { return JSON.parse(fs.readFileSync(path.join(guardrailDir(projectDir), 'config.json'), 'utf8')); } catch (_) { return null; }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const projectDir = path.resolve(args.project || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  let review = null;
  const reviewPath = typeof args.review === 'string' ? path.resolve(args.review) : path.join(guardrailDir(projectDir), 'security-review.txt');
  if (fs.existsSync(reviewPath)) review = { name: path.basename(reviewPath), text: fs.readFileSync(reviewPath, 'utf8') };
  else if (typeof args.review === 'string') process.stderr.write(`코드 점검 파일을 찾지 못했어요: ${reviewPath}\n`);

  const md = buildReport({ entries: readLog(projectDir), config: readConfig(projectDir), review });
  if (typeof args.out === 'string') {
    fs.writeFileSync(path.resolve(projectDir, args.out), md, 'utf8');
    process.stdout.write(`저장했어요: ${path.resolve(projectDir, args.out)}\n`);
  } else {
    process.stdout.write(md + '\n');
  }
}

if (require.main === module) {
  try { main(); } catch (e) { process.stderr.write(`확인 목록을 만들지 못했어요: ${e.message}\n`); process.exitCode = 1; }
}
module.exports = { buildReport };
