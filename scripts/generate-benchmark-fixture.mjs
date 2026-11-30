#!/usr/bin/env node
// Stable, reproducible benchmark bytes. AES-CTR here is a byte generator, not encryption.
import { createCipheriv, createHash } from 'node:crypto';
import { closeSync, openSync, unlinkSync, writeSync } from 'node:fs';

const path = process.argv[2];
if (!path || process.argv.length !== 3) {
  console.error('Usage: node scripts/generate-benchmark-fixture.mjs <new-output-file>');
  process.exit(2);
}
const size = 50_000_000;
const key = createHash('sha256').update('WebDrop benchmark fixture v1', 'utf8').digest();
const cipher = createCipheriv('aes-256-ctr', key, Buffer.alloc(16));
const hash = createHash('sha256');
const zeros = Buffer.alloc(1024 * 1024);
let fd;
let created = false;
try {
  fd = openSync(path, 'wx');
  created = true;
  for (let remaining = size; remaining > 0;) {
    const bytes = cipher.update(zeros.subarray(0, Math.min(remaining, zeros.length)));
    hash.update(bytes);
    for (let offset = 0; offset < bytes.length;) offset += writeSync(fd, bytes, offset);
    remaining -= bytes.length;
  }
  const final = cipher.final();
  if (final.length !== 0) throw new Error('Unexpected AES-CTR final bytes');
  closeSync(fd);
  fd = undefined;
  console.log(`bytes: ${size}\nsha256: ${hash.digest('hex')}\nfile: ${path}`);
} catch (error) {
  if (fd !== undefined) closeSync(fd);
  if (created) unlinkSync(path);
  console.error(`Fixture generation failed: ${error.message}`);
  process.exitCode = 1;
}
