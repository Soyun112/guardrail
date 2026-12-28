'use strict';
// 분류 결과 → 확인 창·차단 메시지에 들어갈 짧은 문장
// 확인 창 사유는 최대 5줄:
//   주의 있음: 태그 / 주의(1줄) / 이게 뭔지 / 더 확인할 것 / 판단(1줄)
//   주의 없음: 태그 / 이게 뭔지 / 허락하면(차단이면 막은 이유) / 더 확인할 것 / 판단(1줄)
// 주의가 있으면 '허락하면'·'막은 이유'는 내용이 겹치므로 뺀다.
// 배포 명령(deploy_hint)일 때만 판단 줄 다음에 안내 줄 1줄을 더 붙여 6줄까지 허용한다.

const MAX_LINES = 5;
const MAX_LINES_DEPLOY = 6;

function deployHintLine(n) {
  const count = Number.isInteger(n) && n > 0 ? ` (기록에서 나온 항목 ${n}개)` : '';
  return `· 배포 전 확인 목록: /guardrail:check 를 먼저 실행해 보세요${count}`;
}

function tagLine(r) {
  const codes = r.threat_codes && r.threat_codes.length ? ` · ${r.threat_codes.join(' ')}` : '';
  return `[${r.grade}] ${r.title}${codes}`;
}

// 여러 문장을 한 줄로: 이미 합친 문장이 규칙 표에 있으면 그것이 한 개로 들어온다
function oneLine(list) {
  return list.filter(Boolean).map((s) => s.replace(/\s+/g, ' ').trim()).join(' ');
}

function formatReason(r) {
  const notes = (r.notes || []).filter(Boolean);
  const verdicts = (r.verdicts && r.verdicts.length ? r.verdicts : [r.verdict]).filter(Boolean);
  const lines = [tagLine(r)];
  if (notes.length) lines.push(`· 주의: ${oneLine(notes)}`);
  lines.push(`· 이게 뭔지: ${r.explain.what}`);
  if (!notes.length) {
    if (r.decision === 'deny' && r.explain.why_blocked) lines.push(`· 막은 이유: ${r.explain.why_blocked}`);
    else if (r.decision !== 'deny' && r.explain.if_allowed) lines.push(`· 허락하면: ${r.explain.if_allowed}`);
  }
  lines.push(`· 더 확인할 것: ${r.explain.check_more}`);
  lines.push(`· 판단: ${oneLine(verdicts)}`);
  if (r.deploy_hint && r.decision !== 'deny') lines.push(deployHintLine(r.deploy_hint_count));
  return lines.join('\n');
}

// 차단: Claude에게 가는 사유 (확인 창이 아니라 Claude가 읽는 글이라 안내 한 줄을 덧붙인다)
function formatDenyForClaude(r) {
  return `${formatReason(r)}\n가드레일 규칙 ${r.rule_id}에 따라 차단했습니다. 사용자에게 위 내용을 그대로 알리고, 다른 명령이나 도구로 같은 일을 시도하지 마세요.`;
}

module.exports = { formatReason, formatDenyForClaude, tagLine, deployHintLine, MAX_LINES, MAX_LINES_DEPLOY };
