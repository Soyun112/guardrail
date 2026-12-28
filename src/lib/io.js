'use strict';
// 훅 공통: stdin 읽기, 프로젝트 폴더 찾기, 기록 파일 쓰기·읽기
const fs = require('fs');
const path = require('path');
const { redact, shorten, normPath } = require('./util');

function readStdin(timeoutMs = 3000) {
  return new Promise((resolve) => {
    let data = '';
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try { process.stdin.destroy(); } catch (_) { /* 무시 */ }
      resolve(data);
    };
    const timer = setTimeout(finish, timeoutMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { data += c; });
    process.stdin.on('end', () => { clearTimeout(timer); finish(); });
    process.stdin.on('error', () => { clearTimeout(timer); finish(); });
  });
}

function projectDirOf(input) {
  return process.env.CLAUDE_PROJECT_DIR || (input && typeof input.cwd === 'string' && input.cwd) || process.cwd();
}

function guardrailDir(projectDir) {
  return path.join(projectDir, '.guardrail');
}

function appendJsonl(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(obj) + '\n', 'utf8');
}

function logPath(projectDir) {
  return path.join(guardrailDir(projectDir), 'log.jsonl');
}

function appendLog(projectDir, entry) {
  appendJsonl(logPath(projectDir), entry);
}

function logError(projectDir, where, err) {
  try {
    const dir = guardrailDir(projectDir || process.cwd());
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'errors.log'), `${new Date().toISOString()} ${where}: ${err && err.stack ? err.stack : err}\n`, 'utf8');
  } catch (_) { /* 기록도 실패하면 조용히 넘어간다 */ }
}

const MAX_READ = 2 * 1024 * 1024;
// keep(line)이 주어지면 그 줄만 JSON으로 해석한다 (훅에서 빠르게 읽기 위해)
function readLog(projectDir, keep) {
  const file = logPath(projectDir);
  let text;
  try {
    const st = fs.statSync(file);
    if (st.size > MAX_READ) {
      const fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(MAX_READ);
      fs.readSync(fd, buf, 0, MAX_READ, st.size - MAX_READ);
      fs.closeSync(fd);
      text = buf.toString('utf8');
      text = text.slice(text.indexOf('\n') + 1); // 잘린 첫 줄 버림
    } else {
      text = fs.readFileSync(file, 'utf8');
    }
  } catch (_) {
    return [];
  }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || (keep && !keep(line))) continue;
    try { out.push(JSON.parse(line)); } catch (_) { /* 깨진 줄은 건너뜀 */ }
  }
  return out;
}

// 기록용 요약: 파일 내용·도구 결과는 남기지 않고, 명령은 비밀값을 가린다
function summarize(input) {
  const ti = (input && input.tool_input && typeof input.tool_input === 'object') ? input.tool_input : {};
  const s = {};
  if (typeof ti.command === 'string') s.command = shorten(redact(ti.command), 200);
  const p = ti.file_path || ti.notebook_path || ti.path;
  if (typeof p === 'string') s.path = normPath(p);
  if (typeof ti.pattern === 'string' && input.tool_name === 'Glob') s.pattern = ti.pattern;
  if (typeof ti.url === 'string') s.url = shorten(redact(ti.url), 200);
  if (typeof ti.query === 'string') s.query = shorten(ti.query, 100);
  return s;
}

module.exports = { readStdin, projectDirOf, guardrailDir, appendLog, readLog, logError, logPath, summarize };
