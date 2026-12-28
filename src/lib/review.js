'use strict';
// /security-review 결과(텍스트)를 항목 단위로 나눈다.
// 제목(#) 단위와 번호(1. 2.) 단위로 각각 나눠 보고, 항목이 더 많이 나오는 쪽을 쓴다.
// 둘 다 안 되면 전체를 항목 1개로 본다.

function clean(s) {
  return s.replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
}

function splitBy(lines, isStart, titleOf) {
  const items = [];
  let cur = null;
  for (const line of lines) {
    if (isStart(line)) {
      if (cur) items.push(cur);
      cur = { title: clean(titleOf(line)), body: [] };
    } else if (cur) {
      cur.body.push(line);
    }
  }
  if (cur) items.push(cur);
  return items.filter((i) => i.title);
}

function parseReview(text) {
  const src = String(text || '').replace(/\r\n/g, '\n');
  if (!src.trim()) return [];
  const lines = src.split('\n');

  // 제목: 가장 많이 쓰인 수준(## 등)을 기준으로. 문서 제목 하나뿐인 # 은 건너뜀
  const headingLevels = lines.map((l) => (l.match(/^(#{1,6})\s+\S/) || [])[1]).filter(Boolean).map((h) => h.length);
  let byHeading = [];
  if (headingLevels.length) {
    const counts = {};
    headingLevels.forEach((n) => { counts[n] = (counts[n] || 0) + 1; });
    const level = Number(Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a - b)[0]);
    const re = new RegExp(`^#{${level}}\\s+(.*)$`);
    byHeading = splitBy(lines, (l) => re.test(l), (l) => l.match(re)[1]);
  }
  const numRe = /^\s{0,3}(\d+)[.)]\s+(.*\S.*)$/;
  const byNumber = splitBy(lines, (l) => numRe.test(l), (l) => l.match(numRe)[2]);

  const best = byNumber.length > byHeading.length ? byNumber : byHeading;
  if (best.length >= 2) {
    return best.map((i) => ({ title: i.title.slice(0, 120), detail: clean(i.body.join(' ')).slice(0, 200) }));
  }
  const first = clean(lines.find((l) => l.trim()) || '');
  return [{ title: first.slice(0, 120) || '코드 점검 결과', detail: clean(src).slice(0, 200), whole: true }];
}

module.exports = { parseReview };
