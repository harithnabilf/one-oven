// Write a ZIP file in memory. Stored, not compressed. Browser-safe.

const TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** CRC-32 of some bytes, as ZIP needs it. */
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Return bytes of 2-byte and 4-byte little-endian numbers from [size, value] pairs. */
function pack(fields) {
  const out = new Uint8Array(fields.reduce((sum, [size]) => sum + size, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return out;
}

/** Refuse a path that would leave the folder the file is unpacked into. */
function safePath(name) {
  const parts = String(name).split("/");
  if (!name || name.includes("\\") || parts.some((part) => part === "" || part === "." || part === "..")) {
    throw new Error(`"${name}" is not a safe path for a ZIP file.`);
  }
  return name;
}

/**
 * Make a ZIP file from a Map of path -> string or Uint8Array.
 *
 * date sets every file's time, so the same input always gives the same bytes.
 */
export function zip(files, date = new Date(Date.UTC(2026, 0, 1))) {
  const encoder = new TextEncoder();
  const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
  const day = ((date.getUTCFullYear() - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const UTF8 = 0x0800;
  const chunks = [];
  const directory = [];
  let offset = 0;
  for (const [name, body] of files) {
    const path = encoder.encode(safePath(name));
    const bytes = typeof body === "string" ? encoder.encode(body) : body;
    const shared = [[2, 20], [2, UTF8], [2, 0], [2, time], [2, day], [4, crc32(bytes)], [4, bytes.length], [4, bytes.length], [2, path.length], [2, 0]];
    const local = pack([[4, 0x04034b50], ...shared]);
    chunks.push(local, path, bytes);
    directory.push(pack([[4, 0x02014b50], [2, 20], ...shared, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), path);
    offset += local.length + path.length + bytes.length;
  }
  const size = directory.reduce((sum, chunk) => sum + chunk.length, 0);
  chunks.push(...directory, pack([[4, 0x06054b50], [2, 0], [2, 0], [2, files.size], [2, files.size], [4, size], [4, offset], [2, 0]]));
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
