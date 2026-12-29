'use strict';

const fs = require('node:fs');
const path = require('node:path');
const JSZip = require('jszip');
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

module.exports = { FORMATS, safeName, markdownFor, writeStudyExport };
