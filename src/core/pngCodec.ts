/**
 * Pure-TypeScript RGBA PNG encoder/decoder working identically in both Browser and Node.js
 * without external native dependencies. Used for Minecraft 64x64 / 4D Atlas PNG baking
 * and extracting/previewing skin textures.
 */

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(bytes: Uint8Array, initial = 0): number {
  let c = initial ^ 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i++) {
    s1 = (s1 + bytes[i]) % MOD;
    s2 = (s2 + s1) % MOD;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function writeU32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function readU32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

/**
 * Wraps raw scanlines inside a valid zlib stream using DEFLATE stored blocks.
 * Guaranteed 100% deterministic and universally readable by Minecraft Bedrock, browsers, and JVM PngCodec.
 */
function zlibStoredDeflate(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const numBlocks = Math.max(1, Math.ceil(raw.length / maxBlock));
  const totalLen = 2 + raw.length + numBlocks * 5 + 4;
  const out = new Uint8Array(totalLen);

  // Zlib header: CM=8, CINFO=7 (32K window), FCHECK bits aligned -> 0x78 0x01
  out[0] = 0x78;
  out[1] = 0x01;

  let inPos = 0;
  let outPos = 2;
  for (let b = 0; b < numBlocks; b++) {
    const remaining = raw.length - inPos;
    const blockLen = Math.min(maxBlock, remaining);
    const isFinal = b === numBlocks - 1 ? 1 : 0;
    const nlen = (~blockLen) & 0xffff;

    out[outPos++] = isFinal;
    out[outPos++] = blockLen & 0xff;
    out[outPos++] = (blockLen >>> 8) & 0xff;
    out[outPos++] = nlen & 0xff;
    out[outPos++] = (nlen >>> 8) & 0xff;

    if (blockLen > 0) {
      out.set(raw.subarray(inPos, inPos + blockLen), outPos);
      inPos += blockLen;
      outPos += blockLen;
    }
  }

  writeU32BE(out, outPos, adler32(raw));
  return out;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeU32BE(chunk, 0, data.length);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  writeU32BE(chunk, 8 + data.length, crc);
  return chunk;
}

export function encodePngRgba(width: number, height: number, rgba: Uint8Array): Uint8Array {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    throw new Error(`Invalid RGBA buffer for ${width}x${height} PNG`);
  }

  const stride = width * 4;
  const raw = new Uint8Array(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const rowOut = y * (1 + stride);
    raw[rowOut] = 0; // Filter None
    const rowIn = y * stride;
    raw.set(rgba.subarray(rowIn, rowIn + stride), rowOut + 1);
  }

  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const ihdrChunk = makePngChunk('IHDR', ihdr);
  const idatChunk = makePngChunk('IDAT', zlibStoredDeflate(raw));
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(
    PNG_SIG.length + ihdrChunk.length + idatChunk.length + iendChunk.length,
  );
  let ptr = 0;
  out.set(PNG_SIG, ptr);
  ptr += PNG_SIG.length;
  out.set(ihdrChunk, ptr);
  ptr += ihdrChunk.length;
  out.set(idatChunk, ptr);
  ptr += idatChunk.length;
  out.set(iendChunk, ptr);
  return out;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

export function base64ToUint8(b64: string): Uint8Array {
  const clean = b64.includes(',') ? b64.split(',')[1] : b64;
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function pngBytesToDataUrl(bytes: Uint8Array): string {
  return `data:image/png;base64,${uint8ToBase64(bytes)}`;
}

export function hexToRgba(hex: string): [number, number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [r, g, b, 255];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16) || 0;
    const g = parseInt(clean.slice(2, 4), 16) || 0;
    const b = parseInt(clean.slice(4, 6), 16) || 0;
    const a = clean.length >= 8 ? parseInt(clean.slice(6, 8), 16) : 255;
    return [r, g, b, Number.isFinite(a) ? a : 255];
  }
  return [157, 108, 255, 255];
}

