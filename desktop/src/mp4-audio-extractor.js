'use strict';

const DEFAULT_MAX_MOOV_BYTES = 32 * 1024 * 1024;
const HEAD_PROBE_BYTES = 64 * 1024;
const COALESCE_MAX_GAP_BYTES = 16 * 1024;
const COALESCE_MAX_SPAN_BYTES = 1024 * 1024;
const ADAPTIVE_MACRO_GAP_BYTES = 256 * 1024;
const ADAPTIVE_MACRO_SPAN_BYTES = 4 * 1024 * 1024;
const ADAPTIVE_MIN_SPANS = 400;
const ADAPTIVE_MIN_FILE_COVERAGE = 0.30;
const ADAPTIVE_MIN_WASTE_RATIO = 6;
const ADAPTIVE_MIN_SPAN_REDUCTION = 3;
const MAX_MULTI_BATCH_SPANS = 28;
const MAX_MULTI_BATCH_BYTES = 1024 * 1024;

function abortError(message = '音频流请求已取消。') {
  const error = new Error(message);
  error.code = 'TASK_CANCELLED';
  error.name = 'AbortError';
  return error;
}

function sleep(ms, signal) {
  if (!ms) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseMp4Boxes(buffer, start = 0, end = buffer.length) {
  if (!Buffer.isBuffer(buffer)) return [];
  const limit = Math.min(buffer.length, end === undefined || end === null ? buffer.length : Number(end));
  let offset = Math.max(0, Number(start) || 0);
  const boxes = [];
  while (offset + 8 <= limit) {
    const size32 = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    let headerSize = 8;
    let size;
    let toEof = false;
    if (size32 === 1) {
      if (offset + 16 > limit) break;
      headerSize = 16;
      const size64 = buffer.readBigUInt64BE(offset + 8);
      if (size64 < 16n || size64 > BigInt(Number.MAX_SAFE_INTEGER)) break;
      size = Number(size64);
    } else if (size32 === 0) {
      toEof = true;
      size = limit - offset;
    } else {
      if (size32 < 8) break;
      size = size32;
    }
    const boxEnd = offset + size;
    const truncated = !toEof && boxEnd > limit;
    boxes.push({
      type,
      offset,
      size,
      headerSize,
      dataStart: offset + headerSize,
      end: boxEnd,
      toEof,
      truncated,
    });
    if (toEof || truncated) break;
    offset = boxEnd;
  }
  return boxes;
}

async function locateMp4Moov(fetchRange, fileSize, { signal = null, maxMoovBytes = DEFAULT_MAX_MOOV_BYTES } = {}) {
  const totalSize = Number(fileSize);
  const moovLimit = Math.max(64 * 1024, Number(maxMoovBytes) || DEFAULT_MAX_MOOV_BYTES);
  if (typeof fetchRange !== 'function' || !Number.isFinite(totalSize) || totalSize < 16) return null;

  const fetchSlice = async (start, end) => {
    if (signal?.aborted) throw abortError();
    const res = await fetchRange(start, end, { signal });
    if (!res || res.status === 200 || res.status !== 206) return null;
    if (!Buffer.isBuffer(res.body) || res.body.length === 0) return null;
    return res.body;
  };

  let winStart = 0;
  let winBuf = await fetchSlice(0, Math.min(totalSize - 1, HEAD_PROBE_BYTES - 1));
  if (!winBuf) return null;

  let ftyp = null;
  let moov = null;
  let moovOffset = -1;
  let cursor = 0;
  let hops = 0;

  while (cursor < totalSize && hops < 24) {
    if (signal?.aborted) throw abortError();
    if (cursor < winStart || cursor + 8 > winStart + winBuf.length) {
      const remaining = totalSize - cursor;
      if (remaining < 8) break;
      hops += 1;
      const fetchLen = ftyp && remaining <= moovLimit
        ? remaining
        : Math.min(remaining, HEAD_PROBE_BYTES);
      const fetched = await fetchSlice(cursor, cursor + fetchLen - 1);
      if (!fetched) return null;
      winStart = cursor;
      winBuf = fetched;
    }

    const relCursor = cursor - winStart;
    const boxes = parseMp4Boxes(winBuf, relCursor, winBuf.length);
    if (!boxes.length) break;

    let jumped = false;
    for (const box of boxes) {
      const absStart = winStart + box.offset;
      const absEnd = box.toEof ? totalSize : winStart + box.end;
      const boxSize = box.toEof ? totalSize - absStart : box.size;

      if (box.type === 'ftyp' && !ftyp) {
        if (boxSize < 8 || boxSize > 1024 * 1024 || absEnd > totalSize) return null;
        if (!box.truncated && !box.toEof && box.end <= winBuf.length) {
          ftyp = Buffer.from(winBuf.subarray(box.offset, box.end));
        } else {
          const fullFtyp = await fetchSlice(absStart, absEnd - 1);
          if (!fullFtyp || fullFtyp.length < boxSize) return null;
          ftyp = Buffer.from(fullFtyp.subarray(0, boxSize));
        }
      } else if (box.type === 'moov') {
        if (boxSize < 8 || boxSize > moovLimit || absEnd > totalSize) return null;
        if (!box.truncated && absEnd <= winStart + winBuf.length) {
          moov = Buffer.from(winBuf.subarray(box.offset, box.offset + boxSize));
        } else {
          const have = Math.max(0, Math.min(boxSize, winStart + winBuf.length - absStart));
          if (have > 0 && absStart >= winStart) {
            const rest = await fetchSlice(absStart + have, absEnd - 1);
            if (!rest || have + rest.length < boxSize) return null;
            moov = Buffer.concat([winBuf.subarray(box.offset, box.offset + have), rest]).subarray(0, boxSize);
          } else {
            const fullMoov = await fetchSlice(absStart, absEnd - 1);
            if (!fullMoov || fullMoov.length < boxSize) return null;
            moov = Buffer.from(fullMoov.subarray(0, boxSize));
          }
        }
        moovOffset = absStart;
        if (ftyp && moov) {
          return { ftyp, moov, fileSize: totalSize, moovOffset };
        }
      } else if (box.type === 'mdat' && box.toEof) {
        return null;
      }

      cursor = absEnd;
      if (box.toEof) {
        return ftyp && moov ? { ftyp, moov, fileSize: totalSize, moovOffset } : null;
      }
      if (box.truncated) {
        jumped = true;
        break;
      }
    }

    if (!jumped && cursor >= totalSize) break;
  }

  if (ftyp && moov) {
    return { ftyp, moov, fileSize: totalSize, moovOffset };
  }
  return null;
}

function findChildBox(buffer, parentBox, targetType) {
  const children = parseMp4Boxes(buffer, parentBox.dataStart, parentBox.end);
  return children.find((child) => child.type === targetType) || null;
}

function parseSampleSizes(moov, stblBoxes) {
  const stsz = stblBoxes.find((b) => b.type === 'stsz');
  if (stsz) {
    if (stsz.dataStart + 12 > stsz.end) return null;
    const uniformSize = moov.readUInt32BE(stsz.dataStart + 4);
    const sampleCount = moov.readUInt32BE(stsz.dataStart + 8);
    if (sampleCount === 0) return { sampleCount: 0, uniformSize: 0, sizes: null };
    if (uniformSize > 0) {
      return { sampleCount, uniformSize, sizes: null };
    }
    const tableStart = stsz.dataStart + 12;
    if (tableStart + sampleCount * 4 > stsz.end) return null;
    const sizes = new Uint32Array(sampleCount);
    for (let i = 0; i < sampleCount; i += 1) {
      sizes[i] = moov.readUInt32BE(tableStart + i * 4);
    }
    return { sampleCount, uniformSize: 0, sizes };
  }

  const stz2 = stblBoxes.find((b) => b.type === 'stz2');
  if (stz2) {
    if (stz2.dataStart + 12 > stz2.end) return null;
    const fieldSize = moov.readUInt8(stz2.dataStart + 7);
    const sampleCount = moov.readUInt32BE(stz2.dataStart + 8);
    if (![4, 8, 16].includes(fieldSize)) return null;
    if (sampleCount === 0) return { sampleCount: 0, uniformSize: 0, sizes: null };
    const tableStart = stz2.dataStart + 12;
    const bytesNeeded = fieldSize === 4 ? Math.ceil(sampleCount / 2) : sampleCount * (fieldSize / 8);
    if (tableStart + bytesNeeded > stz2.end) return null;
    const sizes = new Uint32Array(sampleCount);
    if (fieldSize === 16) {
      for (let i = 0; i < sampleCount; i += 1) sizes[i] = moov.readUInt16BE(tableStart + i * 2);
    } else if (fieldSize === 8) {
      for (let i = 0; i < sampleCount; i += 1) sizes[i] = moov.readUInt8(tableStart + i);
    } else {
      for (let i = 0; i < sampleCount; i += 1) {
        const byte = moov.readUInt8(tableStart + (i >> 1));
        sizes[i] = (i & 1) === 0 ? (byte >> 4) & 0x0f : byte & 0x0f;
      }
    }
    return { sampleCount, uniformSize: 0, sizes };
  }

  return null;
}

function parseStsc(moov, stscBox) {
  if (!stscBox || stscBox.dataStart + 8 > stscBox.end) return null;
  const entryCount = moov.readUInt32BE(stscBox.dataStart + 4);
  if (entryCount === 0 || stscBox.dataStart + 8 + entryCount * 12 > stscBox.end) return null;
  const entries = [];
  for (let i = 0; i < entryCount; i += 1) {
    const pos = stscBox.dataStart + 8 + i * 12;
    const firstChunk = moov.readUInt32BE(pos);
    const samplesPerChunk = moov.readUInt32BE(pos + 4);
    const sampleDescIndex = moov.readUInt32BE(pos + 8);
    if (firstChunk < 1) return null;
    entries.push({ firstChunk, samplesPerChunk, sampleDescIndex });
  }
  return entries;
}

function parseChunkOffsets(moov, stblBoxes) {
  const co64 = stblBoxes.find((b) => b.type === 'co64');
  if (co64) {
    if (co64.dataStart + 8 > co64.end) return null;
    const chunkCount = moov.readUInt32BE(co64.dataStart + 4);
    if (chunkCount === 0 || co64.dataStart + 8 + chunkCount * 8 > co64.end) return null;
    const offsets = new Array(chunkCount);
    for (let i = 0; i < chunkCount; i += 1) {
      offsets[i] = moov.readBigUInt64BE(co64.dataStart + 8 + i * 8);
    }
    return { is64: true, box: co64, chunkCount, offsets };
  }

  const stco = stblBoxes.find((b) => b.type === 'stco');
  if (stco) {
    if (stco.dataStart + 8 > stco.end) return null;
    const chunkCount = moov.readUInt32BE(stco.dataStart + 4);
    if (chunkCount === 0 || stco.dataStart + 8 + chunkCount * 4 > stco.end) return null;
    const offsets = new Array(chunkCount);
    for (let i = 0; i < chunkCount; i += 1) {
      offsets[i] = BigInt(moov.readUInt32BE(stco.dataStart + 8 + i * 4));
    }
    return { is64: false, box: stco, chunkCount, offsets };
  }

  return null;
}

function extractCodecTag(moov, stsdBox) {
  if (!stsdBox || stsdBox.dataStart + 16 > stsdBox.end) return '';
  const entryCount = moov.readUInt32BE(stsdBox.dataStart + 4);
  if (entryCount < 1) return '';
  return moov.toString('latin1', stsdBox.dataStart + 12, stsdBox.dataStart + 16).trim();
}

function buildBoxHeader(type, totalSize) {
  const big = BigInt(totalSize);
  if (big > 0xffffffffn) {
    const buf = Buffer.alloc(16);
    buf.writeUInt32BE(1, 0);
    buf.write(type, 4, 4, 'latin1');
    buf.writeBigUInt64BE(big, 8);
    return buf;
  }
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Number(big), 0);
  buf.write(type, 4, 4, 'latin1');
  return buf;
}

