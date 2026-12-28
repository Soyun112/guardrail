'use strict';
// 셸 명령(Bash·PowerShell)을 하위 명령 단위로 나눈다.
// - && || ; | |& & 줄바꿈으로 나눔 (따옴표 안은 나누지 않음)
// - $( ), ` `, <( ) 안의 명령도 꺼냄
// - sudo, env, timeout 같은 감싸는 명령을 벗기고, /bin/cat → cat 처럼 이름만 남김
// - bash -c "...", powershell -Command "...", cmd /c ..., eval "..." 안의 명령도 다시 분해
// 완벽한 셸 해석기가 아니라, 흔한 우회를 잡기 위한 근사치다.

const MAX_DEPTH = 4;

function splitTopLevel(raw) {
  const parts = [];
  let cur = '';
  let q = null; // ' 또는 "
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    const n = raw[i + 1];
    if (q) {
      if (c === '\\' && q === '"' && n !== undefined) { cur += c + n; i++; continue; }
      if (c === q) q = null;
      cur += c;
      continue;
    }
    if (c === '\\' && n !== undefined) { cur += c + n; i++; continue; }
    if (c === "'" || c === '"') { q = c; cur += c; continue; }
    if (c === '\n' || c === ';') { parts.push(cur); cur = ''; continue; }
    if (c === '&' && n === '&') { parts.push(cur); cur = ''; i++; continue; }
    if (c === '|' && n === '|') { parts.push(cur); cur = ''; i++; continue; }
    if (c === '|') { parts.push(cur); cur = ''; if (n === '&') i++; continue; }
    if (c === '&') {
      const prev = cur.trimEnd().slice(-1);
      if (prev === '>' || prev === '<' || n === '>') { cur += c; continue; } // 2>&1, &>
      if (cur.trim() === '') { continue; } // PowerShell 호출 연산자: & "C:\x.exe"
      parts.push(cur); cur = ''; continue;
    }
    cur += c;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

// $( ... ), <( ... ), ` ... ` 안쪽 문자열들을 꺼낸다 (작은따옴표 안은 제외)
function extractSubstitutions(raw) {
  const found = [];
  let q = null;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (q === "'") { if (c === "'") q = null; continue; }
    if (c === '\\') { i++; continue; }
    if (c === "'" && q !== '"') { q = "'"; continue; }
    if (c === '"') { q = q === '"' ? null : '"'; continue; }
    if ((c === '$' || c === '<' || c === '>') && raw[i + 1] === '(') {
      let depth = 0;
      let j = i + 1;
      for (; j < raw.length; j++) {
        if (raw[j] === '(') depth++;
        else if (raw[j] === ')') { depth--; if (depth === 0) break; }
      }
      found.push(raw.slice(i + 2, j));
      i = j;
      continue;
    }
    if (c === '`') {
      const j = raw.indexOf('`', i + 1);
      if (j > i) { found.push(raw.slice(i + 1, j)); i = j; }
    }
  }
  return found.filter((s) => s.trim());
}

