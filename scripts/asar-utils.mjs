import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const ASAR_INTEGRITY_BLOCK_SIZE = 4 * 1024 * 1024;
const COPY_BUFFER_SIZE = 4 * 1024 * 1024;

function readExact(fd, buffer, offset, length, position) {
  let totalRead = 0;
  let currentPos = position;
  while (totalRead < length) {
    const bytesRead = fs.readSync(fd, buffer, offset + totalRead, length - totalRead, currentPos);
    if (bytesRead === 0) {
      throw new Error(`Unexpected EOF while reading ASAR at position ${currentPos}`);
    }
    totalRead += bytesRead;
    if (currentPos !== null) {
      currentPos += bytesRead;
    }
  }
}

function writeAll(fd, buffer, offset = 0, length = buffer.length) {
  let totalWritten = 0;
  while (totalWritten < length) {
    const bytesWritten = fs.writeSync(fd, buffer, offset + totalWritten, length - totalWritten);
    if (bytesWritten === 0) {
      throw new Error("Short write (0 bytes) while writing ASAR");
    }
    totalWritten += bytesWritten;
  }
}

function copyRange(inFd, outFd, startOffset, endOffset, copyBuffer) {
  let position = startOffset;
  let remaining = endOffset - startOffset;
  while (remaining > 0) {
    const chunkSize = Math.min(remaining, copyBuffer.length);
    readExact(inFd, copyBuffer, 0, chunkSize, position);
    writeAll(outFd, copyBuffer, 0, chunkSize);
    position += chunkSize;
    remaining -= chunkSize;
  }
}

export function normalizeAsarPath(relPath) {
  return String(relPath)
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+|\/+$/g, "");
}

export function computeAsarIntegrity(buffer, blockSize = ASAR_INTEGRITY_BLOCK_SIZE) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const hash = crypto.createHash("sha256").update(buf).digest("hex");
  const blocks = [];
  if (buf.length === 0) {
    blocks.push(hash);
  } else {
    for (let off = 0; off < buf.length; off += blockSize) {
      const end = Math.min(off + blockSize, buf.length);
      blocks.push(crypto.createHash("sha256").update(buf.subarray(off, end)).digest("hex"));
    }
  }
  return {
    algorithm: "SHA256",
    hash,
    blockSize,
    blocks,
  };
}

