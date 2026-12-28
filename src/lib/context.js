'use strict';
// 분류에 필요한 '상황'을 모은다: 프로젝트 파일, 셸 자동 승인 여부, 이번 세션의 위험 신호
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readLog } = require('./io');
const { normPath } = require('./util');

const AUTO_MODES = new Set(['bypassPermissions', 'auto']);
const SHELL_ALLOW = /^(Bash|PowerShell)(\((\*|:\*|\s*\*\s*)\))?$/;

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

function settingsFiles(projectDir) {
  const userDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return [
    path.join(projectDir, '.claude', 'settings.json'),
    path.join(projectDir, '.claude', 'settings.local.json'),
    path.join(userDir, 'settings.json'),
  ];
}

// 셸 명령을 묻지 않고 실행하는 상태인가
function detectShellAuto(input, projectDir) {
  if (input && AUTO_MODES.has(input.permission_mode)) return { on: true, why: `권한 모드 ${input.permission_mode}` };
  for (const f of settingsFiles(projectDir)) {
    const s = readJson(f);
    const allow = s && s.permissions && Array.isArray(s.permissions.allow) ? s.permissions.allow : [];
    const hit = allow.find((r) => typeof r === 'string' && SHELL_ALLOW.test(r.trim()));
    if (hit) return { on: true, why: `${path.basename(path.dirname(f))}/${path.basename(f)}의 allow 규칙 "${hit}"` };
  }
  return { on: false, why: '' };
}

function referencedFiles(compiled) {
  const names = new Set();
  for (const r of compiled.rules) {
    for (const m of r.match) if (m.file_exists) names.add(m.file_exists);
    for (const g of r.grade_if) if (g.when.file_exists) names.add(g.when.file_exists);
  }
  return [...names];
}

function buildContext(input, projectDir, compiled, logEntries) {
  const files = referencedFiles(compiled).filter((n) => {
    try { return fs.existsSync(path.join(projectDir, n)); } catch (_) { return false; }
  });
  const shell = detectShellAuto(input, projectDir);
  const sid = input && input.session_id;
  // 이번 세션 기록 중 필요한 줄만 해석 (JSON.stringify 결과 형식 기준의 빠른 거르기, 최종 판정은 아래에서 다시 함)
  //   - 신호가 있는 pre 줄
  //   - 실행에 성공한 post 줄 (실행된 경우만 세는 신호를 위해)
  const sidKey = sid ? `"session_id":${JSON.stringify(sid)}` : null;
  const entries = logEntries || (sidKey
    ? readLog(projectDir, (l) => l.includes(sidKey) && (
      (l.includes('"phase":"pre"') && !l.includes('"signals":[]')) ||
      (l.includes('"phase":"post"') && l.includes('"ok":true'))))
    : []);
  const executedOnly = new Set(compiled.raw.signals_executed_only || []);
  const ranIds = new Set(entries.filter((e) => e.phase === 'post' && e.ok === true && e.session_id === sid).map((e) => e.tool_use_id));
  const sessionSignals = new Set();
  for (const e of entries) {
    if (e.phase !== 'pre' || !sid || e.session_id !== sid) continue;
    for (const s of e.signals || []) {
      if (s === 'shell_auto') continue;
      if (executedOnly.has(s) && !ranIds.has(e.tool_use_id)) continue; // 예: 외부 문서 읽기는 실제로 읽었을 때만
      sessionSignals.add(s);
    }
  }
  const tmpDirs = [os.tmpdir()];
  if (input && typeof input.scratchpad_dir === 'string') tmpDirs.push(input.scratchpad_dir);
  return {
    projectDir: normPath(projectDir),
    tmpDirs: tmpDirs.map(normPath),
    files,
    shellAuto: shell.on,
    shellAutoWhy: shell.why,
    sessionSignals: [...sessionSignals].sort(),
  };
}

module.exports = { buildContext, detectShellAuto };
