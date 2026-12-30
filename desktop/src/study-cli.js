'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createContentRepository } = require('./content-repository');
const { displayStamp, buildMindmap, mindmapToMarkdown, transcriptToVtt, transcriptToSrt } = require('./study-document');
const { safeName, writeStudyExport } = require('./study-export');
const { knowledgeToObsidianMarkdown, buildKnowledgeMindmap } = require('./knowledge-vault');

const SCHEMA_VERSION = 1;
const EXPORT_FORMATS = new Set(['markdown', 'obsidian', 'zip', 'json']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

class StudyCliError extends Error {
  constructor(code, message, exitCode = 1) {
    super(message);
    this.code = code;
    this.exitCode = exitCode;
  }
}

function usageError(message) {
  return new StudyCliError('INVALID_ARGUMENTS', message, 2);
}

function loadCache(dataDir) {
  const cachePath = path.join(dataDir, 'summaries.json');
  if (!fs.existsSync(cachePath)) return {};
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
  } catch {
    throw new StudyCliError('INVALID_SUMMARY_CACHE', '无法解析 summaries.json；请保留原文件并在桌面端检查摘要缓存。');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new StudyCliError('INVALID_SUMMARY_CACHE', 'summaries.json 的顶层结构无效。');
  }
  return raw;
}

function sensitiveKey(key) {
  const normalized = String(key).replace(/[^0-9a-z]/gi, '').toLowerCase();
  return /(?:urls?|uris?|paths?|cookies?|tokens?|secrets?|apikeys?|authorizations?|credentials?|signatures?|fingerprints?)$/.test(normalized)
    || ['session', 'sessions', 'sessionid', 'sessionids', 'webvpn', 'ticket', 'tickets', 'evidencefiles', 'workdir'].includes(normalized);
}

function safeValue(value) {
  if (Array.isArray(value)) return value.map(safeValue);
  if (!value || typeof value !== 'object') return value;
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (!sensitiveKey(key)) result[key] = safeValue(item);
  }
  return result;
}

function courseMetadata(course, newId) {
  const source = course && typeof course === 'object' ? course : {};
  return {
    newId: String(source.NewID || newId),
    title: String(source.Title || ''),
    courseName: String(source.CourseName || ''),
    teachers: String(source.Teachers || ''),
    startTime: source.StartTime == null ? null : String(source.StartTime),
    stopTime: source.StopTime == null ? null : String(source.StopTime),
    duration: source.Duration == null ? null : safeValue(source.Duration),
    classRoomName: String(source.ClassRoomName || ''),
    teachingBuildingName: String(source.TeachingBuildingName || ''),
  };
}

function safeNotes(rows) {
  return (rows || []).map((row) => ({
    id: String(row.id),
    assetKey: String(row.assetKey || 'default'),
    positionMs: Math.max(0, Number(row.positionMs) || 0),
    body: String(row.body || ''),
    draft: Boolean(row.draft),
    createdAt: row.createdAt || null,
    updatedAt: row.updatedAt || null,
  }));
}

function isInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function imageFile(root, candidate) {
  if (!candidate || !IMAGE_EXTENSIONS.has(path.extname(String(candidate)).toLowerCase())) return null;
  try {
    const resolvedRoot = fs.realpathSync(root);
    const resolved = fs.realpathSync(path.resolve(String(candidate)));
    if (!isInside(resolvedRoot, resolved) || !fs.statSync(resolved).isFile()) return null;
    return resolved;
  } catch {
    return null;
  }
}

function evidenceImageFiles(entry, dataDir) {
  const root = path.join(dataDir, 'summary-work');
  const files = {};
  for (const [id, candidate] of Object.entries(entry?.evidenceFiles || {})) {
    if (!/^F\d{3,}$/.test(id)) continue;
    const filePath = imageFile(root, candidate);
    if (filePath) files[id] = filePath;
  }
  return files;
}

function screenshotAttachments(rows, dataDir) {
  const root = path.join(dataDir, 'screenshots');
  return (rows || []).map((row) => {
    const filePath = imageFile(root, row.filePath);
    return filePath ? { ...row, filePath } : null;
  }).filter(Boolean);
}

