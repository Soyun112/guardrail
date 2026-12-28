'use strict';
// 경로 정리, 비밀값 가리기, 짧게 줄이기
const os = require('os');

// 역슬래시 → 슬래시, Git Bash식 /c/... → c:/..., 끝 슬래시 제거
function normPath(p) {
  if (typeof p !== 'string' || !p) return '';
  let s = p.replace(/\\/g, '/');
  s = s.replace(/^\/([a-zA-Z])\//, '$1:/');
  if (s.length > 1) s = s.replace(/\/+$/, '');
  return s;
}

function isAbsolute(p) {
  return /^([a-zA-Z]:)?\//.test(p);
}

function isUnder(child, parent) {
  if (!child || !parent) return false;
  const c = normPath(child);
  const d = normPath(parent);
  const ci = process.platform === 'win32' || /^[a-zA-Z]:/.test(d);
  const a = ci ? c.toLowerCase() : c;
  const b = ci ? d.toLowerCase() : d;
  return a === b || a.startsWith(b.endsWith('/') ? b : b + '/');
}

function defaultTmpDirs() {
  return [os.tmpdir()];
}

// 키·토큰처럼 보이는 값을 가린다 (기록과 화면 표시용)
const SECRET_PATTERNS = [
  /\b(sk|pk|rk)[-_](live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{16,}/g, // OpenAI, Stripe, Anthropic 등
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abpr]-[A-Za-z0-9-]{10,}/g, // Slack
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // JWT
  /\bAIza[0-9A-Za-z_-]{30,}/g, // Google
];
function redact(s) {
  if (typeof s !== 'string') return s;
  let out = s;
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[가림]');
  // KEY=값, TOKEN: 값, --password 값 형태
  out = out.replace(/\b([A-Za-z0-9_]*(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)[A-Za-z0-9_]*)(\s*[=:]\s*)(["']?)[^\s"'&|;]+\4/gi, '$1$3$4[가림]$4');
  out = out.replace(/(--?(password|token|api-key|secret)[= ])("?)[^\s"]+\3/gi, '$1$3[가림]$3');
  out = out.replace(/(Authorization:\s*(Bearer|Basic)\s+)[^\s"']+/gi, '$1[가림]');
  return out;
}

function shorten(s, max = 60) {
  if (typeof s !== 'string') return '';
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > max ? one.slice(0, max - 1) + '…' : one;
}

module.exports = { normPath, isAbsolute, isUnder, defaultTmpDirs, redact, shorten };