export function sampleRgbaNearest(
  rgba: Uint8Array,
  width: number,
  height: number,
  u: number,
  v: number,
): [number, number, number, number] {
  const uu = ((u % 1) + 1) % 1;
  const vv = ((v % 1) + 1) % 1;
  const px = Math.min(width - 1, Math.max(0, Math.floor(uu * width)));
  const py = Math.min(height - 1, Math.max(0, Math.floor(vv * height)));
  const idx = (py * width + px) * 4;
  return [rgba[idx], rgba[idx + 1], rgba[idx + 2], rgba[idx + 3]];
}

/**
 * Decodes PNG dimensions quickly from binary header without decompressing pixels.
 */
export function readPngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  for (let i = 0; i < PNG_SIG.length; i++) {
    if (bytes[i] !== PNG_SIG[i]) return null;
  }
  const width = readU32BE(bytes, 16);
  const height = readU32BE(bytes, 20);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

/**
 * Decodes image bytes/Blob in Browser via Canvas, or parses uncompressed/deflate PNG in Node.js.
 */
export async function decodeImageBytesToRgba(
  bytes: Uint8Array,
  mimeType = 'image/png',
): Promise<{ width: number; height: number; rgba: Uint8Array; hasTransparency: boolean } | null> {
  // Browser path (handles PNG, JPG, WebP reliably using native Chromium codecs)
  if (typeof document !== 'undefined' && typeof createImageBitmap === 'function') {
    try {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: mimeType });
      const bmp = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bmp, 0, 0);
        const imgData = ctx.getImageData(0, 0, bmp.width, bmp.height);
        bmp.close();
        const rgba = new Uint8Array(imgData.data);
        let hasAlpha = false;
        for (let i = 3; i < rgba.length; i += 4) {
          if (rgba[i] < 255) {
            hasAlpha = true;
            break;
          }
        }
        return { width: canvas.width, height: canvas.height, rgba, hasTransparency: hasAlpha };
      }
      bmp.close();
    } catch {
      // Fallback below
    }
  }

  // Node.js / pure PNG fallback (for tests & SSR)
  const dims = readPngDimensions(bytes);
  if (!dims) return null;
  try {
    let pos = 8;
    let colorType = 6;
    const idatParts: Uint8Array[] = [];
    while (pos + 12 <= bytes.length) {
      const len = readU32BE(bytes, pos);
      pos += 4;
      const type = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
      pos += 4;
      const data = bytes.subarray(pos, pos + len);
      pos += len + 4;
      if (type === 'IHDR') colorType = data[9];
      else if (type === 'IDAT') idatParts.push(data);
      else if (type === 'IEND') break;
    }
    const totalIdat = idatParts.reduce((s, p) => s + p.length, 0);
    const merged = new Uint8Array(totalIdat);
    let offset = 0;
    for (const part of idatParts) {
      merged.set(part, offset);
      offset += part.length;
    }

    let inflated: Uint8Array | null = null;
    if (typeof process !== 'undefined' && process.versions?.node) {
      const { inflateSync } = await import('node:zlib');
      inflated = new Uint8Array(inflateSync(merged));
    }
    if (!inflated) return null;

    const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 4;
    const stride = dims.width * bpp;
    const rgba = new Uint8Array(dims.width * dims.height * 4);
    let hasTransparency = false;
    for (let y = 0; y < dims.height; y++) {
      const rowIn = y * (stride + 1) + 1;
      for (let x = 0; x < dims.width; x++) {
        const outIdx = (y * dims.width + x) * 4;
        const inIdx = rowIn + x * bpp;
        rgba[outIdx] = inflated[inIdx];
        rgba[outIdx + 1] = inflated[inIdx + 1];
        rgba[outIdx + 2] = inflated[inIdx + 2];
        const a = bpp === 4 ? inflated[inIdx + 3] : 255;
        rgba[outIdx + 3] = a;
        if (a < 255) hasTransparency = true;
      }
    }
    return { width: dims.width, height: dims.height, rgba, hasTransparency };
  } catch {
    return null;
  }
}
