'use strict';
// 출시 환경별 확인 항목 목록(templates/checklist.json)을 init 답변에 맞게 고른다
const fs = require('fs');
const path = require('path');

const CHECKLIST_PATH = path.join(__dirname, '..', '..', 'templates', 'checklist.json');

function loadChecklist(file = CHECKLIST_PATH) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// 자유 답변("Supabase랑 스트라이프") → ['supabase', 'stripe']
function detectKeys(answer, aliases) {
  const text = (Array.isArray(answer) ? answer.join(' ') : String(answer || '')).toLowerCase();
  if (!text.trim()) return [];
  return Object.keys(aliases).filter((k) => aliases[k].some((a) => text.includes(a.toLowerCase())));
}

// config = { tools: '...', deploy: '...' } 또는 이미 감지된 { toolKeys, deployKeys }
function selectItems(config, checklist = loadChecklist()) {
  const toolKeys = config.toolKeys || detectKeys(config.tools, checklist.aliases);
  const deployKeys = config.deployKeys || detectKeys(config.deploy, checklist.aliases);
  const hasDeploy = deployKeys.length > 0 || String(config.deploy || '').trim().length > 0;
  const out = [];
  for (const item of checklist.items) {
    const a = item.applies || {};
    const because = [];
    if (a.always) because.push({ kind: 'always' });
    for (const k of a.tools || []) if (toolKeys.includes(k)) because.push({ kind: 'tool', key: k, label: checklist.labels[k] || k });
    for (const k of a.deploy || []) {
      if (k === '*' ? hasDeploy : deployKeys.includes(k)) because.push({ kind: 'deploy', key: k, label: k === '*' ? '출시 예정' : (checklist.labels[k] || k) });
    }
    if (because.length) out.push({ ...item, because });
  }
  return { items: out, toolKeys, deployKeys };
}

module.exports = { loadChecklist, detectKeys, selectItems, CHECKLIST_PATH };
