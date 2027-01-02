// Check the actual APK, since Tauri regenerates parts of the Gradle configuration.
import { readFile, readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { inflateRawSync } from "node:zlib";
import { versionCode } from "./version.mjs";
import { checkApkSigning } from "./android-signing.mjs";

const RELEASE_MAX_BYTES = 10_000_000;
const MAX_PACKAGING_OVERHEAD = 500_000;
const isRelease = process.argv.includes("--release");
const emulator = process.argv.includes("--emulator");
const abi = emulator ? "x86_64" : "arm64-v8a";
const flavor = emulator ? "x86_64" : "universal";
const root = fileURLToPath(new URL("../", import.meta.url));
const config = JSON.parse(await readFile(path.join(root, "src-tauri/tauri.conf.json"), "utf8"));

const pins = JSON.parse(await readFile(path.join(root, "src-tauri/release.json"), "utf8"));
let expectedId;
if (isRelease) {
  expectedId = config.identifier;
} else {
  const suffix = config.bundle?.android?.debugApplicationIdSuffix;
  if (!suffix) throw new Error("调试包必须配置独立的 application ID 后缀");
  expectedId = config.identifier + suffix;
}

const variant = isRelease ? "release" : "debug";
const output = path.join(root, `src-tauri/gen/android/app/build/outputs/apk/${flavor}/${variant}`);
const metadata = JSON.parse(await readFile(path.join(output, "output-metadata.json"), "utf8"));
if (metadata.applicationId !== expectedId || metadata.elements.length !== 1) {
  throw new Error(`APK 元数据不符合预期：应为单个 ${expectedId} ${isRelease ? "正式" : "调试"}包`);
}
const apk = path.join(output, metadata.elements[0].outputFile);
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk) throw new Error("请设置 ANDROID_HOME 以校验 APK");
const versions = (await readdir(path.join(sdk, "build-tools")))
  .filter(name => /^\d+\.\d+\.\d+$/.test(name))
  .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
if (!versions.length) throw new Error("缺少 Android SDK Build Tools");
const buildTools = path.join(sdk, "build-tools", versions[0]);

function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || `${command} failed`);
  return result.stdout;
}

