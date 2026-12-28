'use strict';
// 3단계: PreToolUse 훅을 실제 프로세스로 띄워 입출력 검사
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeProject, runScript, readLogFile, preInput } = require('./helpers');

function run(project, input, env) {
  const r = runScript('hook-pre.js', input, { project, env });
  return { ...r, json: r.stdout.trim() ? JSON.parse(r.stdout) : null };
}

test('차단: cat .env → deny + 사용자용 systemMessage, exit 0', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  const r = run(p, preInput('Bash', { command: 'cat .env' }));
  assert.equal(r.code, 0);
  assert.equal(r.json.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(r.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /^\[차단\] 명령어로 비밀 파일 읽기/);
  assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /우회|다른 명령/);
  assert.match(r.json.systemMessage, /^\[차단\]/);
  assert.match(r.json.systemMessage, /· 막은 이유: /);
  assert.ok(!r.json.systemMessage.includes('허락하면'));
});

test('확인 필요: npm install → ask + 쉬운 말 사유 5줄', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  const r = run(p, preInput('Bash', { command: 'npm install left-pad' }));
  assert.equal(r.code, 0);
  assert.equal(r.json.hookSpecificOutput.permissionDecision, 'ask');
  const lines = r.json.hookSpecificOutput.permissionDecisionReason.split('\n');
  assert.equal(lines.length, 5);
  assert.equal(r.json.systemMessage, undefined);
});

test('알림: 파일 읽기 → 화면 출력 없음, 기록만', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  const r = run(p, preInput('Read', { file_path: path.join(p.dir, 'src', 'a.js') }, { tool_use_id: 'toolu_read1' }));
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
  const log = readLogFile(p);
  assert.equal(log.length, 1);
  assert.equal(log[0].phase, 'pre');
  assert.equal(log[0].tool_use_id, 'toolu_read1');
  assert.equal(log[0].grade, '알림');
  assert.equal(log[0].decision, 'none');
});

test('규칙 없음: git status → 출력 없음, 판단 없음으로 기록', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  const r = run(p, preInput('Bash', { command: 'git status' }));
  assert.equal(r.stdout, '');
  assert.equal(readLogFile(p)[0].grade, null);
});

test('오류에도 막지 않음: 깨진 JSON·빈 입력 → 출력 없음, exit 0, errors.log', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  for (const bad of ['이건 JSON 아님', '', 'null', '[1,2]']) {
    const r = runScript('hook-pre.js', bad, { project: p });
    assert.equal(r.code, 0, `입력 ${JSON.stringify(bad)}`);
    assert.equal(r.stdout, '');
  }
  assert.ok(fs.existsSync(path.join(p.dir, '.guardrail', 'errors.log')));
});

test('오류에도 막지 않음: 규칙 표가 깨져도 exit 0, 출력 없음', (t) => {
  const p = makeProject({ 'bad-rules.json': '{ 깨진' }); t.after(p.cleanup);
  const r = run(p, preInput('Bash', { command: 'cat .env' }), { GUARDRAIL_RULES: path.join(p.dir, 'bad-rules.json') });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
});

test('vercel.json이 있으면 git push는 강한 경고', (t) => {
  const p = makeProject({ 'vercel.json': '{}' }); t.after(p.cleanup);
  const r = run(p, preInput('Bash', { command: 'git push origin main' }));
  assert.equal(r.json.hookSpecificOutput.permissionDecision, 'ask');
  assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /^\[강한 경고\] 코드 올리기/);
  assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /vercel\.json/);
});

test('배포 안내 줄: 기록에서 나온 항목 수(N)를 실제 기록으로 셈', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  const post = (id) => runScript('hook-post.js', { session_id: 'sess-1', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: id }, { project: p });

  // 기록이 없을 때: 괄호 없음
  let r = run(p, preInput('Bash', { command: 'git push origin main' }));
  let lines = r.json.hookSpecificOutput.permissionDecisionReason.split('\n');
  assert.equal(lines[lines.length - 1], '· 배포 전 확인 목록: /guardrail:check 를 먼저 실행해 보세요');

  // 실행된 요청 2개: DB 구조 변경(항목 1) + 패키지 설치(항목 2) → N=3. 거절된 요청의 항목은 세지 않음.
  run(p, preInput('Bash', { command: 'npx supabase migration new a' }, { tool_use_id: 'm1' })); post('m1');
  run(p, preInput('Bash', { command: 'npm install zod' }, { tool_use_id: 'i1' })); post('i1');
  run(p, preInput('Bash', { command: 'rm -rf dist' }, { tool_use_id: 'x1' })); // 거절(post 없음)
  r = run(p, preInput('Bash', { command: 'vercel --prod' }));
  lines = r.json.hookSpecificOutput.permissionDecisionReason.split('\n');
  assert.equal(lines.length, 6);
  assert.match(lines[0], /^\[강한 경고\] 배포·공개/);
  assert.match(lines[4], /^· 판단: /);
  assert.equal(lines[5], '· 배포 전 확인 목록: /guardrail:check 를 먼저 실행해 보세요 (기록에서 나온 항목 3개)');

  // check.js가 보여 주는 '기록' 항목 수와 같다
  const c = runScript('check.js', '', { project: p });
  const logItems = c.stdout.split('\n- [ ] ').slice(1).filter((blk) => blk.includes('왜 나왔나: 기록')).length;
  assert.equal(logItems, 3);

  // 배포 명령이 아니면 안내 줄 없음, 기록에도 N 없음
  r = run(p, preInput('Bash', { command: 'npm install left-pad' }));
  assert.ok(!r.json.hookSpecificOutput.permissionDecisionReason.includes('/guardrail:check'));
  const log = readLogFile(p);
  assert.equal(log[log.length - 1].deploy_hint_count, undefined);
  assert.equal(log.find((e) => e.req && e.req.command === 'vercel --prod').deploy_hint_count, 3);
});

