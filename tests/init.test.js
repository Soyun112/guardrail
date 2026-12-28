'use strict';
// 6단계: init.js가 만드는 파일 검사
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeProject, runScript } = require('./helpers');

const read = (p, f) => fs.readFileSync(path.join(p.dir, f), 'utf8');
const ARGS = ['--product', '미용실 예약 웹앱', '--tools', 'Supabase, Stripe', '--deploy', 'Vercel'];

test('빈 프로젝트: 파일 5개 생성, JSON 정상, 답변에 맞는 항목만', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  const r = runScript('init.js', '', { project: p, args: ARGS });
  assert.equal(r.code, 0, r.stderr);

  const settings = JSON.parse(read(p, '.claude/settings.json'));
  assert.ok(settings.permissions.deny.includes('Read(.env)'));
  assert.ok(settings.permissions.deny.includes('Bash(cat .env*)'), 'Bash 우회 패턴도 deny');
  assert.ok(settings.permissions.ask.includes('Bash(git push *)'));
  assert.equal(settings.hooks, undefined, '기본은 훅 등록 안 함 (플러그인이 제공)');

  const claude = read(p, 'CLAUDE.md');
  assert.match(claude, /<!-- guardrail:start -->/);
  assert.match(claude, /만들 것: 미용실 예약 웹앱/);
  assert.match(claude, /RLS/);          // supabase
  assert.match(claude, /Stripe 비밀 키/); // stripe
  assert.match(claude, /Vercel로 배포/);  // vercel
  assert.ok(!claude.includes('{{'), '템플릿 자리표시가 남지 않음');

  const guide = read(p, '지침B.md');
  assert.match(guide, /\| 언제 \| 확인할 것 \| 쉬운 설명 \|/);
  assert.match(guide, /\| 테이블 생성 후 \| RLS가 켜져 있는지 \| 꺼져 있으면 주소만 알면 누구나 회원 정보를 읽을 수 있음 \|/);
  assert.match(guide, /웹훅 서명/);
  assert.match(guide, /Vercel 대시보드/);
  assert.ok(!guide.includes('Firebase') && !guide.includes('보안 규칙이'), '안 쓰는 도구 항목은 없음');
  assert.ok(!guide.includes('앱 제출 전'), '앱스토어 항목 없음');

  const config = JSON.parse(read(p, '.guardrail/config.json'));
  assert.deepEqual(config.toolKeys.sort(), ['stripe', 'supabase']);
  assert.deepEqual(config.deployKeys, ['vercel']);
  assert.match(read(p, '.gitignore'), /\.guardrail\//);
});

test('기존 파일 보호: settings는 합치고, CLAUDE.md는 구간만, 지침B는 .new로', (t) => {
  const p = makeProject({
    '.claude/settings.json': { model: 'sonnet', permissions: { allow: ['Bash(npm run *)'], deny: ['Read(.env)'] } },
    'CLAUDE.md': '# 내 메모\n직접 쓴 내용',
    '지침B.md': '내가 고친 확인표',
    '.gitignore': 'node_modules\n',
  });
  t.after(p.cleanup);
  runScript('init.js', '', { project: p, args: ARGS });

  const s = JSON.parse(read(p, '.claude/settings.json'));
  assert.equal(s.model, 'sonnet');
  assert.deepEqual(s.permissions.allow, ['Bash(npm run *)']);
  assert.equal(s.permissions.deny.filter((x) => x === 'Read(.env)').length, 1, '중복 없음');
  assert.match(read(p, 'CLAUDE.md'), /^# 내 메모\n직접 쓴 내용\n\n<!-- guardrail:start -->/);
  assert.equal(read(p, '지침B.md'), '내가 고친 확인표');
  assert.ok(fs.existsSync(path.join(p.dir, '지침B.new.md')));
  assert.match(read(p, '.gitignore'), /^node_modules\n\n# 가드레일/);

  // 다시 실행해도 CLAUDE.md 구간은 하나뿐, 규칙도 늘지 않음
  runScript('init.js', '', { project: p, args: ['--product', '다른 앱', '--tools', '', '--deploy', ''] });
  const claude = read(p, 'CLAUDE.md');
  assert.equal(claude.split('<!-- guardrail:start -->').length, 2);
  assert.match(claude, /만들 것: 다른 앱/);
  assert.equal(JSON.parse(read(p, '.claude/settings.json')).permissions.deny.length, s.permissions.deny.length);
});

test('결과에 settings.json·.gitignore에 추가한 것을 하나하나 보여 줌', (t) => {
  const p = makeProject({
    '.claude/settings.json': { permissions: { deny: ['Read(.env)'] } },
    '.gitignore': '.env\n',
  });
  t.after(p.cleanup);
  const r = runScript('init.js', '', { project: p, args: ARGS });
  assert.equal(r.code, 0, r.stderr);
  const settings = JSON.parse(read(p, '.claude/settings.json'));
  // 실제로 추가된 규칙은 모두 출력에 나옴, 원래 있던 규칙은 안 나옴
  for (const rule of settings.permissions.deny.filter((x) => x !== 'Read(.env)')) assert.ok(r.stdout.includes(`+ deny(막기) ${rule}`), rule);
  for (const rule of settings.permissions.ask) assert.ok(r.stdout.includes(`+ ask(물어보기) ${rule}`), rule);
  assert.ok(!r.stdout.includes('+ deny(막기) Read(.env)\n'));
  assert.match(r.stdout, /- \.gitignore: 끝에 3줄 추가/);
  assert.match(r.stdout, /\+ \.guardrail\/  — 가드레일 작업 기록/);
  assert.ok(!/\+ \.env  —/.test(r.stdout), '이미 있던 .env는 목록에 없음');

  // 다시 실행하면 바꾼 것 없음
  const r2 = runScript('init.js', '', { project: p, args: ARGS });
  assert.match(r2.stdout, /- \.claude\/settings\.json: 바꾼 것 없음/);
  assert.match(r2.stdout, /- \.gitignore: 바꾼 것 없음/);
  assert.ok(!r2.stdout.includes('    + '));
});

test('--with-hooks면 등록한 훅도 목록에 보여 줌', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  const r = runScript('init.js', '', { project: p, args: [...ARGS, '--with-hooks'] });
  assert.match(r.stdout, /\+ 훅 PreToolUse → node .*hook-pre\.js/);
  assert.match(r.stdout, /\+ 훅 PostToolUseFailure → node .*hook-post\.js/);
});

test('훅이 있으면(--plugin) deny만, ask 규칙은 넣지 않음', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  const r = runScript('init.js', '', { project: p, args: [...ARGS, '--plugin'] });
  assert.equal(r.code, 0, r.stderr);
  const s = JSON.parse(read(p, '.claude/settings.json'));
  assert.ok(s.permissions.deny.includes('Read(.env)'));
  assert.ok(s.permissions.deny.includes('Bash(cat .env*)'));
  assert.equal(s.permissions.ask, undefined, 'ask 키 자체가 없음');
  assert.equal(s.hooks, undefined, '--plugin은 훅을 settings에 등록하지 않음 (플러그인이 제공)');
  assert.match(r.stdout, /deny만, 확인 창은 가드레일 훅이 띄움/);
  assert.ok(!r.stdout.includes('ask(물어보기)'));
});