function inspectApkZip(buf) {
  const minOffset = Math.max(0, buf.length - 22 - 65535);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50 && buf.readUInt16LE(i + 20) === buf.length - i - 22) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("无法解析 APK ZIP 目录结构");
  const entryCount = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const entries = [];
  let pos = cdOffset;
  for (let i = 0; i < entryCount; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error("APK ZIP 中央目录条目损坏");
    const method = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const headerOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    entries.push({ name, method, compressedSize, uncompressedSize, headerOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const badging = run(path.join(buildTools, process.platform === "win32" ? "aapt.exe" : "aapt"), ["dump", "badging", apk]);
if (!badging.includes(`package: name='${expectedId}' `) ||
    !badging.split(/\r?\n/).some(line => line.trim() === "native-code: '" + abi + "'")) {
  throw new Error(`APK 的真实包名或 ABI 不符合 ${abi} ${isRelease ? "正式" : "调试"}包要求`);
}
const packageLine = badging.split(/\r?\n/).find(line => line.startsWith("package:"));
if (!packageLine?.includes(` versionName='${config.version}'`)) {
  throw new Error(`APK 版本应为 ${config.version}`);
}
if (!packageLine.includes(" versionCode='" + versionCode(config.version) + "'")) {
  throw new Error("APK versionCode 与发布版本不匹配");
}
if (isRelease && /^application-debuggable\s*$/m.test(badging)) {
  throw new Error("正式包启用了应用调试");
}

const java = process.env.JAVA_HOME
  ? path.join(process.env.JAVA_HOME, "bin", process.platform === "win32" ? "java.exe" : "java") : "java";
const certOutput = run(java, ["-jar", path.join(buildTools, "lib/apksigner.jar"), "verify", "--print-certs-pem", apk]);
const fingerprints = checkApkSigning(certOutput, {
  release: isRelease,
  expectedFingerprint: isRelease ? (process.env.SALTLOG_RELEASE_CERT_SHA256 ?? process.env.STATELOG_RELEASE_CERT_SHA256) : undefined
});

if (isRelease && (fingerprints.length !== 1 || fingerprints[0] !== pins.androidCertificate)) {
  throw new Error("APK 不符合首发时登记的正式签名");
}
if (isRelease && !badging.includes("android.permission.REQUEST_INSTALL_PACKAGES")) {
  throw new Error("正式包缺少应用内更新所需的 REQUEST_INSTALL_PACKAGES 权限");
}

const apkBuf = await readFile(apk);
const entries = inspectApkZip(apkBuf);
if (isRelease) {
  const libraries = entries.filter(item => item.name.endsWith(".so"));
  if (libraries.length !== 1 || libraries[0].name !== "lib/arm64-v8a/libsaltlog_lib.so") {
    throw new Error("正式包只能包含当前的 ARM64 原生库，请检查改名前的残留库");
  }
  // The Keystore, browser, and in-app updater hooks are called through reflection or JNI after R8.
  const required = new Set([
    "Lapp/tauri/opener/OpenerPlugin;",
    "Lcom/statelog/desktop/DeviceProtection;",
    "Lcom/statelog/desktop/AppUpdater;"
  ]);
  const localPaths = [homedir(), homedir().replaceAll("\\", "/"), ".saltlog-release"]
    .flatMap(value => [Buffer.from(value), Buffer.from(value, "utf16le")]);
  for (const item of entries) {
    if (/(?:^|\/)(?:keystore\.properties|passwords\.json|data\.json|\.env|[^/]+\.(?:key|jks|p12|keystore))$/i.test(item.name)) {
      throw new Error("正式 APK 包含非分发文件");
    }
    const at = item.headerOffset;
    const start = at + 30 + apkBuf.readUInt16LE(at + 26) + apkBuf.readUInt16LE(at + 28);
    const bytes = apkBuf.subarray(start, start + item.compressedSize);
    const content = item.method === 0 ? bytes : inflateRawSync(bytes);
    if (localPaths.some(value => content.includes(value))) throw new Error("正式 APK 包含本地路径或私有仓库地址");
    if (/^classes\d*\.dex$/.test(item.name)) {
      for (const name of required) if (content.includes(name)) required.delete(name);
    }
  }
  if (required.size) throw new Error("正式 APK 缺少原生入口 " + [...required].join(", "));
}
const nativeSo = entries.find(e => e.name === `lib/${abi}/libsaltlog_lib.so`);
if (!nativeSo) throw new Error(`APK 缺少 lib/${abi}/libsaltlog_lib.so`);
if (nativeSo.method !== 0) {
  throw new Error(`原生库必须未压缩存储以支持直接 mmap 加载（当前压缩方式=${nativeSo.method}）`);
}
const offset = nativeSo.headerOffset;
if (apkBuf.readUInt32LE(offset) !== 0x04034b50) throw new Error("APK 原生库 ZIP 条目损坏");
const nativeStart = offset + 30 + apkBuf.readUInt16LE(offset + 26) + apkBuf.readUInt16LE(offset + 28);
const nativeBytes = apkBuf.subarray(nativeStart, nativeStart + nativeSo.uncompressedSize);
// Tauri's embedded asset table stores normalized resource keys in the native library.
if (entries.some(entry => entry.name.endsWith("/app.file.js")) || nativeBytes.includes("/app.file.js")) {
  throw new Error("APK 含有仅供离线浏览器使用的 app.file.js");
}

const breakdown = { native: 0, dex: 0, res: 0, assets: 0, other: 0 };
for (const entry of entries) {
  if (entry.name.startsWith("lib/")) breakdown.native += entry.compressedSize;
  else if (/^classes\d*\.dex$/.test(entry.name)) breakdown.dex += entry.compressedSize;
  else if (entry.name.startsWith("res/") || entry.name === "resources.arsc") breakdown.res += entry.compressedSize;
  else if (entry.name.startsWith("assets/")) breakdown.assets += entry.compressedSize;
  else breakdown.other += entry.compressedSize;
}

const totalBytes = apkBuf.length;
const sumEntries = breakdown.native + breakdown.dex + breakdown.res + breakdown.assets + breakdown.other;
const fmtMb = bytes => `${(bytes / 1_000_000).toFixed(2)} MB`;
if (isRelease && totalBytes > RELEASE_MAX_BYTES) {
  throw new Error(`正式包体积超出 ${fmtMb(RELEASE_MAX_BYTES)} 上限（实际 ${fmtMb(totalBytes)}）`);
}

const summary = [
  `so=${fmtMb(breakdown.native)} (uncompressed)`,
  `dex=${fmtMb(breakdown.dex)}`,
  `res=${fmtMb(breakdown.res)}`,
  `assets=${fmtMb(breakdown.assets)}`,
  `other=${fmtMb(breakdown.other)}`
].join(", ");
const overhead = totalBytes - sumEntries;
if (isRelease && overhead > MAX_PACKAGING_OVERHEAD) {
  throw new Error(`正式包 ZIP 额外空间过大（${fmtMb(overhead)}），请通过 npm run android:release 重新生成`);
}
const overheadNote = overhead > MAX_PACKAGING_OVERHEAD
  ? `注意：APK 含 ${fmtMb(overhead)} 增量打包空洞（clean 后重打可消除）\n`
  : "";

console.log(
  `APK 验证通过 [${variant}]：${expectedId} / ${abi} / 签名有效 / ${fmtMb(totalBytes)}\n` +
  `体积构成：${summary}\n` +
  overheadNote +
  `证书 SHA-256：${fingerprints.join(", ")}\n` +
  apk
);
