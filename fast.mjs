// One-pass byte-level phone normalizer for the make.fun bounty.
// Reads /input/<id>.in (or MAKEFUN_INPUT_DIR), writes /output/<id>.out.
// Rules: extension tail, noise characters, one international prefix,
// a 46-code calling-code table, one trunk 0, national length + first digit.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

// Calling-code table packed as "code,trunk,lengths;" rows.
// lengths is a bitmask: bit L set means a national number of L digits is ok.
const ROWS =
  "1,0,1024;20,1,1792;27,1,512;30,0,1024;31,1,512;32,1,768;33,1,512;" +
  "34,0,512;39,0,4032;40,1,512;41,1,512;44,1,1536;45,0,256;46,1,896;" +
  "47,0,256;48,0,512;49,1,4032;51,1,768;52,0,1024;55,1,3072;56,0,512;" +
  "60,1,1792;61,1,512;64,1,1792;65,0,256;66,1,768;81,1,1536;82,1,1792;" +
  "84,1,1536;86,1,3072;90,1,1024;91,1,1024;92,1,1536;94,1,512;" +
  "212,1,512;234,1,1280;254,1,512;351,0,512;353,1,896;380,1,512;" +
  "420,0,512;852,0,256;886,1,768;966,1,512;971,1,768;972,1,768;";
// two-digit and three-digit lookups; value = (lengthMask << 1) | trunkFlag
const T2 = new Int32Array(100);
const T3 = new Int32Array(1000);
let ONE = 0;
for (const row of ROWS.split(";")) {
  if (!row) continue;
  const a = row.indexOf(",");
  const b = row.indexOf(",", a + 1);
  const code = +row.slice(0, a);
  const value = (+row.slice(b + 1) << 1) | +row[a + 1];
  if (code < 10) ONE = value;
  else if (code < 100) T2[code] = value;
  else T3[code] = value;
}

const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const name = readdirSync(inDir).find((f) => f.endsWith(".in"));
const buf = readFileSync(inDir + "/" + name);
const out = Buffer.alloc(buf.length + 65536);
let op = 0;
const digits = new Uint8Array(64);

function invalid() {
  out[op++] = 73; out[op++] = 78; out[op++] = 86; out[op++] = 65;
  out[op++] = 76; out[op++] = 73; out[op++] = 68; out[op++] = 10;
}

// Is buf[i] the start of an extension marker, and how long is it? 0 = no.
function markerLen(i, end) {
  const c = buf[i] | 32;
  if (buf[i] === 35) return 1; // #
  if (c === 120) return 1; // x
  if (c !== 101) return 0; // e...
  if (i + 2 >= end) return 0;
  if ((buf[i + 1] | 32) !== 120 || (buf[i + 2] | 32) !== 116) return 0;
  // ext / ext. / extension
  if (i + 9 <= end) {
    const word = "extension";
    let ok = true;
    for (let k = 3; k < 9; k++) {
      if ((buf[i + k] | 32) !== word.charCodeAt(k)) { ok = false; break; }
    }
    if (ok) return 9;
  }
  if (i + 3 < end && buf[i + 3] === 46) return 4; // ext.
  return 3; // ext
}

function line(s, e) {
  // Step 1: first letter or # starts the tail; it must be an extension.
  let tail = e;
  for (let i = s; i < e; i++) {
    const c = buf[i];
    if (c === 35 || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) { tail = i; break; }
  }
  if (tail < e) {
    const m = markerLen(tail, e);
    if (!m) return invalid();
    let i = tail + m;
    while (i < e && (buf[i] === 32 || buf[i] === 9)) i++;
    let extDigits = 0;
    while (i < e && buf[i] >= 48 && buf[i] <= 57) { i++; extDigits++; }
    if (extDigits < 1 || extDigits > 6) return invalid();
    while (i < e && (buf[i] === 32 || buf[i] === 9)) i++;
    if (i !== e) return invalid();
  }
  // Step 2: digits, at most one leading +, noise removed.
  let n = 0;
  let plus = 0;
  for (let i = s; i < tail; i++) {
    const c = buf[i];
    if (c >= 48 && c <= 57) digits[n++] = c - 48;
    else if (c === 43) {
      if (plus || n) return invalid();
      plus = 1;
    } else if (c !== 32 && c !== 9 && c !== 45 && c !== 46 && c !== 47 && c !== 40 && c !== 41) {
      return invalid();
    }
  }
  if (!n) return invalid();
  // Step 3: one international prefix, or the North American shortcut.
  let start = 0;
  if (!plus) {
    if (digits[0] === 0) {
      if (n >= 2 && digits[1] === 0) start = 2;
      else if (n >= 3 && digits[1] === 1 && digits[2] === 1) start = 3;
      else return invalid();
    } else if (n === 10 && digits[0] >= 2) {
      out[op++] = 43;
      out[op++] = 49;
      for (let i = 0; i < 10; i++) out[op++] = digits[i] + 48;
      out[op++] = 10;
      return;
    }
  }
  // Step 4: calling code (the table is prefix-free).
  const rest = n - start;
  let clen = 0;
  let value = 0;
  let code = 0;
  if (digits[start] === 1) {
    clen = 1; value = ONE; code = 1;
  } else if (rest >= 2 && T2[digits[start] * 10 + digits[start + 1]]) {
    clen = 2;
    code = digits[start] * 10 + digits[start + 1];
    value = T2[code];
  } else if (rest >= 3 && T3[digits[start] * 100 + digits[start + 1] * 10 + digits[start + 2]]) {
    clen = 3;
    code = digits[start] * 100 + digits[start + 1] * 10 + digits[start + 2];
    value = T3[code];
  } else {
    return invalid();
  }
  // Step 5: drop one trunk 0 where the table has one.
  let nat = start + clen;
  if ((value & 1) && nat < n && digits[nat] === 0) nat++;
  // Step 6: national length and first digit.
  const len = n - nat;
  if (len < 6 || len > 11 || !((value >> 1) & (1 << len))) return invalid();
  const first = digits[nat];
  if (code === 1) {
    if (first < 2) return invalid();
  } else if (code !== 39 && first === 0) {
    return invalid();
  }
  // Step 7: answer.
  out[op++] = 43;
  for (let i = start; i < start + clen; i++) out[op++] = digits[i] + 48;
  for (let i = nat; i < n; i++) out[op++] = digits[i] + 48;
  out[op++] = 10;
}

let s = 0;
for (let i = 0; i < buf.length; i++) {
  if (buf[i] === 10) {
    let e = i;
    if (e > s && buf[e - 1] === 13) e--; // CR of a CR LF line end
    line(s, e);
    s = i + 1;
  }
}
if (s < buf.length) line(s, buf.length);

writeFileSync(outDir + "/" + name.slice(0, -3) + ".out", out.subarray(0, op));