function screenshotMetadata(rows, attachments) {
  const available = new Set(attachments.map((row) => String(row.id)));
  return (rows || []).map((row) => ({
    id: String(row.id),
    assetKey: String(row.assetKey || 'default'),
    positionMs: Math.max(0, Number(row.positionMs) || 0),
    width: row.width == null ? null : Number(row.width) || null,
    height: row.height == null ? null : Number(row.height) || null,
    noteId: row.noteId == null ? null : String(row.noteId),
    createdAt: row.createdAt || null,
    available: available.has(String(row.id)),
  }));
}

function evidenceImageMetadata(result, files) {
  const evidence = new Map((Array.isArray(result?.evidence) ? result.evidence : []).map((item) => [String(item.id), item]));
  return Object.keys(files).sort().map((id) => {
    const item = evidence.get(id) || {};
    return {
      id,
      positionMs: Math.max(0, Math.round(Number(item.startMs ?? Number(item.time) * 1000) || 0)),
    };
  });
}

async function openRepository(dataDir) {
  if (!fs.existsSync(path.join(dataDir, 'content.db'))) return null;
  return createContentRepository({ dataDir });
}

async function findKnowledgeDoc(repository, id) {
  if (!repository) return null;
  const target = String(id);
  const direct = await repository.getKnowledgeDoc(target);
  if (direct) return direct;
  const all = await repository.listKnowledgeDocs();
  const matches = (all || []).filter((doc) => Array.isArray(doc.lectureIds) && doc.lectureIds.includes(target));
  if (!matches.length) return null;
  const scopeRank = { meeting: 0, session: 1, day: 2, week: 3, unit: 4, course: 5 };
  matches.sort((a, b) =>
    (scopeRank[a.scopeType] ?? 9) - (scopeRank[b.scopeType] ?? 9)
    || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return matches[0];
}

async function withStudyData(dataDir, newId, callback) {
  const cache = loadCache(dataDir);
  const repository = await openRepository(dataDir);
  try {
    const target = String(newId);
    const entry = cache[target];
    const course = repository ? await repository.getCourse(target) : null;
    if (entry?.result && !entry.result.mindmap && entry.result.sections?.length) {
      entry.result.mindmap = buildMindmap(entry.result, course?.Title || entry.result.title || '课程复习');
    }
    const knowledgeDoc = !entry?.result ? await findKnowledgeDoc(repository, target) : null;
    const aiState = !entry?.result && repository ? await repository.getAiState(`summary:${target}`) : null;
    const noteRows = repository ? await repository.listNotes(target) : [];
    const screenshotRows = repository ? await repository.listScreenshots(target) : [];
    return await callback({ cache, entry, knowledgeDoc, aiState, course, noteRows, screenshotRows, repository });
  } finally {
    if (repository) await repository.close();
  }
}

function requireEntry(entry, newId, { knowledgeDoc = null, aiState = null } = {}) {
  if (entry?.result) return entry;
  if (knowledgeDoc || aiState?.data?.transcript?.used) return null;
  throw new StudyCliError('STUDY_NOT_FOUND', `找不到 NewID=${newId} 的已生成学习文档。`);
}

function transcriptSegmentCount(result) {
  if (Array.isArray(result?.transcript?.segments)) return result.transcript.segments.length;
  if (Array.isArray(result?.transcript?.chunks)) return result.transcript.chunks.length;
  return 0;
}

function makeKnowledgeShowPayload({ newId, knowledgeDoc, aiState, course, noteRows, screenshotRows, dataDir }) {
  const attachments = screenshotAttachments(screenshotRows, dataDir);
  const safeDoc = knowledgeDoc?.doc ? safeValue(knowledgeDoc.doc) : null;
  const transcript = safeValue(aiState?.data?.transcript || null);
  const fallbackCourse = course || {
    NewID: String(newId),
    Title: knowledgeDoc?.title || aiState?.data?.meta?.title || '',
    CourseName: knowledgeDoc?.courseName || aiState?.data?.meta?.courseName || '',
    Duration: aiState?.data?.meta?.duration ?? null,
  };
  const evidenceImages = (Array.isArray(safeDoc?.evidence) ? safeDoc.evidence : [])
    .filter((item) => item && item.asset)
    .map((item) => ({
      id: String(item.id),
      source: String(item.source || ''),
      positionMs: Math.max(0, Math.round(Number(item.startMs ?? Number(item.time) * 1000) || 0)),
      asset: String(item.asset),
    }));
  return {
    schemaVersion: SCHEMA_VERSION,
    newId: String(newId),
    source: knowledgeDoc ? 'knowledge_doc' : 'ai_state',
    documentId: knowledgeDoc ? String(knowledgeDoc.id) : null,
    scopeType: knowledgeDoc ? String(knowledgeDoc.scopeType || '') : null,
    scopeKey: knowledgeDoc ? String(knowledgeDoc.scopeKey || '') : null,
    lectureIds: knowledgeDoc ? [...(knowledgeDoc.lectureIds || [])] : [String(newId)],
    course: courseMetadata(fallbackCourse, newId),
    summaryCreatedAt: knowledgeDoc?.updatedAt || knowledgeDoc?.createdAt || aiState?.updatedAt || null,
    summary: safeDoc,
    markdown: knowledgeDoc?.markdown || null,
    transcript,
    notes: safeNotes(noteRows),
    screenshots: screenshotMetadata(screenshotRows, attachments),
    evidenceImages,
  };
}

function makeShowPayload({ newId, entry, knowledgeDoc, aiState, course, noteRows, screenshotRows, dataDir }) {
  if (!entry?.result) {
    return makeKnowledgeShowPayload({ newId, knowledgeDoc, aiState, course, noteRows, screenshotRows, dataDir });
  }
  const result = safeValue(entry.result);
  const transcript = result.transcript || null;
  const summary = { ...result };
  delete summary.transcript;
  const files = evidenceImageFiles(entry, dataDir);
  const attachments = screenshotAttachments(screenshotRows, dataDir);
  return {
    schemaVersion: SCHEMA_VERSION,
    newId: String(newId),
    course: courseMetadata(course, newId),
    summaryCreatedAt: entry.createdAt || result.meta?.createdAt || null,
    summary,
    transcript,
    notes: safeNotes(noteRows),
    screenshots: screenshotMetadata(screenshotRows, attachments),
    evidenceImages: evidenceImageMetadata(result, files),
  };
}

async function listStudies(dataDir) {
  const cache = loadCache(dataDir);
  const ids = Object.keys(cache).filter((id) => cache[id]?.result).sort();
  const repository = await openRepository(dataDir);
  try {
    const courses = repository ? await repository.getCourseMap(ids) : {};
    const items = [];
    const seen = new Set();
    for (const newId of ids) {
      seen.add(newId);
      const entry = cache[newId];
      const noteRows = repository ? await repository.listNotes(newId) : [];
      const screenshotRows = repository ? await repository.listScreenshots(newId) : [];
      const screenshots = screenshotAttachments(screenshotRows, dataDir);
      items.push({
        newId,
        course: courseMetadata(courses[newId], newId),
        summaryCreatedAt: entry.createdAt || entry.result.meta?.createdAt || null,
        artifacts: {
          summary: true,
          transcriptSegments: transcriptSegmentCount(entry.result),
          notes: noteRows.length,
          screenshots: screenshots.length,
          evidenceImages: Object.keys(evidenceImageFiles(entry, dataDir)).length,
        },
      });
    }
    if (repository) {
      const knowledgeDocs = await repository.listKnowledgeDocs();
      for (const doc of knowledgeDocs || []) {
        if (!doc?.id || seen.has(String(doc.id))) continue;
        seen.add(String(doc.id));
        const evidence = Array.isArray(doc.doc?.evidence) ? doc.doc.evidence : [];
        items.push({
          newId: String(doc.id),
          source: 'knowledge_doc',
          scopeType: doc.scopeType,
          scopeKey: doc.scopeKey,
          lectureIds: Array.isArray(doc.lectureIds) ? doc.lectureIds : [],
          course: courseMetadata({ NewID: doc.id, Title: doc.title, CourseName: doc.courseName }, doc.id),
          summaryCreatedAt: doc.updatedAt || doc.createdAt || null,
          artifacts: {
            summary: true,
            sections: Array.isArray(doc.doc?.sections) ? doc.doc.sections.length : 0,
            transcriptSegments: evidence.filter((item) => item.source === 'transcript').length,
            notes: evidence.filter((item) => item.source === 'note').length,
            screenshots: evidence.filter((item) => item.source === 'student_screenshot').length,
            evidenceImages: evidence.filter((item) => Boolean(item.asset)).length,
          },
        });
      }
    }
    return { schemaVersion: SCHEMA_VERSION, count: items.length, items };
  } finally {
    if (repository) await repository.close();
  }
}

function markdownLink(root, name) {
  return root.split(path.sep).join('/') + (name ? `/${name}` : '');
}

function appendMarkdownAttachments(target, { entry, result, notes, screenshots, evidenceFiles, attachments }) {
  if (!notes.length && !Object.keys(evidenceFiles).length && !attachments.length) return { evidenceImages: 0, screenshots: 0 };
  const assetBase = `${safeName(path.basename(target, path.extname(target)))}.assets`;
  const assetRoot = path.join(path.dirname(target), assetBase);
  const evidenceById = new Map((result.evidence || []).map((item) => [String(item.id), item]));
  const lines = [''];
  if (notes.length) {
    lines.push('## 个人笔记', '');
    for (const note of notes) {
      lines.push(`### ${displayStamp(note.positionMs)}${note.draft ? '（草稿）' : ''}`, '', note.body, '');
    }
  }
  if (Object.keys(evidenceFiles).length) {
    lines.push('## 证据画面', '');
    for (const [id, source] of Object.entries(evidenceFiles)) {
      const name = `${id}${path.extname(source).toLowerCase()}`;
      const destination = path.join(assetRoot, 'evidence', name);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(source, destination);
      const evidence = evidenceById.get(id) || {};
      const positionMs = Math.max(0, Math.round(Number(evidence.startMs ?? Number(evidence.time) * 1000) || 0));
      lines.push(`### ${id} · ${displayStamp(positionMs)}`, '', `![${id}](<${markdownLink(`${assetBase}/evidence`, name)}>)`, '');
    }
  }
  if (attachments.length) {
    lines.push('## 课堂截图', '');
    for (const shot of attachments) {
      const name = `${safeName(shot.id)}${path.extname(shot.filePath).toLowerCase()}`;
      const destination = path.join(assetRoot, 'notes', name);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(shot.filePath, destination);
      const positionMs = Math.max(0, Math.round(Number(shot.positionMs) || 0));
      lines.push(`### ${displayStamp(positionMs)} · ${safeName(shot.id)}`, '', `![课堂截图 ${safeName(shot.id)}](<${markdownLink(`${assetBase}/notes`, name)}>)`, '');
    }
  }
  fs.appendFileSync(target, `${lines.join('\n')}\n`, 'utf8');
  return { evidenceImages: Object.keys(evidenceFiles).length, screenshots: screenshots.filter((shot) => shot.available).length };
}

function rewriteKnowledgeAssetLinks(markdown, assetBase) {
  if (!markdown || !assetBase) return markdown;
  const cleanBase = String(assetBase).replace(/\\/g, '/').replace(/\/+$/, '');
  return String(markdown).replace(/(!\[[^\]]*\]\()assets\/([^)\s]+)(\))/g, (_match, prefix, rel, suffix) => {
    const dest = `${cleanBase}/${rel}`;
    const wrapped = /[\s()]/.test(dest) ? `<${dest}>` : dest;
    return `${prefix}${wrapped}${suffix}`;
  });
}