// 따옴표를 벗기며 단어로 나눈다. 역슬래시는 공백·따옴표·$·` 앞에서만 이스케이프로 본다(Windows 경로 보호).
function tokenize(seg) {
  const out = [];
  let cur = '';
  let has = false;
  let q = null;
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    const n = seg[i + 1];
    if (q === "'") { if (c === "'") q = null; else cur += c; continue; }
    if (q === '"') {
      if (c === '\\' && (n === '"' || n === '\\' || n === '$' || n === '`')) { cur += n; i++; continue; }
      if (c === '"') q = null; else cur += c;
      continue;
    }
    if (c === '\\' && n !== undefined && /[\s'"$`]/.test(n)) { cur += n; has = true; i++; continue; }
    if (c === "'" || c === '"') { q = c; has = true; continue; }
    if (/\s/.test(c)) { if (has || cur) out.push(cur); cur = ''; has = false; continue; }
    cur += c; has = true;
  }
  if (has || cur) out.push(cur);
  return out;
}

function baseName(tok) {
  return tok.replace(/\\/g, '/').split('/').pop().toLowerCase().replace(/\.(exe|cmd|bat|ps1|com)$/, '');
}

const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;
const WRAPPERS = {
  sudo: { argFlags: ['-u', '-g', '-h', '-p', '-C', '-U'] },
  doas: { argFlags: ['-u'] },
  env: { argFlags: ['-u', '-C', '-S'], assignments: true },
  timeout: { argFlags: ['-s', '-k', '--signal', '--kill-after'], positional: 1 },
  time: {},
  nice: { argFlags: ['-n'] },
  nohup: {},
  command: {},
  builtin: {},
  exec: {},
  noglob: {},
  stdbuf: { argFlags: ['-i', '-o', '-e'] },
  xargs: { argFlags: ['-n', '-I', '-L', '-P', '-s', '-d', '-E', '-a'] },
  start: {},
};

// 감싸는 명령을 벗기고 { program, args } 를 돌려준다
function unwrap(tokens) {
  let t = tokens.slice();
  while (t.length && ASSIGN.test(t[0])) t.shift();
  let lastWrapper = null;
  for (let guard = 0; guard < 10 && t.length; guard++) {
    const name = baseName(t[0]);
    const w = WRAPPERS[name];
    if (!w) break;
    lastWrapper = t[0];
    t.shift();
    let positional = w.positional || 0;
    while (t.length) {
      const a = t[0];
      if (a === '--') { t.shift(); break; }
      if (w.assignments && ASSIGN.test(a)) { t.shift(); continue; }
      if (a.startsWith('-') && a.length > 1) {
        t.shift();
        if ((w.argFlags || []).includes(a) && t.length) t.shift();
        continue;
      }
      if (positional > 0) { t.shift(); positional--; continue; }
      break;
    }
    while (t.length && ASSIGN.test(t[0])) t.shift();
  }
  if (!t.length && lastWrapper) t = [lastWrapper];
  if (!t.length) return null;
  return { program: baseName(t[0]), args: t.slice(1) };
}

// bash -c, powershell -Command, cmd /c, eval 안쪽 스크립트를 찾는다
function innerScripts(program, args) {
  const scripts = [];
  if (['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish'].includes(program)) {
    const i = args.findIndex((a) => /^-[a-z]*c[a-z]*$/i.test(a));
    if (i >= 0 && args[i + 1] !== undefined) scripts.push(args[i + 1]);
  } else if (['powershell', 'pwsh'].includes(program)) {
    const enc = args.findIndex((a) => /^-e(nc|ncodedcommand)?$/i.test(a));
    if (enc >= 0 && args[enc + 1]) {
      try { scripts.push(Buffer.from(args[enc + 1], 'base64').toString('utf16le')); } catch (_) { /* 무시 */ }
    }
    const i = args.findIndex((a) => /^-c(o(m(m(a(n(d)?)?)?)?)?)?$/i.test(a));
    if (i >= 0) scripts.push(args.slice(i + 1).join(' '));
    else if (enc < 0) {
      // powershell "Get-Content .env" 처럼 -Command 없이 바로 쓰는 경우
      const rest = args.filter((a) => !/^-(noprofile|nologo|noninteractive|executionpolicy|bypass|windowstyle|hidden)$/i.test(a) && !/^(bypass|hidden|unrestricted)$/i.test(a));
      if (rest.length && !rest[0].startsWith('-') && !/\.ps1$/i.test(rest[0])) scripts.push(rest.join(' '));
    }
  } else if (program === 'cmd') {
    const i = args.findIndex((a) => /^\/[ck]$/i.test(a));
    if (i >= 0) scripts.push(args.slice(i + 1).join(' '));
  } else if (program === 'eval' || program === 'invoke-expression' || program === 'iex') {
    if (args.length) scripts.push(args.join(' '));
  }
  return scripts;
}

function parse(raw, depth = 0) {
  const segments = [];
  if (typeof raw !== 'string' || !raw.trim() || depth > MAX_DEPTH) return segments;
  for (const part of splitTopLevel(raw)) {
    const toks = tokenize(part);
    const u = unwrap(toks);
    if (u) {
      const argsText = u.args.join(' ');
      segments.push({ program: u.program, args: u.args, argsText, text: (u.program + ' ' + argsText).trim() });
      for (const s of innerScripts(u.program, u.args)) segments.push(...parse(s, depth + 1));
    }
  }
  for (const sub of extractSubstitutions(raw)) segments.push(...parse(sub, depth + 1));
  return segments;
}

module.exports = { parse, splitTopLevel, tokenize, unwrap, extractSubstitutions, baseName };
