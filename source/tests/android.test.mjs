import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { prepareAndroid } from "../scripts/prepare-android.mjs";

test("双端产品名称、应用版本和安装标识一致", async () => {
  const read = file => readFile(new URL("../" + file, import.meta.url), "utf8");
  const [pkgText, configText, cargo, gradle, strings, html] = await Promise.all([
    "package.json", "src-tauri/tauri.conf.json", "src-tauri/Cargo.toml",
    "src-tauri/gen/android/app/build.gradle.kts", "src-tauri/gen/android/app/src/main/res/values/strings.xml",
    "src/index.html"
  ].map(read));
  const pkg = JSON.parse(pkgText);
  const config = JSON.parse(configText);
  assert.equal(config.productName, "Saltlog");
  assert.ok(gradle.includes('jniLibs.excludes.add("**/libstate_log_lib.so")'));
  assert.equal(pkg.name, config.productName.toLowerCase());
  assert.equal(config.version, pkg.version);
  assert.ok(cargo.replaceAll("\r\n", "\n").includes(`name = "${pkg.name}"\nversion = "${pkg.version}"`));
  assert.ok(html.includes(`<title>${config.productName}</title>`));
  assert.ok(html.includes(`<em>v${pkg.version}</em>`));
  assert.ok(strings.includes(`name="app_name">"${config.productName}"`));
  assert.equal(config.identifier, "com.statelog.desktop");
  assert.ok(gradle.includes(`applicationId = "${config.identifier}"`));
  assert.ok(gradle.includes(`"tauri.android.versionName", "${pkg.version}"`));
});

test("双端打包资源保留相对路径、压缩 JS/CSS 并排除离线脚本并保留字体许可文本，正式版只清理 Gradle 应用输出", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "saltlog-apk-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const androidCfg = JSON.parse(await readFile(new URL("../src-tauri/android-apk.conf.json", import.meta.url), "utf8"));
  const desktopCfg = JSON.parse(await readFile(new URL("../src-tauri/desktop-build.conf.json", import.meta.url), "utf8"));
  const staged = path.join(root, "src-tauri", androidCfg.build.frontendDist);
  const desktopStaged = path.join(root, "src-tauri", desktopCfg.build.frontendDist);
  const gradle = path.join(root, "src-tauri/gen/android/app/build");
  const cargo = path.join(root, "src-tauri/target");
  for (const [file, contents] of [
    [path.join(root, "src/main.js"), "/* comment */\nexport const app = 1;\n"],
    [path.join(root, "src/app.file.js"), "offline"],
    [path.join(root, "src/styles.css"), "/* comment */\nbody { color: #112233; }\n"],
    [path.join(root, "src/charts/overall.js"), "export function score() { return 1; }\n"],
    [path.join(root, "src/fonts/serif-subset.woff2"), "font"],
    [path.join(root, "src/fonts/OFL.txt"), "license text"],
    [path.join(staged, "app.file.js"), "stale"],
    [path.join(desktopStaged, "app.file.js"), "stale"],
    [path.join(gradle, "old.apk"), "old packaging output"],
    [path.join(cargo, "cache"), "cached Rust compilation"]
  ]) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents);
  }

  for (const [dir, options] of [[staged, {}], [desktopStaged, { desktop: true }]]) {
    await prepareAndroid(root, options);
    const mainJs = await readFile(path.join(dir, "main.js"), "utf8");
    const css = await readFile(path.join(dir, "styles.css"), "utf8");
    assert.ok(mainJs.includes("export const app=1") && !mainJs.includes("comment"));
    assert.ok(css.includes("body{color:#123}") && !css.includes("comment"));
    assert.ok((await readFile(path.join(dir, "charts/overall.js"), "utf8")).includes("export function score()"));
    assert.equal(await readFile(path.join(dir, "fonts/serif-subset.woff2"), "utf8"), "font");
    await assert.rejects(access(path.join(dir, "app.file.js")), { code: "ENOENT" });
    assert.equal(await readFile(path.join(dir, "fonts/OFL.txt"), "utf8"), "license text");
  }
  await access(path.join(gradle, "old.apk"));

  await prepareAndroid(root, { cleanOnly: true });
  await assert.rejects(access(gradle), { code: "ENOENT" });
  await access(path.join(cargo, "cache"));
  assert.equal(await readFile(path.join(root, "src/app.file.js"), "utf8"), "offline");
});

test("Android 应用内更新声明安装权限、保留 R8 入口并强制校验包名与签名", async () => {
  const read = file => readFile(new URL("../" + file, import.meta.url), "utf8");
  const [manifest, proguard, updaterKt, mainActivityKt, verifyScript, publicSource] = await Promise.all([
    "src-tauri/gen/android/app/src/main/AndroidManifest.xml",
    "src-tauri/gen/android/app/proguard-rules.pro",
    "src-tauri/gen/android/app/src/main/java/com/statelog/desktop/AppUpdater.kt",
    "src-tauri/gen/android/app/src/main/java/com/statelog/desktop/MainActivity.kt",
    "scripts/verify-android.mjs",
    "scripts/public-source.txt"
  ].map(read));
  assert.ok(manifest.includes("android.permission.REQUEST_INSTALL_PACKAGES"));
  assert.ok(proguard.includes("-keep class com.statelog.desktop.AppUpdater"));
  assert.ok(proguard.includes("verifyApk(android.content.Context, java.lang.String, long, java.lang.String)"));
  assert.ok(proguard.includes("installApk(android.content.Context, java.lang.String, long, java.lang.String)"));
  assert.ok(proguard.includes("cleanupStaleUpdates(android.content.Context)"));
  assert.ok(updaterKt.includes("archive.packageName != context.packageName"));
  assert.ok(updaterKt.includes("setAppPackageName(context.packageName)"));
  assert.ok(updaterKt.includes("canRequestPackageInstalls()"));
  assert.ok(updaterKt.includes("deleteUpdateCache"));
  assert.ok(mainActivityKt.includes("AppUpdater.handleInstallIntent(this, intent)"));
  assert.ok(verifyScript.includes("Lcom/statelog/desktop/AppUpdater;"));
  assert.ok(publicSource.includes("src-tauri/gen/android/app/src/main/java/com/statelog/desktop/AppUpdater.kt"));
});
