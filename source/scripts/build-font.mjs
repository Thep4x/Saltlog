// Extract all characters used by --serif selectors and build/verify src/fonts/serif-subset.woff2.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";

const root = fileURLToPath(new URL("../", import.meta.url));
const htmlPath = path.join(root, "src/index.html");
const fontDir = path.join(root, "src/fonts");
const fontPath = path.join(fontDir, "serif-subset.woff2");
const licensePath = path.join(fontDir, "OFL.txt");

// Characters dynamically rendered in --serif (dates, scores, periods, multilingual headings).
const DYNAMIC_SERIF_CHARS =
  "0123456789年月日周一二三四五六火水木金土（）.–-−·,& " +
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz" +
  "设置状态记录录入走势分析" +
  "状態記録推移分析週次設定";

// WOFF2 spec section 5.1 known table tags (indices 0..62).
const WOFF2_KNOWN_TAGS = [
  "cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post",
  "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT",
  "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea",
  "vmtx", "BASE", "GDEF", "GPOS", "GSUB", "EBSC", "JSTF", "MATH",
  "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar",
  "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar",
  "gvar", "hsty", "just", "lcar", "mort", "morx", "opbd", "prop",
  "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill"
];

export async function collectRequiredSerifChars() {
  const html = await readFile(htmlPath, "utf8");
  const chars = new Set([...DYNAMIC_SERIF_CHARS]);
  for (const match of html.matchAll(/<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/gi)) {
    const plain = match[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    for (const ch of plain) chars.add(ch);
  }
  return [...chars].sort((a, b) => a.codePointAt(0) - b.codePointAt(0));
}

function readUIntBase128(buf, state) {
  let accum = 0;
  for (let i = 0; i < 5; i++) {
    const byte = buf[state.pos++];
    if (i === 0 && byte === 0x80) throw new Error("WOFF2 UIntBase128 前导零无效");
    accum = (accum << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) return accum >>> 0;
  }
  throw new Error("WOFF2 UIntBase128 超出长度限制");
}

export function extractWoff2Codepoints(woff2Buf) {
  if (woff2Buf.length < 48 || woff2Buf.toString("ascii", 0, 4) !== "wOF2") {
    throw new Error("不是有效的 WOFF2 字体文件");
  }
  const numTables = woff2Buf.readUInt16BE(12);
  const totalCompressedSize = woff2Buf.readUInt32BE(20);
  const state = { pos: 48 };
  const tables = [];
  let streamOffset = 0;

  for (let i = 0; i < numTables; i++) {
    const flags = woff2Buf[state.pos++];
    const tagIndex = flags & 0x3f;
    const transformVersion = (flags >> 6) & 0x03;
    let tag;
    if (tagIndex === 63) {
      tag = woff2Buf.toString("ascii", state.pos, state.pos + 4);
      state.pos += 4;
    } else {
      tag = WOFF2_KNOWN_TAGS[tagIndex];
    }
    const origLength = readUIntBase128(woff2Buf, state);
    const hasTransformLen =
      ((tag === "glyf" || tag === "loca") && transformVersion === 0) ||
      (tag === "hmtx" && transformVersion === 1);
    const streamLen = hasTransformLen ? readUIntBase128(woff2Buf, state) : origLength;
    tables.push({ tag, offset: streamOffset, length: streamLen, transformVersion });
    streamOffset += streamLen;
  }

  const compressed = woff2Buf.subarray(state.pos, state.pos + totalCompressedSize);
  const raw = brotliDecompressSync(compressed);
  const cmapEntry = tables.find(t => t.tag === "cmap");
  if (!cmapEntry) throw new Error("WOFF2 缺少 cmap 表");

  const cmap = raw.subarray(cmapEntry.offset, cmapEntry.offset + cmapEntry.length);
  const numSubtables = cmap.readUInt16BE(2);
  const codepoints = new Set();

  for (let i = 0; i < numSubtables; i++) {
    const subOffset = cmap.readUInt32BE(4 + i * 8 + 4);
    const format = cmap.readUInt16BE(subOffset);
    if (format === 4) {
      const segCount = cmap.readUInt16BE(subOffset + 6) / 2;
      const endCodesOffset = subOffset + 14;
      const startCodesOffset = endCodesOffset + segCount * 2 + 2;
      for (let s = 0; s < segCount; s++) {
        const endCode = cmap.readUInt16BE(endCodesOffset + s * 2);
        const startCode = cmap.readUInt16BE(startCodesOffset + s * 2);
        if (startCode === 0xffff && endCode === 0xffff) continue;
        for (let cp = startCode; cp <= endCode; cp++) codepoints.add(cp);
      }
    } else if (format === 12) {
      const numGroups = cmap.readUInt32BE(subOffset + 12);
      for (let g = 0; g < numGroups; g++) {
        const startCode = cmap.readUInt32BE(subOffset + 16 + g * 12);
        const endCode = cmap.readUInt32BE(subOffset + 16 + g * 12 + 4);
        for (let cp = startCode; cp <= endCode; cp++) codepoints.add(cp);
      }
    }
  }
  return codepoints;
}

export async function verifyFontSubset() {
  const required = await collectRequiredSerifChars();
  await readFile(licensePath);
  return checkGlyphCoverage(await readFile(fontPath), required);
}

function checkGlyphCoverage(buf, required) {
  const covered = extractWoff2Codepoints(buf);
  const missing = required.filter(ch => !covered.has(ch.codePointAt(0)));
  if (missing.length) {
    throw new Error(`宋体子集缺少字形：${missing.join("")}，请运行 npm run build:font`);
  }
  return { count: required.length, bytes: buf.length };
}

async function fetchSubsetFromGoogleFonts(text) {
  const cssUrl = `https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400&text=${encodeURIComponent(text)}`;
  const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36";
  const cssResp = await fetch(cssUrl, { headers: { "User-Agent": ua } });
  if (!cssResp.ok) throw new Error(`获取字体样式失败：HTTP ${cssResp.status}`);
  const css = await cssResp.text();
  const matches = [...css.matchAll(/url\((https:\/\/[^)]+)\)\s+format\('woff2'\)/g)];
  if (matches.length !== 1) {
    throw new Error(`期望返回单个 woff2 子集，实际匹配 ${matches.length} 个`);
  }
  const fontResp = await fetch(matches[0][1], { headers: { "User-Agent": ua } });
  if (!fontResp.ok) throw new Error(`下载字体子集失败：HTTP ${fontResp.status}`);
  return Buffer.from(await fontResp.arrayBuffer());
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--check")) {
    const info = await verifyFontSubset();
    console.log(`宋体子集校验通过：覆盖 ${info.count} 个字符，体积 ${(info.bytes / 1024).toFixed(1)} KB`);
  } else {
    // The complete upstream OFL is tracked separately from the generated font.
    await readFile(licensePath);
    const chars = await collectRequiredSerifChars();
    const buf = await fetchSubsetFromGoogleFonts(chars.join(""));
    const info = checkGlyphCoverage(buf, chars);
    await writeFile(fontPath, buf);
    console.log(`已生成 ${path.relative(root, fontPath)}（${info.count} 字符，${(info.bytes / 1024).toFixed(1)} KB）`);
  }
}
