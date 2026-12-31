import { copyFile, mkdir, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";

const EXCLUDED_FILES = new Set(["app.file.js"]);

async function cleanGeneratedDirectory(directory) {
  const existing = await realpath(directory).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (existing === null) return;
  if (path.relative(directory, existing)) {
    throw new Error(`生成目录必须位于当前项目内：${directory}`);
  }
  await rm(directory, { recursive: true, force: true });
}

async function stageDirectory(source, target) {
  await mkdir(target, { recursive: true });
  const entries = await readdir(source, { withFileTypes: true });
  await Promise.all(entries.map(async entry => {
    const srcPath = path.join(source, entry.name);
    const dstPath = path.join(target, entry.name);
    if (entry.isDirectory()) {
      await stageDirectory(srcPath, dstPath);
      return;
    }
    if (EXCLUDED_FILES.has(entry.name)) return;
    const ext = path.extname(entry.name);
    if (ext === ".js" || ext === ".css") {
      const code = await readFile(srcPath, "utf8");
      const { code: minified } = await transform(code, {
        loader: ext.slice(1),
        minify: true,
        charset: "utf8"
      });
      await writeFile(dstPath, minified);
      return;
    }
    await copyFile(srcPath, dstPath);
  }));
}

export async function prepareAndroid(root, { cleanOnly = false, desktop = false } = {}) {
  const workspace = await realpath(root);
  if (cleanOnly) {
    await cleanGeneratedDirectory(path.join(workspace, "src-tauri/gen/android/app/build"));
    return;
  }

  const folder = desktop ? "src-tauri/.desktop-frontend" : "src-tauri/.android-frontend";
  const frontend = path.join(workspace, folder);
  await cleanGeneratedDirectory(frontend);
  await stageDirectory(path.join(workspace, "src"), frontend);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await prepareAndroid(fileURLToPath(new URL("../", import.meta.url)), {
    cleanOnly: process.argv.includes("--clean"),
    desktop: process.argv.includes("--desktop")
  });
}
