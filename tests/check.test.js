'use strict';
// 5단계: 배포 전 확인 목록
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { buildReport } = require('../src/check');
const { parseReview } = require('../src/lib/review');
const { detectKeys, loadChecklist } = require('../src/lib/checklist');
const { makeProject, runScript, preInput } = require('./helpers');

const pre = (id, rule_id, grade, decision, req, checks = [], notes = []) => ({ phase: 'pre', tool_use_id: id, rule_id, grade, decision, req, predeploy_checks: checks, notes });
const post = (id, ok = true) => ({ phase: 'post', tool_use_id: id, ok });
const RLS = '테이블마다 RLS 켜짐과 정책 확인';

const entries = [
  pre('a', 'R16', '확인 필요', 'ask', { command: 'npx supabase migration new profiles' }, [RLS]), post('a'),
  pre('b', 'R16', '확인 필요', 'ask', { command: 'npx prisma migrate dev' }, [RLS]), post('b'),
  pre('c', 'R11', '확인 필요', 'ask', { command: 'git push origin main' }, ['올린 코드에 .env나 키가 들어가지 않았는지 확인']), // 거절
  pre('d', 'R03', '차단', 'deny', { command: 'cat .env' }, ['x']),
  pre('e', 'R10', '확인 필요', 'ask', { url: 'https://x.example.com' }, [], ['위험한 조합이 완성됨: 셸 자동 승인 + 외부 문서 읽기 + 비밀 파일 접근']), post('e'),
];

test('기록: 실행된 요청의 확인 항목만, 규칙·횟수·예시와 함께', () => {
  const md = buildReport({ entries });
  assert.match(md, new RegExp(`- \\[ \\] \\*\\*${RLS}\\*\\*`));
  assert.match(md, /왜 나왔나: 기록 — R16 개발 DB 구조 변경 2번 실행 \(예: `npx supabase migration new profiles`\)/);
  // 거절된 push의 확인 항목은 목록에 안 들어감
  assert.ok(!md.includes('**올린 코드에 .env나 키가'));
  // 대신 '막았거나 거절한 요청' 표에 나옴
  assert.match(md, /\| 거절 \| 확인 필요 \| R11 코드 올리기 \(git push\) \| `git push origin main` \|/);
  assert.match(md, /\| 차단됨 \| 차단 \| R03 /);
  assert.match(md, /실행됨 3 · 거절 1 · 차단됨 1/);
});

test('기록: 위험한 조합 경고가 있었으면 A02 항목', () => {
  const md = buildReport({ entries });
  assert.match(md, /위험한 조합 경고 1번 \(A02 에이전트 하이재킹\)/);
});

test('출시 환경: 쓸 도구에 맞는 항목만, 같은 항목은 한 줄로 합침', () => {
  const md = buildReport({ entries, config: { tools: 'Supabase', deploy: 'Vercel' } });
  const block = md.split(`**${RLS}**`)[1].split('\n- [ ]')[0];
  assert.match(block, /왜 나왔나: 기록 — R16/);
  assert.match(block, /왜 나왔나: 출시 환경 — 쓸 도구 Supabase · 테이블 생성 후: 꺼져 있으면 주소만 알면 누구나 회원 정보를 읽을 수 있음/);
  assert.match(md, /환경변수를 Vercel 대시보드에 넣었는지\*\*\n  - 왜 나왔나: 출시 환경 — Vercel · 배포 전:/);
  assert.match(md, /출시 환경 — 출시 예정 · 출시 직전:/);
  assert.ok(!md.includes('Stripe'), 'Stripe를 안 쓰면 Stripe 항목 없음');
});

test('코드 점검: 제목 단위로 나눔', () => {
  const text = '# Security Review\n\n## Vuln 1: XSS in `app/page.tsx:42`\n설명\n\n## Vuln 2: SQL injection in api/search\n설명';
  const md = buildReport({ entries: [], review: { name: 'sr.txt', text } });
  assert.match(md, /코드 점검에서 나온 문제 확인: Vuln 1: XSS in app\/page\.tsx:42\*\*\n  - 왜 나왔나: 코드 점검 — sr\.txt 1번째 항목/);
  assert.match(md, /Vuln 2: SQL injection/);
});

test('코드 점검: 번호 단위로 나눔', () => {
  const items = parseReview('검토 결과\n1. 관리자 API에 인증 없음\n   자세한 내용\n2. CORS가 * 로 열려 있음\n3) 로그에 토큰 출력');
  assert.deepEqual(items.map((i) => i.title), ['관리자 API에 인증 없음', 'CORS가 * 로 열려 있음', '로그에 토큰 출력']);
});