function copyKnowledgeAssets(target, { vaultDir, evidenceImages, attachments }) {
  const assetBase = `${safeName(path.basename(target, path.extname(target)))}.assets`;
  const assetRoot = path.join(path.dirname(target), assetBase);
  let copiedEvidence = 0;
  if (vaultDir && Array.isArray(evidenceImages) && evidenceImages.length) {
    for (const item of evidenceImages) {
      if (!item?.asset) continue;
      const src = imageFile(vaultDir, path.join(vaultDir, item.asset));
      if (!src) continue;
      const rel = String(item.asset).replace(/\\/g, '/').replace(/^assets\//, '');
      const dest = path.resolve(assetRoot, rel);
      if (!isInside(assetRoot, dest)) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
      copiedEvidence += 1;
    }
  }
  let copiedScreenshots = 0;
  const shotLines = [];
  if (Array.isArray(attachments) && attachments.length) {
    for (const shot of attachments) {
      const name = `${safeName(shot.id)}${path.extname(shot.filePath).toLowerCase()}`;
      const dest = path.join(assetRoot, 'notes', name);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(shot.filePath, dest);
      copiedScreenshots += 1;
      const positionMs = Math.max(0, Math.round(Number(shot.positionMs) || 0));
      shotLines.push(`### ${displayStamp(positionMs)} · ${safeName(shot.id)}`, '', `![课堂截图 ${safeName(shot.id)}](<${markdownLink(`${assetBase}/notes`, name)}>)`, '');
    }
  }
  return { assetBase, copiedEvidence, copiedScreenshots, shotLines };
}

async function collectKnowledgeExtras(repository, knowledgeDoc, fallbackNotes, fallbackShots, dataDir) {
  const lectureIds = Array.isArray(knowledgeDoc?.lectureIds) && knowledgeDoc.lectureIds.length
    ? knowledgeDoc.lectureIds.map(String)
    : [];
  const transcripts = [];
  const allNotes = [...(fallbackNotes || [])];
  const allShots = [...(fallbackShots || [])];
  const seenNoteIds = new Set(allNotes.map((n) => String(n.id)));
  const seenShotIds = new Set(allShots.map((s) => String(s.id)));
  if (repository && lectureIds.length) {
    for (let i = 0; i < lectureIds.length; i += 1) {
      const lecId = lectureIds[i];
      const state = await repository.getAiState(`summary:${lecId}`).catch(() => null);
      const tr = state?.data?.transcript;
      if (tr?.segments?.length) {
        transcripts.push({ ref: `L${i + 1}`, lectureId: lecId, transcript: tr });
      }
      const notes = await repository.listNotes(lecId).catch(() => []);
      for (const note of notes) {
        if (!seenNoteIds.has(String(note.id))) {
          seenNoteIds.add(String(note.id));
          allNotes.push(note);
        }
      }
      const shots = await repository.listScreenshots(lecId).catch(() => []);
      for (const shot of shots) {
        if (!seenShotIds.has(String(shot.id))) {
          seenShotIds.add(String(shot.id));
          allShots.push(shot);
        }
      }
    }
  }
  const attachments = screenshotAttachments(allShots, dataDir);
  return { transcripts, notes: safeNotes(allNotes), attachments };
}

async function exportStudy(dataDir, newId, format, output) {
  return withStudyData(dataDir, newId, async ({ entry, knowledgeDoc, aiState, course, noteRows, screenshotRows, repository }) => {
    requireEntry(entry, newId, { knowledgeDoc, aiState });
    const target = path.resolve(output);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (!entry?.result) {
      const payload = makeKnowledgeShowPayload({ newId, knowledgeDoc, aiState, course, noteRows, screenshotRows, dataDir });
      const vaultDir = knowledgeDoc?.vaultPath ? path.dirname(knowledgeDoc.vaultPath) : null;
      const extras = await collectKnowledgeExtras(repository, knowledgeDoc, noteRows, screenshotRows, dataDir);
      if (format === 'json') {
        fs.writeFileSync(target, JSON.stringify(payload, null, 2), 'utf8');
        return {
          schemaVersion: SCHEMA_VERSION,
          newId: String(newId),
          format,
          output: { path: target, bytes: fs.statSync(target).size },
          attachments: { evidenceImages: payload.evidenceImages.length, screenshots: payload.screenshots.filter((s) => s.available).length },
        };
      }
      if (format === 'markdown' || format === 'obsidian') {
        const { assetBase, copiedEvidence, copiedScreenshots, shotLines } = copyKnowledgeAssets(target, {
          vaultDir,
          evidenceImages: payload.evidenceImages,
          attachments: extras.attachments,
        });
        const mergedDoc = knowledgeDoc?.doc
          ? {
            title: knowledgeDoc.title,
            courseName: knowledgeDoc.courseName,
            scopeType: knowledgeDoc.scopeType,
            scopeKey: knowledgeDoc.scopeKey,
            dateRange: knowledgeDoc.dateRange,
            lectureIds: knowledgeDoc.lectureIds,
            engine: knowledgeDoc.engine,
            ...safeValue(knowledgeDoc.doc),
          }
          : null;
        let md = '';
        if (format === 'obsidian' && mergedDoc) {
          md = knowledgeToObsidianMarkdown(mergedDoc, {
            exportedAt: new Date(),
            assetPrefix: copiedEvidence > 0 ? assetBase : '',
          });
        } else if (knowledgeDoc?.markdown) {
          md = copiedEvidence > 0
            ? rewriteKnowledgeAssetLinks(knowledgeDoc.markdown, assetBase)
            : knowledgeDoc.markdown;
          if (format === 'obsidian' && !/^tags:/m.test(md)) {
            const title = payload.course.title || newId;
            md = [
              '---',
              `title: ${JSON.stringify(title)}`,
              `exported_at: ${JSON.stringify(new Date().toISOString())}`,
              'tags:',
              '  - BUCT智慧课堂',
              '  - AI复习笔记',
              '---',
              '',
              md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, ''),
            ].join('\n');
          }
        } else if (payload.transcript?.text) {
          const title = payload.course.title || newId;
          md = format === 'obsidian'
            ? `---\ntitle: ${JSON.stringify(title)}\nexported_at: ${JSON.stringify(new Date().toISOString())}\ntags:\n  - BUCT智慧课堂\n  - AI复习笔记\n---\n\n# ${title}\n\n## 语音转写\n\n${payload.transcript.text}\n`
            : `# ${title}\n\n## 语音转写\n\n${payload.transcript.text}\n`;
        }
        const appendix = [];
        if (extras.notes.length && !md.includes('## 个人笔记')) {
          appendix.push('', '## 个人笔记', '');
          for (const note of extras.notes) {
            appendix.push(`### ${displayStamp(note.positionMs)}${note.draft ? '（草稿）' : ''}`, '', note.body, '');
          }
        }
        if (shotLines.length) {
          appendix.push('', '## 课堂截图', '', ...shotLines);
        }
        fs.writeFileSync(target, appendix.length ? `${md.trimEnd()}\n${appendix.join('\n')}` : md, 'utf8');
        return {
          schemaVersion: SCHEMA_VERSION,
          newId: String(newId),
          format,
          output: { path: target, bytes: fs.statSync(target).size },
          attachments: { evidenceImages: copiedEvidence, screenshots: copiedScreenshots },
        };
      }
      const JSZip = require('jszip');
      const zip = new JSZip();
      if (knowledgeDoc?.markdown) zip.file('index.md', knowledgeDoc.markdown);
      if (knowledgeDoc?.doc) {
        const safeDoc = {
          title: knowledgeDoc.title,
          courseName: knowledgeDoc.courseName,
          scopeType: knowledgeDoc.scopeType,
          scopeKey: knowledgeDoc.scopeKey,
          dateRange: knowledgeDoc.dateRange,
          lectureIds: knowledgeDoc.lectureIds,
          engine: knowledgeDoc.engine,
          ...safeValue(knowledgeDoc.doc),
        };
        zip.file('obsidian.md', knowledgeToObsidianMarkdown(safeDoc, { exportedAt: new Date() }));
        zip.file('mindmap.md', mindmapToMarkdown(buildKnowledgeMindmap(safeDoc, payload.course.title || newId)));
      }
      zip.file('study-document.json', JSON.stringify(payload, null, 2));
      let zippedEvidence = 0;
      if (vaultDir) {
        for (const item of payload.evidenceImages) {
          const src = imageFile(vaultDir, path.join(vaultDir, item.asset));
          if (src) {
            zip.file(item.asset, fs.readFileSync(src));
            zippedEvidence += 1;
          }
        }
      }
      let zippedScreenshots = 0;
      for (const shot of extras.attachments) {
        if (shot?.filePath && fs.existsSync(shot.filePath)) {
          zip.file(`assets/notes/${safeName(shot.id)}${path.extname(shot.filePath).toLowerCase() || '.png'}`, fs.readFileSync(shot.filePath));
          zippedScreenshots += 1;
        }
      }
      if (extras.notes.length) {
        zip.file('personal-notes.json', JSON.stringify(extras.notes, null, 2));
      }
      if (extras.transcripts.length === 1) {
        zip.file('transcript.vtt', transcriptToVtt(extras.transcripts[0].transcript));
        zip.file('transcript.srt', transcriptToSrt(extras.transcripts[0].transcript));
      } else if (extras.transcripts.length > 1) {
        for (const item of extras.transcripts) {
          zip.file(`transcripts/${item.ref}-${safeName(item.lectureId)}.vtt`, transcriptToVtt(item.transcript));
          zip.file(`transcripts/${item.ref}-${safeName(item.lectureId)}.srt`, transcriptToSrt(item.transcript));
        }
      } else if (payload.transcript?.segments?.length) {
        zip.file('transcript.vtt', transcriptToVtt(payload.transcript));
        zip.file('transcript.srt', transcriptToSrt(payload.transcript));
      }
      const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      fs.writeFileSync(target, buffer);
      return {
        schemaVersion: SCHEMA_VERSION,
        newId: String(newId),
        format,
        output: { path: target, bytes: fs.statSync(target).size },
        attachments: { evidenceImages: zippedEvidence, screenshots: zippedScreenshots },
      };
    }
    const result = safeValue(entry.result);
    const notes = safeNotes(noteRows);
    const evidenceFiles = evidenceImageFiles(entry, dataDir);
    const attachments = screenshotAttachments(screenshotRows, dataDir);
    const screenshots = screenshotMetadata(screenshotRows, attachments);
    const metadata = courseMetadata(course, newId);
    const exported = await writeStudyExport({
      result,
      evidenceFiles,
      notes,
      attachments,
      format,
      destination: target,
      context: {
        title: metadata.title || result.title || '课程复习笔记',
        courseName: metadata.courseName,
        teacher: metadata.teachers,
      },
    });
    let counts = {
      evidenceImages: Object.keys(evidenceFiles).length,
      screenshots: attachments.length,
    };
    if (format === 'markdown' || format === 'obsidian') {
      counts = appendMarkdownAttachments(target, { entry, result, notes, screenshots, evidenceFiles, attachments });
    } else if (format === 'json') {
      const document = JSON.parse(fs.readFileSync(target, 'utf8'));
      document.schemaVersion = SCHEMA_VERSION;
      document.newId = String(newId);
      document.course = metadata;
      document.summaryCreatedAt = entry.createdAt || result.meta?.createdAt || null;
      document.screenshots = screenshots;
      document.evidenceImages = evidenceImageMetadata(result, evidenceFiles);
      fs.writeFileSync(target, JSON.stringify(document, null, 2), 'utf8');
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      newId: String(newId),
      format,
      output: { path: exported.path, bytes: fs.statSync(target).size },
      attachments: counts,
    };
  });
}

