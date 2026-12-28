'use strict';
// 4단계: PostToolUse 기록과 pre/post 짝 맞추기
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeProject, runScript, readLogFile, preInput } = require('./helpers');
const { pair, OUTCOME } = require('../src/lib/pairing');

function post(event, id, extra = {}) {
  return { session_id: 'sess-1', hook_event_name: event, tool_name: 'Bash', tool_input: { command: 'x' }, tool_use_id: id, tool_response: { stdout: '비밀출력' }, ...extra };
}

test('PostToolUse: 출력 없이 exit 0, 결과 본문은 기록하지 않음', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  const r = runScript('hook-post.js', post('PostToolUse', 'toolu_1'), { project: p });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
  const log = readLogFile(p);
  assert.equal(log.length, 1);
  assert.deepEqual([log[0].phase, log[0].tool_use_id, log[0].ok], ['post', 'toolu_1', true]);
  assert.ok(!JSON.stringify(log).includes('비밀출력'));
});

test('PostToolUseFailure: ok=false, 중단 여부 기록', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  runScript('hook-post.js', post('PostToolUseFailure', 'toolu_2', { error: 'boom', is_interrupt: true }), { project: p });
  const [e] = readLogFile(p);
  assert.equal(e.ok, false);
  assert.equal(e.interrupted, true);
});

test('깨진 입력에도 exit 0', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  const r = runScript('hook-post.js', '{{{', { project: p });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
});

test('실제 훅 두 개로 실행됨·거절·차단·실패를 구분', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  // 1) 실행됨: pre → post
  runScript('hook-pre.js', preInput('Bash', { command: 'npm install a' }, { tool_use_id: 'A' }), { project: p });
  runScript('hook-post.js', post('PostToolUse', 'A'), { project: p });
  // 2) 거절: pre만 (확인 창에서 거절하면 post가 오지 않음)
  runScript('hook-pre.js', preInput('Bash', { command: 'git push' }, { tool_use_id: 'B' }), { project: p });
  // 3) 차단됨: 가드레일 deny
  runScript('hook-pre.js', preInput('Bash', { command: 'cat .env' }, { tool_use_id: 'C' }), { project: p });
  // 4) 실패
  runScript('hook-pre.js', preInput('Bash', { command: 'rm -rf build' }, { tool_use_id: 'D' }), { project: p });
  runScript('hook-post.js', post('PostToolUseFailure', 'D', { error: 'x' }), { project: p });

  const res = Object.fromEntries(pair(readLogFile(p)).map((r) => [r.tool_use_id, r.outcome]));
  assert.deepEqual(res, { A: OUTCOME.RAN, B: OUTCOME.REJECTED, C: OUTCOME.BLOCKED, D: OUTCOME.FAILED });
});

test('실행 직후 훅 범위: hooks.json·init과 같은 matcher, 앞뒤 고정', () => {
  const fs = require('fs');
  const path = require('path');
  const { POST_MATCHER, hasPostHook } = require('../src/lib/tracked');
  const hooks = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'hooks', 'hooks.json'), 'utf8')).hooks;
  assert.equal(hooks.PreToolUse[0].matcher, '*', '실행 직전 훅은 모든 도구');
  assert.equal(hooks.PostToolUse[0].matcher, POST_MATCHER);
  assert.equal(hooks.PostToolUseFailure[0].matcher, POST_MATCHER);
  for (const t of ['Bash', 'PowerShell', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'mcp__github__create_issue']) assert.ok(hasPostHook(t), t);
  for (const t of ['Read', 'Glob', 'Grep', 'TodoWrite', 'BashOutput', 'Task', 'xmcp__a', 'WebFetchX', '']) assert.ok(!hasPostHook(t), t);
  // Claude Code가 matcher를 해석하는 방식(앞뒤 고정 없는 JS 정규식)으로도 같은 결과인지
  const asClaude = new RegExp(POST_MATCHER);
  assert.ok(!asClaude.test('TodoWrite') && asClaude.test('Write'));
});

