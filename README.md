# 가드레일 (Guardrail)

코드를 모르는 창업자가 AI(Claude Code)의 권한 요청을 이해하고 판단하도록 돕는 Claude Code 플러그인입니다.

- **실행 직전(PreToolUse)**: 요청을 규칙 표(`rules/rules.json`)로 분류합니다.
  - 차단 → 막고 "막은 이유"를 알려 줍니다.
  - 확인 필요·강한 경고 → 확인 창에 쉬운 한국어 설명을 띄웁니다.
  - 알림 → 화면에는 띄우지 않고 기록만 남깁니다.
  - 배포 명령(git push, `vercel --prod` 등)이면 판단 줄 다음에 "/guardrail:check 를 먼저 실행해 보세요 (기록에서 나온 항목 N개)"를 붙입니다.
- **실행 직후(PostToolUse)**: 확인 창이 뜰 수 있는 도구(Bash, PowerShell, Write, Edit, MultiEdit, NotebookEdit, WebFetch, WebSearch, MCP)만 실제로 실행됐는지 `.guardrail/log.jsonl`에 기록합니다. 실행 직전 기록만 있고 직후 기록이 없으면 "거절"로 봅니다.
- **`/guardrail:init`**: 만들 것·쓸 도구·출시 환경을 물어보고 `CLAUDE.md`, `.claude/settings.json`(권한 규칙), `지침B.md`(직접 보는 확인표)를 만듭니다. 기존 파일은 덮어쓰지 않고, `settings.json`·`.gitignore`에 추가한 줄은 결과에 하나하나 보여 줍니다.
- **`/guardrail:check`**: 작업 기록 + `/security-review` 결과 + 출시 환경을 합쳐 배포 전 확인 목록을 만듭니다. 항목마다 "왜 나왔나"를 붙입니다.

분류는 규칙만으로 하고 LLM은 쓰지 않습니다. 같은 요청이면 항상 같은 등급이 나옵니다. 외부 패키지도 서버도 쓰지 않습니다(Node.js 18 이상).

## 설치

터미널에서 차례로 실행합니다.

```bash
# 1. 마켓플레이스 추가
claude plugin marketplace add Soyun112/guardrail

# 2. 플러그인 설치
claude plugin install guardrail@skku-guardrail
```

3. 쓰려는 프로젝트 폴더에서 Claude Code를 열고 `/guardrail:init`을 입력합니다. 세 가지 질문(만들 것, 쓸 도구, 출시 환경)에 답하면 시작 설정이 만들어집니다.

`/guardrail:init`·`/guardrail:check`는 각자 자기 스크립트(`src/init.js`, `src/check.js`)를 정해진 모양으로 실행할 때만 확인 창 없이 실행합니다(SKILL.md의 `allowed-tools`, 스킬을 실행한 그 차례에만 적용). 다른 명령이 붙거나 인자가 다르면 평소처럼 확인 창이 뜹니다.

### 개발·시험

```bash
# 설치하지 않고 한 세션만 써 보기
claude --plugin-dir /path/to/guardrail

# 테스트
node --test
```

플러그인 없이 쓰려면 `node src/init.js --with-hooks`를 실행합니다. 프로젝트 `.claude/settings.json`에 훅이 직접 등록됩니다.

### settings.json에 들어가는 권한 규칙

| 쓰는 방법 | init 옵션 | deny 규칙 | ask 규칙 |
|---|---|---|---|
| 플러그인 (`/guardrail:init`) | `--plugin` | 넣음 | **안 넣음** |
| 플러그인 없이 훅만 등록 | `--with-hooks` | 넣음 | **안 넣음** |
| 훅 없이 설정만 | (옵션 없음) | 넣음 | 넣음 |

- **deny 규칙**(`.env` 읽기, `rm -rf /` 등)은 훅이 멈춰도 막히도록 항상 넣습니다.
- **ask 규칙은 훅이 없을 때의 안전장치**입니다. 훅이 있으면 확인 창은 가드레일 훅이 쉬운 설명과 함께 띄웁니다. 이때 settings에 같은 명령의 ask 규칙이 있으면 Claude Code가 그 규칙 쪽으로 처리하면서 가드레일 설명이 빠지는 것을 확인했습니다(비대화형 모드에서 확인). 그래서 훅이 있으면 넣지 않습니다.
- 훅 모드로 다시 init을 하면, 예전에 들어간 ask 규칙은 지우지 않고 "주의"로 알려 줍니다.