function optionValue(args, index, name) {
  if (index + 1 >= args.length) throw usageError(`${name} 缺少参数值。`);
  return args[index + 1];
}

function parseArguments(argv) {
  const args = [...argv];
  const command = args.shift();
  if (!command) throw usageError('缺少命令：请使用 list、show 或 export。');
  if (!['list', 'show', 'export'].includes(command)) throw usageError(`不支持的命令：${command}。`);
  const newId = command === 'list' ? null : args.shift();
  if (command !== 'list' && (!newId || newId.startsWith('--'))) throw usageError(`${command} 需要 NewID。`);
  const options = { command, newId, dataDir: '', format: 'markdown', output: '' };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const [name, inline] = arg.split(/=(.*)/s, 2);
    if (!['--data-dir', '--format', '--output'].includes(name)) throw usageError(`未知参数：${arg}。`);
    if (name === '--format' && command !== 'export') throw usageError('--format 只用于 export。');
    if (name === '--output' && command !== 'export') throw usageError('--output 只用于 export。');
    const key = name.slice(2).replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
    if (inline === undefined) {
      options[key] = optionValue(args, index, name);
      index += 1;
    } else options[key] = inline;
  }
  options.dataDir = options.dataDir || process.env.BUCT_APP_DATA_DIR || '';
  if (!options.dataDir) throw usageError('请显式传入 --data-dir <桌面 userData/data 路径>，或设置 BUCT_APP_DATA_DIR。');
  if (command === 'export' && !EXPORT_FORMATS.has(options.format)) throw usageError('--format 只支持 markdown、obsidian、zip、json。');
  if (command === 'export' && !options.output) throw usageError('export 需要 --output <目标文件>。');
  return options;
}