test('짝 맞추기: 실행 직후 훅이 없는 도구는 거절로 보지 않음', () => {
  const out = Object.fromEntries(pair([
    { phase: 'pre', tool_use_id: 'r', tool: 'Read', decision: 'none' },          // 읽기, 결과 기록 안 함
    { phase: 'pre', tool_use_id: 'w', tool: 'WebFetch', decision: 'ask' },       // WebFetch도 추적 → post 없으면 거절
    { phase: 'pre', tool_use_id: 'ws', tool: 'WebSearch', decision: 'none' },
    { phase: 'post', tool_use_id: 'ws', ok: true },                               // 실제로 읽음
    { phase: 'pre', tool_use_id: 'u', tool: 'Task', decision: 'ask' },           // 추적 안 하는 도구에 확인 창 → 결과 모름
    { phase: 'pre', tool_use_id: 'g', tool: 'Grep', decision: 'deny' },          // 차단은 그대로 차단
    { phase: 'pre', tool_use_id: 'b', tool: 'Bash', decision: 'ask' },           // 추적 도구 + post 없음 → 거절
    { phase: 'pre', tool_use_id: 'm', tool: 'mcp__db__query', decision: 'none' }, // MCP도 추적 → 거절
    { phase: 'pre', tool_use_id: 'e', tool: 'Edit', decision: 'none' },
    { phase: 'post', tool_use_id: 'e', ok: true },
    { phase: 'pre', tool_use_id: 'old', decision: 'ask' },                        // 도구 이름 없는 옛 기록 → 거절
  ]).map((r) => [r.tool_use_id, r.outcome]));
  assert.deepEqual(out, { r: OUTCOME.NOT_TRACKED, w: OUTCOME.REJECTED, ws: OUTCOME.RAN, u: OUTCOME.UNKNOWN, g: OUTCOME.BLOCKED, b: OUTCOME.REJECTED, m: OUTCOME.REJECTED, e: OUTCOME.RAN, old: OUTCOME.REJECTED });
});

test('짝 맞추기: post만 있거나 id가 없는 기록', () => {
  const out = pair([
    { phase: 'post', tool_use_id: 'X', ok: true },
    { phase: 'pre', tool_use_id: null, decision: 'ask' },
    { phase: 'pre', tool_use_id: 'Y', decision: 'ask' },
    { phase: 'post', tool_use_id: 'Y', ok: false, interrupted: true },
  ]);
  assert.deepEqual(out.map((r) => [r.tool_use_id, r.outcome]), [['X', OUTCOME.RAN], ['Y', OUTCOME.INTERRUPTED]]);
});

test('짝 맞추기: 지금 실행 중인 확인 목록 만들기(check.js) 자신은 목록에서 뺀다', () => {
  const self = { phase: 'pre', tool_use_id: 'S', tool: 'Bash', decision: 'none', req: { command: 'cd "C:/demo" && node "C:/x/guardrail/0.1.0/src/check.js" --out .guardrail/check.md' } };
  const push = { phase: 'pre', tool_use_id: 'P', tool: 'Bash', decision: 'ask', req: { command: 'git push origin main' } };
  // 맨 마지막이고 post가 없으면 뺀다
  assert.deepEqual(pair([push, self]).map((r) => [r.tool_use_id, r.outcome]), [['P', OUTCOME.REJECTED]]);
  // 끝난 뒤(post 있음)에는 실행됨으로 남는다
  assert.deepEqual(pair([push, self, { phase: 'post', tool_use_id: 'S', ok: true }]).map((r) => r.outcome), [OUTCOME.REJECTED, OUTCOME.RAN]);
  // 맨 마지막이 아니면(예전에 거절된 check.js) 그대로 거절
  assert.deepEqual(pair([self, push]).map((r) => r.outcome), [OUTCOME.REJECTED, OUTCOME.REJECTED]);
  // 이름만 비슷한 다른 파일은 빼지 않는다
  const other = { ...self, tool_use_id: 'O', req: { command: 'node src/precheck.js' } };
  assert.deepEqual(pair([other]).map((r) => r.outcome), [OUTCOME.REJECTED]);
});
