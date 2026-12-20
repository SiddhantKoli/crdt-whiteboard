'use strict';
/* QR encoder, written from scratch for the Share panel: byte mode,
   error-correction level M, versions 1-10 (up to ~213 bytes — plenty
   for a room link). No library, no network: the code is drawn locally
   so sharing works offline too. Reed-Solomon over GF(256) with the
   QR primitive polynomial, block interleaving, all 8 masks tried and
   the lowest-penalty one kept, format + version BCH bits placed per
   spec. Pure: same code runs in Node tests and the browser. */

/* ECC level M block table, versions 1..10:
   [ecc codewords per block, [[block count, data codewords each], ...]] */
const QR_M_TABLE = [
  null,
  [10, [[1, 16]]],
  [16, [[1, 28]]],
  [26, [[1, 44]]],
  [18, [[2, 32]]],
  [24, [[2, 43]]],
  [16, [[4, 27]]],
  [18, [[4, 31]]],
  [22, [[2, 38], [2, 39]]],
  [22, [[3, 36], [2, 37]]],
  [26, [[4, 43], [1, 44]]],
];
const QR_ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const QR_REMAINDER = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];

/* --- GF(256) arithmetic --- */
const QR_EXP = new Array(512);
const QR_LOG = new Array(256);
(function qrInitGf() {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    QR_EXP[i] = x;
    QR_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) QR_EXP[i] = QR_EXP[i - 255];
})();
function qrMul(a, b) {
  return (a && b) ? QR_EXP[QR_LOG[a] + QR_LOG[b]] : 0;
}
function qrRsDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < result.length; j += 1) {
      result[j] = qrMul(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = qrMul(root, 0x02);
  }
  return result;
}
function qrRsRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    for (let i = 0; i < divisor.length; i += 1) {
      result[i] ^= qrMul(divisor[i], factor);
    }
  }
  return result;
}

function qrDataCodewords(version) {
  return QR_M_TABLE[version][1]
    .reduce((sum, [count, dcw]) => sum + count * dcw, 0);
}
function qrUtf8(text) {
  const bytes = [];
  for (const ch of String(text)) {
    const cp = ch.codePointAt(0);
    if (cp < 0x80) bytes.push(cp);
    else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) {
      bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f));
    } else {
      bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
  }
  return bytes;
}
/* Smallest version (1-10) whose data capacity fits the payload. */
function qrVersionFor(text) {
  const len = qrUtf8(text).length;
  for (let v = 1; v <= 10; v += 1) {
    const headerBits = 4 + (v <= 9 ? 8 : 16);
    if (headerBits + len * 8 <= qrDataCodewords(v) * 8) return v;
  }
  return null;
}
/* Payload -> interleaved data+ecc codewords for a version. */
function qrCodewords(text, version) {
  const bytes = qrUtf8(text);
  const capacityBits = qrDataCodewords(version) * 8;
  const bits = [];
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
  };
  push(0x4, 4); // byte mode
  push(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacityBits - bits.length)); // terminator
  while (bits.length % 8) bits.push(0);
  for (let pad = 0xec; bits.length < capacityBits; pad ^= 0xec ^ 0x11) {
    push(pad, 8);
  }
  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    data.push(bits.slice(i, i + 8).reduce((a, bit) => (a << 1) | bit, 0));
  }
  // Split into blocks, compute each block's ECC, interleave both.
  const [eccLen, groups] = QR_M_TABLE[version];
  const divisor = qrRsDivisor(eccLen);
  const blocks = [];
  let offset = 0;
  for (const [count, dcw] of groups) {
    for (let i = 0; i < count; i += 1) {
      const block = data.slice(offset, offset + dcw);
      offset += dcw;
      blocks.push({ data: block, ecc: qrRsRemainder(block, divisor) });
    }
  }
  const out = [];
  const maxData = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxData; i += 1) {
    for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  }
  for (let i = 0; i < eccLen; i += 1) {
    for (const b of blocks) out.push(b.ecc[i]);
  }
  return out;
}