test('훅이 없으면 deny + ask (ask는 훅이 없을 때의 안전장치)', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  const r = runScript('init.js', '', { project: p, args: ARGS });
  const s = JSON.parse(read(p, '.claude/settings.json'));
  assert.ok(s.permissions.ask.includes('Bash(git push *)'));
  assert.match(r.stdout, /deny \+ ask, 가드레일 훅 없이 쓰는 경우/);
});

test('훅 모드로 다시 실행: 예전에 넣은 ask 규칙은 지우지 않고 주의로 알림', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  runScript('init.js', '', { project: p, args: ARGS }); // 훅 없이 → ask 들어감
  const r = runScript('init.js', '', { project: p, args: [...ARGS, '--plugin'] });
  assert.match(r.stdout, /주의: 이미 있는 ask 규칙 21개가 가드레일 설명을 가릴 수 있어요/);
  assert.equal(JSON.parse(read(p, '.claude/settings.json')).permissions.ask.length, 21, '사용자 설정은 마음대로 지우지 않음');
});

test('깨진 settings.json은 건드리지 않고 따로 저장', (t) => {
  const p = makeProject({ '.claude/settings.json': '{ 깨진, }' }); t.after(p.cleanup);
  const r = runScript('init.js', '', { project: p, args: ARGS });
  assert.equal(r.code, 0);
  assert.equal(read(p, '.claude/settings.json'), '{ 깨진, }');
  assert.ok(fs.existsSync(path.join(p.dir, '.claude', 'settings.guardrail.new.json')));
});

test('--answers JSON과 --with-hooks', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  const r = runScript('init.js', '', { project: p, args: ['--answers', JSON.stringify({ product: '앱', tools: '파이어베이스', deploy: '앱스토어' }), '--with-hooks'] });
  assert.equal(r.code, 0, r.stderr);
  const s = JSON.parse(read(p, '.claude/settings.json'));
  assert.equal(s.permissions.ask, undefined, '--with-hooks도 훅이 있으므로 ask 없음');
  const { POST_MATCHER } = require('../src/lib/tracked');
  assert.equal(s.hooks.PreToolUse[0].matcher, '*');
  assert.equal(s.hooks.PostToolUse[0].matcher, POST_MATCHER);
  assert.equal(s.hooks.PostToolUseFailure[0].matcher, POST_MATCHER);
  for (const ev of ['PreToolUse', 'PostToolUse', 'PostToolUseFailure']) {
    assert.equal(s.hooks[ev][0].hooks[0].command, 'node');
    assert.match(s.hooks[ev][0].hooks[0].args[0], /hook-(pre|post)\.js$/);
  }
  assert.match(read(p, '지침B.md'), /앱 제출 전/);
  assert.match(read(p, '지침B.md'), /보안 규칙이 '모두 허용'이 아닌지/);
});

test('답변 없이 비대화형으로 실행하면 안내하고 종료', (t) => {
  const p = makeProject(); t.after(p.cleanup);
  const r = runScript('init.js', '', { project: p });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--product/);
  assert.ok(!fs.existsSync(path.join(p.dir, 'CLAUDE.md')));
});