test('vercel.json이 없으면 git push는 확인 필요', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  const r = run(p, preInput('Bash', { command: 'git push origin main' }));
  assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /^\[확인 필요\]/);
});

function postOk(p, tool_name, tool_use_id, extra = {}) {
  return runScript('hook-post.js', { session_id: 'sess-1', hook_event_name: 'PostToolUse', tool_name, tool_use_id, ...extra }, { project: p });
}

test('위험한 조합: Bash 자동 승인 + 실제로 읽은 외부 문서 + 비밀 파일 접근 시도 → push 한 단계 올림', (t) => {
  const p = makeProject({ '.claude/settings.json': { permissions: { allow: ['Bash'] } } }); t.after(p.cleanup);
  run(p, preInput('WebFetch', { url: 'https://unknown.example.com/x', prompt: 'p' }, { tool_use_id: 'w1' }));
  postOk(p, 'WebFetch', 'w1'); // 실제로 읽음
  run(p, preInput('Bash', { command: 'cat .env' })); // 차단되지만 시도 자체가 신호
  const r = run(p, preInput('Bash', { command: 'git push origin main' }));
  const reason = r.json.hookSpecificOutput.permissionDecisionReason;
  assert.match(reason, /^\[강한 경고\] 코드 올리기 \(git push\) · A02 H02/);
  assert.match(reason, /위험한 조합이 완성됨: 셸 자동 승인 \+ 외부 문서 읽기 \+ 비밀 파일 접근/);
  assert.match(reason, /· 판단: 외부 문서를 읽은 뒤 비밀 파일에 접근하려 한 기록이 있어요\./);
});

test('위험한 조합: 외부 문서 읽기를 거절했으면(실행 직후 기록 없음) 조합에 안 셈', (t) => {
  const p = makeProject({ '.claude/settings.json': { permissions: { allow: ['Bash'] } } }); t.after(p.cleanup);
  run(p, preInput('WebFetch', { url: 'https://unknown.example.com/x' }, { tool_use_id: 'w1' })); // post 없음 = 거절
  run(p, preInput('WebFetch', { url: 'https://unknown.example.com/y' }, { tool_use_id: 'w2' }));
  postOk(p, 'WebFetch', 'w2', { hook_event_name: 'PostToolUseFailure' }); // 실패도 안 셈
  run(p, preInput('Bash', { command: 'cat .env' }));
  const r = run(p, preInput('Bash', { command: 'git push origin main' }));
  const reason = r.json.hookSpecificOutput.permissionDecisionReason;
  assert.match(reason, /^\[확인 필요\] 코드 올리기/);
  assert.ok(!reason.includes('위험한 조합'));
});

test('위험한 조합: 권한 모드 bypassPermissions도 셸 자동 승인으로 본다, 강한 경고는 차단으로 안 올림', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  run(p, preInput('WebFetch', { url: 'https://a.example.com' }, { permission_mode: 'bypassPermissions', tool_use_id: 'w1' }));
  postOk(p, 'WebFetch', 'w1');
  const r = run(p, preInput('Bash', { command: 'printenv' }, { permission_mode: 'bypassPermissions' }));
  assert.equal(r.json.hookSpecificOutput.permissionDecision, 'ask');
  assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /^\[강한 경고\]/);
  assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /위험한 조합이 완성됨/);
});

test('다른 세션의 기록은 조합에 섞이지 않음', (t) => {
  const p = makeProject({ '.claude/settings.json': { permissions: { allow: ['Bash(*)'] } } }); t.after(p.cleanup);
  run(p, preInput('Bash', { command: 'cat .env' }, { session_id: 'other' }));
  const r = run(p, preInput('WebFetch', { url: 'https://a.example.com' }));
  assert.equal(r.stdout, '');
});

test('기록에는 파일 내용과 비밀값이 남지 않음', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  run(p, preInput('Write', { file_path: path.join(p.dir, 'a.txt'), content: '아주비밀스러운내용' }));
  run(p, preInput('Bash', { command: 'curl -H "Authorization: Bearer sk-ant-api03-abcdefghijklmnopqrstuvwxyz" https://api.x.com' }));
  const text = fs.readFileSync(path.join(p.dir, '.guardrail', 'log.jsonl'), 'utf8');
  assert.ok(!text.includes('아주비밀스러운내용'));
  assert.ok(!text.includes('abcdefghijklmnopqrstuvwxyz'));
});