function coalesceFetchSpans(chunks, { maxGap = COALESCE_MAX_GAP_BYTES, maxSpan = COALESCE_MAX_SPAN_BYTES } = {}) {
  const fetchSpans = [];
  let current = null;
  for (const chunk of chunks) {
    if (chunk.length <= 0) continue;
    const chunkStart = chunk.sourceOffset;
    const chunkEnd = chunkStart + chunk.length;
    if (
      current
      && chunkStart >= current.sourceEnd
      && (chunkStart - current.sourceEnd) <= maxGap
      && (chunkEnd - current.sourceStart) <= maxSpan
    ) {
      current.sourceEnd = chunkEnd;
      current.virtualEnd = chunk.virtualOffset + chunk.length;
      current.slices.push({
        offsetInSpan: chunkStart - current.sourceStart,
        length: chunk.length,
        virtualOffset: chunk.virtualOffset,
        chunkIndex: chunk.index,
      });
    } else {
      current = {
        index: fetchSpans.length,
        sourceStart: chunkStart,
        sourceEnd: chunkEnd,
        virtualStart: chunk.virtualOffset,
        virtualEnd: chunk.virtualOffset + chunk.length,
        slices: [{
          offsetInSpan: 0,
          length: chunk.length,
          virtualOffset: chunk.virtualOffset,
          chunkIndex: chunk.index,
        }],
      };
      fetchSpans.push(current);
    }
  }
  return fetchSpans;
}