export function readAsarHeader(asarPath) {
  const fd = fs.openSync(asarPath, "r");
  try {
    const fileSize = fs.fstatSync(fd).size;
    if (fileSize < 16) {
      throw new Error(`Invalid ASAR archive (too small: ${fileSize} bytes): ${asarPath}`);
    }

    const prefix = Buffer.alloc(16);
    readExact(fd, prefix, 0, 16, 0);

    const outerSize = prefix.readUInt32LE(0);
    const headerSize = prefix.readUInt32LE(4);
    const innerPayloadSize = prefix.readUInt32LE(8);
    const strLen = prefix.readUInt32LE(12);

    if (
      outerSize !== 4 ||
      headerSize < 8 ||
      innerPayloadSize > headerSize - 4 ||
      strLen > innerPayloadSize - 4 ||
      8 + headerSize > fileSize ||
      16 + strLen > fileSize
    ) {
      throw new Error(
        `Invalid ASAR header sizes in ${asarPath} (outer=${outerSize}, header=${headerSize}, inner=${innerPayloadSize}, strLen=${strLen}, fileSize=${fileSize})`,
      );
    }

    const jsonBuf = Buffer.alloc(strLen);
    readExact(fd, jsonBuf, 0, strLen, 16);
    const header = JSON.parse(jsonBuf.toString("utf8"));

    return {
      header,
      headerSize,
      dataOffset: 8 + headerSize,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function encodeAsarHeader(header) {
  const jsonBuf = Buffer.from(JSON.stringify(header), "utf8");
  const strLen = jsonBuf.length;
  const paddedStrLen = (strLen + 3) & ~3;
  const innerPayloadSize = 4 + paddedStrLen;
  const headerSize = 4 + innerPayloadSize;

  const out = Buffer.alloc(8 + headerSize);
  out.writeUInt32LE(4, 0);
  out.writeUInt32LE(headerSize, 4);
  out.writeUInt32LE(innerPayloadSize, 8);
  out.writeUInt32LE(strLen, 12);
  jsonBuf.copy(out, 16);
  return out;
}

export function findAsarEntry(header, relPath) {
  const normalized = normalizeAsarPath(relPath);
  if (!normalized) return header ?? null;

  let current = header;
  for (const segment of normalized.split("/")) {
    if (!current || !current.files || !Object.hasOwn(current.files, segment)) {
      return null;
    }
    current = current.files[segment];
  }
  return current ?? null;
}

export function listAsarEntries(header) {
  const packed = [];
  const unpacked = [];
  const links = [];

  function walk(node, currentPath) {
    if (!node || typeof node !== "object") return;

    if (node.files) {
      if (currentPath && node.unpacked === true) {
        unpacked.push({ path: currentPath, isDirectory: true, entry: node });
      }
      for (const [name, child] of Object.entries(node.files)) {
        const childPath = currentPath ? `${currentPath}/${name}` : name;
        walk(child, childPath);
      }
      return;
    }

    if (typeof node.link === "string") {
      links.push({ path: currentPath, entry: node });
    } else if (node.unpacked === true) {
      unpacked.push({ path: currentPath, isDirectory: false, entry: node });
    } else {
      packed.push({ path: currentPath, entry: node });
    }
  }

  walk(header, "");
  return { packed, unpacked, links };
}

export function readAsarFile(asarPath, relPath, parsed = null) {
  const info = parsed ?? readAsarHeader(asarPath);
  const entry = findAsarEntry(info.header, relPath);
  if (!entry || entry.files || entry.unpacked === true || typeof entry.link === "string") {
    return null;
  }

  const size = Number(entry.size ?? 0);
  if (size === 0) {
    return Buffer.alloc(0);
  }

  const offset = Number(entry.offset ?? 0);
  const buf = Buffer.alloc(size);
  const fd = fs.openSync(asarPath, "r");
  try {
    readExact(fd, buf, 0, size, info.dataOffset + offset);
  } finally {
    fs.closeSync(fd);
  }
  return buf;
}

export function rewriteAsar(inputPath, outputPath, replacements) {
  const normalizedReplacements = new Map();
  if (replacements) {
    for (const [rawPath, content] of replacements.entries()) {
      const norm = normalizeAsarPath(rawPath);
      const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
      normalizedReplacements.set(norm, buf);
    }
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  if (normalizedReplacements.size === 0) {
    if (path.resolve(inputPath) !== path.resolve(outputPath)) {
      fs.copyFileSync(inputPath, outputPath);
    }
    return;
  }

  const { header, dataOffset: origDataOffset } = readAsarHeader(inputPath);
  const newHeader = structuredClone(header);
  const { packed } = listAsarEntries(newHeader);

  const packedByPath = new Map();
  const packedItems = [];
  for (const item of packed) {
    const record = {
      path: item.path,
      node: item.entry,
      origOffset: Number(item.entry.offset),
      origSize: Number(item.entry.size),
      replacement: null,
    };
    packedByPath.set(item.path, record);
    packedItems.push(record);
  }

  for (const reqPath of normalizedReplacements.keys()) {
    if (!packedByPath.has(reqPath)) {
      throw new Error(`Cannot replace ASAR entry "${reqPath}": not a packed file in ${inputPath}`);
    }
  }

  packedItems.sort((a, b) => a.origOffset - b.origOffset);

  let nextOffset = 0;
  for (const item of packedItems) {
    item.node.offset = String(nextOffset);
    const replacement = normalizedReplacements.get(item.path);
    if (replacement !== undefined) {
      item.node.size = replacement.length;
      if (item.node.integrity) {
        const blockSize = item.node.integrity.blockSize ?? ASAR_INTEGRITY_BLOCK_SIZE;
        item.node.integrity = computeAsarIntegrity(replacement, blockSize);
      }
      item.replacement = replacement;
    }
    nextOffset += item.node.size;
  }

  const encodedHeader = encodeAsarHeader(newHeader);
  const samePath = path.resolve(inputPath) === path.resolve(outputPath);
  const targetWritePath = samePath
    ? `${outputPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
    : outputPath;

  const inFd = fs.openSync(inputPath, "r");
  let outFd = -1;
  try {
    outFd = fs.openSync(targetWritePath, "w");
    writeAll(outFd, encodedHeader);

    const copyBuffer = Buffer.allocUnsafe(COPY_BUFFER_SIZE);
    let pendingSrcStart = null;
    let pendingSrcEnd = null;

    const flushPendingCopy = () => {
      if (pendingSrcStart !== null && pendingSrcEnd > pendingSrcStart) {
        copyRange(inFd, outFd, pendingSrcStart, pendingSrcEnd, copyBuffer);
      }
      pendingSrcStart = null;
      pendingSrcEnd = null;
    };

    for (const item of packedItems) {
      if (item.replacement !== null) {
        flushPendingCopy();
        if (item.replacement.length > 0) {
          writeAll(outFd, item.replacement);
        }
        continue;
      }

      if (item.origSize === 0) {
        continue;
      }

      const srcStart = origDataOffset + item.origOffset;
      const srcEnd = srcStart + item.origSize;
      if (pendingSrcStart === null) {
        pendingSrcStart = srcStart;
        pendingSrcEnd = srcEnd;
      } else if (srcStart === pendingSrcEnd) {
        pendingSrcEnd = srcEnd;
      } else {
        flushPendingCopy();
        pendingSrcStart = srcStart;
        pendingSrcEnd = srcEnd;
      }
    }

    flushPendingCopy();
  } catch (error) {
    if (outFd !== -1) {
      fs.closeSync(outFd);
      outFd = -1;
    }
    try {
      fs.unlinkSync(targetWritePath);
    } catch {
      // ignore cleanup error
    }
    throw error;
  } finally {
    fs.closeSync(inFd);
    if (outFd !== -1) {
      fs.closeSync(outFd);
    }
  }

  if (samePath) {
    fs.renameSync(targetWritePath, outputPath);
  }
}
