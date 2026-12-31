import { execFileSync } from "node:child_process";
import { randomBytes, X509Certificate } from "node:crypto";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const keyDir = path.join(homedir(), ".saltlog-release");
export const keyFile = path.join(keyDir, "updater.key");
export const keystore = path.join(keyDir, "saltlog.p12");
const credentials = path.join(keyDir, "passwords.json");
const configFile = path.join(root, "src-tauri/tauri.conf.json");
const pinsFile = path.join(root, "src-tauri/release.json");
const read = file => readFileSync(file, "utf8").trim();
const config = JSON.parse(read(configFile)).plugins.updater;
export const pins = JSON.parse(read(pinsFile));
export const cli = path.join(root, "node_modules/@tauri-apps/cli/tauri.js");
const keytool = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, "bin/keytool.exe") : "keytool";

function certificate(password) {
  const der = execFileSync(keytool, ["-exportcert", "-keystore", keystore, "-alias", "saltlog",
    "-storepass:env", "SALTLOG_KEYSTORE_PASSWORD"], { env: { ...process.env, SALTLOG_KEYSTORE_PASSWORD: password } });
  return new X509Certificate(der).fingerprint256.replaceAll(":", "").toLowerCase();
}

export function loadKeys() {
  if (!existsSync(credentials)) throw new Error("缺少正式签名，请恢复备份的 .saltlog-release 文件夹。");
  const keys = JSON.parse(read(credentials));
  if (!keys.updater || !keys.android || !existsSync(keyFile) || !config.pubkey ||
      config.pubkey !== read(keyFile + ".pub") || !config.requireSignedVersion || config.allowDowngrades ||
      pins.androidCertificate !== certificate(keys.android)) {
    throw new Error("本机签名与项目登记的公钥或证书不一致，已停止发布。");
  }
  return keys;
}

function initialize() {
  if (process.platform !== "win32" || config.pubkey || pins.androidCertificate || existsSync(keyDir)) {
    throw new Error("仅供 Windows 首次初始化，禁止覆盖已登记的签名或目录。换电脑请还原原密钥。");
  }
  mkdirSync(keyDir);
  const sid = JSON.parse(execFileSync("whoami", ["/user", "/fo", "csv", "/nh"], { encoding: "utf8" }).trim().split(",").at(-1));
  if (!/^S-1-[0-9-]+$/.test(sid)) throw new Error("无法识别当前 Windows 用户。");
  execFileSync("icacls", [keyDir, "/inheritance:r", "/grant:r", "*" + sid + ":(OI)(CI)F"]);
  const keys = { alias: "saltlog", android: randomBytes(32).toString("hex"), updater: randomBytes(32).toString("hex") };
  writeFileSync(credentials, JSON.stringify(keys, null, 2) + "\n", { flag: "wx" });
  // Do not echo arguments or CLI output. The updater CLI's generate command takes a password on the command line.
  try {
    execFileSync(process.execPath, [cli, "signer", "generate", "--ci", "-w", keyFile, "-p", keys.updater], { stdio: "ignore" });
  } catch { throw new Error("生成更新签名失败，保留现有目录供检查。"); }
  execFileSync(keytool, ["-genkeypair", "-alias", keys.alias, "-keystore", keystore, "-storetype", "PKCS12",
    "-storepass:env", "SALTLOG_KEYSTORE_PASSWORD", "-keyalg", "RSA", "-keysize", "3072",
    "-validity", "18000", "-dname", "CN=Saltlog"], { env: { ...process.env, SALTLOG_KEYSTORE_PASSWORD: keys.android } });
  const fingerprint = certificate(keys.android);
  const pubkey = read(keyFile + ".pub");
  if (!pubkey || !/^[0-9a-f]{64}$/.test(fingerprint)) throw new Error("公钥读取失败");
  writeFileSync(configFile, read(configFile).replace('"pubkey": ""', '"pubkey": ' + JSON.stringify(pubkey)) + "\n");
  writeFileSync(pinsFile, JSON.stringify({ ...pins, androidCertificate: fingerprint }, null, 2) + "\n");
  console.log("已生成签名。请将用户目录下 .saltlog-release 整个文件夹另存到加密介质。");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) initialize();
