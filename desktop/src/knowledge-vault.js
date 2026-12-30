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

function knowledgeMarkdown(doc) {
  const { title, courseName, courseKey, scopeType, scopeKey, lectureIds, dateRange, engine } = doc;
  const header = { title, courseName, courseKey, scopeType, scopeKey, lectureIds, dateRange, engine };
  header.meetings = doc.meetings.map(({ date, startTime, stopTime, periods, classroom, teachingWeek }) =>
    ({ date, startTime, stopTime, periods, classroom, teachingWeek }));
  const lines = ['---', ...Object.entries(header).map(([key, value]) => key + ': ' + JSON.stringify(value)),
    '---', '', '# ' + title, '', doc.overview, '', '## 课程与时间', ''];
  for (const [i, meeting] of doc.meetings.entries()) {
    lines.push('### ' + meeting.label, '');
    for (const lecture of doc.lectures.filter(item => item.meeting === i + 1)) {
      lines.push('- ' + lecture.ref + ' · ' + lecture.date + ' · ' + lecture.title);
    }
    lines.push('');
  }
  const refs = item => item.evidence.map(id => '[' + id + '](#' + id.replace(':', '-') + ')').join(' ');
  for (const section of doc.sections) lines.push('', '## ' + section.title, '', section.body, '', refs(section));
  lines.push('', '## 概念联系', '');
  for (const edge of doc.conceptGraph) lines.push('- ' + edge.from + ' → ' + edge.to + ' · ' + edge.relation + ' ' + refs(edge));
  lines.push('', '## 板书与推导', '');
  for (const item of doc.derivations) lines.push('### ' + item.title, '', item.steps, '', refs(item), '');
  if (!doc.derivations.length) lines.push('未找到可核实的推导。');
  lines.push('', '## 考前自测', '');
  for (const item of doc.quiz) lines.push('**' + item.question + '**', '', item.answer + ' ' + refs(item), '');
  lines.push('', '## 术语表', '');
  for (const item of doc.glossary) lines.push('- **' + item.term + '** · ' + item.definition + ' ' + refs(item));
  lines.push('', '## 证据索引', '');
  for (const item of doc.evidence) {
    lines.push('<a id="' + item.id.replace(':', '-') + '"></a>', '',
      '**' + item.id + '** · ' + displayStamp(item.startMs) + ' · ' + item.source, '', item.text || item.caption || '', '');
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

module.exports = { KnowledgeVault, knowledgeMarkdown };
