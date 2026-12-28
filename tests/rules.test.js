'use strict';
// 1단계: 규칙 표 자체가 올바른지 검사
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { loadRules, DEFAULT_RULES_PATH } = require('../src/lib/rules');

const table = JSON.parse(fs.readFileSync(DEFAULT_RULES_PATH, 'utf8'));
const GRADES = table.grades.map((g) => g.name);
const ALLOWED_CODES = new Set(['A02', 'S04', 'H02', 'M07']);

test('규칙 표가 컴파일된다 (정규식 오류 없음)', () => {
  assert.doesNotThrow(() => loadRules());
});

test('규칙은 17개, id는 중복 없이 R01~R17', () => {
  assert.equal(table.rules.length, 17);
  const ids = table.rules.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  ids.forEach((id, i) => assert.equal(id, `R${String(i + 1).padStart(2, '0')}`));
});

for (const r of table.rules) {
  test(`${r.id} ${r.title}: 필수 필드와 값`, () => {
    for (const f of ['id', 'title', 'match', 'action_type', 'threat_codes', 'grade', 'signals', 'explain', 'verdict', 'predeploy_checks']) {
      assert.ok(f in r, `${f} 없음`);
    }
    assert.ok(GRADES.includes(r.grade), `등급 이상: ${r.grade}`);
    assert.ok(table.action_types.includes(r.action_type), `행동 유형 이상: ${r.action_type}`);
    assert.ok(Array.isArray(r.match) && r.match.length > 0);
    for (const m of r.match) assert.ok(Array.isArray(m.tools) && m.tools.length > 0, 'match마다 tools 필요');
    for (const k of ['what', 'if_allowed', 'check_more']) {
      assert.ok(typeof r.explain[k] === 'string' && r.explain[k].length > 0, `explain.${k} 비어 있음`);
      assert.ok(r.explain[k].length <= 70, `explain.${k}이 너무 김(${r.explain[k].length}자)`);
    }
    assert.ok(r.verdict.length > 0);
    const codes = [...r.threat_codes, ...(r.grade_if || []).flatMap((g) => g.threat_codes || [])];
    for (const c of codes) assert.ok(ALLOWED_CODES.has(c), `확인되지 않은 위협 코드: ${c}`);
    for (const g of r.grade_if || []) assert.ok(GRADES.includes(g.grade));
    for (const s of r.signals) assert.ok(s in table.signal_labels, `모르는 신호: ${s}`);
  });
}

test('배포 안내(deploy_hint)는 git push(R11)와 배포·공개(R15)에만, 둘 다 차단되지 않음', () => {
  const flagged = table.rules.filter((r) => r.deploy_hint === true).map((r) => r.id);
  assert.deepEqual(flagged, ['R11', 'R15']);
  for (const r of table.rules.filter((x) => x.deploy_hint)) {
    assert.notEqual(r.grade, '차단');
    assert.ok(!(r.grade_if || []).some((g) => g.grade === '차단'), `${r.id}: 차단이면 확인 창이 없어 안내 줄을 못 붙임`);
  }
});

test('차단될 수 있는 규칙은 막은 이유(why_blocked)가 있다', () => {
  for (const r of table.rules) {
    const canBlock = r.grade === '차단' || (r.grade_if || []).some((g) => g.grade === '차단');
    if (!canBlock) continue;
    assert.ok(typeof r.explain.why_blocked === 'string' && r.explain.why_blocked.length > 0, `${r.id} why_blocked 없음`);
    assert.ok(r.explain.why_blocked.length <= 70, `${r.id} why_blocked가 너무 김`);
  }
});

test('조합 규칙: 신호 이름이 정의돼 있고 최대 등급은 강한 경고', () => {
  for (const c of table.combos) {
    for (const s of c.signals) assert.ok(s in table.signal_labels);
    assert.equal(c.max_grade, '강한 경고');
    for (const code of c.threat_codes) assert.ok(ALLOWED_CODES.has(code));
    const ids = new Set(table.rules.map((r) => r.id));
    for (const [id, v] of Object.entries(c.for_rules || {})) {
      assert.ok(ids.has(id), `조합 문구가 없는 규칙을 가리킴: ${id}`);
      if (v.verdict !== undefined) assert.ok(typeof v.verdict === 'string' && v.verdict.length > 0);
      if (v.with_grade_if) {
        const w = v.with_grade_if;
        assert.ok(!w.notes || w.notes.length <= 1, `${id} with_grade_if.notes는 한 문장으로`);
        assert.ok(typeof w.verdict === 'string' && w.verdict.length > 0);
      }
    }
  }
});

test('사용자가 지정한 매핑: R09=M07·확인 필요, R16 RLS 확인, R17=S04', () => {
  const by = Object.fromEntries(table.rules.map((r) => [r.id, r]));
  assert.deepEqual(by.R09.threat_codes, ['M07']);
  assert.equal(by.R09.grade, '확인 필요');
  assert.match(by.R09.verdict, /이번만 허용/);
  assert.equal(by.R16.grade, '확인 필요');
  assert.ok(by.R16.predeploy_checks.includes('테이블마다 RLS 켜짐과 정책 확인'));
  assert.deepEqual(by.R17.threat_codes, ['S04']);
  assert.equal(by.R17.grade, '확인 필요');
});
