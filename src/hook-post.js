#!/usr/bin/env node
'use strict';
// PostToolUse / PostToolUseFailure 훅: 실제로 실행된 요청을 .guardrail/log.jsonl에 기록한다.
// 실행 직전(pre) 기록은 있는데 직후(post) 기록이 없으면 → 사용자가 거절한 것으로 볼 수 있다.
// (Claude Code는 사용자가 거절하면 PostToolUse를 부르지 않는다.)
// 화면에는 아무것도 출력하지 않고, 오류가 나도 exit 0.
const { readStdin, projectDirOf, appendLog, logError } = require('./lib/io');

function buildEntry(input) {
  const failed = input.hook_event_name === 'PostToolUseFailure';
  return {
    ts: new Date().toISOString(),
    phase: 'post',
    session_id: input.session_id || null,
    tool_use_id: input.tool_use_id || null,
    tool: input.tool_name || null,
    ok: !failed,
    interrupted: failed ? Boolean(input.is_interrupt) : undefined,
    duration_ms: typeof input.duration_ms === 'number' ? input.duration_ms : undefined,
  };
}

async function main() {
  let projectDir = process.cwd();
  try {
    const input = JSON.parse(await readStdin());
    if (!input || typeof input !== 'object') throw new Error('입력이 JSON 객체가 아님');
    projectDir = projectDirOf(input);
    appendLog(projectDir, buildEntry(input));
  } catch (e) {
    logError(projectDir, 'hook-post', e);
  }
  process.exitCode = 0;
}

if (require.main === module) main();
module.exports = { buildEntry };
