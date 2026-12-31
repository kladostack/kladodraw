/** A file that is read only when it is needed. */
export interface SourceFile {
  path: string;
  size: number;
  read: () => Promise<Uint8Array>;
}

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const END_LENGTH = 22;
const MAX_COMMENT = 0xffff;
const ENCRYPTED = 1;

const unreadable = () => new Error("This ZIP file cannot be read. Unpack it and choose the folder instead.");

const viewOf = async (file: Blob, start: number, end: number) => {
  if (start < 0 || end > file.size) {
    throw unreadable();
  }
  return new DataView(await file.slice(start, end).arrayBuffer());
};

/** Stops at the announced size, so a small file cannot unpack without end. */
const inflate = async (data: Blob, size: number) => {
  const reader = data.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const result = new Uint8Array(size);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (length + value.length > size) {
      await reader.cancel();
      throw unreadable();
    }
    result.set(value, length);
    length += value.length;
  }
  if (length !== size) {
    throw unreadable();
  }
  return result;
};

/** Lists the files in a ZIP file. The browser unpacks them, so no library is needed. */
export const listZip = async (file: Blob): Promise<SourceFile[]> => {
  const tailStart = Math.max(0, file.size - END_LENGTH - MAX_COMMENT);
  const tail = await viewOf(file, tailStart, file.size);
  let end = tail.byteLength - END_LENGTH;
  while (end >= 0 && tail.getUint32(end, true) !== END) {
    end--;
  }
  if (end < 0) {
    throw unreadable();
  }
  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  const directory = await viewOf(file, start, start + size);

  const files: SourceFile[] = [];
  let at = 0;
  for (let index = 0; index < count; index++) {
    if (at + 46 > directory.byteLength || directory.getUint32(at, true) !== ENTRY) {
      throw unreadable();
    }
    const flags = directory.getUint16(at + 8, true);
    const method = directory.getUint16(at + 10, true);
    const packed = directory.getUint32(at + 20, true);
    const unpacked = directory.getUint32(at + 24, true);
    const nameLength = directory.getUint16(at + 28, true);
    const offset = directory.getUint32(at + 42, true);
    const next = at + 46 + nameLength + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true);
    if (next > directory.byteLength) {
      throw unreadable();
    }
    const path = new TextDecoder().decode(new Uint8Array(directory.buffer, at + 46, nameLength));
    at = next;
    files.push({
      path,
      size: unpacked,
      read: async () => {
        if (flags & ENCRYPTED || (method !== 0 && method !== 8)) {
          throw unreadable();
        }
        const header = await viewOf(file, offset, offset + 30);
        const data = offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
        const content = file.slice(data, data + packed);
        return method === 0 ? new Uint8Array(await content.arrayBuffer()) : inflate(content, unpacked);
      },
    });
  }
  return files;
};
