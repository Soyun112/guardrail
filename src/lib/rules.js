'use strict';
// 규칙 표(rules/rules.json)를 읽고 정규식을 미리 컴파일한다.
const fs = require('fs');
const path = require('path');

const DEFAULT_RULES_PATH = path.join(__dirname, '..', '..', 'rules', 'rules.json');
const REGEX_FIELDS = ['path', 'content', 'url', 'args', 'segment', 'raw', 'unless'];

function expand(src, patterns) {
  return src.replace(/\{\{(\w+)\}\}/g, (m, name) => {
    if (!(name in patterns)) throw new Error(`알 수 없는 패턴 이름: ${name}`);
    return patterns[name];
  });
}

function compileMatcher(m, patterns, where) {
  const out = { ...m };
  const flags = m.case_sensitive ? '' : 'i';
  for (const f of REGEX_FIELDS) {
    if (m[f] === undefined) continue;
    try {
      out[f] = new RegExp(expand(m[f], patterns), flags);
    } catch (e) {
      throw new Error(`${where}.${f} 정규식 오류: ${e.message}`);
    }
  }
  if (m.program) out.program = new Set(m.program.map((p) => p.toLowerCase()));
  if (m.tools) out.tools = new Set(m.tools);
  return out;
}

function compile(table) {
  const patterns = table.patterns || {};
  const gradeLevel = {};
  const gradeDecision = {};
  for (const g of table.grades) {
    gradeLevel[g.name] = g.level;
    gradeDecision[g.name] = g.decision;
  }
  const rules = table.rules.map((r, index) => ({
    ...r,
    index,
    match: r.match.map((m, i) => compileMatcher(m, patterns, `${r.id}.match[${i}]`)),
    grade_if: (r.grade_if || []).map((g, i) => ({
      ...g,
      when: compileMatcher(g.when, patterns, `${r.id}.grade_if[${i}].when`),
    })),
  }));
  const levelToGrade = Object.fromEntries(table.grades.map((g) => [g.level, g.name]));
  return {
    raw: table,
    rules,
    combos: table.combos || [],
    signalLabels: table.signal_labels || {},
    gradeLevel,
    gradeDecision,
    levelToGrade,
  };
}

let cache = null;
function loadRules(file = DEFAULT_RULES_PATH) {
  if (cache && cache.file === file) return cache.compiled;
  const table = JSON.parse(fs.readFileSync(file, 'utf8'));
  const compiled = compile(table);
  cache = { file, compiled };
  return compiled;
}

module.exports = { loadRules, compile, DEFAULT_RULES_PATH };