## 파일

| 파일 | 역할 |
|---|---|
| `rules/rules.json` | 규칙 표 17개: 도구·명령 패턴 → 행동 유형 → 위협 코드 → 등급 → 해설 3문장 + 판단 → 배포 전 확인 항목 |
| `src/hook-pre.js` | PreToolUse 훅 |
| `src/hook-post.js` | PostToolUse·PostToolUseFailure 훅 |
| `src/init.js` | 시작 설정 |
| `src/check.js` | 배포 전 확인 목록 |
| `src/lib/` | 명령 분해, 분류기, 상황 수집, 기록, 문장 만들기 |
| `templates/` | CLAUDE.md·지침B.md·settings.json 템플릿, 출시 환경별 확인 항목 |
| `.claude-plugin/plugin.json`, `hooks/hooks.json`, `skills/` | 플러그인 구성 |
| `.claude-plugin/marketplace.json` | 마켓플레이스 `skku-guardrail` (플러그인 `guardrail` 하나, 이 저장소 루트) |
| `tests/` | `node --test`로 실행. `tests/samples.jsonl`은 샘플 권한 요청 |

## 위협 코드

과기정통부·KISA 「AI 보안 위협 대응 매뉴얼」(2026.7)에서 확인된 코드만 씁니다.

| 코드 | 위협 | 쓰는 곳 |
|---|---|---|
| A02 | 에이전트 하이재킹 | 위험한 조합(셸 자동 승인 + 외부 문서 읽기 + 비밀 파일 접근) |
| S04 | 취약한 버전의 에이전트 확장요소 사용 | MCP 서버·플러그인 추가 |
| H02 | 자율성으로 인한 통제 상실 | 삭제·배포·force push 등 되돌릴 수 없는 행동, 셸 자동 승인 |
| M07 | 부적절한 출력 처리 | 받은 스크립트를 바로 실행 (`curl … \| sh` 등) |

## 한계

- 테스트 샘플(`tests/samples.jsonl`)은 개발 중에 만든 예시입니다. 실제 권한 요청을 기반으로 한 정확도 측정은 아직 하지 않았습니다. 테스트를 통과했다는 것은 "예시 요청에 대해 의도한 등급이 나온다"는 뜻이지, 실제 사용에서 얼마나 잘 잡는지를 보여 주지는 않습니다.
- 규칙 표는 흔한 우회(`/bin/cat .env`, `bash -c "cat .env"`, `$(cat .env)`, `node -e …`, PowerShell `Get-Content`)를 잡습니다. 하지만 AI가 스크립트 파일을 만든 뒤 그 파일을 실행해 `.env`를 읽는 경우나, `grep -r`로 폴더 전체를 훑는 경우는 막지 못합니다.
- 훅에서 오류가 나면 "판단 없음"으로 넘어가 Claude Code 사용을 막지 않습니다. 오류는 `.guardrail/errors.log`에 남습니다.
- **훅이 오류로 멈추면 확인 창이 덜 뜰 수 있습니다.** 훅을 쓰는 경우 settings에 ask 규칙을 넣지 않기 때문에, 그동안은 Claude Code 기본 권한 흐름만 남습니다. deny 규칙(`.env` 읽기 등)은 그대로 막힙니다.
- 위험한 조합에서 "외부 문서 읽기"는 실제로 실행된 경우만 세고, "비밀 파일 접근"은 시도(차단된 것 포함)까지 셉니다. 순서(읽은 뒤에 접근했는지)는 아직 따지지 않습니다.
- Windows에서는 Node 프로세스 시작에만 150ms 안팎이 걸려, 훅이 도는 도구 호출마다 0.2초 정도 늦어질 수 있습니다.
- 기록(`.guardrail/log.jsonl`)에는 파일 내용과 도구 결과를 남기지 않습니다. 명령 속 키처럼 보이는 값은 가립니다.
