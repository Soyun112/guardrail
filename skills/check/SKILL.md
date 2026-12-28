---
name: check
description: 배포 전 확인 목록을 만든다. 가드레일 작업 기록(.guardrail/log.jsonl), /security-review 결과, 출시 환경을 합쳐 항목마다 '왜 나왔나'를 붙인 마크다운을 보여 준다. 사용자가 배포 전 점검, 출시 전 확인, 확인 목록을 요청할 때 쓴다.
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/src/check.js" --out .guardrail/check.md)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/src/check.js" --out .guardrail/check.md)
---

# 배포 전 확인 목록

사용자는 코드를 모르는 창업자입니다. 쉬운 한국어로 짧게 말하세요.

1. 이 대화에 `/security-review` 결과가 있으면, 그 내용을 그대로 `.guardrail/security-review.txt`에 저장하세요. 없으면 이 단계를 건너뛰고, 마지막에 "`/security-review`를 먼저 돌리면 코드 점검 항목도 들어가요"라고 안내하세요.

2. 아래 명령을 **글자 그대로** 실행하세요. 앞에 `cd`를 붙이거나 `&&`로 다른 명령과 잇지 마세요. 그대로 실행해야 확인 창 없이 바로 실행돼요.

   ```
   node "${CLAUDE_PLUGIN_ROOT}/src/check.js" --out .guardrail/check.md
   ```

3. `.guardrail/check.md`를 읽고 사용자에게 보여 주세요.
   - 확인 목록은 그대로 보여 주되, 맨 앞에 "가장 먼저 볼 것" 3개를 골라 한 줄씩 설명하세요.
   - 항목마다 붙은 "왜 나왔나"(기록 / 코드 점검 / 출시 환경)는 지우지 마세요.
   - "막았거나 거절한 요청"이 있으면, 꼭 필요했던 일인지 사용자에게 물어보세요.