function selectSingleRangeSpans(plan) {
  const defaultSpans = Array.isArray(plan?.fetchSpans) ? plan.fetchSpans : [];
  if (defaultSpans.length < ADAPTIVE_MIN_SPANS || !Array.isArray(plan?.chunks) || !plan.chunks.length) {
    return { spans: defaultSpans, adapted: false };
  }
  const totalAudioBytes = Number(plan.totalAudioBytes) || 0;
  const fileSize = Number(plan.fileSize) || 0;
  if (!(totalAudioBytes > 0) || !(fileSize > 0)) {
    return { spans: defaultSpans, adapted: false };
  }
  let defaultSpanBytes = 0;
  for (const span of defaultSpans) {
    defaultSpanBytes += span.sourceEnd - span.sourceStart;
  }
  const fileCoverage = defaultSpanBytes / fileSize;
  const wasteRatio = defaultSpanBytes / totalAudioBytes;
  if (fileCoverage < ADAPTIVE_MIN_FILE_COVERAGE || wasteRatio < ADAPTIVE_MIN_WASTE_RATIO) {
    return { spans: defaultSpans, adapted: false };
  }
  const macroSpans = coalesceFetchSpans(plan.chunks, {
    maxGap: ADAPTIVE_MACRO_GAP_BYTES,
    maxSpan: ADAPTIVE_MACRO_SPAN_BYTES,
  });
  if (macroSpans.length > 0 && macroSpans.length * ADAPTIVE_MIN_SPAN_REDUCTION <= defaultSpans.length) {
    return { spans: macroSpans, adapted: true };
  }
  return { spans: defaultSpans, adapted: false };
}

