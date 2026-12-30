'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { safeName } = require('./study-export');
const { displayStamp } = require('./study-document');
const { fingerprint, writeAtomic } = require('./pi-agent-runtime');

async function readExisting(file) {
  try {
    if (!(await fs.lstat(file)).isFile()) throw new Error('Invalid vault file');
    return await fs.readFile(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function slug(value) {
  const name = safeName(value).replace(/[. ]+$/, '') || '_';
  return /^(con|aux|nul|prn|com\d|lpt\d)(\.|$)/i.test(name) ? '_' + name : name;
}

function normalizeMarkdownHeadings(text, minLevel = 3) {
  const raw = String(text || '');
  if (!raw || !/(?:^|\n)#{1,6}[ \t]/.test(raw)) return raw;
  const lines = raw.split(/\r?\n/);
  let fence = null;
  let observedMin = 7;
  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1][0];
      else if (fenceMatch[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    const h = /^(#{1,6})([ \t]+.*)$/.exec(line);
    if (h && h[1].length < observedMin) observedMin = h[1].length;
  }
  if (observedMin >= minLevel || observedMin === 7) return raw;
  const shift = minLevel - observedMin;
  fence = null;
  return lines.map((line) => {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1][0];
      else if (fenceMatch[1][0] === fence) fence = null;
      return line;
    }
    if (fence) return line;
    const h = /^(#{1,6})([ \t]+.*)$/.exec(line);
    if (!h) return line;
    const nextLevel = Math.min(6, h[1].length + shift);
    return '#'.repeat(nextLevel) + h[2];
  }).join('\n');
}

function linkInlineEvidence(text, validIds) {
  const raw = String(text || '');
  if (!raw || !validIds?.size || !/L\d+:[A-Z]\d+/.test(raw)) return raw;
  const lines = raw.split(/\r?\n/);
  let fence = null;
  return lines.map((line) => {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1][0];
      else if (fenceMatch[1][0] === fence) fence = null;
      return line;
    }
    if (fence) return line;
    // Skip inline code spans and already-linked markdown labels [L1:P01](#...) or ![L1:P01](...)
    return line.replace(/(`[^`]*`|!?\[[^\]]*\]\([^)]*\))|\b(L\d+:[A-Z]\d+)\b/g, (match, protectedSpan, id) => {
      if (protectedSpan || !id || !validIds.has(id)) return match;
      return '[' + id + '](#' + id.replace(':', '-') + ')';
    });
  }).join('\n');
}

function knowledgeMarkdown(doc) {
  const { title, courseName, courseKey, scopeType, scopeKey, lectureIds, dateRange, engine } = doc;
  const header = { title, courseName, courseKey, scopeType, scopeKey, lectureIds, dateRange, engine };
  header.meetings = doc.meetings.map(({ date, startTime, stopTime, periods, classroom, teachingWeek }) =>
    ({ date, startTime, stopTime, periods, classroom, teachingWeek }));
  const validIds = new Set((doc.evidence || []).map(item => item.id));
  const link = value => linkInlineEvidence(value, validIds);
  const lines = ['---', ...Object.entries(header).map(([key, value]) => key + ': ' + JSON.stringify(value)),
    '---', '', '# ' + title, '', link(doc.overview), '', '## 课程与时间', ''];
  for (const [i, meeting] of doc.meetings.entries()) {
    lines.push('### ' + meeting.label, '');
    for (const lecture of doc.lectures.filter(item => item.meeting === i + 1)) {
      lines.push('- ' + lecture.ref + ' · ' + lecture.date + ' · ' + lecture.title);
    }
    lines.push('');
  }
  const refs = item => item.evidence.map(id => '[' + id + '](#' + id.replace(':', '-') + ')').join(' ');
  for (const section of doc.sections) lines.push('', '## ' + section.title, '', link(normalizeMarkdownHeadings(section.body, 3)), '', refs(section));
  lines.push('', '## 概念联系', '');
  for (const edge of doc.conceptGraph) lines.push('- ' + edge.from + ' → ' + edge.to + ' · ' + link(edge.relation) + ' ' + refs(edge));
  lines.push('', '## 板书与推导', '');
  for (const item of doc.derivations) lines.push('### ' + item.title, '', link(normalizeMarkdownHeadings(item.steps, 4)), '', refs(item), '');
  if (!doc.derivations.length) lines.push('未找到可核实的推导。');
  lines.push('', '## 考前自测', '');
  for (const item of doc.quiz) lines.push('**' + link(item.question) + '**', '', link(item.answer) + ' ' + refs(item), '');
  lines.push('', '## 术语表', '');
  for (const item of doc.glossary) lines.push('- **' + item.term + '** · ' + link(item.definition) + ' ' + refs(item));
  lines.push('', '## 证据索引', '');
  for (const item of doc.evidence) {
    lines.push('<a id="' + item.id.replace(':', '-') + '"></a>', '',
      '**' + item.id + '** · ' + displayStamp(item.startMs) + ' · ' + item.source, '', normalizeMarkdownHeadings(item.text || item.caption || '', 4), '');
    if (item.asset) lines.push('![' + item.id + '](' + item.asset + ')', '');
  }
  return lines.join('\n').trimEnd() + '\n';
}

// Serialize the manifest read/modify/write and publication for each vault in the host process.
const publishing = new Map();

class KnowledgeVault {
  constructor({ repository, vaultRoot }) {
    this.repository = repository;
    this.root = path.resolve(vaultRoot);
  }

  async save(document, files = new Map(), signal) {
    const previous = publishing.get(this.root);
    const pending = (previous || Promise.resolve()).catch(() => {}).then(() => this.publish(document, files, signal));
    publishing.set(this.root, pending);
    try {
      return await pending;
    } finally {
      if (publishing.get(this.root) === pending) publishing.delete(this.root);
    }
  }

  async publish(document, files, signal) {
    signal?.throwIfAborted();
    const { id, courseName, scopeType, scopeKey, courseKey, title } = document;
    if (!['meeting', 'session', 'day', 'week', 'unit', 'course'].includes(scopeType)) throw new Error('Invalid vault scope');
    const course = slug(courseName);
    const scope = scopeType + '-' + slug(scopeKey) + '-' + fingerprint(id).slice(0, 10);
    const dir = path.join(this.root, course, scope);
    const index = path.join(dir, 'index.md');
    const manifestFile = path.join(this.root, 'manifest.json');
    for (const folder of [this.root, path.join(this.root, course), dir, path.join(dir, 'assets')]) {
      await fs.mkdir(folder, { recursive: true });
      if ((await fs.lstat(folder)).isSymbolicLink()) throw new Error('Vault directory is a link');
    }
    const manifest = JSON.parse(await readExisting(manifestFile) || '{"version":1,"documents":[]}');
    const doc = structuredClone(document);
    const updates = new Map();
    for (const item of doc.evidence) {
      signal?.throwIfAborted();
      if (!/^L\d+:[A-Z]\d+$/.test(item.id)) throw new Error('Invalid evidence ID');
      const file = files.get(item.id);
      if (!file?.filePath) continue;
      if (!/\.(?:jpeg|jpg|png|webp)$/i.test(file.filePath)) throw new Error('Invalid evidence image');
      const image = await fs.readFile(file.filePath);
      if (fingerprint(image.toString('base64')) !== file.digest) throw new Error('Evidence changed: ' + item.id);
      item.asset = 'assets/' + item.id.replace(':', '-') + path.extname(file.filePath).toLowerCase();
      updates.set(path.join(dir, item.asset), image);
    }
    const markdown = knowledgeMarkdown(doc);
    const record = { id, scopeType, scopeKey, courseKey, courseName, title, dateRange: doc.dateRange,
      lectureIds: doc.lectureIds, engine: doc.engine, vaultPath: index };
    manifest.documents = manifest.documents.filter(item => item.id !== id);
    manifest.documents.push({ ...record, vaultPath: [course, scope, 'index.md'].join('/') });
    manifest.documents.sort((a, b) => a.vaultPath.localeCompare(b.vaultPath));
    updates.set(path.join(dir, 'document.json'), JSON.stringify(doc, null, 2));
    updates.set(index, markdown);
    updates.set(manifestFile, JSON.stringify(manifest, null, 2));
    const backups = new Map();
    try {
      for (const [target, data] of updates) {
        signal?.throwIfAborted();
        const old = await readExisting(target);
        await writeAtomic(target, data);
        backups.set(target, old);
      }
      signal?.throwIfAborted();
      return await this.repository.putKnowledgeDoc({ ...record, doc, markdown });
    } catch (error) {
      for (const [file, old] of [...backups].reverse()) {
        if (old === undefined) await fs.rm(file, { force: true });
        else await writeAtomic(file, old);
      }
      throw error;
    }
  }
}

function formatCallout(type, title, body, { collapsed = false } = {}) {
  const marker = collapsed ? '-' : '';
  const heading = title ? `> [!${type}]${marker} ${title}` : `> [!${type}]${marker}`;
  const contentLines = String(body || '').trim().split(/\r?\n/).map((line) => (line.length ? `> ${line}` : '>'));
  return [heading, ...contentLines].join('\n');
}

function obsidianTag(value) {
  return String(value || '')
    .trim()
    .replace(/[\s/\\:#|[\]{}()<>?"'`~!@$%^&*+=,;]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function rewriteAssetLink(asset, assetPrefix) {
  const raw = String(asset || '').replace(/\\/g, '/');
  if (!raw || !assetPrefix) return raw;
  const cleanPrefix = String(assetPrefix).replace(/\\/g, '/').replace(/\/+$/, '');
  const rel = raw.replace(/^assets\//, '');
  const target = `${cleanPrefix}/${rel}`;
  return /[\s()]/.test(target) ? `<${target}>` : target;
}

function knowledgeToObsidianMarkdown(doc, { exportedAt = new Date(), assetPrefix = '' } = {}) {
  const title = String(doc?.title || doc?.courseName || '课程复习讲义');
  const courseName = String(doc?.courseName || '');
  const scopeType = String(doc?.scopeType || 'meeting');
  const scopeKey = String(doc?.scopeKey || '');
  const lectureIds = Array.isArray(doc?.lectureIds) ? doc.lectureIds.map(String) : [];
  const dateRange = doc?.dateRange && typeof doc.dateRange === 'object' ? doc.dateRange : null;
  const engine = String(doc?.engine || 'pi-agent');
  const meetings = Array.isArray(doc?.meetings)
    ? doc.meetings.map(({ date, startTime, stopTime, periods, classroom, teachingWeek }) =>
      ({ date, startTime, stopTime, periods, classroom, teachingWeek }))
    : [];
  const lectures = Array.isArray(doc?.lectures) ? doc.lectures : [];
  const evidence = Array.isArray(doc?.evidence) ? doc.evidence : [];
  const validIds = new Set(evidence.map((item) => item.id));
  const link = (value) => linkInlineEvidence(value, validIds);
  const refs = (item) => (Array.isArray(item?.evidence) ? item.evidence : [])
    .map((id) => '[' + id + '](#' + id.replace(':', '-') + ')')
    .join(' ');
  const tags = ['BUCT智慧课堂', 'AI复习笔记'];
  const courseTag = obsidianTag(courseName);
  if (courseTag && !tags.includes(courseTag)) tags.push(courseTag);
  const scopeTag = obsidianTag(scopeType);
  if (scopeTag) tags.push(`scope/${scopeTag}`);
  const exportedIso = exportedAt instanceof Date && !Number.isNaN(exportedAt.getTime())
    ? exportedAt.toISOString()
    : new Date().toISOString();

  const frontmatter = [
    '---',
    `title: ${JSON.stringify(title)}`,
    `course: ${JSON.stringify(courseName)}`,
    `courseName: ${JSON.stringify(courseName)}`,
    `scopeType: ${JSON.stringify(scopeType)}`,
    `scopeKey: ${JSON.stringify(scopeKey)}`,
    ...(dateRange?.start ? [`date: ${JSON.stringify(dateRange.start)}`] : []),
    ...(dateRange ? [`dateRange: ${JSON.stringify(dateRange)}`] : []),
    `lectureIds: ${JSON.stringify(lectureIds)}`,
    `engine: ${JSON.stringify(engine)}`,
    `exported_at: ${JSON.stringify(exportedIso)}`,
    ...(meetings.length ? [`meetings: ${JSON.stringify(meetings)}`] : []),
    'aliases:',
    `  - ${JSON.stringify(title)}`,
    'tags:',
    ...tags.map((tag) => `  - ${tag}`),
    '---',
  ];

  const lines = [...frontmatter, '', `# ${title}`, ''];
  if (doc?.overview) {
    lines.push(formatCallout('summary', '课程概览', link(doc.overview)), '');
  }
  if (meetings.length || lectures.length) {
    const scheduleLines = [];
    if (meetings.length) {
      for (const [i, meeting] of doc.meetings.entries()) {
        scheduleLines.push(`**${meeting.label || meeting.date || `第 ${i + 1} 次课`}**`);
        for (const lecture of lectures.filter((item) => item.meeting === i + 1)) {
          scheduleLines.push(`- ${lecture.ref} · ${lecture.date} · ${lecture.title}`);
        }
      }
    } else {
      for (const lecture of lectures) {
        scheduleLines.push(`- ${lecture.ref || ''} · ${lecture.date || ''} · ${lecture.title || lecture.lectureId || ''}`.trim());
      }
    }
    if (scheduleLines.length) {
      lines.push(formatCallout('info', '课程与时间', scheduleLines.join('\n'), { collapsed: true }), '');
    }
  }
  for (const section of Array.isArray(doc?.sections) ? doc.sections : []) {
    lines.push('', `## ${section.title}`, '', link(normalizeMarkdownHeadings(section.body, 3)), '', refs(section));
  }
  const conceptGraph = Array.isArray(doc?.conceptGraph) ? doc.conceptGraph : [];
  if (conceptGraph.length) {
    lines.push('', '## 概念联系', '');
    for (const edge of conceptGraph) {
      lines.push(`- **${edge.from}** → **${edge.to}** · ${link(edge.relation)} ${refs(edge)}`);
    }
  }
  const derivations = Array.isArray(doc?.derivations) ? doc.derivations : [];
  lines.push('', '## 板书与推导', '');
  if (derivations.length) {
    for (const item of derivations) {
      const stepBody = `${link(normalizeMarkdownHeadings(item.steps, 4))}\n\n${refs(item)}`.trim();
      lines.push(formatCallout('note', item.title, stepBody), '');
    }
  } else {
    lines.push('未找到可核实的推导。', '');
  }
  const quiz = Array.isArray(doc?.quiz) ? doc.quiz : [];
  lines.push('', '## 考前自测', '');
  for (const item of quiz) {
    const answerBody = `${link(item.answer)} ${refs(item)}`.trim();
    lines.push(formatCallout('question', link(item.question), answerBody, { collapsed: true }), '');
  }
  const glossary = Array.isArray(doc?.glossary) ? doc.glossary : [];
  lines.push('', '## 术语表', '');
  for (const item of glossary) {
    lines.push(`- **${item.term}** · ${link(item.definition)} ${refs(item)}`);
  }
  lines.push('', '## 证据索引', '');
  for (const item of evidence) {
    lines.push(`<a id="${item.id.replace(':', '-')}"></a>`, '',
      `**${item.id}** · ${displayStamp(item.startMs)} · ${item.source}`, '',
      normalizeMarkdownHeadings(item.text || item.caption || '', 4), '');
    if (item.asset) {
      lines.push(`![${item.id}](${rewriteAssetLink(item.asset, assetPrefix)})`, '');
    }
  }
  return lines.join('\n').trimEnd() + '\n';
}

function buildKnowledgeMindmap(doc, fallbackTitle = '课程思维导图') {
  const sections = Array.isArray(doc?.sections) ? doc.sections : [];
  const conceptGraph = Array.isArray(doc?.conceptGraph) ? doc.conceptGraph : [];
  const glossary = Array.isArray(doc?.glossary) ? doc.glossary : [];
  const quiz = Array.isArray(doc?.quiz) ? doc.quiz : [];
  const children = [];
  if (sections.length) {
    children.push({
      title: '核心章节',
      children: sections.map((sec) => {
        const subheadings = String(sec.body || '')
          .split(/\r?\n/)
          .map((line) => /^#{2,4}\s+(.+)$/.exec(line.trim())?.[1]?.trim())
          .filter(Boolean)
          .slice(0, 8)
          .map((heading) => ({ title: heading }));
        return { title: sec.title, ...(subheadings.length ? { children: subheadings } : {}) };
      }),
    });
  }
  if (conceptGraph.length) {
    children.push({
      title: '概念联系',
      children: conceptGraph.slice(0, 16).map((edge) => ({ title: `${edge.from} → ${edge.to}：${edge.relation}` })),
    });
  }
  if (glossary.length) {
    children.push({
      title: '核心术语',
      children: glossary.slice(0, 24).map((item) => ({ title: `${item.term}：${String(item.definition || '').slice(0, 80)}` })),
    });
  }
  if (quiz.length) {
    children.push({
      title: '考前自测',
      children: quiz.slice(0, 12).map((item) => ({ title: item.question })),
    });
  }
  return { title: doc?.title || fallbackTitle, children };
}

module.exports = {
  KnowledgeVault,
  knowledgeMarkdown,
  knowledgeToObsidianMarkdown,
  buildKnowledgeMindmap,
  normalizeMarkdownHeadings,
  linkInlineEvidence,
};
