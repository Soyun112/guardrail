'use strict';
// 테스트 공통: 임시 프로젝트 만들기, 훅을 실제 프로세스로 실행하기
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

function makeProject(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guardrail-test-'));
  const configDir = path.join(dir, '__userconfig'); // 사용자 설정(~/.claude) 대신 쓸 빈 폴더
  fs.mkdirSync(configDir);
  for (const [name, content] of Object.entries(files)) {
    const p = path.join(dir, name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content));
  }
  return { dir, configDir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function runScript(script, stdin, { project, env = {}, args = [] } = {}) {
  const res = spawnSync(process.execPath, [path.join(ROOT, 'src', script), ...args], {
    input: typeof stdin === 'string' ? stdin : JSON.stringify(stdin),
    encoding: 'utf8',
    cwd: project ? project.dir : ROOT,
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: project ? project.dir : '',
      CLAUDE_CONFIG_DIR: project ? project.configDir : '',
      ...env,
    },
    timeout: 15000,
  });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
}

function readLogFile(project) {
  const f = path.join(project.dir, '.guardrail', 'log.jsonl');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

function preInput(tool_name, tool_input, extra = {}) {
  return {
    session_id: 'sess-1',
    transcript_path: '/tmp/t.jsonl',
    cwd: '.',
    permission_mode: 'default',
    hook_event_name: 'PreToolUse',
    tool_name,
    tool_input,
    tool_use_id: 'toolu_' + Math.random().toString(36).slice(2),
    ...extra,
  };
}

module.exports = { ROOT, makeProject, runScript, readLogFile, preInput };
