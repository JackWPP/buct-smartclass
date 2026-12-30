'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  summaryToMarkdown,
  transcriptToVtt,
  transcriptToSrt,
  mindmapToMarkdown,
  buildMindmap,
} = require('./study-document');

const FORMATS = {
  markdown: { extension: 'md', label: 'Markdown 复习笔记' },
  obsidian: { extension: 'md', label: 'Obsidian 复习笔记' },
  json: { extension: 'json', label: '结构化学习数据' },
  srt: { extension: 'srt', label: 'SRT 字幕' },
  vtt: { extension: 'vtt', label: 'WebVTT 字幕' },
  markmap: { extension: 'md', label: 'Markmap 思维导图' },
  zip: { extension: 'zip', label: '完整学习包' },
  svg: { extension: 'svg', label: 'SVG 思维导图' },
  png: { extension: 'png', label: 'PNG 思维导图' },
};

function safeName(value) {
  return String(value || '课程复习笔记').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').slice(0, 100) || '课程复习笔记';
}

function markdownFor(result, context = {}) {
  return summaryToMarkdown(result, {
    ...context,
    transcript: result.transcript,
    includeTranscript: Boolean(context.includeTranscript),
    obsidian: Boolean(context.obsidian),
  });
}

async function writeStudyExport({ result, evidenceFiles = {}, notes = [], attachments = [], format, destination, context = {} }) {
  const meta = FORMATS[format];
  if (!meta) throw new Error('不支持的导出格式。');
  if (!result || !destination) throw new Error('没有可导出的学习文档。');
  const target = path.resolve(destination);
  const transcript = result.transcript || { segments: [] };
  if (format === 'json') {
    fs.writeFileSync(target, JSON.stringify({ ...result, notes }, null, 2), 'utf8');
  } else if (format === 'srt') {
    if (!transcript.segments.length) throw new Error('当前课程没有可导出的转写。');
    fs.writeFileSync(target, transcriptToSrt(transcript), 'utf8');
  } else if (format === 'vtt') {
    if (!transcript.segments.length) throw new Error('当前课程没有可导出的转写。');
    fs.writeFileSync(target, transcriptToVtt(transcript), 'utf8');
  } else if (format === 'markmap') {
    const mindmap = result.mindmap || buildMindmap(result, context.title);
    fs.writeFileSync(target, mindmapToMarkdown(mindmap), 'utf8');
  } else if (['markdown', 'obsidian'].includes(format)) {
    fs.writeFileSync(target, markdownFor(result, { ...context, obsidian: format === 'obsidian', includeTranscript: true }), 'utf8');
  } else if (format === 'zip') {
    const JSZip = require('jszip');
    const zip = new JSZip();
    zip.file(`${safeName(context.title)}.md`, markdownFor(result, { ...context, includeTranscript: true }));
    zip.file('study-document.json', JSON.stringify({ ...result, notes }, null, 2));
    zip.file('transcript.vtt', transcriptToVtt(transcript));
    zip.file('transcript.srt', transcriptToSrt(transcript));
    const mindmap = result.mindmap || buildMindmap(result, context.title);
    zip.file('mindmap.md', mindmapToMarkdown(mindmap));
    for (const [id, filePath] of Object.entries(evidenceFiles || {})) {
      if (fs.existsSync(filePath)) zip.file(`assets/evidence/${id}${path.extname(filePath) || '.jpg'}`, fs.readFileSync(filePath));
    }
    for (const attachment of attachments) {
      if (attachment?.filePath && fs.existsSync(attachment.filePath)) {
        zip.file(`assets/notes/${safeName(attachment.id)}${path.extname(attachment.filePath) || '.png'}`, fs.readFileSync(attachment.filePath));
      }
    }
    if (notes.length) zip.file('personal-notes.json', JSON.stringify(notes, null, 2));
    fs.writeFileSync(target, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  } else {
    throw new Error('图片导出请使用渲染层生成的图像数据。');
  }
  return { path: target, bytes: fs.statSync(target).size };
}

function normalizeExportDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const text = String(value || '').trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text);
  if (match) return match[1];
  if (text) {
    const parsed = new Date(text);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

async function exportStudyToDirectory({
  document,
  format = 'markdown',
  outDir,
  courseName = '',
  date = '',
  title = '',
  evidenceFiles = {},
  notes = [],
  attachments = [],
  context = {},
} = {}) {
  const meta = FORMATS[format];
  if (!meta) throw new Error('不支持的导出格式。');
  if (['svg', 'png'].includes(format)) throw new Error('图片导出请使用渲染层生成的图像数据。');
  if (!document || !outDir) throw new Error('没有可导出的学习文档或输出目录。');
  const root = path.resolve(outDir);
  const safeCourse = safeName(courseName || context.courseName || '未分类课程');
  const safeDate = normalizeExportDate(date || context.date || document.meta?.generatedAt);
  const safeTitle = safeName(title || context.title || document.title || '课程复习笔记');
  const targetDir = path.join(root, safeCourse, safeDate);
  fs.mkdirSync(targetDir, { recursive: true });
  const target = path.join(targetDir, `${safeTitle}.${meta.extension}`);
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeStudyExport({
      result: document,
      evidenceFiles,
      notes,
      attachments,
      format,
      destination: temporary,
      context: {
        ...context,
        title: title || context.title || document.title || safeTitle,
        courseName: courseName || context.courseName || safeCourse,
        date: safeDate,
      },
    });
    fs.renameSync(temporary, target);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch { /* ignore */ }
    throw error;
  }
  return {
    path: target,
    relativePath: path.relative(root, target),
    bytes: fs.statSync(target).size,
  };
}

module.exports = { FORMATS, safeName, markdownFor, writeStudyExport, exportStudyToDirectory };
