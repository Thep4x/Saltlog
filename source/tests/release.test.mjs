import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkVersions, versionCode } from "../scripts/version.mjs";

test("版本号与 Android 升级顺序一致，拒绝回退和非正式版本", t => {
  const { version, code } = checkVersions();
  assert.equal(versionCode("1.2.3"), 1002003);
  assert.ok(versionCode("1.10.0") > versionCode("1.9.999"));
  for (const bad of ["01.2.3", "1.0", "1.0.0-rc.1", "1.0.1000", "0.0.0", "2100.0.0"]) {
    assert.throws(() => versionCode(bad));
  }
  const dir = mkdtempSync(path.join(tmpdir(), "saltlog-version-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const file of ["src/index.html", "package.json", "package-lock.json", "src-tauri/tauri.conf.json",
    "src-tauri/Cargo.toml", "src-tauri/Cargo.lock", "src-tauri/gen/android/app/build.gradle.kts"]) {
    const to = path.join(dir, file);
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(new URL("../" + file, import.meta.url), to);
  }
  assert.throws(() => checkVersions(version, dir));
  const next = (Math.floor(code / 1000000) + 1) + ".0.0";
  checkVersions(next, dir);
  assert.equal(checkVersions(undefined, dir).version, next);
  assert.throws(() => checkVersions(version, dir));
});

test("正式版固定公开下载仓库、公钥、证书，禁止低版本和未绑定版本的更新", () => {
  const json = name => JSON.parse(readFileSync(new URL("../src-tauri/" + name, import.meta.url)));
  const pins = json("release.json");
  const { updater } = json("tauri.conf.json").plugins;
  assert.equal(pins.repository, "Thep4x/Saltlog");
  assert.match(pins.androidCertificate, /^[0-9a-f]{64}$/);
  assert.equal(updater.requireSignedVersion, true);
  assert.ok(!updater.allowDowngrades);
  assert.match(Buffer.from(updater.pubkey, "base64").toString(), /public key/i);
});
