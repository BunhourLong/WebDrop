import type { FileSink, OfferedFile } from '@webdrop/client';

// Blobs can page to disk; ArrayBuffers in a JS array stay on the heap.
const FOLD_BYTES = 64 * 1024 * 1024;

/**
 * Collects a received file's chunks as Blob parts (never one big buffer) and
 * saves it through the browser's downloads once checked.
 */
export function download(file: OfferedFile): FileSink {
  let parts: (ArrayBuffer | Blob)[] = [];
  let pending = 0;
  let written = 0;
  return {
    async write(data) {
      parts.push(data);
      pending += data.byteLength;
      written += data.byteLength;
      // A whole file folds too: an offer's files are all saved at the end.
      if (pending >= FOLD_BYTES || written === file.size) {
        parts = [new Blob(parts)];
        pending = 0;
      }
    },
    async save() {
      save(file, new Blob(parts, { type: file.mime }));
      parts = [];
      pending = written = 0;
    },
    discard() {
      parts = [];
      pending = written = 0;
    },
  };
}

function save(file: OfferedFile, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
