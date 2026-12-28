#!/usr/bin/env node
'use strict';
// PreToolUse 훅: 도구 실행 직전에 규칙 표로 분류한다.
//   차단            → deny (Claude에게 사유 + 사용자 화면에 systemMessage)
//   확인 필요·강한 경고 → ask (확인 창에 쉬운 말 사유)
//   알림·규칙 없음    → 출력 없음 (평소 권한 흐름 그대로), 기록만
// 어떤 오류가 나도 출력 없이 exit 0 = "판단 없음"으로 넘긴다. Claude Code 사용을 막지 않는다.
const { loadRules, DEFAULT_RULES_PATH } = require('./lib/rules');
const { classify } = require('./lib/classify');
const { buildContext } = require('./lib/context');
const { formatReason, formatDenyForClaude } = require('./lib/format');
const { readStdin, projectDirOf, appendLog, logError, summarize, readLog } = require('./lib/io');

function decide(input) {
  const projectDir = projectDirOf(input);
  const compiled = loadRules(process.env.GUARDRAIL_RULES || DEFAULT_RULES_PATH);
  const ctx = buildContext(input, projectDir, compiled);
  const result = classify(input, ctx, compiled);

  // 배포 명령이면 지금까지 기록에서 나온 확인 항목 수(N)를 센다. 배포 명령일 때만 기록 전체를 읽는다.
  if (result.deploy_hint && result.decision === 'ask') {
    try {
      const { countLogItems } = require('./lib/items');
      result.deploy_hint_count = countLogItems(readLog(projectDir));
    } catch (e) {
      logError(projectDir, 'hook-pre 배포 항목 세기', e); // 못 세면 괄호 없이 안내만
    }
  }

  let output = null;
  if (result.decision === 'deny') {
    output = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: formatDenyForClaude(result),
      },
      systemMessage: formatReason(result),
    };
  } else if (result.decision === 'ask') {
    output = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: formatReason(result),
      },
    };
  }

  const entry = {
    ts: new Date().toISOString(),
    phase: 'pre',
    session_id: input.session_id || null,
    tool_use_id: input.tool_use_id || null,
    tool: input.tool_name || null,
    req: summarize(input),
    permission_mode: input.permission_mode || null,
    grade: result.grade,
    decision: result.decision || 'none',
    rule_id: result.rule_id,
    matched: result.matched,
    signals: result.signals,
    threat_codes: result.threat_codes,
    notes: result.notes,
    predeploy_checks: result.predeploy_checks || [],
    deploy_hint_count: result.deploy_hint_count,
    shell_auto_why: ctx.shellAuto ? ctx.shellAutoWhy : undefined,
  };
  return { output, entry, projectDir };
}

async function main() {
  let projectDir = process.cwd();
  try {
    const raw = await readStdin();
    const input = JSON.parse(raw);
    if (!input || typeof input !== 'object') throw new Error('입력이 JSON 객체가 아님');
    const res = decide(input);
    projectDir = res.projectDir;
    if (res.output) process.stdout.write(JSON.stringify(res.output));
    try { appendLog(projectDir, res.entry); } catch (e) { logError(projectDir, 'hook-pre 기록', e); }
  } catch (e) {
    logError(projectDir, 'hook-pre', e);
  }
  process.exitCode = 0;
}

if (require.main === module) main();
module.exports = { decide };
