/**
 * How small could a patch from one release to the next possibly be?
 *
 *   node tools/delta-potential.mjs <old-artifact> <new-artifact> [avgChunkBytes]
 *
 * Splits both files on content-defined boundaries and asks how many of the new file's
 * bytes already exist somewhere in the old one. That is a floor: no differ beats it, and
 * a differ that gets nowhere near it is the wrong differ. It is deliberately not a patch
 * format -- the point is to find out whether a patch format is worth having at all,
 * before choosing one. See issue #8.
 *
 * Run it on two real consecutive releases. The answer depends far more on how the
 * artifact was built than on which differ would be used, so a number from somebody
 * else's artifacts tells you nothing about yours.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const [, , oldPath, newPath, avgArg] = process.argv;
if (!oldPath || !newPath) {
  process.stderr.write('usage: node tools/delta-potential.mjs <old> <new> [avgChunkBytes]\n');
  process.exit(2);
}
const AVG = Number(avgArg ?? 2048);

// Gear hashing: one table lookup and a shift per byte, which keeps up with a large file.
const GEAR = new Uint32Array(256);
let seed = 0x12345678;
for (let i = 0; i < 256; i++) {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  GEAR[i] = seed;
}

/**
 * Boundaries fall where the rolling hash says so, not at fixed offsets, so inserting a
 * byte shifts one chunk instead of every chunk after it.
 */
function chunks(buffer, avg) {
  const mask = (1 << Math.round(Math.log2(avg))) - 1;
  const min = avg >> 2;
  const max = avg << 2;
  const out = [];
  let start = 0;
  let hash = 0;

  for (let i = 0; i < buffer.length; i++) {
    hash = ((hash << 1) + GEAR[buffer[i]]) >>> 0;
    const length = i - start + 1;
    if ((length >= min && (hash & mask) === 0) || length >= max) {
      out.push(buffer.subarray(start, i + 1));
      start = i + 1;
      hash = 0;
    }
  }
  if (start < buffer.length) out.push(buffer.subarray(start));
  return out;
}

const digest = (bytes) => createHash('sha1').update(bytes).digest('base64');

function floor(oldBuffer, newBuffer, avg) {
  const have = new Set(chunks(oldBuffer, avg).map(digest));
  let copied = 0;
  let inserted = 0;
  let instructions = 0;

  for (const chunk of chunks(newBuffer, avg)) {
    if (have.has(digest(chunk))) copied += chunk.length;
    else inserted += chunk.length;
    instructions++;
  }
  // 12 bytes an instruction -- offset, length, kind -- which is generous.
  return { copied, patch: inserted + instructions * 12 };
}

const share = (part, whole) => `${((100 * part) / whole).toFixed(1)}%`;
const mb = (bytes) => `${(bytes / 1048576).toFixed(2)} MB`;

const oldBuffer = readFileSync(oldPath);
const newBuffer = readFileSync(newPath);

process.stdout.write(`old  ${oldPath}  ${mb(oldBuffer.length)}\n`);
process.stdout.write(`new  ${newPath}  ${mb(newBuffer.length)}\n\n`);

const cases = [
  ['as built', oldBuffer, newBuffer],
  [
    'each compressed, the way an installer stores its payload',
    gzipSync(oldBuffer),
    gzipSync(newBuffer),
  ],
];

for (const [label, before, after] of cases) {
  const result = floor(before, after, AVG);
  process.stdout.write(`${label}\n`);
  process.stdout.write(`  download in full   ${mb(after.length)}\n`);
  process.stdout.write(
    `  already on disk    ${mb(result.copied)}  (${share(result.copied, after.length)})\n`,
  );
  process.stdout.write(
    `  smallest patch     ${mb(result.patch)}  (${share(result.patch, after.length)} of the full download)\n\n`,
  );
}