/* --- matrix construction --- */
function qrBlankMatrix(version) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => {
    if (x >= 0 && x < size && y >= 0 && y < size) {
      modules[y][x] = !!dark;
      isFunction[y][x] = true;
    }
  };
  // Timing patterns.
  for (let i = 0; i < size; i += 1) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // Finder patterns with separators.
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  // Alignment patterns (skipping the three finder corners).
  const centres = QR_ALIGN[version];
  for (const cy of centres) {
    for (const cx of centres) {
      const corner = (cx === centres[0] && cy === centres[0]) ||
        (cx === centres[0] && cy === centres[centres.length - 1]) ||
        (cx === centres[centres.length - 1] && cy === centres[0]);
      if (corner) continue;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }
  // Reserve format information (drawn after masking) + dark module.
  for (let i = 0; i < 6; i += 1) { set(8, i, false); set(i, 8, false); }
  set(8, 7, false); set(8, 8, false); set(7, 8, false);
  for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, false);
  for (let i = 0; i < 7; i += 1) set(8, size - 1 - i, false);
  set(8, size - 8, true); // dark module
  // Reserve version information areas.
  if (version >= 7) {
    for (let i = 0; i < 18; i += 1) {
      set(size - 11 + (i % 3), Math.floor(i / 3), false);
      set(Math.floor(i / 3), size - 11 + (i % 3), false);
    }
  }
  return { size, modules, isFunction };
}
function qrPlaceData(matrix, codewords, version) {
  const { size, modules, isFunction } = matrix;
  const bits = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i -= 1) bits.push((cw >>> i) & 1);
  }
  for (let i = 0; i < QR_REMAINDER[version]; i += 1) bits.push(0);
  let bitIndex = 0;
  // Zigzag upward in 2-column strips from the bottom-right, skipping
  // the vertical timing column (x = 6).
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x]) {
          modules[y][x] = bitIndex < bits.length && bits[bitIndex] === 1;
          bitIndex += 1;
        }
      }
    }
  }
  return bitIndex;
}
const QR_MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];
function qrApplyMask(matrix, mask) {
  const { size, modules, isFunction } = matrix;
  const fn = QR_MASKS[mask];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!isFunction[y][x] && fn(x, y)) modules[y][x] = !modules[y][x];
    }
  }
}
function qrFormatBits(mask) {
  const data = mask; // ECC level M indicator bits are 00
  let rem = data;
  for (let i = 0; i < 10; i += 1) {
    rem = (rem << 1) ^ (((rem >>> 9) & 1) * 0x537);
  }
  return (((data << 10) | rem) ^ 0x5412) & 0x7fff;
}
function qrDrawFormat(matrix, mask) {
  const { size, modules } = matrix;
  const bits = qrFormatBits(mask);
  const get = (i) => ((bits >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i += 1) modules[i][8] = get(i);
  modules[7][8] = get(6);
  modules[8][8] = get(7);
  modules[8][7] = get(8);
  for (let i = 9; i < 15; i += 1) modules[8][14 - i] = get(i);
  for (let i = 0; i < 8; i += 1) modules[8][size - 1 - i] = get(i);
  for (let i = 8; i < 15; i += 1) modules[size - 15 + i][8] = get(i);
  modules[size - 8][8] = true; // dark module
}
function qrVersionBits(version) {
  let rem = version;
  for (let i = 0; i < 12; i += 1) {
    rem = (rem << 1) ^ (((rem >>> 11) & 1) * 0x1f25);
  }
  return (version << 12) | rem;
}
function qrDrawVersion(matrix, version) {
  if (version < 7) return;
  const { size, modules } = matrix;
  const bits = qrVersionBits(version);
  for (let i = 0; i < 18; i += 1) {
    const dark = ((bits >>> i) & 1) === 1;
    modules[Math.floor(i / 3)][size - 11 + (i % 3)] = dark;
    modules[size - 11 + (i % 3)][Math.floor(i / 3)] = dark;
  }
}
/* Penalty score (spec rules, approximate weights are fine — this only
   picks between equally valid masks). */
function qrPenalty(modules) {
  const size = modules.length;
  let score = 0;
  const runPenalty = (line) => {
    let penalty = 0; let run = 1;
    for (let i = 1; i <= line.length; i += 1) {
      if (i < line.length && line[i] === line[i - 1]) run += 1;
      else {
        if (run >= 5) penalty += 3 + (run - 5);
        run = 1;
      }
    }
    return penalty;
  };
  for (let y = 0; y < size; y += 1) {
    score += runPenalty(modules[y]);
    score += runPenalty(modules.map((row) => row[y]));
  }
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const c = modules[y][x];
      if (c === modules[y][x + 1] && c === modules[y + 1][x] &&
          c === modules[y + 1][x + 1]) score += 3;
    }
  }
  const finderLike = [true, false, true, true, true, false, true,
    false, false, false, false];
  const matchesAt = (line, i, pattern) =>
    pattern.every((v, k) => line[i + k] === v);
  for (let y = 0; y < size; y += 1) {
    const row = modules[y];
    const col = modules.map((r) => r[y]);
    for (let i = 0; i + 11 <= size; i += 1) {
      if (matchesAt(row, i, finderLike) ||
          matchesAt(row, i, [...finderLike].reverse())) score += 40;
      if (matchesAt(col, i, finderLike) ||
          matchesAt(col, i, [...finderLike].reverse())) score += 40;
    }
  }
  let dark = 0;
  for (const row of modules) for (const c of row) if (c) dark += 1;
  const percent = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return score;
}

/* Encode text -> {version, size, mask, modules} or null if too long.
   options.mask forces a mask (tests); otherwise best penalty wins. */
function qrEncode(text, options = {}) {
  const version = options.version || qrVersionFor(text);
  if (!version || version > 10) return null;
  if (qrVersionFor(text) > version) return null;
  const codewords = qrCodewords(text, version);
  let best = null;
  const masks = options.mask != null ? [options.mask] : [0, 1, 2, 3, 4, 5, 6, 7];
  for (const mask of masks) {
    const matrix = qrBlankMatrix(version);
    qrPlaceData(matrix, codewords, version);
    qrApplyMask(matrix, mask);
    qrDrawFormat(matrix, mask);
    qrDrawVersion(matrix, version);
    const penalty = qrPenalty(matrix.modules);
    if (!best || penalty < best.penalty) {
      best = { version, size: matrix.size, mask, penalty,
        modules: matrix.modules };
    }
  }
  return best;
}

const Qr = { encode: qrEncode, versionFor: qrVersionFor,
  formatBits: qrFormatBits, versionBits: qrVersionBits,
  codewords: qrCodewords, dataCodewords: qrDataCodewords };

if (typeof module !== 'undefined' && module.exports) module.exports = Qr;
if (typeof window !== 'undefined') window.Qr = Qr;
