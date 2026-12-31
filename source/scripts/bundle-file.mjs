import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { build } from "esbuild";

const root = new URL("../", import.meta.url);
const output = new URL("src/app.file.js", root);
const result = await build({
  absWorkingDir: fileURLToPath(root),
  entryPoints: ["./src/main.js"],
  // The offline entry uses explicit relative JS imports. Resolve them within
  // the source tree without requiring directory listings above the project.
  plugins: [{
    name: "relative-js",
    setup(builder) {
      builder.onResolve({ filter: /^\.{1,2}\/.*\.js$/ }, args => ({
        path: resolve(args.resolveDir, args.path)
      }));
    }
  }],
  bundle: true,
  minify: true,
  format: "iife",
  charset: "utf8",
  banner: { js: "// Generated from src/main.js by npm run bundle:file." },
  write: false
});
const bundle = result.outputFiles[0].text;
if (process.argv.includes("--check")) {
  if (await readFile(output, "utf8") !== bundle) {
    throw new Error("离线入口与源代码不一致，请运行 npm run bundle:file");
  }
} else {
  await writeFile(output, bundle);
}
