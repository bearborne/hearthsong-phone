// Reads files out of a .zip (Hearthsong's backup) in the browser, with no library: the zip's own
// table of contents, and the browser's built-in "deflate-raw" decompression for packed files.
"use strict";

const Unzip = (() => {
  async function entries(blob) {
    // The table of contents ends with a record that starts "PK\5\6", in the last 64 KB.
    const tailSize = Math.min(blob.size, 65557);
    const tail = new DataView(await blob.slice(blob.size - tailSize).arrayBuffer());
    let end = -1;
    for (let i = tailSize - 22; i >= 0; i--) {
      if (tail.getUint32(i, true) === 0x06054b50) { end = i; break; }
    }
    if (end < 0) throw new Error("This isn't a zip file.");
    const count = tail.getUint16(end + 10, true);
    const dirSize = tail.getUint32(end + 12, true);
    const dirStart = tail.getUint32(end + 16, true);
    const dir = new DataView(await blob.slice(dirStart, dirStart + dirSize).arrayBuffer());
    const decoder = new TextDecoder();
    const found = new Map();
    let at = 0;
    for (let n = 0; n < count; n++) {
      if (dir.getUint32(at, true) !== 0x02014b50) throw new Error("The zip's table of contents is damaged.");
      const flags = dir.getUint16(at + 8, true);
      const method = dir.getUint16(at + 10, true);
      const packed = dir.getUint32(at + 20, true);
      const size = dir.getUint32(at + 24, true);
      const nameLen = dir.getUint16(at + 28, true);
      const extraLen = dir.getUint16(at + 30, true);
      const commentLen = dir.getUint16(at + 32, true);
      const local = dir.getUint32(at + 42, true);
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