function helpText() {
  return [
    '用法：',
    '  node scripts/study-cli.mjs list --data-dir <userData/data>',
    '  node scripts/study-cli.mjs show <NewID> --data-dir <userData/data>',
    '  node scripts/study-cli.mjs export <NewID> --format markdown|obsidian|zip|json --output <文件> --data-dir <userData/data>',
    '也可通过 sc study ... 调用；data-dir 可由 BUCT_APP_DATA_DIR 提供。',
  ].join('\n');
}

function extractExplicitDataDir(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '');
    if (arg === '--data-dir' && i + 1 < argv.length) return String(argv[i + 1]);
    if (arg.startsWith('--data-dir=')) return arg.slice('--data-dir='.length);
  }
  return '';
}

function redactDataDir(message, dirs) {
  let redacted = message;
  for (const dir of dirs) {
    if (!dir) continue;
    const resolved = path.resolve(dir);
    redacted = redacted.replaceAll(resolved, '<data-dir>');
    if (dir !== resolved) redacted = redacted.replaceAll(dir, '<data-dir>');
  }
  return redacted;
}

async function runStudyCli(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  if (argv.includes('--help') || argv.includes('-h') || argv[0] === 'help') {
    stdout.write(`${helpText()}\n`);
    return 0;
  }
  const explicitDataDir = extractExplicitDataDir(argv);
  try {
    const options = parseArguments(argv);
    const dataDir = path.resolve(options.dataDir);
    if (!fs.existsSync(dataDir) || !fs.statSync(dataDir).isDirectory()) {
      throw new StudyCliError('DATA_DIR_NOT_FOUND', '学习数据目录不存在；请传入桌面 userData/data 的实际路径。');
    }
    let payload;
    if (options.command === 'list') payload = await listStudies(dataDir);
    else if (options.command === 'show') {
      payload = await withStudyData(dataDir, options.newId, (context) => {
        requireEntry(context.entry, options.newId, context);
        return makeShowPayload({ ...context, dataDir, newId: options.newId });
      });
    } else payload = await exportStudy(dataDir, options.newId, options.format, options.output);
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return 0;
  } catch (error) {
    const code = error.code || 'STUDY_CLI_ERROR';
    const message = redactDataDir(
      String(error.message || error),
      [explicitDataDir, process.env.BUCT_APP_DATA_DIR],
    );
    stderr.write(`${JSON.stringify({ schemaVersion: SCHEMA_VERSION, error: { code, message } })}\n`);
    return Number(error.exitCode) || 1;
  }
}

module.exports = {
  SCHEMA_VERSION,
  StudyCliError,
  safeValue,
  parseArguments,
  runStudyCli,
};
