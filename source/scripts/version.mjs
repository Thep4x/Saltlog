import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function versionCode(version) {
  if (!/^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/.test(version)) throw new Error("版本须为稳定版 x.y.z，次版本和修订号最多 999。");
  const [major, minor, patch] = version.split(".").map(Number);
  const code = major * 1000000 + minor * 1000 + patch;
  if (!code || major > 2099) throw new Error("超出可发布的版本范围。");
  return code;
}

// Check the actual PE metadata before signing, including when someone has renamed an older installer.
export function verifyWindowsVersion(file, version) {
  const metadata = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "(Get-Item -LiteralPath $env:SALTLOG_PE_FILE).VersionInfo | Select-Object ProductName,ProductVersion,FileVersion | ConvertTo-Json -Compress"
  ], { encoding: "utf8", windowsHide: true, env: { ...process.env, SALTLOG_PE_FILE: path.resolve(file) } });
  const info = JSON.parse(metadata);
  if (info.ProductName !== "Saltlog" || info.ProductVersion !== version || info.FileVersion !== version) {
    throw new Error("Windows 文件与产品名或版本不一致，请重新构建。");
  }
}

export function checkVersions(next, dir = fileURLToPath(new URL("../", import.meta.url))) {
  const read = file => readFileSync(path.join(dir, file), "utf8");
  const current = JSON.parse(read("package.json")).version;
  const target = next ?? current;
  const code = versionCode(target);
  if (next !== undefined && code <= versionCode(current)) throw new Error("新版本必须高于当前版本。");
  const files = new Map();
  function change(file, pattern, old, replacement, count = 1) {
    const text = files.get(file) ?? read(file);
    let found = 0;
    const updated = text.replace(pattern, (match, prefix, value) => {
      if (value !== String(old)) throw new Error(file + " 版本不一致");
      found++;
      return prefix + replacement;
    });
    if (found !== count) throw new Error(file + " 无法确定版本位置");
    files.set(file, updated);
  }
  for (const file of ["package.json", "src-tauri/tauri.conf.json"]) {
    change(file, /("version": ")([^"]+)/, current, target);
  }
  change("package-lock.json", /("name": "saltlog",\s*"version": ")([^"]+)/g, current, target, 2);
  for (const file of ["src-tauri/Cargo.toml", "src-tauri/Cargo.lock"]) {
    change(file, /(name = "saltlog"\s+version = ")([^"]+)/, current, target);
  }
  change("src/index.html", /(<em>v|Saltlog v)([\d.]+)/g, current, target, 2);
  const gradle = "src-tauri/gen/android/app/build.gradle.kts";
  change(gradle, /("tauri.android.versionName", ")([^"]+)/, current, target);
  change(gradle, /("tauri.android.versionCode", ")([^"]+)/, versionCode(current), code);
  if (next !== undefined) {
    for (const [file, text] of files) writeFileSync(path.join(dir, file), text);
  }
  return { version: target, code };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error("用法 npm run version:set -- 1.0.1");
  console.log(checkVersions(process.argv[2]));
}
