'use strict';
// 배포 전 확인 항목 모으기. check.js(확인 목록)와 hook-pre.js(배포 안내 줄의 N)가 같이 쓴다.
// 항목마다 '왜 나왔나'(reasons)와 출처 종류(kinds: 기록 / 코드 점검 / 출시 환경)를 붙인다.
const { pair, OUTCOME } = require('./pairing');

function reqText(pre) {
  const r = (pre && pre.req) || {};
  return r.command || r.path || r.url || r.query || r.pattern || '';
}

function code(s) {
  return '`' + String(s).replace(/`/g, "'").replace(/\|/g, '\\|') + '`';
}

// entries: 기록, config: init 답변(없으면 null), review: { name, text }(없으면 null)
// titles: { R01: '파일 읽기', ... }
function collectItems({ entries = [], config = null, review = null, titles = {}, checklist = null }) {
  const records = pair(entries);
  const items = []; // { text, reasons: [], kinds: Set }
  const byText = new Map();
  const addItem = (text, kind, reason) => {
    let it = byText.get(text);
    if (!it) { it = { text, reasons: [], kinds: new Set() }; byText.set(text, it); items.push(it); }
    it.kinds.add(kind);
    const line = `${kind} — ${reason}`;
    if (!it.reasons.includes(line)) it.reasons.push(line);
  };

  // 1) 기록: 실제로 실행된 요청의 배포 전 확인 항목
  const ranByCheck = new Map(); // check → { ruleId → { count, example } }
  for (const rec of records) {
    if (rec.outcome !== OUTCOME.RAN || !rec.pre) continue;
    for (const c of rec.pre.predeploy_checks || []) {
      if (!ranByCheck.has(c)) ranByCheck.set(c, new Map());
      const m = ranByCheck.get(c);
      const id = rec.pre.rule_id;
      if (!m.has(id)) m.set(id, { count: 0, example: reqText(rec.pre) });
      m.get(id).count++;
    }
  }
  for (const [c, m] of ranByCheck) {
    for (const [id, v] of m) {
      addItem(c, '기록', `${id} ${titles[id] || ''} ${v.count}번 실행${v.example ? ` (예: ${code(v.example)})` : ''}`);
    }
  }
  const comboRecs = records.filter((r) => r.pre && (r.pre.notes || []).some((n) => n.startsWith('위험한 조합')));
  if (comboRecs.length) {
    addItem('위험한 조합 경고 뒤에 AI가 한 작업 다시 보기 (인터넷 문서를 읽은 뒤 키 접근 시도·외부 전송이 있었는지)',
      '기록', `위험한 조합 경고 ${comboRecs.length}번 (A02 에이전트 하이재킹)`);
  }

  // 2) 코드 점검
  if (review && review.text != null) {
    const { parseReview } = require('./review');
    parseReview(review.text).forEach((p, i) => {
      const where = p.whole ? `${review.name} 전체` : `${review.name} ${i + 1}번째 항목`;
      addItem(`코드 점검에서 나온 문제 확인: ${p.title}`, '코드 점검', where);
    });
  }

  // 3) 출시 환경
  if (config) {
    const { selectItems, loadChecklist } = require('./checklist');
    const sel = selectItems(config, checklist || loadChecklist());
    for (const it of sel.items) {
      const target = (it.same_as || []).find((s) => byText.has(s)) || it.check;
      const basis = it.because.map((b) => (b.kind === 'always' ? '모든 프로젝트' : b.kind === 'tool' ? `쓸 도구 ${b.label}` : b.label)).join(', ');
      addItem(target, '출시 환경', `${basis} · ${it.when}: ${it.why}`);
    }
  }
  return { records, items };
}

// 배포 안내 줄의 N: '왜 나왔나'에 기록이 붙은 항목 수 (/guardrail:check 결과와 같은 기준)
function countLogItems(entries) {
  return collectItems({ entries }).items.filter((it) => it.kinds.has('기록')).length;
}

module.exports = { collectItems, countLogItems, reqText, code };