function buildVirtualAudioMp4Plan({ ftyp, moov, fileSize } = {}) {
  const totalFileSize = Number(fileSize);
  if (!Buffer.isBuffer(ftyp) || ftyp.length < 8 || !Buffer.isBuffer(moov) || moov.length < 16 || !Number.isFinite(totalFileSize) || totalFileSize <= 0) {
    return { ok: false, reason: 'invalid_input' };
  }

  const moovBoxes = parseMp4Boxes(moov, 0, moov.length);
  const moovBox = moovBoxes[0];
  if (!moovBox || moovBox.type !== 'moov') {
    return { ok: false, reason: 'invalid_moov' };
  }

  const moovChildren = parseMp4Boxes(moov, moovBox.dataStart, moovBox.end);
  if (moovChildren.some((box) => box.type === 'mvex')) {
    return { ok: false, reason: 'fragmented' };
  }

  let selectedTrak = null;
  let selectedSampleTable = null;
  let selectedStsc = null;
  let selectedOffsets = null;
  let selectedCodecTag = '';
  let sawEmptySoundTrack = false;

  for (const child of moovChildren) {
    if (child.type !== 'trak') continue;
    const mdia = findChildBox(moov, child, 'mdia');
    if (!mdia) continue;
    const hdlr = findChildBox(moov, mdia, 'hdlr');
    if (!hdlr || hdlr.dataStart + 12 > hdlr.end) continue;
    const handlerType = moov.toString('latin1', hdlr.dataStart + 8, hdlr.dataStart + 12);
    if (handlerType !== 'soun') continue;

    const minf = findChildBox(moov, mdia, 'minf');
    if (!minf) continue;
    const stbl = findChildBox(moov, minf, 'stbl');
    if (!stbl) continue;
    const stblBoxes = parseMp4Boxes(moov, stbl.dataStart, stbl.end);
    const sampleTable = parseSampleSizes(moov, stblBoxes);
    if (!sampleTable) continue;
    if (sampleTable.sampleCount === 0) {
      sawEmptySoundTrack = true;
      continue;
    }
    const stsc = parseStsc(moov, stblBoxes.find((b) => b.type === 'stsc'));
    const offsets = parseChunkOffsets(moov, stblBoxes);
    if (!stsc || !offsets) continue;

    selectedTrak = child;
    selectedSampleTable = sampleTable;
    selectedStsc = stsc;
    selectedOffsets = offsets;
    selectedCodecTag = extractCodecTag(moov, stblBoxes.find((b) => b.type === 'stsd'));
    break;
  }

  if (!selectedTrak) {
    return { ok: false, reason: sawEmptySoundTrack ? 'no_audio_samples' : 'no_audio_track' };
  }

  const fileSizeBig = BigInt(Math.floor(totalFileSize));
  const chunks = [];
  let stscIdx = 0;
  let sampleCursor = 0;
  let virtualOffset = 0;

  for (let chunkNum = 1; chunkNum <= selectedOffsets.chunkCount; chunkNum += 1) {
    while (stscIdx + 1 < selectedStsc.length && selectedStsc[stscIdx + 1].firstChunk <= chunkNum) {
      stscIdx += 1;
    }
    const samplesInChunk = selectedStsc[stscIdx].samplesPerChunk;
    if (sampleCursor + samplesInChunk > selectedSampleTable.sampleCount) {
      return { ok: false, reason: 'corrupt_sample_table' };
    }
    let chunkLength = 0;
    if (selectedSampleTable.uniformSize > 0) {
      chunkLength = samplesInChunk * selectedSampleTable.uniformSize;
    } else {
      for (let s = 0; s < samplesInChunk; s += 1) {
        chunkLength += selectedSampleTable.sizes[sampleCursor + s];
      }
    }
    sampleCursor += samplesInChunk;

    const sourceOffsetBig = selectedOffsets.offsets[chunkNum - 1];
    if (sourceOffsetBig < 0n || sourceOffsetBig + BigInt(chunkLength) > fileSizeBig || sourceOffsetBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      return { ok: false, reason: 'chunk_out_of_bounds' };
    }
    const sourceOffset = Number(sourceOffsetBig);
    chunks.push({
      index: chunkNum - 1,
      sourceOffset,
      sourceOffsetBigInt: sourceOffsetBig,
      length: chunkLength,
      virtualOffset,
    });
    virtualOffset += chunkLength;
  }

  const totalAudioBytes = virtualOffset;
  if (totalAudioBytes <= 0) {
    return { ok: false, reason: 'no_audio_samples' };
  }
  if (totalAudioBytes > totalFileSize * 0.85) {
    return { ok: false, reason: 'inefficient' };
  }

  const clonedTrak = Buffer.from(moov.subarray(selectedTrak.offset, selectedTrak.end));
  const keptChildren = [];
  let insertedTrak = false;
  for (const child of moovChildren) {
    if (child.type === 'trak') {
      if (!insertedTrak && child.offset === selectedTrak.offset) {
        keptChildren.push(clonedTrak);
        insertedTrak = true;
      }
      continue;
    }
    keptChildren.push(Buffer.from(moov.subarray(child.offset, child.end)));
  }
  if (!insertedTrak) keptChildren.push(clonedTrak);

  const newMoovContentSize = keptChildren.reduce((sum, buf) => sum + buf.length, 0);
  const newMoovHeaderSize = (newMoovContentSize + 8 > 0xffffffff) ? 16 : 8;
  const newMoovSize = newMoovHeaderSize + newMoovContentSize;
  const mdatHeaderSize = (totalAudioBytes + 8 > 0xffffffff) ? 16 : 8;
  const mdatDataStart = BigInt(ftyp.length + newMoovSize + mdatHeaderSize);

  const offsetTableRel = (selectedOffsets.box.dataStart - selectedTrak.offset) + 8;
  for (let i = 0; i < chunks.length; i += 1) {
    const newChunkOffset = mdatDataStart + BigInt(chunks[i].virtualOffset);
    if (selectedOffsets.is64) {
      clonedTrak.writeBigUInt64BE(newChunkOffset, offsetTableRel + i * 8);
    } else {
      if (newChunkOffset > 0xffffffffn) {
        return { ok: false, reason: 'offset_overflow' };
      }
      clonedTrak.writeUInt32BE(Number(newChunkOffset), offsetTableRel + i * 4);
    }
  }

  const newMoovHeader = buildBoxHeader('moov', newMoovSize);
  const mdatHeader = buildBoxHeader('mdat', mdatHeaderSize + totalAudioBytes);
  const headerBuf = Buffer.concat([ftyp, newMoovHeader, ...keptChildren, mdatHeader]);
  const virtualSize = headerBuf.length + totalAudioBytes;
  const fetchSpans = coalesceFetchSpans(chunks);

  return {
    ok: true,
    headerBuf,
    virtualSize,
    totalAudioBytes,
    fileSize: totalFileSize,
    chunks,
    fetchSpans,
    codecTag: selectedCodecTag,
  };
}

