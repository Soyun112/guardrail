'use strict';
// 기록의 pre/post를 tool_use_id로 짝지어 결과를 판정한다.
//   pre(deny)                         → 차단됨   (가드레일이 막음)
//   pre + post(ok)                    → 실행됨
//   pre + post(실패)                   → 실패 / 중단됨
//   pre만 있음, 실행 직후 훅을 도는 도구   → 거절     (확인 창에서 사용자가 거절했거나, 실행 전에 중단됨)
//   pre만 있음, 실행 직후 훅이 없는 도구:
//       가드레일이 확인 창을 띄움(ask)   → 결과 모름
//       그 밖                          → 기록 안 함 (읽기 등, 결과를 기록하지 않는 도구)
//   post만 있음                        → 실행됨   (가드레일 설치 전에 시작된 요청 등)
// 기록의 맨 마지막 요청이 확인 목록 만들기(src/check.js) 자신이고 아직 post가 없으면,
// 지금 실행 중인 요청이므로 목록에서 뺀다. (그대로 두면 '거절'로 잘못 보인다)
const { hasPostHook } = require('./tracked');

const OUTCOME = {
  BLOCKED: '차단됨',
  RAN: '실행됨',
  FAILED: '실패',
  INTERRUPTED: '중단됨',
  REJECTED: '거절',
  UNKNOWN: '결과 모름',
  NOT_TRACKED: '기록 안 함',
};

function pair(entries) {
  const byId = new Map();
  const order = [];
  for (const e of entries) {
    if (!e || !e.tool_use_id || (e.phase !== 'pre' && e.phase !== 'post')) continue;
    let rec = byId.get(e.tool_use_id);
    if (!rec) { rec = { tool_use_id: e.tool_use_id, pre: null, post: null }; byId.set(e.tool_use_id, rec); order.push(rec); }
    if (e.phase === 'pre' && !rec.pre) rec.pre = e;
    if (e.phase === 'post' && !rec.post) rec.post = e;
  }
  const last = order[order.length - 1];
  if (last && last.pre && !last.post && isSelfCheck(last.pre)) order.pop();
  for (const rec of order) rec.outcome = outcomeOf(rec);
  return order;
}

const SELF_CHECK = /(^|[\\/"'\s])src[\\/]+check\.js(?=["'\s]|$)/;
function isSelfCheck(pre) {
  const cmd = pre && pre.req && pre.req.command;
  return typeof cmd === 'string' && SELF_CHECK.test(cmd);
}

function outcomeOf({ pre, post }) {
  if (pre && pre.decision === 'deny') return OUTCOME.BLOCKED;
  if (post) {
    if (post.ok === false) return post.interrupted ? OUTCOME.INTERRUPTED : OUTCOME.FAILED;
    return OUTCOME.RAN;
  }
  // 도구 이름이 없는 옛 기록은 예전처럼 '거절'로 본다
  if (pre && pre.tool && !hasPostHook(pre.tool)) return pre.decision === 'ask' ? OUTCOME.UNKNOWN : OUTCOME.NOT_TRACKED;
  return OUTCOME.REJECTED;
}

module.exports = { pair, outcomeOf, OUTCOME };
