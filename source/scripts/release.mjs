import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync, copyFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { checkVersions, verifyWindowsVersion } from "./version.mjs";
import { root, cli, pins, keyFile, keystore, loadKeys } from "./release-keys.mjs";

process.chdir(root);
const mode = process.argv[2];
if (!["pc", "android", "all", "stage", "sign-pc", "check"].includes(mode)) throw new Error("未知发布操作");
const { version, code } = checkVersions();
const keys = loadKeys();
const output = path.join("artifacts", "release", "v" + version);
const windows = "Saltlog-windows-x64-setup.exe";
const android = "Saltlog-android-arm64.apk";
const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json"));
if (config.identifier !== "com.statelog.desktop" || config.productName !== "Saltlog" ||
    pins.repository !== "Thep4x/Saltlog" || config.bundle.android.debugApplicationIdSuffix !== ".debug") {
  throw new Error("产品标识或发布仓库发生变更，发布已停止");
}
console.log("Saltlog v" + version, code, pins.repository, "签名配置通过");
const env = { ...process.env, CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || "2",
  RUSTFLAGS: "--remap-path-prefix=" + homedir() + "=/builder" };
const run = (args, extra = {}) => execFileSync(process.execPath, args, { stdio: "inherit", env: { ...env, ...extra } });
const npm = (args, extra) => run([process.env.npm_execpath, ...args], extra);
const cert = { SALTLOG_RELEASE_CERT_SHA256: pins.androidCertificate };
if (["check", "all"].includes(mode)) {
  npm(["test"]);
  execFileSync("cargo", ["test", "--locked", "--manifest-path", "src-tauri/Cargo.toml"], { stdio: "inherit" });
}
if (["pc", "all"].includes(mode)) npm(["run", "build", "--", "--bundles", "nsis"]);
if (["android", "all"].includes(mode)) {
  npm(["run", "android:release"], {
    ...cert, SALTLOG_KEYSTORE_PATH: keystore, SALTLOG_KEY_ALIAS: keys.alias,
    SALTLOG_KEYSTORE_PASSWORD: keys.android, SALTLOG_KEY_PASSWORD: keys.android,
    GRADLE_OPTS: (process.env.GRADLE_OPTS || "") + " -Dorg.gradle.configuration-cache=false -Dorg.gradle.daemon=false -Dorg.gradle.workers.max=2"
  });
}

function checkFile(file) {
  const data = readFileSync(file);
  if (data.length < 100000 || data.length > 64 * 1024 * 1024) throw new Error("安装包大小异常");
  for (const sensitive of [homedir(), homedir().replaceAll("\\", "/"), keys.android, keys.updater, readFileSync(keyFile, "utf8").trim()]) {
    if (["utf8", "utf16le"].some(enc => data.includes(Buffer.from(sensitive, enc)))) {
      throw new Error(file + " 含有本地路径或敏感信息，停止发布");
    }
  }
}
function checkedCopy(file, name) {
  checkFile(file);
  copyFileSync(file, path.join(output, name));
}
function signWindows() {
  verifyWindowsVersion("src-tauri/target/release/saltlog.exe", version);
  checkFile("src-tauri/target/release/saltlog.exe");
  mkdirSync(output, { recursive: true });
  const nsis = "src-tauri/target/release/bundle/nsis/Saltlog_" + version + "_x64-setup.exe";
  verifyWindowsVersion(nsis, version);
  checkedCopy(nsis, windows);
  const exe = path.resolve(output, windows);
  execFileSync(process.execPath, [cli, "signer", "sign", "-f", keyFile, "--app-version", version, exe],
    { env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: keys.updater } });
  const signature = readFileSync(exe + ".sig", "utf8").trim();
  const trusted = Buffer.from(signature, "base64").toString("utf8");
  if (!trusted.includes("\tversion:" + version + "\n") || trusted.includes(homedir())) throw new Error("更新签名未绑定版本或包含本机路径");
  return signature;
}

function stage() {
  run(["scripts/verify-android.mjs", "--release"], cert);
  const signature = signWindows();
  const apkDir = "src-tauri/gen/android/app/build/outputs/apk/universal/release";
  const apk = JSON.parse(readFileSync(path.join(apkDir, "output-metadata.json"))).elements[0].outputFile;
  checkedCopy(path.join(apkDir, apk), android);
  const base = "https://github.com/" + pins.repository + "/releases/download/v" + version + "/";
  const metadata = { version, platforms: { "windows-x86_64": { url: base + windows, signature } },
    android: { url: base + android, versionCode: code, certificateSha256: pins.androidCertificate } };
  writeFileSync(path.join(output, "latest.json"), JSON.stringify(metadata, null, 2) + "\n");
  const sums = [windows, windows + ".sig", android, "latest.json"].map(name =>
    createHash("sha256").update(readFileSync(path.join(output, name))).digest("hex") + "  " + name);
  writeFileSync(path.join(output, "SHA256SUMS.txt"), sums.join("\n") + "\n");
  console.log("已准备双端发布文件", output);
}
if (["pc", "sign-pc"].includes(mode)) signWindows();
if (["stage", "all"].includes(mode)) stage();
