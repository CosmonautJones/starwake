// Shareable ghost links: a one-lap ghost packed into the address's #fragment, so a friend can
// race it with no server. The fragment never leaves the browser (it isn't sent with the page
// request), and everything read from it is checked before it's used.
//
// Fragment: #ghost=<format><base64url>. Format 'z' is deflate-raw compressed, 'r' is raw. The
// bytes are a 2-byte header length, a JSON header, then the ghost's packed samples (13 bytes
// each, see ghost.js). A 40-second lap comes to about 5 KB of link.
//
// Pure data: no DOM, so tools/ghost-link-sim.mjs can run it under Node.

import { GHOST_VERSION, LAP_GHOST, decodeGhost } from './ghost.js';
import { isCourseId } from './courseDefs.js';
import { normalizeDesign } from '../craft/parts.js';

export const LINK_PARAM = 'ghost';
const LINK_V = 1;
const MAX_LINK = 80_000; // characters of fragment we'll even look at
const MAX_RAW = 400_000; // bytes after inflating (a ten-minute lap is under 100 KB)
const MAX_LAP = 900; // s

const canZip = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

function b64urlEncode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(str) {
  if (!/^[A-Za-z0-9_-]*$/.test(str)) return null;
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function b64ToBytes(str) {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function pipe(bytes, stream, cap) {
  const w = stream.writable.getWriter();
  w.write(bytes).catch(() => {});
  w.close().catch(() => {});
  const r = stream.readable.getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    total += value.length;
    if (total > cap) { r.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** A clean pilot name: printable, single line, at most 18 characters. */
export function cleanPilot(name) {
  const s = String(name ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').trim().slice(0, 18);
  return s || 'A pilot';
}

/**
 * Pack a one-lap ghost (from lapGhost / storage) into a link fragment value ('z…' or 'r…').
 * Resolves null if it isn't a usable one-lap ghost.
 */
export async function encodeGhostLink(g, { pilot } = {}) {
  if (!g || g.laps !== LAP_GHOST || !decodeGhost(g)) return null;
  const head = new TextEncoder().encode(JSON.stringify({
    v: LINK_V, c: g.course, t: g.time, h: g.hz, n: g.n, o: g.o, l: g.lead || 0,
    s: g.design ? normalizeDesign(g.design) : null, p: cleanPilot(pilot),
  }));
  if (head.length > 0xffff) return null;
  const body = b64ToBytes(g.data);
  const raw = new Uint8Array(2 + head.length + body.length);
  raw[0] = head.length >> 8; raw[1] = head.length & 255;
  raw.set(head, 2);
  raw.set(body, 2 + head.length);
  if (canZip()) {
    const z = await pipe(raw, new CompressionStream('deflate-raw'), Infinity);
    if (z) return 'z' + b64urlEncode(z);
  }
  return 'r' + b64urlEncode(raw);
}

/** The full address to share: this page with #ghost=… (any other fragment dropped). */
export async function ghostLinkUrl(g, { pilot, href }) {
  const v = await encodeGhostLink(g, { pilot });
  if (!v) return null;
  const u = new URL(href);
  u.hash = `${LINK_PARAM}=${v}`;
  return u.toString();
}

/** The #ghost=… value from a location.hash (or a whole URL), or null. */
export function ghostParam(hashOrUrl) {
  const s = String(hashOrUrl || '');
  const i = s.indexOf('#');
  const frag = i >= 0 ? s.slice(i + 1) : s;
  for (const part of frag.split('&')) {
    if (part.startsWith(LINK_PARAM + '=')) return part.slice(LINK_PARAM.length + 1);
  }
  return null;
}

/**
 * Read a link fragment value back into { ghost, pilot }, where ghost is a stored-format one-lap
 * ghost (decodeGhost accepts it). Resolves null for anything that isn't a valid ghost link.
 * Never rejects.
 */
export async function decodeGhostLink(value) {
  try {
    if (typeof value !== 'string' || value.length < 8 || value.length > MAX_LINK) return null;
    const fmt = value[0];
    const packed = b64urlDecode(value.slice(1));
    if (!packed) return null;
    let raw;
    if (fmt === 'z') {
      if (!canZip()) return null;
      raw = await pipe(packed, new DecompressionStream('deflate-raw'), MAX_RAW);
    } else if (fmt === 'r') raw = packed.length <= MAX_RAW ? packed : null;
    else return null;
    if (!raw || raw.length < 3) return null;
    const hl = (raw[0] << 8) | raw[1];
    if (2 + hl > raw.length) return null;
    const h = JSON.parse(new TextDecoder().decode(raw.subarray(2, 2 + hl)));
    if (!h || h.v !== LINK_V || typeof h.c !== 'string' || h.c === 'daily' || !isCourseId(h.c)) return null;
    if (!(Number.isFinite(h.t) && h.t > 1 && h.t < MAX_LAP)) return null;
    if (!(Number.isInteger(h.h) && h.h >= 1 && h.h <= 60)) return null;
    if (!(Number.isInteger(h.n) && h.n >= 2 && h.n <= h.h * MAX_LAP)) return null;
    if (!(Array.isArray(h.o) && h.o.length === 4 && h.o.every(Number.isFinite))) return null;
    if (!(Number.isFinite(h.l) && h.l >= 0 && h.l <= 1)) return null;
    const body = raw.subarray(2 + hl);
    const ghost = {
      v: GHOST_VERSION, course: h.c, laps: LAP_GHOST, time: h.t, hz: h.h, n: h.n, o: h.o, lead: h.l,
      design: h.s && typeof h.s === 'object' ? normalizeDesign(h.s) : null, data: bytesToB64(body), savedAt: 0,
    };
    const track = decodeGhost(ghost);
    if (!track) return null;
    // A lap should cover roughly one lap's worth of time.
    if (track.duration < h.t - 1 || track.duration > h.t + 2) return null;
    return { ghost, pilot: cleanPilot(h.p) };
  } catch {
    return null;
  }
}
