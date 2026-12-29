'use strict';

function text(value) {
  return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

function stamp(ms, separator = ':') {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(separator);
}

function displayStamp(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function evidenceIds(value) {
  return [...new Set((Array.isArray(value) ? value : []).map((item) => String(item || '').trim()).filter(Boolean))].slice(0, 12);
}

function normalizeStudySummary(raw = {}, fallbackText = '') {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const rawPoints = Array.isArray(source.keyPointItems) ? source.keyPointItems : (Array.isArray(source.keyPoints) ? source.keyPoints : []);
  const keyPointItems = rawPoints.map((item) => ({
    text: text(typeof item === 'object' ? item.text : item),
    evidence: evidenceIds(typeof item === 'object' ? item.evidence : []),
  })).filter((item) => item.text).slice(0, 160);
  const sections = (Array.isArray(source.sections) ? source.sections : []).filter((item) => item && typeof item === 'object').map((item) => ({
    title: text(item.title) || '课堂片段',
    summary: text(item.summary),
    evidence: evidenceIds(item.evidence),
    start: text(item.start),
    end: text(item.end),
  })).filter((item) => item.summary).slice(0, 160);
  const terms = (Array.isArray(source.terms) ? source.terms : []).filter((item) => item && typeof item === 'object').map((item) => ({
    term: text(item.term), explanation: text(item.explanation), evidence: evidenceIds(item.evidence),
  })).filter((item) => item.term && item.explanation).slice(0, 120);
  const rawQuestions = Array.isArray(source.questionItems) ? source.questionItems : (Array.isArray(source.questions) ? source.questions : []);
  const questionItems = rawQuestions.map((item) => ({
    question: text(typeof item === 'object' ? item.question : item),
    answer: text(typeof item === 'object' ? item.answer : ''),
    evidence: evidenceIds(typeof item === 'object' ? item.evidence : []),
  })).filter((item) => item.question).slice(0, 160);
  return {
    overview: text(source.overview) || text(fallbackText).slice(0, 1600) || '模型未返回课程概览。',
    keyPointItems,
    keyPoints: keyPointItems.map((item) => item.text),
    sections,
    terms,
    questionItems,
    questions: questionItems.map((item) => item.question),
    limitations: text(source.limitations),
    degraded: Boolean(source.degraded),
    degradedNodes: Math.max(0, Number(source.degradedNodes) || 0),
    fallbackKind: text(source.fallbackKind),
    recoveredFromTruncation: Boolean(source.recoveredFromTruncation),
  };
}

function validateStudyEvidence(summary, evidence = [], duration = 0, { strict = true } = {}) {
  const byId = new Map((evidence || []).map((item) => [String(item.id), item]));
  const durationMs = Math.max(0, Number(duration) * 1000 || 0);
  const resolve = (ids) => evidenceIds(ids).filter((id) => byId.has(id));
  const boundedTime = (ids) => {
    const items = resolve(ids).map((id) => byId.get(id));
    if (!items.length) return null;
    let startMs = Math.min(...items.map((item) => Math.max(0, Number(item.startMs ?? Number(item.time) * 1000) || 0)));
    let endMs = Math.max(...items.map((item) => Math.max(0, Number(item.endMs ?? Number(item.end ?? item.time) * 1000) || 0)));
    if (durationMs) {
      startMs = Math.min(startMs, durationMs);
      endMs = Math.min(endMs, durationMs);
    }
    return { startMs, endMs: Math.max(startMs, endMs), start: displayStamp(startMs), end: displayStamp(endMs) };
  };
  const sections = [];
  for (const section of summary.sections || []) {
    const ids = resolve(section.evidence);
    const times = boundedTime(ids);
    if (!times && strict) continue;
    sections.push({
      ...section,
      evidence: ids,
      ...(times || { startMs: 0, endMs: 0, start: section.start || '0:00', end: section.end || section.start || '0:00' }),
      verified: Boolean(times),
    });
  }
  sections.sort((a, b) => a.startMs - b.startMs);
  const filterClaims = (items) => (items || []).map((item) => ({ ...item, evidence: resolve(item.evidence) }))
    .filter((item) => !strict || item.evidence.length > 0);
  const keyPointItems = filterClaims(summary.keyPointItems);
  const questionItems = filterClaims(summary.questionItems);
  const terms = filterClaims(summary.terms);
  return {
    ...summary,
    keyPointItems,
    keyPoints: keyPointItems.map((item) => item.text),
    sections,
    questionItems,
    questions: questionItems.map((item) => item.question),
    terms,
    evidence: (evidence || []).map((item) => ({
      id: String(item.id),
      kind: item.kind,
      time: Number(item.time) || 0,
      end: Number(item.end ?? item.time) || 0,
      startMs: Math.max(0, Number(item.startMs ?? Number(item.time) * 1000) || 0),
      endMs: Math.max(0, Number(item.endMs ?? Number(item.end ?? item.time) * 1000) || 0),
      label: text(item.label),
      text: text(item.text),
    })),
  };
}

function createTranscriptChunks(segments, { targetMs = 7 * 60 * 1000, maxChars = 10000, overlapSegments = 1 } = {}) {
  const chunks = [];
  let current = [];
  const push = () => {
    if (!current.length) return;
    chunks.push({ id: `C${String(chunks.length + 1).padStart(3, '0')}`, segments: current });
    current = overlapSegments > 0 ? current.slice(-overlapSegments) : [];
  };
  for (const segment of segments || []) {
    const chars = current.reduce((sum, item) => sum + item.text.length, 0);
    const elapsed = current.length ? segment.endMs - current[0].startMs : 0;
    if (current.length && (elapsed > targetMs || chars + segment.text.length > maxChars)) push();
    current.push(segment);
  }
  if (current.length) push();
  return chunks.map((chunk) => ({
    ...chunk,
    startMs: chunk.segments[0]?.startMs || 0,
    endMs: chunk.segments[chunk.segments.length - 1]?.endMs || 0,
    text: chunk.segments.map((item) => `[${item.id} ${displayStamp(item.startMs)}] ${item.text}`).join('\n'),
  }));
}

function buildStudyMapInput({ chunk, notes = [], evidence = [], context = {} }) {
  const chunkIds = new Set(chunk.segments.map((item) => item.id));
  const relevant = evidence.filter((item) => chunkIds.has(item.id) || (item.endMs >= chunk.startMs && item.startMs <= chunk.endMs));
  const frameIds = new Set(relevant.filter((item) => item.kind !== 'transcript').map((item) => item.id));
  return {
    task: 'map',
    course: { title: context.title || '', courseName: context.courseName || '', teacher: context.teacher || '' },
    chunk: { id: chunk.id, startMs: chunk.startMs, endMs: chunk.endMs },
    courseOutline: (context.outline || []).map((item) => ({ id: item.id, startMs: item.startMs, endMs: item.endMs, preview: item.preview || '' })),
    transcript: chunk.segments.map((item) => ({ id: item.id, startMs: item.startMs, endMs: item.endMs, text: item.text })),
    evidence: relevant.map((item) => ({
      id: item.id,
      kind: item.kind,
      startMs: item.startMs,
      endMs: item.endMs,
      ...(item.kind === 'transcript' ? {} : { label: item.label || '' }),
    })),
    visualNotes: notes.filter((note) => (String(note).match(/F\d{3,}/g) || []).some((id) => frameIds.has(id))),
    instructions: [
      '只整理本块，courseOutline 仅用于定位，未出现在本块的后续内容不能作为本块结论。',
      '根据真实知识推进组织章节，保留定义、适用条件、法条/公式、推理步骤、例题和易错点，不为了凑数拆分或合并主题。',
      '课程大纲、章节和自测题必须引用本块真实证据编号；ASR 不确定之处放入 limitations，不借常识补写。',
    ],
  };
}

function mergeStudyMaps(maps) {
  const merged = normalizeStudySummary({});
  for (const map of maps || []) {
    const item = normalizeStudySummary(map);
    merged.keyPointItems.push(...item.keyPointItems);
    merged.sections.push(...item.sections);
    merged.terms.push(...item.terms);
    merged.questionItems.push(...item.questionItems);
  }
  merged.keyPoints = merged.keyPointItems.map((item) => item.text);
  merged.questions = merged.questionItems.map((item) => item.question);
  merged.degraded = (maps || []).some((item) => item?.degraded);
  merged.degradedNodes = (maps || []).reduce((sum, item) => sum + (item?.degraded ? Math.max(1, Number(item.degradedNodes) || 0) : 0), 0);
  merged.fallbackKind = (maps || []).map((item) => item?.fallbackKind).find(Boolean) || '';
  merged.recoveredFromTruncation = (maps || []).some((item) => item?.recoveredFromTruncation);
  return merged;
}

function buildMindmap(summary, title = '课程复习') {
  return {
    title,
    children: [
      { title: '核心概览', children: [{ title: summary.overview || '暂无概览', evidence: [] }] },
      { title: '核心知识点', children: (summary.keyPointItems || []).slice(0, 20).map((item) => ({ title: item.text, evidence: item.evidence })) },
      { title: '课堂章节', children: (summary.sections || []).map((section) => ({
        title: `${section.start || ''} ${section.title}`.trim(),
        evidence: section.evidence,
        startMs: section.startMs,
        children: [{ title: section.summary, evidence: section.evidence }],
      })) },
      { title: '术语表', children: (summary.terms || []).map((term) => ({ title: `${term.term}：${term.explanation}`, evidence: term.evidence })) },
      { title: '自测问题', children: (summary.questionItems || []).map((item) => ({ title: item.question, evidence: item.evidence })) },
    ].filter((node) => node.children.length),
  };
}

function mindmapToMarkdown(mindmap) {
  const lines = [`# ${mindmap.title || '课程思维导图'}`];
  const walk = (node, depth) => {
    lines.push(`${'  '.repeat(depth)}- ${node.title}${node.startMs != null ? `（${displayStamp(node.startMs)}）` : ''}`);
    for (const child of node.children || []) walk(child, depth + 1);
  };
  for (const node of mindmap.children || []) walk(node, 0);
  return `${lines.join('\n')}\n`;
}

function summaryToMarkdown(summary, {
  title = '课程复习笔记', courseName = '', teacher = '', transcript = null,
  includeTranscript = false, obsidian = false, exportedAt = new Date(),
} = {}) {
  const lines = [];
  if (obsidian) {
    lines.push('---', `title: ${JSON.stringify(title)}`, `course: ${JSON.stringify(courseName)}`, `teacher: ${JSON.stringify(teacher)}`, `exported_at: ${JSON.stringify(exportedAt.toISOString())}`, 'tags:', '  - BUCT智慧课堂', '  - AI复习笔记', '---', '');
  }
  lines.push(`# ${title}`, '', summary.overview || '', '', '## 核心知识点');
  for (const item of summary.keyPointItems || []) lines.push(`- ${item.text}${item.evidence.length ? `（依据：${item.evidence.join('、')}）` : ''}`);
  lines.push('', '## 章节时间线');
  for (const section of summary.sections || []) {
    lines.push('', `### ${section.start}–${section.end} ${section.title}`, '', section.summary, '', `> 依据：${section.evidence.join('、')}`);
  }
  if ((summary.terms || []).length) {
    lines.push('', '## 术语与概念');
    for (const term of summary.terms) lines.push(`- **${term.term}**：${term.explanation}`);
  }
  if ((summary.questionItems || []).length) {
    lines.push('', '## 自测与答案');
    summary.questionItems.forEach((item, index) => {
      lines.push('', `### ${index + 1}. ${item.question}`, '', item.answer || '请回到依据片段作答。', '', `> 依据：${item.evidence.join('、')}`);
    });
  }
  if (summary.limitations) lines.push('', '## 信息缺口与核对提示', '', summary.limitations);
  if (includeTranscript && transcript?.segments?.length) {
    lines.push('', '## 语音转写', '', `> 时间精度：${transcript.timePrecision === 'chunk' ? '块级（只能定位到分块起点）' : '句级'}`, '');
    for (const segment of transcript.segments) lines.push(`- **${displayStamp(segment.startMs)} ${segment.id}** ${segment.text}`);
  }
  lines.push('', '> AI 生成内容仅供复习参考，请核对关键公式、数字与课堂原文。', '');
  return lines.join('\n');
}

function transcriptToVtt(transcript) {
  const lines = ['WEBVTT', ''];
  for (const segment of transcript?.segments || []) {
    lines.push(segment.id, `${stamp(segment.startMs)}.000 --> ${stamp(segment.endMs)}.000`, segment.text, '');
  }
  return lines.join('\n');
}

function transcriptToSrt(transcript) {
  const lines = [];
  (transcript?.segments || []).forEach((segment, index) => {
    lines.push(String(index + 1), `${stamp(segment.startMs)},000 --> ${stamp(segment.endMs)},000`, segment.text, '');
  });
  return lines.join('\n');
}

module.exports = {
  normalizeStudySummary,
  validateStudyEvidence,
  createTranscriptChunks,
  buildStudyMapInput,
  mergeStudyMaps,
  buildMindmap,
  mindmapToMarkdown,
  summaryToMarkdown,
  transcriptToVtt,
  transcriptToSrt,
  displayStamp,
};
