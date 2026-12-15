'use strict';

// The preview endpoint emits one fragmented MP4 (H.264, optional AAC-LC).
// Use the actual avcC profile, compatibility and level from the initialization segment.
function previewMime(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  while (offset + 8 <= bytes.length) {
    const size = view.getUint32(offset);
    if (size < 8 || size > 1024 * 1024) throw new Error('Invalid MP4 initialization');
    if (offset + size > bytes.length) break;
    if (view.getUint32(offset + 4) === 0x6d6f6f76) { // moov
      let avc;
      let audio = false;
      for (let i = offset + 8; i + 8 <= offset + size; i++) {
        const tag = view.getUint32(i);
        if (tag === 0x61766343 && bytes[i + 4] === 1) { // avcC
          avc = Array.from(bytes.subarray(i + 5, i + 8), n => n.toString(16).padStart(2, '0')).join('');
        }
        if (tag === 0x6d703461) audio = true; // mp4a
      }
      if (!avc) throw new Error('Missing AVC configuration');
      return `video/mp4; codecs="avc1.${avc}${audio ? ', mp4a.40.2' : ''}"`;
    }
    offset += size;
  }
  return null;
}

function mediaOperation(target, success, signal, start) {
  return new Promise((resolve, reject) => {
    function done(event) {
      target.removeEventListener(success, done);
      target.removeEventListener('error', done);
      signal.removeEventListener('abort', done);
      if (event.type === success) resolve();
      else reject(event instanceof Error ? event : new Error('Live preview interrupted'));
    }
    target.addEventListener(success, done);
    target.addEventListener('error', done);
    signal.addEventListener('abort', done);
    try {
      signal.throwIfAborted();
      start();
    } catch (error) { done(error); }
  });
}

function attachLivePreview(video, url, onFailure) {
  if (!window.MediaSource?.isTypeSupported || !window.ReadableStream || !window.AbortController) return null;
  const controller = new AbortController();
  const { signal } = controller;
  const source = new MediaSource();
  const objectUrl = URL.createObjectURL(source);
  const close = () => {
    if (signal.aborted) return;
    controller.abort();
    URL.revokeObjectURL(objectUrl);
  };

  async function read() {
    await mediaOperation(source, 'sourceopen', signal, () => {
      video.src = objectUrl;
    });
    const response = await fetch(url, { signal, cache: 'no-store' });
    if (!response.ok || !response.body) throw new Error('Preview stream unavailable');
    const reader = response.body.getReader();
    let init = new Uint8Array();
    let buffer;
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) throw new Error('Preview stream ended');
      let bytes = value;
      if (!buffer) {
        const joined = new Uint8Array(init.length + value.length);
        joined.set(init);
        joined.set(value, init.length);
        const mime = previewMime(joined);
        if (!mime) {
          if (joined.length > 1024 * 1024) throw new Error('Initialization too large');
          init = joined;
          continue;
        }
        if (!MediaSource.isTypeSupported(mime)) throw new Error('Unsupported MP4 codec');
        buffer = source.addSourceBuffer(mime);
        bytes = joined;
        init = null;
      }
      // Use one pending append at most. The fetch reader supplies backpressure.
      await mediaOperation(buffer, 'updateend', signal, () => buffer.appendBuffer(bytes));
      const ranges = buffer.buffered;
      if (!ranges.length) continue;
      const end = ranges.end(ranges.length - 1);
      const trim = Math.max(video.currentTime - 6, end - 20);
      if (trim - ranges.start(0) > 4) {
        await mediaOperation(buffer, 'updateend', signal, () => buffer.remove(0, trim));
      }
    }
  }
  read().catch(error => {
    if (!signal.aborted) {
      close();
      onFailure(error);
    }
  });
  return { close };
}

if (typeof module !== 'undefined') module.exports = { previewMime, mediaOperation, attachLivePreview };
