// ARU-192 AC 9: a ZIP written as a stream. Entries are stored (method 0, not recompressed: JPEGs and PDFs are
// compressed already), with UTF-8 names. The next file is asked for only after the previous one was handed to the
// reader. A whole file is in memory while it is written (its CRC and size go before its bytes), so what limits memory
// is how often a file's bytes are held: once (ARU-212; the caller's download must not copy them). No imports, so Jest
// can test it. Limits: at most 65535 entries and 4 GB (a part holds at most 50 files: 50 MB of PDFs, ARU-212, and
// photos of up to 10 MB each).

export type ZipStreamFile = { name: string; data: Uint8Array };

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (ZIP / PNG polynomial) of the bytes. */
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** MS-DOS time and date of an instant (UTC), as ZIP headers store them. */
function dosDateTime(d: Date) {
  const time = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2);
  const date = ((Math.max(1980, d.getUTCFullYear()) - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
  return { time, date };
}

type Entry = { name: Uint8Array; crc: number; size: number; offset: number };

function localHeader(e: Entry, when: { time: number; date: number }) {
  const b = new Uint8Array(30 + e.name.length);
  const v = new DataView(b.buffer);
  v.setUint32(0, 0x04034b50, true);
  v.setUint16(4, 20, true); // version needed
  v.setUint16(6, 0x0800, true); // UTF-8 names
  v.setUint16(8, 0, true); // stored
  v.setUint16(10, when.time, true);
  v.setUint16(12, when.date, true);
  v.setUint32(14, e.crc, true);
  v.setUint32(18, e.size, true);
  v.setUint32(22, e.size, true);
  v.setUint16(26, e.name.length, true);
  v.setUint16(28, 0, true);
  b.set(e.name, 30);
  return b;
}

function centralDirectory(entries: Entry[], offset: number, when: { time: number; date: number }) {
  const size = entries.reduce((n, e) => n + 46 + e.name.length, 0);
  const b = new Uint8Array(size + 22);
  const v = new DataView(b.buffer);
  let p = 0;
  for (const e of entries) {
    v.setUint32(p, 0x02014b50, true);
    v.setUint16(p + 4, 20, true); // made by
    v.setUint16(p + 6, 20, true); // version needed
    v.setUint16(p + 8, 0x0800, true);
    v.setUint16(p + 10, 0, true);
    v.setUint16(p + 12, when.time, true);
    v.setUint16(p + 14, when.date, true);
    v.setUint32(p + 16, e.crc, true);
    v.setUint32(p + 20, e.size, true);
    v.setUint32(p + 24, e.size, true);
    v.setUint16(p + 28, e.name.length, true);
    // extra, comment, disk, internal attributes: 0
    v.setUint32(p + 38, 0, true); // external attributes
    v.setUint32(p + 42, e.offset, true);
    b.set(e.name, p + 46);
    p += 46 + e.name.length;
  }
  v.setUint32(p, 0x06054b50, true);
  v.setUint16(p + 8, entries.length, true);
  v.setUint16(p + 10, entries.length, true);
  v.setUint32(p + 12, size, true);
  v.setUint32(p + 16, offset, true);
  return b;
}

/**
 * A ZIP of `files` as a stream. The iterator's next file is read only when the reader wants more, after the previous
 * file's bytes were handed over. An error from the iterator errors the stream (the download is cut off).
 */
export function zipStream(files: AsyncIterable<ZipStreamFile> | Iterable<ZipStreamFile>, now = new Date()): ReadableStream<Uint8Array> {
  const it =
    Symbol.asyncIterator in files
      ? (files as AsyncIterable<ZipStreamFile>)[Symbol.asyncIterator]()
      : (files as Iterable<ZipStreamFile>)[Symbol.iterator]();
  const when = dosDateTime(now);
  const encoder = new TextEncoder();
  const entries: Entry[] = [];
  let offset = 0;
  let done = false;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        if (done) return;
        const next = await it.next();
        if (next.done) {
          done = true;
          controller.enqueue(centralDirectory(entries, offset, when));
          controller.close();
          return;
        }
        const { name, data } = next.value;
        const entry: Entry = { name: encoder.encode(name), crc: crc32(data), size: data.byteLength, offset };
        entries.push(entry);
        const header = localHeader(entry, when);
        offset += header.byteLength + data.byteLength;
        controller.enqueue(header);
        controller.enqueue(data);
      },
      async cancel() {
        done = true;
        await (it as AsyncIterator<ZipStreamFile>).return?.();
      },
    },
    { highWaterMark: 0 },
  );
}
