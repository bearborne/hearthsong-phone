// Reads files out of a .zip (Hearthsong's backup) in the browser, with no library: the zip's own
// table of contents, and the browser's built-in "deflate-raw" decompression for packed files.
"use strict";

const Unzip = (() => {
  const MAX32 = 0xffffffff;  // "too big for this field": the real number is in a longer one (zip64)

  async function entries(blob) {
    // The table of contents ends with a record that starts "PK\5\6", in the last 64 KB.
    const tailSize = Math.min(blob.size, 65557);
    const tail = new DataView(await blob.slice(blob.size - tailSize).arrayBuffer());
    let end = -1;
    for (let i = tailSize - 22; i >= 0; i--) {
      if (tail.getUint32(i, true) === 0x06054b50) { end = i; break; }
    }
    if (end < 0) throw new Error("This isn't a zip file.");
    let count = tail.getUint16(end + 10, true);
    let dirSize = tail.getUint32(end + 12, true);
    let dirStart = tail.getUint32(end + 16, true);
    if (count === 0xffff || dirSize === MAX32 || dirStart === MAX32) {  // a big zip (over 2 GB): the longer record before it
      const at = blob.size - tailSize + end - 20;
      const locator = new DataView(await blob.slice(at, at + 20).arrayBuffer());
      if (locator.getUint32(0, true) !== 0x07064b50) throw new Error("The zip's table of contents is damaged.");
      const from = Number(locator.getBigUint64(8, true));
      const big = new DataView(await blob.slice(from, from + 56).arrayBuffer());
      count = Number(big.getBigUint64(32, true));
      dirSize = Number(big.getBigUint64(40, true));
      dirStart = Number(big.getBigUint64(48, true));
    }
    const dir = new DataView(await blob.slice(dirStart, dirStart + dirSize).arrayBuffer());
    const decoder = new TextDecoder();
    const found = new Map();
    let at = 0;
    for (let n = 0; n < count; n++) {
      if (dir.getUint32(at, true) !== 0x02014b50) throw new Error("The zip's table of contents is damaged.");
      const flags = dir.getUint16(at + 8, true);
      const method = dir.getUint16(at + 10, true);
      let packed = dir.getUint32(at + 20, true);
      let size = dir.getUint32(at + 24, true);
      const nameLen = dir.getUint16(at + 28, true);
      const extraLen = dir.getUint16(at + 30, true);
      const commentLen = dir.getUint16(at + 32, true);
      let local = dir.getUint32(at + 42, true);
      for (let x = at + 46 + nameLen, stop = x + extraLen; x + 4 <= stop; x += 4 + dir.getUint16(x + 2, true)) {
        if (dir.getUint16(x, true) !== 1) continue;  // 1: the zip64 numbers, only those that didn't fit, in this order
        let v = x + 4;
        const next = () => { v += 8; return Number(dir.getBigUint64(v - 8, true)); };
        if (size === MAX32) size = next();
        if (packed === MAX32) packed = next();
        if (local === MAX32) local = next();
      }
      const nameBytes = new Uint8Array(dir.buffer, dir.byteOffset + at + 46, nameLen);
      const name = (flags & 0x800) ? decoder.decode(nameBytes) : decodeCp437(nameBytes);
      found.set(name, { name, method, packed, size, local });
      at += 46 + nameLen + extraLen + commentLen;
    }
    return found;
  }

  function decodeCp437(bytes) {  // names without the UTF-8 flag: plain ASCII in practice
    return Array.from(bytes, b => String.fromCharCode(b)).join("");
  }

  async function read(blob, entry, type = "") {
    const head = new DataView(await blob.slice(entry.local, entry.local + 30).arrayBuffer());
    if (head.getUint32(0, true) !== 0x04034b50) throw new Error(`Damaged file in the zip: ${entry.name}`);
    const start = entry.local + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const data = blob.slice(start, start + entry.packed);
    if (entry.method === 0) return new Blob([data], { type });
    if (entry.method !== 8) throw new Error(`Unknown packing in the zip: ${entry.name}`);
    const stream = data.stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Blob([await new Response(stream).arrayBuffer()], { type });
  }

  return { entries, read };
})();

// Makes a .zip (the changes file sent to the PC): every file stored as it is, no packing, which keeps it
// simple and quick; pictures and audio are already small.
const Zip = (() => {
  const table = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (bytes) => {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  async function make(files) {  // files: [{name, blob}]
    const parts = [], central = [];
    const encoder = new TextEncoder();
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    let offset = 0;
    for (const { name, blob } of files) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const nameBytes = encoder.encode(name);
      const crc = crc32(bytes);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x800, true);
      local.setUint16(8, 0, true); local.setUint16(10, time, true); local.setUint16(12, date, true);
      local.setUint32(14, crc, true); local.setUint32(18, bytes.length, true); local.setUint32(22, bytes.length, true);
      local.setUint16(26, nameBytes.length, true); local.setUint16(28, 0, true);
      parts.push(local.buffer, nameBytes, bytes);
      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); entry.setUint16(6, 20, true);
      entry.setUint16(8, 0x800, true); entry.setUint16(10, 0, true); entry.setUint16(12, time, true);
      entry.setUint16(14, date, true); entry.setUint32(16, crc, true); entry.setUint32(20, bytes.length, true);
      entry.setUint32(24, bytes.length, true); entry.setUint16(28, nameBytes.length, true);
      entry.setUint32(42, offset, true);
      central.push(entry.buffer, nameBytes);
      offset += 30 + nameBytes.length + bytes.length;
    }
    const dirSize = central.reduce((n, p) => n + p.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, dirSize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
  }

  return { make };
})();