function extractMultipartBoundary(contentType) {
  const value = String(contentType || '');
  if (!/multipart\/byteranges/i.test(value)) return null;
  const match = /boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(value);
  return match ? (match[1] || match[2] || '').trim() : null;
}

function parseMultipartByteranges(body, boundary) {
  if (!Buffer.isBuffer(body) || !boundary) return null;
  const delim = Buffer.from(`--${boundary}`, 'latin1');
  const crlfCrlf = Buffer.from('\r\n\r\n', 'latin1');
  const lfLf = Buffer.from('\n\n', 'latin1');
  const parts = [];
  let pos = body.indexOf(delim, 0);
  if (pos < 0) return null;

  while (pos >= 0 && pos < body.length) {
    pos += delim.length;
    if (pos + 2 <= body.length && body[pos] === 0x2d && body[pos + 1] === 0x2d) {
      // Closing delimiter --boundary--
      break;
    }
    if (pos + 2 <= body.length && body[pos] === 0x0d && body[pos + 1] === 0x0a) {
      pos += 2;
    } else if (pos < body.length && body[pos] === 0x0a) {
      pos += 1;
    } else {
      return null;
    }

    let sepIdx = body.indexOf(crlfCrlf, pos);
    let sepLen = 4;
    const altIdx = body.indexOf(lfLf, pos);
    if (altIdx >= 0 && (sepIdx < 0 || altIdx < sepIdx)) {
      sepIdx = altIdx;
      sepLen = 2;
    }
    if (sepIdx < 0) return null;

    const headerText = body.toString('latin1', pos, sepIdx);
    const headers = {};
    for (const line of headerText.split(/\r?\n/)) {
      const colon = line.indexOf(':');
      if (colon <= 0) continue;
      headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
    }

    const cr = headers['content-range'];
    const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(String(cr || ''));
    if (!match) return null;
    const start = Number(match[1]);
    const end = Number(match[2]);
    const total = match[3] === '*' ? null : Number(match[3]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;

    const expectedLen = end - start + 1;
    const bodyStart = sepIdx + sepLen;
    if (bodyStart + expectedLen > body.length) return null;
    const slice = body.subarray(bodyStart, bodyStart + expectedLen);
    parts.push({ start, end, total, headers, body: slice });

    pos = body.indexOf(delim, bodyStart + expectedLen);
  }

  return parts;
}

function extractSpanAudio(span, rawBuf) {
  if (span.slices.length === 1 && span.slices[0].offsetInSpan === 0 && span.slices[0].length === rawBuf.length) {
    return rawBuf;
  }
  const out = Buffer.allocUnsafe(span.virtualEnd - span.virtualStart);
  let cursor = 0;
  for (const slice of span.slices) {
    rawBuf.copy(out, cursor, slice.offsetInSpan, slice.offsetInSpan + slice.length);
    cursor += slice.length;
  }
  return out;
}

function findSpanRange(fetchSpans, payloadStart, payloadEnd) {
  let lo = 0;
  let hi = fetchSpans.length - 1;
  let first = fetchSpans.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fetchSpans[mid].virtualEnd > payloadStart) {
      first = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  let last = first - 1;
  lo = first;
  hi = fetchSpans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fetchSpans[mid].virtualStart <= payloadEnd) {
      last = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return { first, last };
}

function createAudioRangeFetcher({
  fetchRange,
  fetchMultiRange = null,
  plan,
  concurrency = 6,
  prefetchSpans = 16,
  signal = null,
} = {}) {
  if (typeof fetchRange !== 'function') throw new Error('createAudioRangeFetcher requires fetchRange');
  if (!plan || !plan.ok || !Buffer.isBuffer(plan.headerBuf)) throw new Error('createAudioRangeFetcher requires a valid plan');

  const maxConcurrency = Math.max(1, Number(concurrency) || 6);
  const maxPrefetch = Math.max(1, Number(prefetchSpans) || 16);
  let multiRangeEnabled = typeof fetchMultiRange === 'function';
  let multiRangeVerified = false;
  let cachedSingleRangeSelection = null;
  const stats = {
    singleRangeCalls: 0,
    multiRangeCalls: 0,
    multiRangeFallbacks: 0,
    retries: 0,
    bytesFetched: 0,
    adaptiveCoalesced: false,
    activeSpanCount: plan.fetchSpans.length,
  };

  function linkAbort(reqSignal) {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    const cleanups = [];
    for (const s of [signal, reqSignal]) {
      if (!s) continue;
      if (s.aborted) {
        controller.abort();
      } else {
        s.addEventListener('abort', onAbort, { once: true });
        cleanups.push(() => s.removeEventListener('abort', onAbort));
      }
    }
    return {
      controller,
      signal: controller.signal,
      cleanup() {
        for (const fn of cleanups) fn();
      },
    };
  }

  async function fetchSingleSpanWithRetry(span, combinedSignal) {
    const expectedLen = span.sourceEnd - span.sourceStart;
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      if (combinedSignal.aborted) throw abortError();
      try {
        stats.singleRangeCalls += 1;
        const res = await fetchRange(span.sourceStart, span.sourceEnd - 1, { signal: combinedSignal });
        if (!res || !Buffer.isBuffer(res.body)) {
          throw new Error('音频分片响应为空');
        }
        stats.bytesFetched += res.body.length;
        let raw = res.body;
        if (res.status === 200) {
          if (raw.length < span.sourceEnd) throw new Error(`音频 200 响应长度不足：${raw.length}/${span.sourceEnd}`);
          raw = raw.subarray(span.sourceStart, span.sourceEnd);
        } else if (res.status === 206) {
          if (raw.length < expectedLen) throw new Error(`音频 206 分片长度不足：${raw.length}/${expectedLen}`);
          if (raw.length > expectedLen) raw = raw.subarray(0, expectedLen);
        } else {
          const err = new Error(`音频分片上游返回 HTTP ${res.status}`);
          err.httpStatus = res.status;
          throw err;
        }
        return extractSpanAudio(span, raw);
      } catch (error) {
        if (combinedSignal.aborted || error?.code === 'TASK_CANCELLED' || error?.name === 'AbortError') {
          throw abortError();
        }
        lastError = error;
        if (attempt < 3) {
          stats.retries += 1;
          await sleep(150 * attempt, combinedSignal);
        }
      }
    }
    throw lastError || new Error('音频分片获取失败');
  }

  async function fetchBatchSingleRange(batchSpans, combinedSignal) {
    const results = new Array(batchSpans.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(maxConcurrency, batchSpans.length) }, async () => {
      while (cursor < batchSpans.length) {
        const idx = cursor;
        cursor += 1;
        results[idx] = await fetchSingleSpanWithRetry(batchSpans[idx], combinedSignal);
      }
    });
    await Promise.all(workers);
    return results;
  }

  async function fetchBatchMultiRange(batchSpans, combinedSignal) {
    if (!multiRangeEnabled || batchSpans.length < 2) {
      return fetchBatchSingleRange(batchSpans, combinedSignal);
    }
    const ranges = batchSpans.map((span) => ({ start: span.sourceStart, end: span.sourceEnd - 1 }));
    let res = null;
    try {
      stats.multiRangeCalls += 1;
      res = await fetchMultiRange(ranges, { signal: combinedSignal });
    } catch (error) {
      if (combinedSignal.aborted || error?.code === 'TASK_CANCELLED' || error?.name === 'AbortError') {
        throw abortError();
      }
      multiRangeEnabled = false;
      stats.multiRangeFallbacks += 1;
      return fetchBatchSingleRange(batchSpans, combinedSignal);
    }

    if (res && Buffer.isBuffer(res.body)) {
      stats.bytesFetched += res.body.length;
    }

    const contentType = res?.headers?.['content-type'] || res?.contentType || '';
    const boundary = res?.status === 206 ? extractMultipartBoundary(contentType) : null;
    const parsed = boundary && Buffer.isBuffer(res.body) ? parseMultipartByteranges(res.body, boundary) : null;

    if (!parsed || parsed.length < batchSpans.length) {
      multiRangeEnabled = false;
      stats.multiRangeFallbacks += 1;
      return fetchBatchSingleRange(batchSpans, combinedSignal);
    }

    const byKey = new Map();
    for (const part of parsed) {
      byKey.set(`${part.start}-${part.end}`, part.body);
    }
    const results = new Array(batchSpans.length);
    for (let i = 0; i < batchSpans.length; i += 1) {
      const span = batchSpans[i];
      const expectedLen = span.sourceEnd - span.sourceStart;
      const raw = byKey.get(`${span.sourceStart}-${span.sourceEnd - 1}`);
      if (!raw || raw.length < expectedLen) {
        multiRangeEnabled = false;
        stats.multiRangeFallbacks += 1;
        return fetchBatchSingleRange(batchSpans, combinedSignal);
      }
      results[i] = extractSpanAudio(span, raw.length === expectedLen ? raw : raw.subarray(0, expectedLen));
    }
    if (!multiRangeVerified && batchSpans.length >= 2) {
      // Some VOD/nginx servers return valid multipart headers and lengths but shifted/corrupt bytes
      // on the 2nd+ part of a multi-range request. Cross-check span 1 once against a single-range fetch.
      let refBuf = null;
      try {
        refBuf = await fetchSingleSpanWithRetry(batchSpans[1], combinedSignal);
      } catch (error) {
        if (combinedSignal.aborted || error?.code === 'TASK_CANCELLED' || error?.name === 'AbortError') {
          throw abortError();
        }
        refBuf = null;
      }
      if (!refBuf || !results[1].equals(refBuf)) {
        multiRangeEnabled = false;
        stats.multiRangeFallbacks += 1;
        return fetchBatchSingleRange(batchSpans, combinedSignal);
      }
      multiRangeVerified = true;
    }
    return results;
  }

  async function* streamRange(rawStart, rawEnd, { signal: reqSignal = null } = {}) {
    const virtualStart = Math.max(0, Number(rawStart) || 0);
    const virtualEnd = Math.min(plan.virtualSize - 1, rawEnd === undefined || rawEnd === null ? plan.virtualSize - 1 : Number(rawEnd));
    if (virtualEnd < virtualStart) return;

    const linked = linkAbort(reqSignal);
    const combinedSignal = linked.signal;
    try {
      if (combinedSignal.aborted) throw abortError();
      const headerLen = plan.headerBuf.length;
      if (virtualStart < headerLen) {
        const headerSliceEnd = Math.min(virtualEnd, headerLen - 1);
        yield plan.headerBuf.subarray(virtualStart, headerSliceEnd + 1);
      }
      if (virtualEnd < headerLen) return;

      const payloadStart = Math.max(0, virtualStart - headerLen);
      const payloadEnd = virtualEnd - headerLen;
      let cursorPayloadStart = payloadStart;
      let { first, last } = findSpanRange(plan.fetchSpans, payloadStart, payloadEnd);
      if (first > last) return;

      const clipSpan = (span, audioBuf, minPayloadStart = payloadStart) => {
        const from = Math.max(minPayloadStart, span.virtualStart) - span.virtualStart;
        const to = Math.min(payloadEnd + 1, span.virtualEnd) - span.virtualStart;
        if (to <= from) return Buffer.alloc(0);
        return audioBuf.subarray(from, to);
      };

      const totalSpans = last - first + 1;
      if (multiRangeEnabled && totalSpans >= 2) {
        // Partition into bounded multi-range batches (~1 MiB / 28 spans each)
        const batches = [];
        let curBatch = [];
        let curBytes = 0;
        for (let idx = first; idx <= last; idx += 1) {
          const span = plan.fetchSpans[idx];
          const spanBytes = span.sourceEnd - span.sourceStart;
          if (curBatch.length >= MAX_MULTI_BATCH_SPANS || (curBatch.length > 0 && curBytes + spanBytes > MAX_MULTI_BATCH_BYTES)) {
            batches.push(curBatch);
            curBatch = [];
            curBytes = 0;
          }
          curBatch.push(span);
          curBytes += spanBytes;
        }
        if (curBatch.length) batches.push(curBatch);

        let nextBatchIdx = 0;
        // Probe batch 0 before fanning out concurrent multi-range batches so broken origins
        // fall back cleanly to the single-range sliding window without wasted requests.
        if (!multiRangeVerified && batches.length > 0) {
          const firstBatch = batches[0];
          const firstBuffers = await fetchBatchMultiRange(firstBatch, combinedSignal);
          for (let i = 0; i < firstBatch.length; i += 1) {
            if (combinedSignal.aborted) throw abortError();
            const chunk = clipSpan(firstBatch[i], firstBuffers[i], cursorPayloadStart);
            if (chunk.length > 0) yield chunk;
          }
          nextBatchIdx = 1;
          first += firstBatch.length;
          cursorPayloadStart = Math.max(cursorPayloadStart, firstBatch[firstBatch.length - 1].virtualEnd);
          if (first > last || cursorPayloadStart > payloadEnd) return;
        }

        if (multiRangeEnabled) {
          const batchConcurrency = Math.min(4, maxConcurrency);
          const queue = [];

          const scheduleBatch = () => {
            while (queue.length < batchConcurrency && nextBatchIdx < batches.length && !combinedSignal.aborted) {
              const batchSpans = batches[nextBatchIdx];
              nextBatchIdx += 1;
              const promise = fetchBatchMultiRange(batchSpans, combinedSignal);
              promise.catch(() => {});
              queue.push({ batchSpans, promise });
            }
          };

          scheduleBatch();
          while (queue.length > 0) {
            if (combinedSignal.aborted) throw abortError();
            const { batchSpans, promise } = queue.shift();
            const audioBuffers = await promise;
            scheduleBatch();
            for (let i = 0; i < batchSpans.length; i += 1) {
              if (combinedSignal.aborted) throw abortError();
              const chunk = clipSpan(batchSpans[i], audioBuffers[i], cursorPayloadStart);
              if (chunk.length > 0) yield chunk;
            }
          }
          return;
        }
      }

      // Single-range bounded sliding window with concurrency semaphore.
      // For tiny-chunk interleaved MP4s where 16 KiB coalescing still produces hundreds/thousands
      // of bloated spans (>30% file & >6x audio bytes), promote to 4 MiB macro-spans so upstream
      // per-request rate limits do not choke extraction throughput.
      if (!cachedSingleRangeSelection) {
        cachedSingleRangeSelection = selectSingleRangeSpans(plan);
      }
      const { spans: activeSpans, adapted } = cachedSingleRangeSelection;
      stats.adaptiveCoalesced = adapted;
      stats.activeSpanCount = activeSpans.length;
      const singleRange = findSpanRange(activeSpans, cursorPayloadStart, payloadEnd);
      if (singleRange.first > singleRange.last) return;

      const effectiveConcurrency = adapted ? Math.min(maxConcurrency, 4) : maxConcurrency;
      const windowSize = adapted
        ? Math.max(1, Math.min(maxPrefetch, 6, effectiveConcurrency * 2))
        : Math.max(1, Math.min(maxPrefetch, maxConcurrency * 2));
      let activeCount = 0;
      const waitingRunners = [];
      const acquire = async () => {
        if (activeCount < effectiveConcurrency) {
          activeCount += 1;
          return;
        }
        await new Promise((resolve) => waitingRunners.push(resolve));
        activeCount += 1;
      };
      const release = () => {
        activeCount -= 1;
        const next = waitingRunners.shift();
        if (next) next();
      };

      let nextIdx = singleRange.first;
      const queue = [];
      const scheduleSingle = () => {
        while (queue.length < windowSize && nextIdx <= singleRange.last && !combinedSignal.aborted) {
          const span = activeSpans[nextIdx];
          nextIdx += 1;
          const promise = (async () => {
            await acquire();
            try {
              return await fetchSingleSpanWithRetry(span, combinedSignal);
            } finally {
              release();
            }
          })();
          promise.catch(() => {});
          queue.push({ span, promise });
        }
      };

      scheduleSingle();
      while (queue.length > 0) {
        if (combinedSignal.aborted) throw abortError();
        const { span, promise } = queue.shift();
        const audioBuf = await promise;
        scheduleSingle();
        const chunk = clipSpan(span, audioBuf, cursorPayloadStart);
        if (chunk.length > 0) yield chunk;
      }
    } finally {
      linked.controller.abort();
      linked.cleanup();
    }
  }

  return {
    streamRange,
    isMultiRangeEnabled: () => multiRangeEnabled,
    stats,
  };
}

module.exports = {
  parseMp4Boxes,
  locateMp4Moov,
  buildVirtualAudioMp4Plan,
  parseMultipartByteranges,
  extractMultipartBoundary,
  createAudioRangeFetcher,
  coalesceFetchSpans,
  selectSingleRangeSpans,
  DEFAULT_MAX_MOOV_BYTES,
};
