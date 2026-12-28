'use strict';
// (요청, 상황) → 등급. 파일·시간·난수를 읽지 않는 순수 함수라서
// 같은 요청과 같은 상황이면 항상 같은 결과가 나온다.
//
// ctx = {
//   projectDir: 'C:/work/app',
//   tmpDirs: ['C:/tmp'],            // 프로젝트 밖이어도 '밖 수정'으로 보지 않을 임시 폴더
//   files: ['vercel.json'],          // 프로젝트에 있는 파일 (grade_if.file_exists 용)
//   shellAuto: false,                // 셸 자동 승인 상태인가
//   sessionSignals: ['external_read'] // 이번 세션 기록에서 이미 나온 신호
// }
const path = require('path');
const { parse } = require('./bash-parse');
const { loadRules } = require('./rules');
const { normPath, isAbsolute, isUnder, redact, shorten } = require('./util');

const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const TOOL_ALIAS = { MultiEdit: 'Edit', PowerShell: 'Bash' };

function str(v) { return typeof v === 'string' ? v : ''; }

function normalizeRequest(input, ctx) {
  const toolName = str(input && input.tool_name);
  const ti = (input && input.tool_input && typeof input.tool_input === 'object') ? input.tool_input : {};
  const req = { toolName, tool: TOOL_ALIAS[toolName] || toolName, shell: SHELL_TOOLS.has(toolName), raw: '', segments: [], paths: [], content: '', url: '' };

  if (req.shell) {
    req.raw = str(ti.command);
    req.segments = parse(req.raw);
    const m = req.raw.match(/https?:\/\/[^\s'"|;&)<>]+/i);
    req.url = m ? m[0] : '';
  }
  switch (req.tool) {
    case 'Read': case 'Write': case 'Edit':
      req.paths = [ti.file_path]; break;
    case 'NotebookRead': case 'NotebookEdit':
      req.paths = [ti.notebook_path || ti.file_path]; break;
    case 'Glob':
      req.paths = [ti.path, ti.pattern]; break;
    case 'Grep':
      req.paths = [ti.path, ti.glob]; break;
    case 'LS':
      req.paths = [ti.path]; break;
    case 'WebFetch':
      req.url = str(ti.url); break;
    case 'WebSearch':
      req.url = str(ti.query); break;
    default: break;
  }
  req.paths = req.paths.filter((p) => typeof p === 'string' && p).map(normPath);
  if (req.tool === 'Write') req.content = str(ti.content);
  if (req.tool === 'Edit') {
    req.content = Array.isArray(ti.edits) ? ti.edits.map((e) => str(e && e.new_string)).join('\n') : str(ti.new_string);
  }
  if (req.tool === 'NotebookEdit') req.content = str(ti.new_source);

  const projectDir = normPath(ctx.projectDir || '');
  req.absPaths = req.paths.map((p) => (isAbsolute(p) || !projectDir ? p : normPath(path.posix.join(projectDir, p))));
  return req;
}

function segmentMatch(m, req) {
  if (!m.program && !m.args && !m.segment) return true;
  if (!req.shell) return false;
  return req.segments.some((s) =>
    (!m.program || m.program.has(s.program)) &&
    (!m.args || m.args.test(s.argsText)) &&
    (!m.segment || m.segment.test(s.text)) &&
    !(m.unless && m.unless.test(s.argsText)));
}

function matchOne(m, req, ctx) {
  if (m.tools && !m.tools.has(req.tool)) return false;
  if (m.file_exists && !(ctx.files || []).includes(m.file_exists)) return false;
  if (m.path_scope) {
    if (!req.absPaths.length) return false;
    const projectDir = ctx.projectDir;
    const tmp = ctx.tmpDirs || [];
    const ok = req.absPaths.some((p) => {
      const inside = isUnder(p, projectDir);
      if (m.path_scope === 'inside') return inside;
      return !inside && !tmp.some((t) => isUnder(p, t));
    });
    if (!ok) return false;
  }
  if (m.path && !req.absPaths.some((p) => m.path.test(p))) return false;
  if (m.content && !m.content.test(req.content)) return false;
  if (m.url && !m.url.test(req.url)) return false;
  if (m.raw && !(req.shell && m.raw.test(req.raw))) return false;
  return segmentMatch(m, req);
}

function fill(text, req) {
  const cmd = shorten(redact(req.raw), 60);
  const p = req.paths[0] || '';
  const file = p ? (p.length > 40 ? p.split('/').pop() : p) : '(파일)';
  const url = req.url ? shorten(redact(req.url), 60) : (cmd || '(주소 없음)');
  return text.replace(/\{cmd\}/g, cmd || '(명령)').replace(/\{file\}/g, file).replace(/\{url\}/g, url);
}

const NO_DECISION = Object.freeze({ grade: null, decision: null, rule_id: null, matched: [], signals: [], threat_codes: [], notes: [], deploy_hint: false });

function classify(input, ctx = {}, compiled = loadRules()) {
  const req = normalizeRequest(input, ctx);
  const { gradeLevel, gradeDecision, levelToGrade } = compiled;

  const hits = [];
  for (const rule of compiled.rules) {
    if (!rule.match.some((m) => matchOne(m, req, ctx))) continue;
    let level = gradeLevel[rule.grade];
    const codes = [...rule.threat_codes];
    const notes = [];
    let verdict = rule.verdict;
    let verdictChanged = false;
    for (const g of rule.grade_if) {
      if (!matchOne(g.when, req, ctx)) continue;
      level = Math.max(level, gradeLevel[g.grade]);
      codes.push(...(g.threat_codes || []));
      if (g.note) notes.push(g.note);
      if (g.verdict) { verdict = g.verdict; verdictChanged = true; }
    }
    hits.push({ rule, level, codes, notes, verdict, verdictChanged });
  }

  const signals = new Set(hits.flatMap((h) => h.rule.signals));
  if (ctx.shellAuto) signals.add('shell_auto');

  if (!hits.length) {
    return { ...NO_DECISION, signals: [...signals].sort(), tool: req.toolName };
  }

  // 등급이 가장 높은 규칙, 같으면 표에서 뒤에 있는 규칙
  let win = hits[0];
  for (const h of hits) if (h.level >= win.level) win = h;

  let level = win.level;
  const codes = new Set(win.codes);
  const notes = [...win.notes];
  const combosHit = [];
  // 판단 문장: 기본(또는 grade_if) 문장에서 시작, 조합 문장은 기본이면 바꾸고 아니면 덧붙임
  let verdicts = [win.verdict];
  let merged = null; // grade_if + 조합이 함께 걸렸을 때 쓸 합친 문구

  // 위험한 조합: 세션 기록 + 지금 요청의 신호가 모두 갖춰졌고,
  // 지금 요청이 그 조합의 신호를 하나 이상 만들거나 밖으로 보내는 행동이면 한 단계 올린다 (상한 있음)
  // '실행된 경우만 세는 신호'(외부 문서 읽기)는 지금 요청이 만들어도 아직 실행 전이므로 세지 않는다.
  const executedOnly = new Set(compiled.raw.signals_executed_only || []);
  const nowSignals = [...signals].filter((s) => !executedOnly.has(s));
  const session = new Set([...(ctx.sessionSignals || []), ...nowSignals]);
  for (const combo of compiled.combos) {
    if (!combo.signals.every((s) => session.has(s))) continue;
    const contributes = nowSignals.some((s) => s !== 'shell_auto' && combo.signals.includes(s));
    const outbound = win.rule.action_type === '외부 전송·설치';
    if (!contributes && !outbound) continue;
    const cap = gradeLevel[combo.max_grade];
    if (level < cap) level = Math.min(level + 1, cap);
    combo.threat_codes.forEach((c) => codes.add(c));
    const labels = combo.signals.map((s) => compiled.signalLabels[s] || s).join(' + ');
    notes.push(combo.note.replace('{signals}', labels));
    combosHit.push(combo.id);
    const fr = combo.for_rules && combo.for_rules[win.rule.id];
    if (!fr) continue;
    if (win.verdictChanged && fr.with_grade_if) merged = fr.with_grade_if;
    else if (fr.verdict) verdicts = win.verdictChanged ? [...verdicts, fr.verdict] : [fr.verdict];
  }

  const explain = {
    what: r0(win.rule.explain.what),
    if_allowed: r0(win.rule.explain.if_allowed),
    check_more: r0(win.rule.explain.check_more),
    why_blocked: r0(win.rule.explain.why_blocked || win.rule.explain.if_allowed),
  };
  let finalNotes = notes;
  if (merged) {
    finalNotes = merged.notes ? [...merged.notes] : notes;
    for (const k of ['what', 'if_allowed', 'check_more']) if (k in merged) explain[k] = merged[k] === null ? null : r0(merged[k]);
    if (merged.verdict) verdicts = [merged.verdict];
  }
  function r0(t) { return fill(t, req); }

  const grade = levelToGrade[level];
  const r = win.rule;
  const predeploy = [];
  for (const h of hits.slice().sort((a, b) => a.rule.index - b.rule.index)) {
    for (const c of h.rule.predeploy_checks) if (!predeploy.includes(c)) predeploy.push(c);
  }
  return {
    grade,
    decision: gradeDecision[grade],
    rule_id: r.id,
    title: r.title,
    action_type: r.action_type,
    matched: hits.map((h) => h.rule.id),
    threat_codes: [...codes].sort(),
    signals: [...signals].sort(),
    combos: combosHit,
    notes: finalNotes,
    explain,
    verdicts: verdicts.map((v) => fill(v, req)),
    verdict: verdicts.map((v) => fill(v, req)).join(' '),
    predeploy_checks: predeploy,
    // 배포 명령이면 확인 창에 /guardrail:check 안내 줄 (N은 hook-pre가 기록을 보고 채움)
    deploy_hint: hits.some((h) => h.rule.deploy_hint === true),
    tool: req.toolName,
  };
}

module.exports = { classify, normalizeRequest };