test('코드 점검: 나눌 수 없으면 전체를 항목 1개로', () => {
  const items = parseReview('특별한 취약점은 발견되지 않았습니다.\n다만 의존성을 최신으로 유지하세요.');
  assert.equal(items.length, 1);
  assert.equal(items[0].whole, true);
  const md = buildReport({ entries: [], review: { name: 'sr.txt', text: '문제 없음' } });
  assert.match(md, /왜 나왔나: 코드 점검 — sr\.txt 전체/);
});

test('요약: 결과를 기록하지 않는 요청은 숫자에서 빼고, 결과 모름은 따로', () => {
  const md = buildReport({ entries: [
    { phase: 'pre', tool_use_id: 'r1', tool: 'Read', decision: 'none', req: { path: 'a.js' } },
    { phase: 'pre', tool_use_id: 'r2', tool: 'Glob', decision: 'none', req: {} },
    { phase: 'pre', tool_use_id: 'w', tool: 'WebFetch', grade: '확인 필요', decision: 'ask', rule_id: 'R10', req: { url: 'https://x.example.com' } },
    { phase: 'pre', tool_use_id: 'b', tool: 'Bash', grade: '확인 필요', decision: 'ask', rule_id: 'R07', req: { command: 'npm i x' } },
    { phase: 'pre', tool_use_id: 'u', tool: 'Task', grade: '확인 필요', decision: 'ask', req: {} },
  ] });
  assert.match(md, /결과를 기록한 요청 3개: 실행됨 0 · 거절 2 · 차단됨 0 · 실패\/중단 0 · 결과 모름 1/);
  assert.match(md, /결과를 기록하지 않는 요청 2개는 위 숫자에서 뺐어요/);
  assert.match(md, /\| 거절 \| 확인 필요 \| R07 /);
  assert.match(md, /\| 거절 \| 확인 필요 \| R10 인터넷 문서 읽기 \| `https:\/\/x\.example\.com` \|/, 'WebFetch 거절도 잡힘');
});

test('배포 안내 줄의 N = check.js에서 "왜 나왔나: 기록"이 붙은 항목 수 (출시 환경 항목과 합쳐져도)', () => {
  const { countLogItems } = require('../src/lib/items');
  const withTools = entries.map((e) => (e.phase === 'pre' ? { tool: 'Bash', ...e } : e));
  const n = countLogItems(withTools);
  const md = buildReport({ entries: withTools, config: { tools: 'Supabase', deploy: 'Vercel' } });
  const blocks = md.split('\n- [ ] ').slice(1);
  assert.equal(blocks.filter((b) => b.includes('왜 나왔나: 기록')).length, n);
  assert.equal(n, 2); // RLS(실행된 DB 구조 변경) + 위험한 조합 항목. 거절된 push 항목은 빠짐
  assert.ok(blocks.length > n, '출시 환경 항목은 N에 안 들어감');
});

test('정보가 없으면 안내 문구', () => {
  const md = buildReport({ entries: [] });
  assert.match(md, /guardrail:init/);
  assert.match(md, /security-review/);
});

test('답변에서 도구 감지 (한글·영문)', () => {
  const { aliases } = loadChecklist();
  assert.deepEqual(detectKeys('수파베이스랑 Stripe 결제', aliases).sort(), ['stripe', 'supabase']);
  assert.deepEqual(detectKeys('버셀', aliases), ['vercel']);
  assert.deepEqual(detectKeys('', aliases), []);
});

test('CLI: 실제 훅 기록 + 리뷰 파일 → 마크다운 출력', (t) => {
  const p = makeProject({
    '.guardrail/config.json': { product: '예약 앱', tools: 'Supabase', deploy: 'Vercel' },
    'review.txt': '1. 문제 하나\n2. 문제 둘',
  });
  t.after(p.cleanup);
  runScript('hook-pre.js', preInput('Bash', { command: 'npx supabase migration new x' }, { tool_use_id: 'T1' }), { project: p });
  runScript('hook-post.js', { session_id: 'sess-1', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'T1' }, { project: p });
  const r = runScript('check.js', '', { project: p, args: ['--review', path.join(p.dir, 'review.txt')] });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /# 배포 전 확인 목록/);
  assert.match(r.stdout, /기록 — R16/);
  assert.match(r.stdout, /코드 점검 — review\.txt 2번째 항목/);
  assert.match(r.stdout, /출시 환경 — 쓸 도구 Supabase/);
  const r2 = runScript('check.js', '', { project: p, args: ['--out', 'CHECK.md'] });
  assert.equal(r2.code, 0);
  assert.ok(fs.readFileSync(path.join(p.dir, 'CHECK.md'), 'utf8').startsWith('# 배포 전 확인 목록'));
});
