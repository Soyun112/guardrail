'use strict';
// 실행 직후(PostToolUse·PostToolUseFailure) 훅을 돌리는 도구 = 확인 창이 뜰 수 있는 도구.
// hooks/hooks.json의 matcher, init --with-hooks, check.js의 거절 판정이 모두 이 값을 쓴다.
// 주의: matcher에 . * 같은 문자가 들어가면 Claude Code는 전체를 앞뒤 고정 없는 정규식으로 본다.
//       그래서 ^( … )$ 로 고정한다. (안 그러면 Write가 TodoWrite에도, Bash가 BashOutput에도 맞는다)
const POST_MATCHER = '^(Bash|PowerShell|Write|Edit|MultiEdit|NotebookEdit|WebFetch|WebSearch|mcp__.*)$';
const POST_RE = new RegExp(POST_MATCHER);

function hasPostHook(toolName) {
  return typeof toolName === 'string' && POST_RE.test(toolName);
}

module.exports = { POST_MATCHER, hasPostHook };
