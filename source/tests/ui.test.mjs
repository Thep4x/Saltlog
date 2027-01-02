import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");
const appVersion = JSON.parse(await readFile(path.join(srcDir, "../package.json"), "utf8")).version;
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2"
};

const now = new Date("2024-03-01T12:00:00+08:00");
const fields = ["mental", "physical", "anxiety", "work", "study", "free"];
let browser;
let server;
let baseUrl;

before(async () => {
  server = http.createServer(async (req, res) => {
    const reqPath = (req.url || "/").split("?")[0];
    const rel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
    const full = path.resolve(srcDir, rel);
    if (!full.startsWith(srcDir)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(full);
      res.writeHead(200, { "Content-Type": MIME[path.extname(full)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}/index.html`;

  const executablePath = process.env.CHROMIUM_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : {
    channel: process.platform === "win32" ? "msedge" : "chrome"
  });
});

after(async () => {
  await browser?.close();
  await new Promise(resolve => server?.close(resolve));
});

async function openApp(t, initScript, date = now, url = baseUrl, contextOptions = {}) {
  const context = await browser.newContext({ timezoneId: "Asia/Shanghai", reducedMotion: "reduce", ...contextOptions });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  await page.clock.install({ time: date });
  if (initScript) {
    for (const script of [initScript].flat()) await page.addInitScript(script);
  }
  await page.goto(url);
  await page.waitForFunction(() => !document.querySelector(".btn-primary").disabled ||
    document.querySelector("#archiveStatus").classList.contains("is-error"));
  return page;
}

async function openSettings(page) {
  if (await page.locator("#settingsDialog").evaluate(d => d.open)) return false;
  await page.locator("#settingsBtn:visible, #mobileSettingsBtn:visible").click();
  await page.waitForFunction(() => document.querySelector("#settingsDialog").open);
  return true;
}

async function closeSettings(page) {
  if (!(await page.locator("#settingsDialog").evaluate(d => d.open))) return;
  await page.locator("#settingsCloseBtn").click();
  await page.waitForFunction(() => !document.querySelector("#settingsDialog").open);
}

function installAudioCapture() {
  window.tones = [];
  window.audioContexts = [];
  class Audio extends EventTarget {
    currentTime = 0;
    state = window.startAudioSuspended ? "suspended" : "running";
    waiters = [];
    sampleRate = 48000;
    constructor(options) { super(); this.options = options; window.audioContexts.push(this); }
    resume() { return new Promise(resolve => this.waiters.push(resolve)); }
    finishResume(time) {
      this.currentTime = time;
      this.state = "running";
      this.dispatchEvent(new Event("statechange"));
      this.waiters.splice(0).forEach(resolve => resolve());
    }
    createBuffer() { return {}; }
    createBufferSource() { return { connect() {}, start() {}, disconnect() {} }; }
    createOscillator() {
      const tone = {};
      let connectedGain = null;
      const param = { setValueAtTime: (pitch, start) => Object.assign(tone, { pitch, start }) };
      return {
        frequency: param,
        connect(gain) { connectedGain = gain; return gain; },
        start() {},
        stop(end) { window.tones.push({ ...tone, end, volume: connectedGain?.peak ?? 0 }); }
      };
    }
    createGain() {
      const node = {
        peak: 0,
        gain: {
          setValueAtTime() {},
          exponentialRampToValueAtTime(v) { if (v > node.peak) node.peak = v; }
        },
        connect() {},
        disconnect() {}
      };
      return node;
    }
  }
  window.AudioContext = Audio;
}

async function assertScoringControlsFit(page, layout) {
  const { options, centerOffset } = await page.locator("#overallScoring").evaluate(group => {
    const bounds = group.getBoundingClientRect();
    const toolbar = group.parentElement.getBoundingClientRect();
    const options = [...group.querySelectorAll("button")].map(button => {
      const box = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      const divider = getComputedStyle(button, "::before");
      const highlight = getComputedStyle(button, "::after");
      const range = document.createRange();
      range.selectNodeContents(button);
      const label = range.getBoundingClientRect();
      return {
        text: button.textContent,
        fits: box.width > 0 && box.height > 0 && box.left >= bounds.left - 0.5
          && box.right <= Math.min(bounds.right, innerWidth) + 0.5
          && label.left >= box.left - 0.5 && label.right <= box.right + 0.5,
        touchSize: box.width >= 44 && box.height >= 44,
        fontWeight: style.fontWeight,
        hasBorder: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth]
          .some(width => width !== "0px"),
        hasDivider: divider.content !== "none" && divider.width === "1px",
        highlightInset: style.backgroundColor === "rgba(0, 0, 0, 0)"
          && parseFloat(highlight.insetInlineStart) > 1 && parseFloat(highlight.insetInlineEnd) > 1,
        x: box.x,
        y: box.y,
        width: box.width
      };
    });
    return { options, centerOffset: (bounds.left + bounds.right - toolbar.left - toolbar.right) / 2 };
  });
  assert.equal(options.length, 6, layout);
  for (const [i, option] of options.entries()) {
    assert.ok(option.fits, `${layout} ${option.text} 应完整显示`);
    assert.equal(option.fontWeight, options[0].fontWeight, `${layout} 选中时字重应保持稳定`);
    if (layout.startsWith("Android")) assert.ok(option.touchSize, `${layout} ${option.text} 应有 44px 触控热区`);
    assert.equal(option.hasBorder, false, `${layout} ${option.text} 不应有外框`);
    assert.equal(option.hasDivider, i > 0 && option.y === options[i - 1].y, `${layout} ${option.text} 分隔线位置不正确`);
    assert.ok(option.highlightInset, `${layout} ${option.text} 高亮应与分隔线留空`);
  }
  if (layout.startsWith("Android")) {
    assert.equal(options.filter(option => option.y === options[0].y).length, 3);
    assert.equal(options.filter(option => option.y === options[3].y).length, 3);
    assert.equal(options[0].x, options[3].x);
    assert.ok(options.every(option => Math.abs(option.width - options[0].width) < 1));
  } else {
    assert.ok(Math.abs(centerOffset) < 1);
  }
}

async function assertDistControlsFit(page, layout) {
  const { modes, options } = await page.evaluate(() => {
    const modeGroup = document.querySelector("#distMode");
    const metricGroup = document.querySelector("#distMetric");
    const modeBounds = modeGroup.getBoundingClientRect();
    const metricBounds = metricGroup.getBoundingClientRect();
    const modes = [...modeGroup.querySelectorAll("button")].map(button => {
      const box = button.getBoundingClientRect();
      return {
        fits: box.width > 0 && box.height > 0 && box.left >= modeBounds.left - 0.5 && box.right <= Math.min(modeBounds.right, innerWidth) + 0.5,
        touchSize: box.width >= 44 && box.height >= 44
      };
    });
    const options = [...metricGroup.querySelectorAll("button")].map(button => {
      const box = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      const divider = getComputedStyle(button, "::before");
      const highlight = getComputedStyle(button, "::after");
      const range = document.createRange();
      range.selectNodeContents(button);
      const label = range.getBoundingClientRect();
      return {
        text: button.textContent,
        fits: box.width > 0 && box.height > 0 && box.left >= metricBounds.left - 0.5
          && box.right <= Math.min(metricBounds.right, innerWidth) + 0.5
          && label.left >= box.left - 0.5 && label.right <= box.right + 0.5,
        touchSize: box.width >= 44 && box.height >= 44,
        fontWeight: style.fontWeight,
        hasBorder: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth]
          .some(width => width !== "0px"),
        hasDivider: divider.content !== "none" && divider.width === "1px",
        highlightInset: style.backgroundColor === "rgba(0, 0, 0, 0)"
          && parseFloat(highlight.insetInlineStart) > 1 && parseFloat(highlight.insetInlineEnd) > 1,
        x: box.x,
        y: box.y,
        width: box.width
      };
    });
    return { modes, options };
  });
  assert.equal(modes.length, 2, layout);
  for (const m of modes) {
    assert.ok(m.fits, `${layout} 评分分布模式按钮应完整显示`);
    if (layout.startsWith("Android")) assert.ok(m.touchSize, `${layout} 评分分布模式按钮应有 44px 触控热区`);
  }
  assert.equal(options.length, 6, layout);
  for (const [i, option] of options.entries()) {
    assert.ok(option.fits, `${layout} 评分分布指标 ${option.text} 应完整显示`);
    assert.equal(option.fontWeight, options[0].fontWeight, `${layout} 评分分布指标字重应保持稳定`);
    if (layout.startsWith("Android")) assert.ok(option.touchSize, `${layout} 评分分布指标 ${option.text} 应有 44px 触控热区`);
    assert.equal(option.hasBorder, false, `${layout} 评分分布指标 ${option.text} 不应有外框`);
    assert.equal(option.hasDivider, i > 0 && option.y === options[i - 1].y, `${layout} 评分分布指标 ${option.text} 分隔线位置不正确`);
    assert.ok(option.highlightInset, `${layout} 评分分布指标 ${option.text} 高亮应与分隔线留空`);
  }
  if (layout.startsWith("Android")) {
    assert.equal(options.filter(option => option.y === options[0].y).length, 3);
    assert.equal(options.filter(option => option.y === options[3].y).length, 3);
    assert.equal(options[0].x, options[3].x);
    assert.ok(options.every(option => Math.abs(option.width - options[0].width) < 1));
  }
}

function record(day, score, id, overrides = {}) {
  return {
    ...(id === undefined ? {} : { id }),
    ts: Date.parse(day + "T09:00:00+08:00"),
    ...Object.fromEntries(fields.map(k => [k, score])),
    ...overrides
  };
}

async function selectAll(page, score = 3) {
  for (const field of fields) await page.locator(`[data-key="${field}"] [data-value="${score}"]`).click();
}

async function pickMenu(host, match) {
  await host.locator(".menu-trigger").click();
  const pop = host.locator(".menu-pop");
  await pop.waitFor({ state: "visible" });
  let item;
  if (typeof match === "string") item = pop.locator(`[role="option"][data-value="${match}"]`);
  else if (match.aria) item = pop.locator(`[role="option"][aria-label^="${match.aria}"]`).first();
  else item = pop.locator('[role="option"]').filter({ has: host.page().locator(".menu-label", { hasText: match.label }) }).first();
  await item.click();
  await pop.waitFor({ state: "hidden" });
}

async function importText(page, text, status) {
  const opened = await openSettings(page);
  const fileChooser = page.waitForEvent("filechooser");
  await page.locator("#importBtn").click();
  await (await fileChooser).setFiles({ name: "records.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await page.waitForFunction(s => document.querySelector("#archiveStatus").textContent === s, status);
  if (opened) await closeSettings(page);
}

test("删除全部分两步确认，取消后清空输入，删除后重载不恢复记录和自定义状态", async t => {
  const raw = await readFile(new URL("./fixtures/saltlog-custom-v6.json", import.meta.url), "utf8");
  const p = await openApp(t);
  await importText(p, raw, "导入 88 条，恢复 0 条（跳过 0 条） · 已合并自定义状态");
  await openSettings(p);
  const dialog = p.locator("#deleteAllDialog");
  const input = dialog.locator("input");
  const submit = dialog.locator('[value="erase"]');
  await p.locator("#deleteAllBtn").click();
  assert.ok(await input.isHidden());
  await dialog.locator("[data-continue]").click();
  for (const word of ["DELETE", "delete ", "delete"]) {
    await input.fill(word);
    assert.equal(await submit.isEnabled(), word === "delete");
  }
  await p.keyboard.press("Escape");
  assert.equal(await p.locator("#customQuestions .scale").count(), 11);
  await p.locator("#deleteAllBtn").click();
  await dialog.locator("[data-continue]").click();
  assert.equal(await input.inputValue(), "");
  await input.fill("delete");
  await submit.click();
  await p.waitForFunction(() => document.querySelector("#archiveStatus").textContent.includes("已删除本机"));
  await p.reload();
  await p.waitForSelector("#deleteAllBtn:enabled", { state: "attached" });
  assert.equal(await p.locator("#customQuestions .scale").count(), 0);
  assert.equal(await p.locator("#customTrend").isHidden(), true);
  assert.match(await p.locator("#statTotal").textContent(), /^0/);
});

test("Android 删除全部显示已保存的云端目标，返回取消，失败可重试，成功后断开同步", async t => {
  const p = await openApp(t, () => {
    window.deletes = [];
    window.__TAURI__ = {
      app: { onBackButtonPress: async cb => { window.back = cb; return { unregister: async () => {} }; } },
      core: { invoke: async (cmd, args) => {
        if (cmd === "get_sync_config") return { configured: true, auto: false, account: "mock", server: "https://dav.example.com", folder: "Saltlog", deleteTarget: "target" };
        if (cmd === "load_ui_preferences") return { preferences: {} };
        if (cmd === "save_ui_preferences") return null;
        if (cmd === "load_records") return { platform: "android", revision: "old", records: [], customStatuses: {} };
        if (cmd === "delete_all_data") {
          window.deletes.push(args);
          if (window.deletes.length === 1) throw "无法连接同步服务器或请求超时";
          return { changed: true, revision: "new", records: [], customStatuses: {} };
        }
        throw Error(cmd);
      } }
    };
  }, now, baseUrl, { hasTouch: true, viewport: { width: 320, height: 640 } });
  await openSettings(p);
  const dialog = p.locator("#deleteAllDialog");
  const start = async () => {
    await p.locator("#deleteAllBtn").tap();
    await dialog.locator("[data-continue]").tap();
    assert.match(await dialog.innerText(), /dav.example.com\/Saltlog/);
    await dialog.locator("input").fill("delete");
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth));
  };
  await start();
  await p.evaluate(() => window.back());
  assert.ok(await dialog.isHidden());
  assert.ok(await p.locator("#settingsDialog").isVisible());
  assert.deepEqual(await p.evaluate(() => window.deletes), []);
  for (const status of ["删除未完成", "已断开同步"]) {
    await start();
    await dialog.locator('[value="erase"]').tap();
    await p.waitForFunction(s => document.querySelector("#archiveStatus").textContent.includes(s), status);
  }
  const args = { confirmation: "delete", knownRevision: "old", target: "target" };
  assert.deepEqual(await p.evaluate(() => window.deletes), [args, args]);
  assert.ok(await p.locator("#syncNow").isHidden());
});

test("Android 窄屏首屏录入表、设置面板选档与系统返回键关闭", async t => {
  const p = await openApp(t, () => {
    window.nativeCalls = [];
    window.backListeners = [];
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        if (cmd === "get_sync_config") return { configured: false, auto: true };
        if (cmd === "load_ui_preferences") return { preferences: args.legacy };
        window.nativeCalls.push(cmd);
        const records = JSON.parse(localStorage.getItem("qa-native") || "[]");
        if (cmd === "load_records") return { version: 3, records, platform: "android", dataDir: "/private" };
        if (cmd === "import_records") return JSON.stringify({ records: [{ id: "from-windows", ts: Date.now(), mental: 3, physical: 3, anxiety: 3, work: 3, study: 3, free: 3 }] });
        if (cmd === "merge_records") {
          records.push(...args.records);
          localStorage.setItem("qa-native", JSON.stringify(records));
          return { records, count: args.records.length, skipped: 0, changed: true };
        }
        if (cmd === "export_records") return "content://documents/backup.json";
        throw new Error(`unexpected native command: ${cmd}`);
      } },
      app: {
        onBackButtonPress: async cb => {
          const entry = { cb, active: true };
          window.backListeners.push(entry);
          return { unregister: async () => { entry.active = false; } };
        }
      }
    };
  }, now, baseUrl, { viewport: { width: 390, height: 844 } });

  assert.equal(await p.locator("#archiveOverview").isVisible(), false);
  assert.equal(await p.locator("#archivePanel").isVisible(), false);
  assert.equal(await p.locator("#mobileSettingsBtn").isVisible(), true);
  assert.equal(await p.locator("#settingsDialog").evaluate(d => d.open), false);

  // 首屏完整露出录入标题、6 项量表与提交按钮
  const entry = await p.locator("#entryTitle").boundingBox();
  const submit = await p.locator(".btn-primary").boundingBox();
  assert.ok(entry.y < 240, `手机首屏优先显示录入区，当前 y=${entry.y}`);
  assert.ok(submit.y + submit.height <= 844, `提交按钮应在 844px 首屏内露出，当前底部=${submit.y + submit.height}`);

  await p.locator("#mobileSettingsBtn").click();
  assert.equal(await p.locator("#settingsDialog").evaluate(d => d.open), true);
  assert.equal(await p.locator("#syncSection").isVisible(), true);
  assert.equal(await p.locator("#openDirBtn").isVisible(), false);
  await p.waitForFunction(() => window.backListeners.some(l => l.active));

  await p.locator("#importBtn").click();
  await p.waitForFunction(() => document.querySelector('#settingsDialog [data-stat="total"]').textContent === "1 条");
  await p.locator("#exportBtn").click();
  await p.waitForFunction(() => document.querySelector("#archiveStatus").textContent === "已导出 JSON");
  assert.deepEqual(await p.evaluate(() => window.nativeCalls), ["load_records", "import_records", "merge_records", "export_records"]);

  // Android 返回键优先关闭设置面板并注销监听
  await p.evaluate(() => window.backListeners.find(l => l.active).cb());
  await p.waitForFunction(() => !document.querySelector("#settingsDialog").open);
  await p.waitForFunction(() => window.backListeners.every(l => !l.active));

  await p.reload();
  await p.waitForSelector('[data-del="from-windows"]');
  assert.equal(await p.locator("#settingsDialog").evaluate(d => d.open), false);
});

test("触控轻触图表弹出与收起浮层、返回栈多层关闭与宋体子集加载", async t => {
  const p = await openApp(t, () => {
    window.backListeners = [];
    window.savedTouch = [
      { id: "t1", ts: Date.parse("2024-02-28T09:00:00+08:00"), mental: 2, physical: 3, anxiety: 4, work: 3, study: 3, free: 3 },
      { id: "t2", ts: Date.parse("2024-02-29T09:00:00+08:00"), mental: 3, physical: 3, anxiety: 3, work: 4, study: 3, free: 3 },
      { id: "t3", ts: Date.parse("2024-03-01T09:00:00+08:00"), mental: 5, physical: 4, anxiety: 1, work: 4, study: 4, free: 3 }
    ];
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        if (cmd === "get_sync_config") return { configured: false, auto: true };
        if (cmd === "load_records") return { version: 3, records: structuredClone(window.savedTouch), platform: "android", dataDir: "/private" };
        if (cmd === "move_record") {
          window.moveArgs = args;
          return { records: structuredClone(window.savedTouch), count: 0, changed: false };
        }
        if (cmd === "delete_record") {
          window.savedTouch = window.savedTouch.filter(r => r.id !== args.id);
          return { records: structuredClone(window.savedTouch), count: -1, skipped: 0, changed: true };
        }
        throw new Error(`unexpected: ${cmd}`);
      } },
      app: {
        onBackButtonPress: async cb => {
          const entry = { cb, active: true };
          window.backListeners.push(entry);
          return { unregister: async () => { entry.active = false; } };
        }
      }
    };
  }, now, baseUrl, { hasTouch: true, viewport: { width: 390, height: 844 } });

  // 验证内嵌思源宋体子集成功加载
  const serifLoaded = await p.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some(f => f.family.includes("Saltlog Serif") && f.status === "loaded");
  });
  assert.equal(serifLoaded, true, "内嵌宋体子集应成功加载");

  // 轻触近 14 日快照圆点热区弹出浮层，再按返回键关闭
  await p.locator("#snapshotPanel .pt-wrap").last().tap();
  await p.waitForSelector("#tooltip:not([hidden])");
  assert.equal(await p.locator("#tooltip").evaluate(el => el.classList.contains("is-touch")), true);
  await p.waitForFunction(() => window.backListeners.some(l => l.active));
  await p.evaluate(() => window.backListeners.find(l => l.active).cb());
  await p.waitForFunction(() => document.querySelector("#tooltip").hidden);
  await p.waitForFunction(() => window.backListeners.every(l => !l.active));

  // 切换到周走势，轻触综合指数数据点弹出浮层，点空白处关闭
  await p.locator('[data-nav="week"]').click();
  const compPt = p.locator("#compositePlot .pt-wrap").last();
  await compPt.scrollIntoViewIfNeeded();
  const ptBox = await compPt.boundingBox();
  await compPt.tap();
  await p.waitForSelector("#tooltip:not([hidden])");
  const tipBox = await p.locator("#tooltip").boundingBox();
  assert.ok(tipBox.x >= 0 && tipBox.x + tipBox.width <= 390, "触控浮层不得超出窄屏宽度");
  assert.ok(tipBox.y < ptBox.y || tipBox.y > ptBox.y, "触控浮层应避开手指位置");
  await p.locator("#trendTitle").tap();
  await p.waitForFunction(() => document.querySelector("#tooltip").hidden);

  const rating = p.locator('.dist-legend button[data-level="5"]');
  assert.ok((await rating.boundingBox()).height >= 44);
  await rating.tap();
  assert.match(await p.locator("#ratingTitle").innerText(), /精神状态.*优秀/);
  assert.equal(await p.locator(".rating-entries time").innerText(), "2024-03-01 09:00:00");
  const sheet = await p.locator("#ratingDialog").boundingBox();
  assert.ok(sheet.x >= 0 && sheet.x + sheet.width <= 390 && sheet.y + sheet.height <= 844);
  await p.waitForFunction(() => window.backListeners.some(l => l.active));
  await p.evaluate(() => window.backListeners.find(l => l.active).cb());
  await p.waitForFunction(() => !document.querySelector("#ratingDialog").open);
  assert.equal(await rating.evaluate(b => b === document.activeElement), true);

  // 打开周期下拉菜单并用返回键关闭
  await p.locator("#periodLabel").tap();
  assert.equal(await p.locator("#periodPicker").evaluate(e => e.open), true);
  await p.waitForFunction(() => window.backListeners.some(l => l.active));
  await p.evaluate(() => window.backListeners.find(l => l.active).cb());
  await p.waitForFunction(() => !document.querySelector("#periodPicker").open);

  // 日期编辑只提交编号、日期及修订信息。过期编辑保留提示，可用系统返回键退出。
  await p.locator('[data-nav="entry"]').click();
  await p.locator("#logBody [data-move]").tap();
  await p.locator("#recordDate").fill("2024-02-29");
  await p.locator("#recordDateSave").tap();
  await p.waitForFunction(() => document.querySelector("#recordDateError").textContent.includes("变更"));
  const { revision, ...args } = await p.evaluate(() => window.moveArgs);
  assert.match(revision, /^[a-f0-9]{32}$/);
  assert.deepEqual(args, { id: "t3", ts: Date.parse("2024-02-29T09:00:00+08:00"), day: "2024-03-01", previousRevision: "" });
  await p.waitForFunction(() => window.backListeners.some(l => l.active));
  await p.evaluate(() => window.backListeners.find(l => l.active).cb());
  await p.waitForFunction(() => !document.querySelector("#recordDateDialog").open);

  // 打开删除确认框并用返回键关闭（不删除记录）
  await p.locator("[data-del]").first().tap();
  assert.equal(await p.locator("#deleteDialog").evaluate(d => d.open), true);
  assert.equal(await p.locator("#tooltip").isHidden(), true, "点击删除按钮不应弹出触控浮层");
  await p.waitForFunction(() => window.backListeners.some(l => l.active));
  await p.evaluate(() => window.backListeners.find(l => l.active).cb());
  await p.waitForFunction(() => !document.querySelector("#deleteDialog").open);
  assert.equal(await p.locator("[data-del]").count(), 1);
});

test("项目更名后沿用已有 IndexedDB 存档，写入并刷新仍可读", async t => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const p = await context.newPage();
  await p.goto(new URL("config.js", baseUrl).href);
  await p.evaluate(() => new Promise((resolve, reject) => {
    const key = "state-log-v2";
    const open = indexedDB.open(key, 1);
    open.onupgradeneeded = () => {
      const records = [{ id: "legacy-idb", ts: Date.now(), mental: 5, physical: 2, anxiety: 4, work: 1, study: 3, free: 5 }];
      open.result.createObjectStore("archives").put(JSON.stringify({ version: 3, records }), key);
    };
    open.onsuccess = () => { open.result.close(); resolve(); };
    open.onerror = () => reject(open.error);
  }));
  await p.goto(baseUrl);
  await p.waitForSelector('[data-del="legacy-idb"]');
  await selectAll(p);
  await p.locator(".btn-primary").click();
  await p.waitForFunction(() => document.querySelectorAll("[data-del]").length === 2);
  await p.reload();
  await p.waitForSelector('[data-del="legacy-idb"]');
  assert.equal(await p.locator("[data-del]").count(), 2);
  assert.deepEqual(await p.evaluate(async () => (await indexedDB.databases()).map(db => db.name)), ["state-log-v2"]);
});

test("直接打开本地 HTML 可以读取旧记录、提交、刷新及导出", async t => {
  const url = new URL("../src/index.html", import.meta.url).href;
  const p = await openApp(t, undefined, now, url);
  const original = record("2024-03-01", 2, "before-upgrade", { note: "keep" });
  await p.evaluate(r => localStorage.setItem("state-log-v2", JSON.stringify({ records: [r] })), original);
  await p.reload();
  await p.waitForSelector("[data-del]");
  assert.equal(await p.locator(".opt").count(), 30);
  assert.equal(await p.locator("[data-del]").getAttribute("data-del"), original.id);
  await selectAll(p);
  await p.locator(".btn-primary").click();
  await p.waitForFunction(() => document.querySelectorAll("[data-del]").length === 2);
  await p.reload();
  await p.waitForSelector("[data-del]");
  await p.locator('#trendChartType [data-value="bar"]').click();
  assert.equal(await p.locator("#overallPlot .overall-bar").count(), 1);
  assert.equal(await p.locator("#charts .chart .overall-bar").count(), 6);
  assert.equal(await p.locator("#overallStats dd").first().innerText(), "3.39");
  await openSettings(p);
  assert.equal(await p.locator("#syncSection").isVisible(), false, "离线 HTML 应隐藏云端同步区块");
  const download = p.waitForEvent("download");
  await p.locator("#exportBtn").click();
  const chunks = [];
  for await (const chunk of await (await download).createReadStream()) chunks.push(chunk);
  const { version, records } = JSON.parse(Buffer.concat(chunks).toString());
  assert.equal(version, 6);
  assert.equal(records.length, 2);
  assert.deepEqual(records[0], { ...original, anxiety: 4 });
});

test("浏览器拒绝存储访问时显示错误并禁用保存", async t => {
  const p = await openApp(t, () => {
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Storage disabled", "SecurityError"); } });
  });
  assert.equal(await p.locator(".opt").count(), 30);
  assert.equal(await p.locator(".btn-primary").isDisabled(), true);
  assert.match(await p.locator("#feedback").innerText(), /读取失败/);
  await openSettings(p);
  assert.match(await p.locator("#storageNote").innerText(), /读取失败/);
  assert.match(await p.locator("#archiveStatus").innerText(), /Storage disabled/);
});

test("无 Web Locks 时两个标签并发写入的 100 条记录都能重新加载", async t => {
  const context = await browser.newContext();
  t.after(() => context.close());
  await context.addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
  const pages = await Promise.all([context.newPage(), context.newPage()]);
  await Promise.all(pages.map(p => p.goto(baseUrl)));
  const rows = Array.from({ length: 100 }, (_, i) => record("2024-03-01", 3, String(i)));
  await Promise.all(pages.map((p, index) => p.evaluate(async batch => {
    const { createStore } = await import("./store.js");
    const store = createStore();
    await Promise.all(batch.map(r => store.add(r)));
  }, rows.slice(index * 50, (index + 1) * 50))));
  await pages[0].reload();
  await pages[0].waitForFunction(() => !document.querySelector(".btn-primary").disabled);
  assert.equal(await pages[0].locator("#statTotal").innerText(), "100 条");
  const ids = await pages[0].evaluate(async () => {
    const { createStore } = await import("./store.js");
    return (await createStore().load()).records.map(r => r.id);
  });
  assert.deepEqual(ids.sort(), rows.map(r => r.id).sort());
});

test("自定义问题创建、提交、关闭时导出、明细及归档走势", async t => {
  const p = await openApp(t);
  await p.locator("#manageCustomStatus").click();
  await p.locator("#addCustomStatus").click();
  await p.locator("#customTitle").fill("今天做饭了吗 <1>");
  await pickMenu(p.locator("#customOptions .swatch-picker").first(), "3");
  await p.locator("#customForm [type=submit]").click();
  await p.locator("#customDialog").waitFor({ state: "hidden" });
  await p.locator("#closeCustomManager").click();
  const yes = p.locator("#customQuestions button").first();
  await yes.click();
  await selectAll(p);
  await p.locator("#entryForm [type=submit]").click();
  await p.locator("#logBody .custom-detail").waitFor();
  assert.match(await p.locator("#logBody .custom-detail").innerText(), /今天做饭了吗 <1> · 有/);
  assert.equal(await yes.getAttribute("aria-pressed"), "false");
  await selectAll(p);
  await p.locator("#entryForm [type=submit]").click();
  await p.waitForFunction(() => document.querySelectorAll("#logBody [data-del]").length === 2);
  assert.match(await p.locator("#customResults li").first().innerText(), /1 天 · 100%/);
  await openSettings(p);
  await p.locator('label:has(#customToggle)').click();
  const download = p.waitForEvent("download");
  await p.locator("#exportBtn").click();
  const backup = JSON.parse(await readFile(await (await download).path(), "utf8"));
  assert.equal(backup.version, 6);
  assert.equal(Object.values(backup.customStatuses)[0].options[0].color, 3);
  assert.equal(backup.records.filter(r => r.customAnswers).length, 1);
  assert.equal(backup.customEnabled, undefined);
  await closeSettings(p);
  assert.equal(await p.locator("#customTrend").isVisible(), false);
  assert.equal(await p.locator("#logBody .custom-detail").count(), 0);
  await p.reload();
  await p.locator("html.ready").waitFor();
  assert.equal(await p.locator("#manageCustomStatus").isVisible(), false);
  await openSettings(p);
  await p.locator('label:has(#customToggle)').click();
  await closeSettings(p);
  await p.locator("#archiveCustom").click();
  await p.locator('#customArchiveDialog [value="archive"]').click();
  await yes.waitFor({ state: "detached" });
  assert.match(await p.locator("#customPicker .menu-trigger").innerText(), /已归档/);
  assert.equal(await p.locator("#customPicker .step:visible").count(), 0);
  await p.locator('[data-nav="year"]:visible').first().click();
  assert.equal(await p.locator("#customResults .custom-strip").count(), 12);
  assert.match(await p.locator("#customResults li").first().innerText(), /100%/);

  await openSettings(p);
  assert.equal(await p.evaluate(() => {
    const style = id => {
      const track = document.querySelector(id + " + .switch-track");
      return [getComputedStyle(track).backgroundColor, getComputedStyle(track).borderWidth,
        getComputedStyle(track, "::after").width];
    };
    return JSON.stringify(style("#soundToggle")) === JSON.stringify(style("#customToggle"));
  }), true);
  await p.locator("#manageCustomSettings").click();
  await p.locator('[data-status-action="archive"]').click();
  assert.equal(await p.locator("#customArchiveConfirm").innerText(), "恢复录入");
  await p.locator("#customArchiveConfirm").click();
  await yes.waitFor({ state: "attached" });
  assert.equal(await p.locator('[data-status-action="archive"]').innerText(), "归档");
  assert.equal(await p.locator("#archiveCustom").innerText(), "归档");
  await p.locator('[data-status-action="archive"]').click();
  await p.locator("#customArchiveConfirm").click();
  await yes.waitFor({ state: "detached" });
  await p.locator('[data-status-action="edit"]').click();
  await p.locator("#customTitle").fill("今晚下厨了吗");
  await p.locator("#customOptions input").first().fill("下厨了");
  await pickMenu(p.locator("#customOptions .swatch-picker").first(), "4");
  await p.locator("#customSave").click();
  await p.locator("#customDialog").waitFor({ state: "hidden" });
  assert.match(await p.locator("#customResults li").first().innerText(), /下厨了\s+1 天 · 100%/);

  await p.locator('[data-status-action="delete"]').click();
  await p.locator("#customDeleteCancel").click();
  assert.equal(await p.locator("#customManagerList li").count(), 1);
  await p.locator('[data-status-action="delete"]').click();
  await p.locator('#customDeleteForm [type="submit"]').click();
  await p.locator("#customDeleteDialog").waitFor({ state: "hidden" });
  assert.equal(await p.locator("#customManagerList li").count(), 0);
  await p.locator("#closeCustomManager").click();
  const afterDelete = p.waitForEvent("download");
  await p.locator("#exportBtn").click();
  const cleaned = JSON.parse(await readFile(await (await afterDelete).path(), "utf8"));
  assert.deepEqual(Object.values(cleaned.customStatuses), [null]);
  assert.equal(cleaned.records.length, 2);
  assert.ok(cleaned.records.every(r => r.customAnswers === undefined));
  await closeSettings(p);
  await importText(p, JSON.stringify(backup), "导入 0 条，恢复 0 条（跳过 2 条） · 已合并自定义状态");
  assert.equal(await p.locator("#customTrend").isVisible(), false);
  assert.equal(await p.locator("#logBody .custom-detail").count(), 0);
});

test("明细可调整所属日期并保留提交时间、评分、自定义回答及本地录入偏好", async t => {
  const p = await openApp(t);
  const id = "a".repeat(32);
  const status = { kind: "binary", title: "阅读", archived: false,
    options: ["是", "否"].map((label, color) => ({ label, color, id: String(color).repeat(32) })) };
  const row = record("2024-03-01", 4, 'entry-"<&', { customAnswers: { [id]: status.options[0].id } });
  await importText(p, JSON.stringify({ version: 5, records: [row], customStatuses: { [id]: status } }),
    "导入 1 条，恢复 0 条（跳过 0 条） · 已合并自定义状态");
  await p.locator('#entryDayOptions [data-day-offset="2"]').click();
  const edit = p.locator("#logBody [data-move]");
  const date = p.locator("#recordDate");
  const save = p.locator("#recordDateSave");
  await edit.click();
  assert.equal(await date.inputValue(), "2024-03-01");
  assert.equal(await save.isDisabled(), true);
  await date.fill("2024-03-02");
  assert.equal(await save.isDisabled(), true);
  await p.locator("#recordDateCancel").click();
  await edit.click();
  await date.fill("2024-02-29");
  await save.click();
  await p.locator("#recordDateDialog").waitFor({ state: "hidden" });
  assert.equal(await p.locator("#logEmpty").isVisible(), true);
  assert.equal(await p.locator("#statTotal").innerText(), "1 条");
  assert.match(await p.locator("#recordNotice").innerText(), /2024-02-29/);
  await p.reload();
  await p.locator("#periodRecords summary").click();
  const log = p.locator("#periodLogBody");
  assert.match(await log.locator(".custom-detail").innerText(), /阅读 · 是/);
  assert.match(await log.locator(".col-submit-time .dt-full").innerText(), /本周五 09:00/);
  assert.equal(await p.locator('#customResults .custom-day[data-tip-head="2024-02-29"]').getAttribute("data-tip-body"), "是");
  assert.equal(await p.locator('#customResults .frequency-plot [data-bucket="2024-02-29"]').getAttribute("data-tip-body"), "1 条记录");
  await log.locator("[data-move]").click();
  assert.equal(await p.locator("#recordSubmitted").innerText(), "2024-03-01 09:00:00");
  await date.fill("2024-03-01");
  await save.click();
  await edit.waitFor();
  assert.equal(await edit.getAttribute("data-move"), row.id);
  assert.equal(await p.locator("#logBody [data-level='4']").count(), 6);
  assert.equal(await log.locator(".is-backfill").count(), 0);
  assert.equal(await p.locator('#entryDayOptions [data-day-offset="2"]').getAttribute("aria-pressed"), "true");
});

test("窄屏三语下长问题、选项、管理操作和补记菜单在可视范围内", async t => {
  const p = await openApp(t, undefined, now, baseUrl, { viewport: { width: 320, height: 640 }, hasTouch: true });
  const long = "A".repeat(80);
  await p.locator("#manageCustomStatus").click();
  await p.locator("#addCustomStatus").click();
  await p.locator("#customTitle").fill(long);
  await pickMenu(p.locator("#customTemplate"), "ordinal5");
  await p.locator("#customOptions input").first().fill(long);
  await p.locator("#customSave").click();
  await p.locator("#closeCustomManager").click();
  await p.locator("#customQuestions button").first().tap();
  await selectAll(p);
  await p.locator(".btn-primary").tap();
  await p.locator("#logBody .custom-detail").waitFor();
  await p.locator("#entryDayMoreBtn").tap();
  await p.locator('#entryDayMenu [data-day-offset="7"]').tap();
  const fits = selector => p.locator(selector).evaluateAll(nodes => nodes.every(node => {
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.left >= -1 && rect.right <= innerWidth + 1 && node.scrollWidth <= node.clientWidth + 1;
  }));
  for (const lang of ["en", "ja", "zh"]) {
    await openSettings(p);
    await p.locator(`[data-lang-choice="${lang}"]`).click();
    await p.locator("#manageCustomSettings").click();
    assert.ok(await fits("#customManager, #customManagerList, #customManagerList button"), lang);
    await p.locator('[data-status-action=edit]').click();
    assert.ok(await fits("#customDialog, #customForm, .custom-option-editor"), lang);
    await p.locator("#customCancel").click();
    await p.locator("#closeCustomManager").click();
    await closeSettings(p);
    assert.ok(await fits("#customEntry, .custom-choices button, #logTable, #entryDayOptions button, .btn-primary"), lang);
    await p.locator("#entryDayMoreBtn").tap();
    const menu = await p.locator("#entryDayMenu").boundingBox();
    assert.ok(menu.y >= 0 && menu.y + menu.height <= 640 && menu.x >= 0 && menu.x + menu.width <= 320, lang);
    await p.keyboard.press("Escape");
    await p.locator("[data-nav=month]").click();
    assert.ok(await fits("#customTrend, #customResults, .custom-distribution li"), lang);
    await p.locator("[data-nav=entry]").click();
  }
});

test("窄屏中程度量表按日平均，类别按次累计，删除后重算", async t => {
  const p = await openApp(t, null, now, baseUrl, { viewport: { width: 360, height: 740 } });
  async function create(title, preset) {
    await p.locator("#manageCustomStatus").click();
    await p.locator("#addCustomStatus").click();
    await p.locator("#customTitle").fill(title);
    await pickMenu(p.locator("#customTemplate"), preset);
  }
  const save = async () => {
    await p.locator("#customForm [type=submit]").click();
    await p.locator("#customDialog").waitFor({ state: "hidden" });
    await p.locator("#closeCustomManager").click();
  };
  await create("口味", "ordinal3");
  await p.locator("#customShades").click();
  await save();
  await create("主食", "category");
  await p.locator("#customMore").click();
  const labels = p.locator("#customOptions input");
  for (const [i, label] of ["米饭", "面包", "面条"].entries()) await labels.nth(i).fill(label);
  await save();
  const questions = p.locator("#customQuestions fieldset");
  for (const choice of [0, 2]) {
    await selectAll(p);
    await questions.nth(0).locator("button").nth(choice).click();
    await questions.nth(1).locator("button").first().click();
    await p.locator("#entryForm [type=submit]").click();
    await p.waitForFunction(() => document.querySelectorAll("#customQuestions [aria-pressed=true]").length === 0);
  }
  await p.locator('[data-nav=week]:visible').click();
  const picker = p.locator("#customPicker");
  await pickMenu(picker, { label: "主食" });
  assert.match(await p.locator("#customResults li").first().innerText(), /2 条 · 100%/);
  assert.equal(await p.locator("#customResults .custom-matrix .matrix-label").count(), 3);
  await pickMenu(picker, { label: "口味" });
  assert.equal(await p.locator('#customResults .custom-day[data-tip-head="2024-03-01"]').getAttribute("data-tip-body"), "2.00");
  assert.equal(await p.locator('#customResults .frequency-plot [data-bucket="2024-03-01"]').getAttribute("data-tip-body"), "2 条记录");
  await p.locator("#periodRecords summary").click();
  await p.locator("#periodLogBody [data-period-del]").first().click();
  await p.locator('#deleteDialog [value="delete"]').click();
  await p.waitForFunction(() => document.querySelectorAll("#periodLogBody [data-period-del]").length === 1);
  assert.equal(await p.locator('#customResults .custom-day[data-tip-head="2024-03-01"]').getAttribute("data-tip-body"), "1.00");
  await pickMenu(picker, { label: "主食" });
  assert.match(await p.locator("#customResults li").first().innerText(), /1 条 · 100%/);
});

test("自定义测试存档从录入到图表切换、对照、分布明细及窄屏均可使用", async t => {
  const raw = await readFile(new URL("./fixtures/saltlog-custom-v6.json", import.meta.url), "utf8");
  const p = await openApp(t, null, new Date("2026-12-19T19:00:00+08:00"));
  await importText(p, raw, "导入 88 条，恢复 0 条（跳过 0 条） · 已合并自定义状态");
  assert.equal(await p.locator("#customEntryTitle, #customEntry h3, [data-move] svg").count(), 0);
  assert.equal(await p.locator("#customQuestions .scale").count(), 11);
  const first = p.locator("#customQuestions .scale").first();
  const standard = p.locator("#scales .scale").last();
  const bounds = await Promise.all([standard, first].map(row => row.locator(".scale-options").boundingBox()));
  assert.ok(Math.abs(bounds[0].x - bounds[1].x) < 1 && bounds[0].height === bounds[1].height);
  await first.locator("button").first().press("ArrowRight");
  assert.equal(await first.locator("button").last().getAttribute("aria-pressed"), "true");
  await first.locator("button").last().click();
  assert.equal(await first.locator('[aria-pressed="true"]').count(), 0);
  const checkManagement = async () => {
    await openSettings(p);
    const button = await p.locator("#manageCustomSettings").boundingBox();
    const track = await p.locator("#customToggle + .switch-track").boundingBox();
    assert.equal(button.height, track.height);
    assert.ok(Math.abs(button.y - track.y) < 1);
    await closeSettings(p);
  };
  await checkManagement();
  const chart = title => p.locator(".custom-chart").filter({ has: p.locator("h4", { hasText: title }) }).first();
  assert.equal(await p.locator(".custom-chart").count(), 12);
  assert.equal(await chart("睡眠质量").locator(".day-range").count(), 6);
  assert.deepEqual(await chart("睡眠质量").locator(".plot text").allTextContents().then(v => v.slice(-3)), ["1", "2", "3"]);
  assert.equal(await chart("主要活动").locator(".series").count(), 5);
  assert.equal(await chart("户外活动").locator(".series").count(), 1);
  await pickMenu(p.locator("#customCompare"), { label: "睡眠质量" });
  await pickMenu(p.locator("#customCompare"), { aria: "主要活动 · 运动" });
  assert.equal(await p.locator("#comparisonPlot .series").count(), 4);
  assert.match(await p.locator("#comparisonPlot [data-bucket]").first().getAttribute("data-tip-body"), /睡眠质量 \d+\.\d+\/3.*主要活动 · 运动 \d+%/);
  await p.reload();
  await p.waitForSelector("#comparisonPlot .series[data-custom-color]");
  assert.equal(await p.locator("#comparisonPlot .series").count(), 4);
  const picker = p.locator("#customPicker");
  await p.locator("#customOverview summary").click();
  assert.equal(await p.locator("#customOverview .dist-row").count(), 12);
  await p.locator("#customOverview .dist-name").filter({ hasText: "户外活动" }).click();
  assert.equal(await picker.locator(".menu-trigger .menu-label").innerText(), "户外活动");
  assert.equal(await p.locator("#customResults .cross-row[data-key]").count(), 7);
  assert.ok(await p.locator("#customResults .custom-vs .dist-week").count() === 2);
  assert.ok(await p.locator("#customCross").isVisible());
  assert.ok(await p.locator("#customCross .cross-pair-row").count() >= 2);
  await pickMenu(p.locator("#customCrossPicker"), { label: "睡眠质量" });
  assert.equal(await p.locator("#customCrossPicker .menu-trigger .menu-label").innerText(), "睡眠质量");
  assert.equal(await p.locator("#customCross .cross-pair-row").count(), 2);
  const period = await p.locator("#periodLabel").innerText();
  for (const menu of [picker, p.locator("#customCrossPicker")]) {
    const options = await menu.locator('[role="option"] .menu-label').allTextContents();
    const label = menu.locator(".menu-trigger .menu-label");
    const original = await label.innerText();
    await menu.locator(".step").last().click();
    assert.equal(await label.innerText(), options[(options.indexOf(original) + 1) % options.length]);
    await menu.locator(".menu-trigger").press("ArrowLeft");
    assert.equal(await label.innerText(), original);
    assert.ok(await menu.locator(".menu-pop").isHidden());
    assert.equal(await p.locator("#periodLabel").innerText(), period);
  }
  const targets = await p.locator('#customCrossPicker [role="option"] .menu-label').allTextContents();
  assert.ok(!targets.includes("户外活动"));
  await p.locator("#editCustom").click();
  await p.locator("#customDialog").waitFor({ state: "visible" });
  await p.locator("#customOptions .swatch-picker .menu-trigger").first().click();
  await p.locator("#customOptions .swatch-picker .menu-pop").first().waitFor({ state: "visible" });
  await p.keyboard.press("Escape");
  await p.locator("#customOptions .swatch-picker .menu-pop").first().waitFor({ state: "hidden" });
  assert.equal(await p.locator("#customDialog").isVisible(), true);
  await p.locator("#customCancel").click();
  await p.locator("#customResults .dist-history summary").click();
  assert.equal(await p.locator("#customResults .dist-history .dist-week").count(), 4);
  await p.locator("#customResults .custom-distribution button").first().click();
  assert.equal(await p.locator("#ratingTitle").innerText(), "户外活动 · 有");
  assert.equal(await p.locator("#ratingDialog .rating-custom.is-selected").count(), 2);
  await p.keyboard.press("Escape");
  await chart("主要活动").locator("h4 button").click();
  assert.equal(await picker.locator(".menu-trigger .menu-label").innerText(), "主要活动");
  assert.equal(await p.locator(".custom-matrix .matrix-label").count(), 5);
  await p.locator('#trendChartType [data-value="bar"]').click();
  assert.equal(await chart("主要活动").locator(".custom-stack").count(), 12);
  assert.equal(await chart("心情").locator(".overall-bar").count(), 6);
  await p.locator('#tabs [data-view="month"]').click();
  assert.equal(await chart("心情").locator("path.ma").count(), 1);
  await p.locator('#trendChartType [data-value="line"]').click();
  assert.ok(await chart("心情").locator("circle.raw").count() > 12);
  await p.locator('#tabs [data-view="year"]').click();
  for (const type of ["line", "bar", "heatmap", "stripe"]) {
    await p.locator(`#trendChartType [data-value="${type}"]`).click();
    const selector = ["stripe", "heatmap"].includes(type) ? `.${type}-plot` : `[data-type="${type}"]`;
    assert.equal(await p.locator(`.custom-chart svg${selector}`).count(), 12);
    assert.equal(await p.locator(".custom-chart").evaluateAll(nodes => nodes.some(n => /NaN|undefined|Infinity/.test(n.innerHTML))), false);
    if (type === "heatmap" || type === "stripe") {
      assert.equal(await chart("主要活动").locator('[data-bucket="2026-12-18"] rect').count(), 2);
    }
  }
  await p.setViewportSize({ width: 320, height: 720 });
  await p.locator('[data-nav="entry"]').click();
  await checkManagement();
  assert.equal(await p.locator("#logBody [data-move]").first().innerText(), "改期");
  assert.equal(await first.locator("button").evaluateAll(nodes => new Set(nodes.map(n => n.offsetTop)).size), 1);
  await p.locator('[data-nav="week"]').click();
  await pickMenu(picker, { label: "主要活动" });
  await picker.locator(".menu-trigger").click();
  const popBox = await picker.locator(".menu-pop").boundingBox();
  assert.ok(popBox.x >= 0 && popBox.x + popBox.width <= 320 && popBox.y >= 0 && popBox.y + popBox.height <= 720);
  await p.keyboard.press("Escape");
  assert.ok(await p.locator("#customTrend, #customResults, #customCross, .custom-chart, #compareControls, #customQuestions").evaluateAll(nodes =>
    nodes.every(n => n.scrollWidth <= n.clientWidth + 1)));
  await p.locator("#customResults .custom-distribution button").first().click();
  assert.equal(await p.locator("#ratingDialog .rating-custom.is-selected").count(), 2);
  await p.keyboard.press("Escape");
});

test("Android 端自定义状态下拉菜单、交叉对照图表、软键盘缩放与系统返回键多层关闭", async t => {
  const fixture = await readFile(new URL("./fixtures/saltlog-custom-v6.json", import.meta.url), "utf8");
  const p = await openApp(t, [
    `window.__SEED__ = ${fixture};`,
    () => {
      window.backListeners = [];
      window.__TAURI__ = {
        core: {
          invoke: async (cmd, args) => {
            if (cmd === "get_sync_config") return { configured: false, auto: true };
            if (cmd === "load_ui_preferences") return { preferences: args?.legacy ?? {} };
            if (cmd === "save_ui_preferences") return null;
            if (cmd === "load_records") return { ...window.__SEED__, platform: "android", dataDir: "/private", revision: 1 };
            throw new Error(`unexpected: ${cmd}`);
          }
        },
        app: {
          onBackButtonPress: async cb => {
            const entry = { cb, active: true };
            window.backListeners.push(entry);
            return { unregister: async () => { entry.active = false; } };
          }
        }
      };
    }
  ], new Date("2026-12-19T19:00:00+08:00"), baseUrl, { hasTouch: true, viewport: { width: 360, height: 740 } });

  assert.equal(await p.evaluate(() => document.documentElement.dataset.platform), "android");
  assert.equal(await p.evaluate(() => document.documentElement.dataset.layout), "mobile");
  await p.locator('[data-nav="week"]').tap();

  // 触控目标尺寸达标（>= 44px）
  for (const selector of ["#customPicker .menu-trigger", "#editCustom", "#archiveCustom", "#customCrossPicker .menu-trigger"]) {
    const box = await p.locator(selector).boundingBox();
    assert.ok(box.height >= 44, `${selector} height=${box.height}`);
  }
  assert.ok((await p.locator("#editCustom").boundingBox()).width >= 44);
  assert.ok((await p.locator("#archiveCustom").boundingBox()).width >= 44);
  for (const selector of ["#customPicker", "#customCrossPicker"]) {
    const menu = p.locator(selector);
    const label = menu.locator(".menu-trigger .menu-label");
    const original = await label.innerText();
    const prev = menu.locator(".step").first();
    const box = await prev.boundingBox();
    assert.ok(box.height >= 44 && box.width >= 44);
    await prev.tap();
    assert.notEqual(await label.innerText(), original);
    await menu.locator(".step").last().tap();
    assert.equal(await label.innerText(), original);
  }

  // 轻触对照六项指标轨道弹出整行对比触控浮层，打开菜单后自动关闭浮层
  const track = p.locator("#customResults .cross-track").first();
  await track.scrollIntoViewIfNeeded();
  await track.tap({ position: { x: 10, y: 14 } });
  await p.waitForSelector("#tooltip:not([hidden])");
  assert.equal(await p.locator("#tooltip").evaluate(el => el.classList.contains("is-touch")), true);
  assert.match(await p.locator("#tooltip").innerText(), /本期全部/);
  await p.locator("#customCrossPicker .menu-trigger").tap();
  await p.locator("#customCrossPicker .menu-pop").waitFor({ state: "visible" });
  assert.equal(await p.locator("#tooltip").isHidden(), true);

  // 模拟 Android 软键盘收起触发 resize：菜单不应被误关，且仍保持在可视区内
  await p.evaluate(() => window.dispatchEvent(new Event("resize")));
  assert.equal(await p.locator("#customCrossPicker .menu-pop").isVisible(), true);
  const crossPopBox = await p.locator("#customCrossPicker .menu-pop").boundingBox();
  assert.ok(crossPopBox.x >= 0 && crossPopBox.x + crossPopBox.width <= 360 && crossPopBox.y >= 0 && crossPopBox.y + crossPopBox.height <= 740);

  // 系统返回键先关下拉菜单
  await p.waitForFunction(() => window.backListeners.some(l => l.active));
  await p.evaluate(() => window.backListeners.find(l => l.active).cb());
  await p.locator("#customCrossPicker .menu-pop").waitFor({ state: "hidden" });
  await p.waitForFunction(() => window.backListeners.every(l => !l.active));

  // 走势区点编辑 -> 打开 5x2 配色板 -> 系统返回键先关色板、再关编辑弹窗（LIFO）
  await p.locator("#editCustom").tap();
  await p.locator("#customDialog").waitFor({ state: "visible" });
  await p.locator("#customOptions .swatch-picker .menu-trigger").first().tap();
  const swatchPop = p.locator("#customOptions .swatch-picker .menu-pop").first();
  await swatchPop.waitFor({ state: "visible" });
  const swatchBox = await swatchPop.boundingBox();
  assert.ok(swatchBox.x >= 0 && swatchBox.x + swatchBox.width <= 360 && swatchBox.y >= 0 && swatchBox.y + swatchBox.height <= 740);
  await p.evaluate(() => window.backListeners.find(l => l.active).cb());
  await swatchPop.waitFor({ state: "hidden" });
  assert.equal(await p.locator("#customDialog").isVisible(), true);
  await p.evaluate(() => window.backListeners.find(l => l.active).cb());
  await p.locator("#customDialog").waitFor({ state: "hidden" });
  await p.waitForFunction(() => window.backListeners.every(l => !l.active));

  // Android 横屏（844x390）下自定义趋势与交叉对照无横向溢出，弹层位于视口内
  await p.setViewportSize({ width: 844, height: 390 });
  await p.waitForFunction(() => document.querySelector("#compositePlot svg")?.viewBox.baseVal.width > 500);
  assert.ok(await p.locator("#customTrend, #customResults, #customCross, #compareControls").evaluateAll(nodes =>
    nodes.every(n => n.scrollWidth <= n.clientWidth + 1)));
  await p.locator("#customCompare .menu-trigger").tap();
  const cmpPop = p.locator("#customCompare .menu-pop");
  await cmpPop.waitFor({ state: "visible" });
  const cmpBox = await cmpPop.boundingBox();
  assert.ok(cmpBox.x >= 0 && cmpBox.x + cmpBox.width <= 844 && cmpBox.y >= 0 && cmpBox.y + cmpBox.height <= 390);
  await p.evaluate(() => window.backListeners.find(l => l.active).cb());
  await cmpPop.waitFor({ state: "hidden" });
});

test("空档、六项选择、快捷提交、今日快照、刷新、删除与取消", async t => {
  const p = await openApp(t);
  assert.equal(await p.locator("#logEmpty").isVisible(), true);
  assert.equal(await p.locator("#openDirBtn").isVisible(), false);
  assert.match(await p.locator("#snapshotPanel").innerText(), /提交首条记录/);
  await p.locator(".btn-primary").click();
  assert.match(await p.locator("#feedback").innerText(), /尚未选择/);

  const opt = p.locator('[data-key="mental"] [data-value="2"]');
  assert.deepEqual(await p.locator('[data-key="mental"] .opt').allInnerTexts(), ["很差", "较差", "一般", "良好", "优秀"]);
  assert.equal(await p.locator('[data-key="anxiety"] .scale-label').innerText(), "负面思维");
  assert.deepEqual(await p.locator('.scale[data-key="anxiety"] .opt').allInnerTexts(), ["很多", "较多", "中等", "很少", "无"]);
  await opt.click();
  await opt.click();
  assert.equal(await opt.getAttribute("aria-checked"), "false");

  await selectAll(p);
  await p.keyboard.press("ArrowRight");
  assert.equal(await p.locator('[data-key="free"] [aria-checked="true"]').getAttribute("data-value"), "4");
  assert.equal(await p.locator("#trendSection").isVisible(), true);

  await p.keyboard.press("Control+Enter");
  await p.waitForSelector("[data-del]");
  await p.reload();
  await p.waitForSelector("[data-del]");
  assert.equal(await p.locator("#statTotal").innerText(), "1 条");
  assert.equal(await p.locator("#statComposite").innerText(), "3.00");
  assert.equal(await p.locator("#snapshotPanel .snap-score").innerText(), "3.00");
  assert.equal(await p.locator("#logBody td").nth(6).innerText(), "较多");
  assert.equal(await p.locator("#logBody :is([data-tip-head], [title])").count(), 0);
  for (const cell of await p.locator("#logBody tr").first().locator("td").all()) {
    await cell.hover();
    assert.equal(await p.locator("#tooltip").isHidden(), true);
  }

  await p.locator("[data-del]").click();
  await p.keyboard.press("Escape");
  assert.equal(await p.locator("[data-del]").count(), 1);
  await p.locator("[data-del]").click();
  await p.locator('[value="delete"]').click();
  await p.waitForSelector("#logEmpty", { state: "visible" });
  await p.reload();
  assert.equal(await p.locator("#statTotal").innerText(), "0 条");
  assert.equal(await p.locator("#statComposite").innerText(), "–");
});

test("左侧抽屉、固定导航、主题和录入折叠在重开后按预期工作", async t => {
  const p = await openApp(t, undefined, now, baseUrl, { viewport: { width: 390, height: 844 } });
  assert.equal(await p.locator("#entrySection > :first-child").getAttribute("id"), "entryPanel");
  await importText(p, JSON.stringify([record("2024-03-01", 3, "today")]), "导入 1 条，恢复 0 条（跳过 0 条）");

  await p.locator("#entryFoldTrigger").click();
  await p.waitForFunction(() => JSON.parse(localStorage.getItem("saltlog-ui-v1"))?.entryCollapsed === true);
  await openSettings(p);
  const drawer = await p.locator("#settingsDialog").boundingBox();
  assert.equal(drawer.x, 0);
  await p.locator('[data-theme-choice="dark"]').click();
  await closeSettings(p);

  await p.locator('[data-nav="year"]').click();
  assert.equal(await p.locator("#entrySection").isHidden(), true);
  assert.equal(await p.locator("#trendTitle").innerText(), "年走势");
  const before = await p.locator(".sidebar").boundingBox();
  await p.locator("main").evaluate(node => { node.scrollTop = node.scrollHeight; });
  assert.ok(await p.locator("main").evaluate(node => node.scrollTop) > 0);
  assert.deepEqual(await p.locator(".sidebar").boundingBox(), before);
  await p.locator('[data-nav="month"]').click();
  assert.equal(await p.locator("main").evaluate(node => node.scrollTop), 0);
  assert.equal(await p.locator("#trendTitle").innerText(), "月走势");

  await p.reload();
  await p.waitForSelector('[data-del="today"]');
  assert.equal(await p.locator("#entrySection > :first-child").getAttribute("id"), "todayPanel");
  assert.equal(await p.locator("#entryForm").isVisible(), false);
  assert.equal(await p.locator("html").getAttribute("data-theme"), "dark");
  await openSettings(p);
  await p.locator('[data-theme-choice="light"]').click();
  await p.emulateMedia({ colorScheme: "dark" });
  assert.equal(await p.locator("html").getAttribute("data-theme"), "light");
  await p.locator('[data-theme-choice="system"]').click();
  assert.equal(await p.locator("html").getAttribute("data-theme"), "dark");
});

test("JSON 文件往返、旧数组、同时间记录、重复及无效行", async t => {
  const p = await openApp(t);
  const one = record("2024-03-01", 2, 'A "quoted"');
  const two = record("2024-03-01", 3);
  const three = record("2024-03-01", 4);
  const list = [one, two, three, one, { ...two, ts: 1e18 }, { ...two, work: 0 }];
  await importText(p, "\uFEFF" + JSON.stringify(list), "导入 3 条，恢复 0 条（跳过 3 条）");
  assert.equal(await p.locator("[data-del]").first().getAttribute("data-del"), one.id);

  await openSettings(p);
  const download = p.waitForEvent("download");
  await p.locator("#exportBtn").click();
  const file = await download;
  await closeSettings(p);
  assert.match(file.suggestedFilename(), /2024-03-01\.json$/);
  const chunks = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk);
  const archive = Buffer.concat(chunks).toString();
  assert.equal(JSON.parse(archive).records.length, 3);

  const fresh = await openApp(t);
  await importText(fresh, archive, "导入 3 条，恢复 0 条（跳过 0 条）");
  await importText(fresh, archive, "导入 0 条，恢复 0 条（跳过 3 条）");
  await importText(fresh, "{", "导入失败：格式不正确");
  await importText(fresh, '{"version":7,"records":[]}', "不支持此存档版本");
  assert.equal(await fresh.locator("#statTotal").innerText(), "3 条");
});

test("评分圆环按指标和周期统计，图例与扇区打开对应记录，近四周对齐所选周", async t => {
  const p = await openApp(t);
  const rows = [
    record("2024-02-24", 5, "last-week"),
    record("2024-02-29", 2, "leap-day", { anxiety: 1 }),
    ...Array.from({ length: 21 }, (_, i) => record("2024-03-01", 4, "march-" + i, {
      anxiety: 1, ts: +now - i * 1000
    }))
  ];
  await importText(p, JSON.stringify({ version: 3, records: rows }), "导入 23 条，恢复 0 条（跳过 0 条）");
  await p.locator('[data-nav="week"]').click();
  const center = p.locator(".dist-center strong");
  assert.equal(await center.innerText(), "3.91");
  assert.equal(await p.locator(".dist-center-sub").innerText(), "均值");
  assert.equal(await p.locator(".dist-legend i").first().evaluate(el => getComputedStyle(el).borderRadius), "2px");
  assert.equal(await p.locator(".dist-history summary").evaluate(el =>
    getComputedStyle(el).listStyleType === "none" && getComputedStyle(el, "::before").content !== "none"), true);
  assert.equal(await p.locator('.dist-legend [data-level="2"] .dist-percent').innerText(), "4.5%");
  assert.equal(await p.locator('.dist-legend [data-level="5"]').isDisabled(), true);
  await p.locator(".dist-history summary").click();
  await p.locator(".dist-week").first().waitFor();
  assert.deepEqual(await p.locator(".dist-week > span:last-child").allInnerTexts(), ["0 条", "0 条", "1 条", "22 条"]);
  assert.match(await p.locator(".dist-week-track").last().getAttribute("aria-label"), /良好 21 条/);
  await p.locator('#distMetric [data-value="anxiety"]').click();
  assert.equal(await center.innerText(), "1.00");
  assert.equal(await p.locator(".dist-reading").evaluate(node => node.getAnimations().length), 0);
  const legend = p.locator('.dist-legend button[data-level="1"]');
  assert.match(await legend.innerText(), /很多[\s\S]*100%/);
  assert.equal(await p.locator(".dist-sectors path").count(), 1);
  assert.match(await p.locator(".dist-week-track").last().getAttribute("aria-label"), /很多 22 条/);
  // Keyboard arrow keys on the metric bar switch metrics without shifting the period.
  await p.locator('#distMetric [data-value="anxiety"]').focus();
  await p.keyboard.press("ArrowRight");
  assert.equal(await p.locator("#distMetric").getAttribute("data-value"), "work");
  assert.equal(await center.innerText(), "3.91");
  await p.keyboard.press("ArrowLeft");
  assert.equal(await p.locator("#distMetric").getAttribute("data-value"), "anxiety");
  assert.equal(await center.innerText(), "1.00");

  // A real pointer hit on the full circle, including when the rest of the levels are empty.
  const ring = p.locator(".dist-dial svg");
  await ring.scrollIntoViewIfNeeded();
  const box = await ring.boundingBox();
  await p.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.5);
  assert.match(await p.locator("#ratingTitle").innerText(), /负面思维.*1 档.*很多/);
  assert.equal(await p.locator(".rating-entries li").count(), 20);
  assert.equal(await p.locator(".rating-entries time").first().innerText(), "2024-03-01 12:00:00");
  await p.locator('.rating-pages [data-step="1"]').click();
  assert.equal(await p.locator(".rating-entries li").count(), 2);
  assert.equal(await p.locator(".rating-entries time").last().innerText(), "2024-02-29 09:00:00");
  await p.keyboard.press("ArrowLeft");
  assert.equal(await center.innerText(), "1.00");
  await p.keyboard.press("Escape");
  assert.equal(await legend.evaluate(b => b === document.activeElement), true);
  await p.keyboard.press("Enter");
  assert.equal(await p.locator(".rating-entries li").count(), 20);
  await p.keyboard.press("Escape");
  await p.locator("#prevBtn").click();
  assert.deepEqual(await p.locator(".dist-week > span:last-child").allInnerTexts(), ["0 条", "0 条", "0 条", "1 条"]);
  await p.locator("#currentBtn").click();
  await p.locator('#tabs [data-view="month"]').click();
  assert.equal(await center.innerText(), "1.00");
  assert.ok(await p.locator(".dist-history").isHidden());
  await p.locator("#prevBtn").click();
  assert.equal(await center.innerText(), "3.00");
  await p.locator("#prevBtn").click();
  assert.equal(await center.innerText(), "–");
  assert.ok(await p.locator(".dist-legend button").evaluateAll(nodes => nodes.every(b => b.disabled)));
  assert.equal(await p.locator(".dist-sectors path").count(), 0);

  await p.emulateMedia({ reducedMotion: "no-preference" });
  await p.locator("#currentBtn").click();
  for (const key of ["mental", "study", "free"]) await p.locator(`#distMetric [data-value="${key}"]`).click();
  const freeRating = p.locator('.dist-legend button[data-level="4"]');
  await freeRating.click();
  assert.match(await p.locator("#ratingTitle").innerText(), /自由时间.*较多/);
  await p.locator("#ratingDialog .settings-close").click();
  await p.locator("#ratingDialog").waitFor({ state: "hidden" });
  assert.equal(await freeRating.evaluate(b => b === document.activeElement), true);

  // Switch to six-metric overview and click a metric row name to return directly to its ring.
  await p.locator('#distMode [data-value="all"]').click();
  assert.ok(await p.locator("#distMetric").isHidden());
  assert.ok(await p.locator(".dist-overview").isVisible());
  await p.locator('.dist-overview .dist-name[data-metric="study"]').click();
  assert.equal(await p.locator("#distMode").getAttribute("data-value"), "ring");
  assert.equal(await p.locator("#distMetric").getAttribute("data-value"), "study");
  assert.ok(await p.locator(".dist-reading").isVisible());
});

test("周走势、综合指数、多指标对照、月走势、年条纹图和日期边界", async t => {
  const p = await openApp(t);
  const rows = [
    record("2024-01-05", 1, "jan"),
    record("2024-02-22", 1, "prev"),
    record("2024-02-28", 2, "wed", { mental: 2, anxiety: 4 }),
    record("2024-02-29", 3, "leap", { mental: 3, anxiety: 3 }),
    record("2024-03-01", 3, "fri1", { mental: 3, anxiety: 3 }),
    { ...record("2024-03-01", 5, "fri2", { mental: 5, anxiety: 1 }), ts: Date.parse("2024-03-01T15:00:00+08:00") }
  ];
  await importText(p, JSON.stringify(rows), "导入 6 条，恢复 0 条（跳过 0 条）");

  // 今日状态卡较 7 日均值差
  assert.equal(await p.locator("#snapshotPanel .snap-row").count(), 7); // 1 head + 6 metrics
  assert.match(await p.locator("#snapshotPanel .snap-hero").innerText(), /改善/);

  await p.locator('[data-nav="week"]').click();
  assert.equal(await p.locator("#periodCount").innerText(), "共 4 条");
  assert.equal(await p.locator("#coverage").innerText(), "覆盖 3 天");
  assert.equal(await p.locator(".frequency-bar").count(), 3);
  assert.equal(await p.locator(".frequency-plot g[data-tip-head]").nth(4).getAttribute("data-tip-body"), "2 条记录");

  // 综合状态指数曲线渲染
  assert.equal(await p.locator("#compositePlot .pt").count(), 3);
  assert.match(await p.locator("#compositeStats").innerText(), /改善/);

  const tag = key => p.locator(`#compareControls [data-key="${key}"]`);
  assert.equal(await p.locator("#compareControls button").count(), 6);
  assert.equal(await p.locator("#comparisonPlot .series").count(), 2);
  assert.equal(await p.locator("#compareCorr").innerText(), "r = 1.00");
  const detailAndSnapshot = await p.locator("#charts svg, #snapshotPanel svg").elementHandles();
  await tag("anxiety").click();
  for (const svg of detailAndSnapshot) assert.ok(await svg.evaluate(node => node.isConnected));
  assert.equal(await p.locator("#comparisonPlot .series").count(), 3);
  assert.ok(await p.locator("#compareCorr").isHidden());
  await tag("physical").click();
  assert.equal(await p.locator("#compareCorr").innerText(), "r = 1.00");
  for (const key of ["physical", "work", "study", "free"]) await tag(key).click();
  assert.equal(await p.locator("#comparisonPlot .series").count(), 6);
  assert.ok(await p.locator("#compareCorr").isHidden());
  await p.locator('#comparisonPlot [data-bucket="2024-03-01"]').hover();
  assert.match(await p.locator("#tooltip").innerText(), /精神 4.00.*身体 4.00.*负面思维 4.00.*工作.*学习.*自由时间.*2 条/s);

  // 评分分布三套独立色阶（身心状态 / 工作学习紫系 / 自由时间水青）
  await p.locator('#distMode [data-value="all"]').click();
  assert.equal(await p.locator(".dist-row").first().locator(".shade-3").evaluate(e => e.style.width), "50%");
  const shades = await p.locator(".dist-row").evaluateAll(nodes => nodes.map(node => {
    const style = getComputedStyle(node);
    return ["--h1", "--h2", "--h3", "--h4", "--h5"].map(key => style.getPropertyValue(key).trim());
  }));
  assert.deepEqual(shades[0], shades[1]);
  assert.deepEqual(shades[0], shades[2]);
  assert.deepEqual(shades[3], shades[4], "工作与学习应共用紫色系色阶");
  assert.notDeepEqual(shades[3], shades[0], "工作学习色阶应与身心状态区分");
  assert.notDeepEqual(shades[3], shades[5], "工作学习色阶应与自由时间水青区分");
  assert.notDeepEqual(shades[0], shades[5], "自由时间水青色阶应与身心状态区分");

  // 周视图 dot-range：日内区间竖线与单日明细浮层
  const firstChart = p.locator(".chart").first();
  assert.equal(await firstChart.locator(".range-stem").count(), 1);
  const stats = firstChart.locator("dd");
  assert.deepEqual(await stats.allTextContents(), ["3.25", "改善 +2.25"]);
  assert.equal(await p.locator('.chart[data-kind="neutral"] .delta-neutral').innerText(), "增多 +2.25");
  await firstChart.locator(".day-range").last().hover();
  assert.match(await p.locator("#tooltip").innerText(), /区间 3–5[\s\S]*09:00:00[\s\S]*15:00:00/);

  await p.reload();
  await p.waitForSelector("#comparisonPlot .series");
  assert.equal(await p.locator(".compare-tag[aria-pressed=true]").count(), 6);
  for (const key of fields) await tag(key).click();
  assert.equal(await p.locator("#comparisonPlot .empty").innerText(), "请至少选择一项指标");
  assert.ok(await p.locator("#compareCorr").isHidden());
  await openSettings(p);
  await p.locator('[data-lang-choice="en"]').click();
  await closeSettings(p);
  assert.equal(await tag("anxiety").innerText(), "Negative");
  assert.equal(await p.locator("#comparisonPlot .empty").innerText(), "Select at least one metric");
  await openSettings(p);
  await p.locator('[data-lang-choice="zh"]').click();
  await closeSettings(p);
  await tag("study").click();
  assert.equal(await p.locator("#comparisonPlot .series").count(), 1);

  // 频次柱悬停
  await p.locator(".frequency-bar").last().hover();
  await p.waitForSelector("#tooltip:not([hidden])");
  assert.match(await p.locator("#tooltip").innerText(), /2 条记录/);

  // 月视图与闰年 2 月
  await p.locator('[data-nav="month"]').click();
  assert.equal(await p.locator("#periodCount").innerText(), "共 2 条");
  assert.equal(await p.locator(".chart").first().locator("path.ma").count(), 1);
  await p.locator("#periodLabel").click();
  await p.locator("#periodMenu button").filter({ hasText: "2024年2月" }).click();
  assert.match(await p.locator("#periodLabel").innerText(), /2024年2月/);
  assert.equal(await p.locator(".frequency-plot g[data-tip-head]").count(), 29);
  const metricPaths = await p.locator("#charts .chart path.line").evaluateAll(nodes => nodes.map(node => node.getAttribute("d")));
  assert.equal(metricPaths.length, 6);
  assert.ok(metricPaths.every(d => d.includes("L")), "2 月 28 和 29 日的日均分应连成折线");
  assert.equal(await p.locator("#charts .chart path.ma").count(), 0);
  await p.locator('.frequency-plot [data-bucket="2024-02-29"] .frequency-bar').hover();
  assert.match(await p.locator("#tooltip").innerText(), /2024-02-29[\s\S]*09:00:00/);
  await p.locator("#periodLabel").click();
  await p.keyboard.press("Escape");
  assert.equal(await p.locator("#periodMenu").isVisible(), false);
  await p.keyboard.press("ArrowRight");
  assert.equal(await p.locator("#nextBtn").isDisabled(), true);
  await p.keyboard.press("ArrowLeft");
  await p.keyboard.press("t");
  assert.match(await p.locator("#periodLabel").innerText(), /2024年3月/);

  // 年视图条纹图（366 天）
  await p.keyboard.press("y");
  assert.equal(await p.locator(".frequency-plot g[data-tip-head]").count(), 12);
  assert.equal(await p.locator(".chart").first().locator("rect[data-tip-head]").count(), 366);
  assert.equal(await p.locator(".chart").count(), 6);
  assert.equal(await p.locator("#periodCount").innerText(), "共 6 条");
  await p.locator('.chart').first().locator('[data-bucket="2024-02-29"]').hover();
  assert.match(await p.locator("#tooltip").innerText(), /09:00:00　一般/);

  await p.locator("#prevBtn").click();
  assert.equal(await p.locator("#comparisonPlot .empty").isVisible(), true);
  await p.locator("#currentBtn").click();
  await p.keyboard.press("m");
  await p.keyboard.press("w");
  await p.keyboard.press("n");
  assert.equal(await p.locator(".nav-item.is-on").getAttribute("data-nav"), "entry");
});

test("走势全局 SVG 图表切换作用于总体与六项分指标，按周期聚合并记住偏好", async t => {
  const p = await openApp(t, undefined, now, baseUrl, {
    viewport: { width: 320, height: 740 },
    hasTouch: true
  });
  await p.locator('[data-nav="week"]').click();
  const plot = p.locator("#overallPlot");
  const scoring = p.locator("#overallScoring");
  const chartType = p.locator("#trendChartType");
  const pickScoring = value => scoring.locator(`[data-value="${value}"]`).click();
  const pickChartType = value => chartType.locator(`[data-value="${value}"]`).click();

  assert.equal(await p.locator(".composite-title h3").innerText(), "状态指数");
  assert.equal(await p.locator(".formula-note").count(), 0, "状态指数与总体旁不应显示公式/模式小字提示");
  assert.equal(await p.locator('[data-i18n="stat.composite"]').first().innerText(), "今日指数");
  assert.equal(await p.locator(".detail-head h3").innerText(), "详细走势");
  assert.equal(await p.locator("#overallTitle").innerText(), "总体");
  const book = p.getByRole("button", { name: "总体评分说明" });
  assert.equal(await book.getAttribute("aria-expanded"), "false");
  await book.tap();
  assert.equal(await book.getAttribute("aria-expanded"), "true");
  assert.equal(await p.locator("#overallGuide dd:visible").count(), 6);
  assert.match(await p.locator("#overallGuide").innerText(), /空白日不补值并跳过/);
  assert.ok(await p.locator("#overallGuide").evaluate(el => el.scrollWidth <= el.clientWidth));
  await book.press("Enter");
  assert.ok(await p.locator("#overallGuide").isHidden());
  assert.equal(await p.locator(".overall-figure select").count(), 0, "总体应使用分段控件而非原生 select");
  assert.deepEqual(await scoring.locator(".overall-opt").allInnerTexts(), ["综合", "身心", "产出", "劳逸", "基线", "稳定"]);
  assert.equal(await chartType.locator('[data-value="stripe"]').isHidden(), true, "周/月视图隐藏条纹按钮");
  assert.equal(await chartType.locator('[data-value="heatmap"]').isHidden(), true, "周/月视图隐藏热力按钮");
  assert.deepEqual(await chartType.locator(".overall-opt:not([hidden])").allInnerTexts(), ["", ""], "图表按钮仅显示 SVG 图标不显示文字");
  assert.equal(await plot.innerText(), "本期暂无记录");
  assert.equal(await p.locator("#charts").innerText(), "", "空周期不应在下方重复显示暂无记录");
  assert.equal(await scoring.getAttribute("data-value"), "equal");
  assert.equal(await scoring.locator('[aria-pressed="true"]').getAttribute("data-value"), "equal");
  assert.equal(await chartType.getAttribute("data-value"), "line");
  assert.equal(await chartType.locator('[aria-pressed="true"]').getAttribute("data-value"), "line");

  // 透明底设计：外层容器与分段轨无实色卡片背景和卡片外框
  const surfaceCheck = await p.evaluate(() => {
    const fig = getComputedStyle(document.querySelector(".overall-figure"));
    const seg = getComputedStyle(document.querySelector("#overallScoring"));
    return {
      figBg: fig.backgroundColor,
      figBorderTop: fig.borderTopWidth,
      figBorderLeft: fig.borderLeftWidth,
      segBg: seg.backgroundColor
    };
  });
  assert.equal(surfaceCheck.figBg, "rgba(0, 0, 0, 0)");
  assert.equal(surfaceCheck.figBorderTop, "0px");
  assert.equal(surfaceCheck.figBorderLeft, "0px");
  assert.equal(surfaceCheck.segBg, "rgba(0, 0, 0, 0)");

  const rows = [
    record("2024-02-22", 1, "overall-prev"),
    record("2024-02-26", 1, "overall-low"),
    record("2024-02-29", 1, "overall-wellbeing", { mental: 5, physical: 5, anxiety: 5, free: 3 }),
    record("2024-03-01", 1, "overall-work", { work: 4, study: 4 }),
    { ...record("2024-03-01", 5, "overall-high"), ts: Date.parse("2024-03-01T15:00:00+08:00") }
  ];
  await importText(p, JSON.stringify({ version: 3, records: rows }), "导入 5 条，恢复 0 条（跳过 0 条）");
  assert.equal(await p.locator("#charts .chart").count(), 6);
  assert.equal(await p.locator("#overallStats dd").first().innerText(), "2.64");
  assert.match(await p.locator("#overallStats").innerText(), /较上周[\s\S]*改善 \+1\.64/);
  assert.equal(await plot.locator(".pt").count(), 3);
  assert.equal(await plot.locator("path.gap-link").count(), 1);
  assert.equal(await plot.locator("line.ref-line").count(), 1);
  assert.equal((await plot.locator("path.line").getAttribute("d")).match(/M/g).length, 2);

  // 键盘左右方向键在分段按钮组内切换，不误触发全局上一期/下一期翻页
  const labelBefore = await p.locator("#periodLabel").innerText();
  await scoring.locator('[data-value="equal"]').focus();
  await p.keyboard.press("ArrowRight");
  assert.equal(await scoring.getAttribute("data-value"), "wellbeing");
  assert.equal(await p.locator("#overallStats dd").first().innerText(), "3.00");
  assert.equal(await p.locator("#periodLabel").innerText(), labelBefore);

  await pickScoring("output");
  assert.equal(await p.locator("#overallStats dd").first().innerText(), "2.29");
  await pickScoring("rhythm");
  assert.equal(await p.locator("#overallStats dd").first().innerText(), "2.50");
  await pickChartType("bar");
  assert.equal(await plot.locator(".overall-bar").count(), 3);
  assert.equal(await plot.locator(".overall-bar-cap").count(), 3);
  assert.equal(await plot.locator("line.baseline").count(), 1);
  assert.equal(await p.locator("#charts .chart").first().locator(".overall-bar").count(), 3, "柱状图应全局应用到分指标图");
  assert.equal(await p.locator("#charts .chart .overall-bar").count(), 18, "6 项分指标均切换为柱状图");
  assert.ok(Number(await plot.locator(".overall-bar").first().getAttribute("height")) > 0);
  await plot.locator('[data-bucket="2024-02-29"] .overall-bar').tap();
  assert.match(await p.locator("#tooltip").innerText(), /均值 3\.00.*09:00:00\s+3\.00/s);

  await scoring.locator('[data-value="rhythm"]').focus();
  await p.keyboard.press("ArrowRight");
  assert.equal(await scoring.getAttribute("data-value"), "baseline");
  assert.match(await plot.innerText(), /历史数据不足/);
  assert.equal(await p.locator("#periodLabel").innerText(), labelBefore);
  await p.keyboard.press("ArrowRight");
  assert.equal(await scoring.getAttribute("data-value"), "stability");
  assert.equal(await p.locator("#overallStats dd").first().innerText(), "2.72");
  assert.equal(await plot.locator(".overall-bar").count(), 2, "稳定模式仅绘制近 14 日内满 3 个有记录日的日期");
  await p.keyboard.press("ArrowRight");
  assert.equal(await scoring.getAttribute("data-value"), "equal");
  await p.keyboard.press("ArrowLeft");
  assert.equal(await scoring.getAttribute("data-value"), "stability");

  await openSettings(p);
  await p.locator('[data-lang-choice="en"]').click();
  await closeSettings(p);
  await p.reload();
  await p.locator('[data-nav="week"]').click();
  assert.equal(await p.locator(".composite-title h3").innerText(), "State Index");
  assert.equal(await p.locator("#overallTitle").innerText(), "Overall");
  await p.getByRole("button", { name: "How overall scores work" }).click();
  assert.match(await p.locator("#overallGuide dd").last().innerText(), /5 − 2×σ/);
  assert.equal(await p.locator("#trendDetailTitle").innerText(), "Detailed Trends");
  assert.deepEqual(await scoring.locator(".overall-opt").allInnerTexts(), ["All", "Vital", "Output", "Pace", "Base", "Steady"]);
  assert.equal(await p.getByRole("group", { name: "Scoring method" }).getAttribute("data-value"), "stability");
  assert.equal(await p.getByRole("group", { name: "Chart type" }).getAttribute("data-value"), "bar");
  assert.match(await p.locator("#overallStats").innerText(), /vs Last Wk/);

  // 320px 下图表选择与标题同排，评分按钮换行后依然完整可用
  for (const lang of ["en", "zh"]) {
    await openSettings(p);
    await p.locator(`[data-lang-choice="${lang}"]`).click();
    await closeSettings(p);
    const fit320 = await p.evaluate(() => {
      const h = document.querySelector(".detail-head h3").getBoundingClientRect();
      const seg = document.querySelector("#trendChartType").getBoundingClientRect();
      const sc = document.querySelector("#overallScoring").getBoundingClientRect();
      return Math.abs(h.y + h.height / 2 - (seg.y + seg.height / 2)) < 8 &&
        seg.right <= window.innerWidth && sc.right <= window.innerWidth &&
        document.documentElement.scrollWidth <= window.innerWidth;
    });
    assert.equal(fit320, true, `320px ${lang} 模式下走势图表切换栏应单行齐平且零溢出`);
    await assertScoringControlsFit(p, `Android 320 ${lang}`);
    await assertDistControlsFit(p, `Android 320 ${lang}`);
  }

  // 月视图延续周/月柱状偏好并叠加 7 日移动均线，方向键跳过隐藏的年视图按钮
  await p.locator('[data-nav="month"]').click();
  assert.equal(await chartType.locator('[data-value="stripe"]').isHidden(), true);
  assert.equal(await chartType.locator('[data-value="heatmap"]').isHidden(), true);
  assert.equal(await plot.locator(".overall-bar").count(), 1);
  assert.equal(await plot.locator("path.ma").count(), 0, "稳定模式在近 7 日仅 2 个有效分日时不绘制虚假均线");
  await pickScoring("output");
  assert.equal(await plot.locator("path.ma").count(), 1, "总体月视图柱状模式满 3 个有效日时应叠加 7 日移动均线");
  assert.equal(await p.locator("#charts .chart").first().locator(".overall-bar").count(), 1);
  assert.equal(await p.locator("#charts .chart").first().locator("path.ma").count(), 1, "分指标月视图柱状模式应叠加 7 日移动均线");
  await chartType.locator('[data-value="bar"]').focus();
  await p.keyboard.press("ArrowRight");
  assert.equal(await chartType.getAttribute("data-value"), "line");
  await p.keyboard.press("ArrowRight");
  assert.equal(await chartType.getAttribute("data-value"), "bar");

  // 年视图显示全部 4 个纯 SVG 图标按钮（条纹 / 日历热力 / 折线 / 柱状）
  await p.locator('[data-nav="year"]').click();
  const visibleYearBtns = chartType.locator(".overall-opt:not([hidden])");
  assert.equal(await visibleYearBtns.count(), 4);
  assert.deepEqual(await visibleYearBtns.allInnerTexts(), ["", "", "", ""]);
  assert.equal(await chartType.getAttribute("data-value"), "stripe");
  assert.equal(await plot.isHidden(), true, "年视图条纹模式隐藏 12 月独立绘图区");
  assert.equal(await p.locator("#charts .overall-year-chart .stripe-plot").count(), 1);
  assert.equal(await p.locator("#charts .stripe-plot").count(), 7);

  await pickChartType("heatmap");
  assert.equal(await p.locator("#charts .overall-year-chart .heatmap-plot").count(), 1);
  assert.equal(await p.locator("#charts .heatmap-plot").count(), 7);

  // 横向滚动后切换评分方式应原地刷新色彩且保持 scrollLeft 不跳动
  await p.locator("#charts").evaluate(node => { node.scrollLeft = 120; });
  await pickScoring("equal");
  assert.equal(await p.locator("#charts").evaluate(node => node.scrollLeft), 120);
  assert.match(await p.locator('#charts .overall-year-chart [data-bucket="2024-02-29"]').getAttribute("data-tip-body"), /3\.20/);

  // 年视图图表形式组方向键循环 4 项（条纹 → 热力 → 折线 → 柱状），折线/柱状全局应用到全部 7 张图且取消横滚
  await chartType.locator('[data-value="heatmap"]').focus();
  await p.keyboard.press("ArrowRight");
  assert.equal(await chartType.getAttribute("data-value"), "line");
  assert.equal(await p.locator("#charts .overall-year-chart").count(), 0);
  assert.equal(await p.locator("#charts").getAttribute("data-year-scroll"), "false");
  assert.equal(await plot.locator(".pt").count(), 2);
  assert.equal(await p.locator("#charts .chart").first().locator(".pt").count(), 2, "年视图折线应全局应用到 6 项分指标");
  await p.keyboard.press("ArrowRight");
  assert.equal(await chartType.getAttribute("data-value"), "bar");
  assert.equal(await plot.locator(".overall-bar").count(), 2);
  assert.equal(await p.locator("#charts .chart").first().locator(".overall-bar").count(), 2, "年视图柱状应全局应用到 6 项分指标");

  // 刷新后仍保持周/月与年视图各自独立的图形偏好
  await p.reload();
  await p.locator('[data-nav="week"]').click();
  assert.equal(await chartType.getAttribute("data-value"), "bar");
  await p.locator('[data-nav="year"]').click();
  assert.equal(await chartType.getAttribute("data-value"), "bar");
  await pickChartType("heatmap");
  assert.equal(await p.evaluate(() => {
    const main = document.querySelector(".main");
    const card = document.querySelector(".overall-figure");
    return main.scrollWidth === main.clientWidth && card.scrollWidth === card.clientWidth;
  }), true);
});

test("劳逸评分边界、空年份统计与 PC/Android 年视图适配", async t => {
  const archetypes = [
    record("2024-01-05", 5, "rhythm-productive", { free: 3 }),
    record("2024-01-12", 5, "rhythm-rest", { work: 1, study: 1, free: 5 }),
    record("2024-01-20", 1, "rhythm-drained", { work: 1, study: 1, free: 1 }),
    record("2024-01-25", 1, "rhythm-burnout", { work: 5, study: 5, free: 1 })
  ];

  // 1. PC 端（1280px 与 860px 窄桌面）：劳逸边界、色阶/浮层、空年份对称统计与坐标对齐
  const pc = await openApp(t, undefined, now, baseUrl, { viewport: { width: 1280, height: 900 } });
  await importText(pc, JSON.stringify({ version: 3, records: archetypes }), "导入 4 条，恢复 0 条（跳过 0 条）");
  await pc.locator('[data-nav="year"]').click();

  assert.equal(await pc.locator('#trendChartType').getAttribute("data-value"), "stripe");
  assert.equal(await pc.locator('.overall-year-chart [data-bucket="2024-01-05"]').getAttribute("class"), "h5");
  assert.equal(await pc.locator('.overall-year-chart [data-bucket="2024-01-12"]').getAttribute("class"), "h4");
  assert.equal(await pc.locator('.overall-year-chart [data-bucket="2024-01-20"]').getAttribute("class"), "h1");

  await pc.locator('#overallScoring [data-value="rhythm"]').click();
  assert.equal(await pc.locator('.overall-year-chart [data-bucket="2024-01-05"]').getAttribute("class"), "h5");
  assert.equal(await pc.locator('.overall-year-chart [data-bucket="2024-01-12"]').getAttribute("class"), "h5");
  assert.equal(await pc.locator('.overall-year-chart [data-bucket="2024-01-20"]').getAttribute("class"), "h1");
  assert.equal(await pc.locator('.overall-year-chart [data-bucket="2024-01-25"]').getAttribute("class"), "h3");
  await pc.locator('.overall-year-chart [data-bucket="2024-01-20"]').hover();
  assert.match(await pc.locator("#tooltip").innerText(), /2024-01-20[\s\S]*日均 1\.00[\s\S]*09:00:00\s+1\.00/);

  // 历史不足时年条纹图与热力图对有记录日展示空色与“数据不足”提示，不报错
  await pc.locator('#overallScoring [data-value="baseline"]').click();
  assert.equal(await pc.locator('.overall-year-chart [data-bucket="2024-01-05"]').getAttribute("class"), "h-empty");
  await pc.locator('.overall-year-chart [data-bucket="2024-01-05"]').hover();
  assert.match(await pc.locator("#tooltip").innerText(), /2024-01-05[\s\S]*数据不足/);
  await pc.locator('#overallScoring [data-value="rhythm"]').click();

  // 切到折线核对中性 aria-label，再切回日历热力核对空年份统计栏
  await pc.locator('#trendChartType [data-value="line"]').click();
  assert.equal(await pc.locator("#overallPlot svg").getAttribute("aria-label"), "总体，评分 1 至 5");
  await pc.locator('#trendChartType [data-value="heatmap"]').click();

  await pc.locator("#prevBtn").click();
  assert.equal(await pc.locator("#overallStats").isVisible(), true, "空年份联动热力图时应与下方分项一致展示均值占位");
  assert.equal(await pc.locator("#overallStats dd").first().innerText(), "–");
  await pc.locator('#trendChartType [data-value="stripe"]').click();
  assert.equal(await pc.locator("#overallStats").isHidden(), true);
  assert.equal(await pc.locator("#overallPlot").innerText(), "本期暂无记录");

  // 回到 2024 校验宽/窄 PC 窗口标题行单行、坐标对齐与零溢出
  await pc.locator("#nextBtn").click();
  for (const width of [1280, 860]) {
    await pc.setViewportSize({ width, height: 860 });
    const pcLayout = await pc.evaluate(() => {
      const h = document.querySelector(".detail-head h3").getBoundingClientRect();
      const b = document.querySelector("#trendChartType").getBoundingClientRect();
      const o = document.querySelector(".overall-year-chart .stripe-frame").getBoundingClientRect();
      const m = document.querySelector("#charts .chart .stripe-frame").getBoundingClientRect();
      return {
        sameRow: Math.abs(h.y + h.height / 2 - (b.y + b.height / 2)) < 6,
        aligned: Math.abs(o.x - m.x) < 1 && Math.abs(o.width - m.width) < 1,
        noOverflow: document.documentElement.scrollWidth <= window.innerWidth
      };
    });
    assert.deepEqual(pcLayout, { sameRow: true, aligned: true, noOverflow: true });
  }

  // 2. Android 触控端（360px）：触控热区、联动热力图轻触浮层 + 返回键收起、横向滚动不误切页
  const droidCtx = await browser.newContext({ timezoneId: "Asia/Shanghai", reducedMotion: "reduce", viewport: { width: 360, height: 780 }, hasTouch: true });
  const ap = await droidCtx.newPage();
  const apErrors = [];
  ap.on("pageerror", e => apErrors.push(e.message));
  t.after(async () => { await droidCtx.close(); assert.deepEqual(apErrors, []); });
  await ap.clock.install({ time: now });
  await ap.addInitScript(seed => {
    window.backListeners = [];
    window.__TAURI__ = {
      core: { invoke: async cmd => {
        if (cmd === "get_sync_config") return { configured: false, auto: true };
        if (cmd === "load_records") return { version: 3, records: seed, platform: "android", dataDir: "/private" };
        throw new Error(`unexpected native command: ${cmd}`);
      } },
      app: {
        onBackButtonPress: async cb => {
          const entry = { cb, active: true };
          window.backListeners.push(entry);
          return { unregister: async () => { entry.active = false; } };
        }
      }
    };
  }, archetypes);
  await ap.goto(baseUrl);
  await ap.waitForFunction(() => !document.querySelector(".btn-primary").disabled);

  await ap.locator('[data-nav="year"]').click();
  await ap.locator('#overallScoring [data-value="rhythm"]').click();
  const androidMetrics = await ap.evaluate(() => {
    const typeOpt = document.querySelector('#trendChartType [data-value="heatmap"]').getBoundingClientRect();
    const opt = document.querySelector("#overallScoring .overall-opt").getBoundingClientRect();
    const main = document.querySelector(".main");
    return {
      platform: document.documentElement.dataset.platform,
      layout: document.documentElement.dataset.layout,
      typeW: Math.round(typeOpt.width),
      typeH: Math.round(typeOpt.height),
      optH: Math.round(opt.height),
      noOverflow: main.scrollWidth === main.clientWidth
    };
  });
  assert.equal(androidMetrics.platform, "android");
  assert.equal(androidMetrics.layout, "mobile");
  assert.ok(androidMetrics.typeW >= 36 && androidMetrics.typeH >= 36);
  assert.ok(androidMetrics.optH >= 36);
  assert.equal(androidMetrics.noOverflow, true);

  // 切到日历热力，轻触总体格子弹出浮层并由 Android 系统返回键关闭
  await ap.locator('#trendChartType [data-value="heatmap"]').click();
  const restCell = ap.locator('.overall-year-chart [data-bucket="2024-01-12"]');
  await restCell.scrollIntoViewIfNeeded();
  await restCell.tap();
  assert.match(await ap.locator("#tooltip").innerText(), /2024-01-12[\s\S]*日均 5\.00[\s\S]*09:00:00\s+5\.00/);
  await ap.waitForFunction(() => window.backListeners.some(l => l.active));
  await ap.evaluate(() => window.backListeners.find(l => l.active).cb());
  await ap.waitForFunction(() => document.querySelector("#tooltip").hidden);

  // 在总体年热力图上横向滑动应滚动图表而非切回月视图
  const cdp = await droidCtx.newCDPSession(ap);
  const box = await ap.locator(".overall-year-chart").boundingBox();
  const sy = Math.round(box.y + box.height / 2);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 260, y: sy }] });
  for (const f of [0.25, 0.6, 1]) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 260 - 130 * f, y: sy }] });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  assert.equal(await ap.locator('[data-nav][aria-current="page"]').getAttribute("data-nav"), "year");
  assert.ok(await ap.locator("#charts").evaluate(n => n.scrollLeft > 0));
});

test("年热力图适配 53/54 周、闰日、色阶、双语和刷新后的偏好", async t => {
  const p = await openApp(t);
  await importText(p, JSON.stringify({ version: 3, records: [
    record("2012-02-29", 4, "leap"), record("2024-03-01", 5, "today")
  ] }), "导入 2 条，恢复 0 条（跳过 0 条）");
  const heatmapBtn = p.locator('#trendChartType [data-value="heatmap"]');
  const stripeBtn = p.locator('#trendChartType [data-value="stripe"]');
  for (const view of ["week", "month"]) {
    await p.locator(`[data-nav="${view}"]`).click();
    assert.ok(await heatmapBtn.isHidden());
    assert.ok(await stripeBtn.isHidden());
  }
  await p.locator('[data-nav="year"]').click();
  assert.ok(await heatmapBtn.isVisible());
  assert.ok(await stripeBtn.isVisible());
  await heatmapBtn.click();
  assert.equal(await p.locator(".heatmap-plot").count(), 7);
  const first = p.locator(".heatmap-plot").first();
  assert.equal(await first.locator("rect").count(), 366);
  assert.equal(await first.locator(".heatmap-today").getAttribute("data-bucket"), "2024-03-01");
  assert.equal(await first.locator(".heatmap-future").first().getAttribute("data-bucket"), "2024-03-02");
  await p.locator("#prevBtn").click();
  assert.equal(await first.locator("rect").count(), 365);
  await p.locator("#periodLabel").click();
  await p.locator("#periodMenu button").filter({ hasText: "2012年" }).click();
  assert.equal(await first.locator("rect").evaluateAll(nodes => new Set(nodes.map(n => n.getAttribute("x"))).size), 54);
  const leap = p.locator('.chart[data-key="work"] .heatmap-plot [data-bucket="2012-02-29"]');
  assert.equal(await leap.getAttribute("class"), "h4");
  await leap.hover();
  assert.match(await p.locator("#tooltip").innerText(), /2012-02-29[\s\S]*日均 4.00[\s\S]*09:00:00/);
  await openSettings(p);
  await p.locator('[data-lang-choice="en"]').click();
  await closeSettings(p);
  assert.equal(await stripeBtn.getAttribute("aria-label"), "Yearly stripes");
  assert.equal(await heatmapBtn.getAttribute("aria-label"), "Calendar heatmap");
  assert.ok((await first.locator("text").allTextContents()).includes("Jan"));
  await p.reload();
  await p.locator('[data-nav="year"]').click();
  assert.equal(await p.locator(".heatmap-plot").count(), 7);
  await stripeBtn.click();
  assert.equal(await p.locator(".stripe-plot").count(), 7);
});

test("手机左右滑动切页，弹层、左边缘及横向滚动年图保留自己的手势", async t => {
  const p = await openApp(t, undefined, now, baseUrl, { hasTouch: true, viewport: { width: 360, height: 780 } });
  await importText(p, JSON.stringify([record("2024-03-01", 3, "today")]), "导入 1 条，恢复 0 条（跳过 0 条）");
  const cdp = await p.context().newCDPSession(p);
  async function swipe(x, y, dx, dy = 0) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (const f of [0.25, 0.6, 1]) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx * f, y: y + dy * f }] });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  const active = () => p.locator("[data-nav][aria-current=page]").getAttribute("data-nav");
  const blankY = () => p.locator(".sidebar").evaluate(e => Math.ceil(e.getBoundingClientRect().bottom + 26));
  const y = await blankY();
  for (const expected of ["week", "month", "year", "year"]) {
    await swipe(210, y, -120);
    assert.equal(await active(), expected);
  }
  await p.locator('#trendChartType [data-value="heatmap"]').click();
  await p.locator(".heatmap-plot").first().scrollIntoViewIfNeeded();
  assert.ok(await p.locator("#charts").evaluate(e => e.scrollWidth > e.clientWidth));
  const head = await p.locator(".chart-head").first().boundingBox();
  await swipe(240, Math.max(110, head.y + head.height / 2), -130);
  assert.equal(await active(), "year");
  assert.ok(await p.locator("#charts").evaluate(e => e.scrollLeft > 0));
  await p.locator("main").evaluate(e => { e.scrollTop = 0; });
  for (const expected of ["month", "week"]) {
    await swipe(80, y, 120);
    assert.equal(await active(), expected);
  }
  const marker = p.locator("#compositePlot .pt").first();
  await marker.scrollIntoViewIfNeeded();
  const box = await marker.boundingBox();
  await swipe(box.x + box.width / 2, box.y + box.height / 2, -120);
  assert.equal(await active(), "month", "从数据点起滑也应翻页");
  assert.ok(await p.locator("#tooltip").isHidden());
  await p.locator('[data-nav="week"]').click();
  await p.locator("#compositePlot .pt").first().tap();
  assert.ok(await p.locator("#tooltip").isVisible());
  await swipe(80, y, 120);
  assert.equal(p.url(), baseUrl);
  assert.equal(await active(), "week");
  await p.locator("main").evaluate(e => { e.scrollTop = 0; });
  await swipe(12, y, 125);
  assert.ok(await p.locator("#settingsDialog").isVisible());
  assert.equal(await active(), "week");
  await closeSettings(p);
  await swipe(80, y, 120);
  assert.equal(await active(), "entry");
});

test("写入失败后重试与受损存档保护", async t => {
  const p = await openApp(t);
  await selectAll(p);
  await p.evaluate(() => {
    window.restoreWrite = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = () => { throw new DOMException("quota", "QuotaExceededError"); };
  });
  await p.locator(".btn-primary").click();
  await p.waitForFunction(() => document.querySelector("#feedback").textContent.includes("保存失败"));
  assert.equal(await p.locator("#statTotal").innerText(), "0 条");
  assert.equal(await p.locator('[aria-checked="true"]').count(), 6);

  await p.evaluate(() => { IDBObjectStore.prototype.put = window.restoreWrite; });
  await p.locator(".btn-primary").click();
  await p.waitForSelector("[data-del]");
  assert.equal(await p.locator("#statTotal").innerText(), "1 条");

  const damaged = await openApp(t, () => localStorage.setItem("state-log-v2", "{broken"));
  assert.equal(await damaged.locator(".btn-primary").isDisabled(), true);
  assert.match(await damaged.locator("#feedback").innerText(), /读取失败/);
  assert.equal(await damaged.evaluate(() => localStorage.getItem("state-log-v2")), "{broken");
});

test("从年和周菜单跳到过去，查看密集记录的时间以及下降时的指标解读", async t => {
  const p = await openApp(t);
  const rows = Array.from({ length: 9 }, (_, i) => {
    const r = record("2023-03-02", 2, `r${i}`);
    return { ...r, ts: r.ts + i * 1000 };
  }).reverse();
  rows.push(record("2023-02-23", 5, "previous"));
  await importText(p, JSON.stringify(rows), "导入 10 条，恢复 0 条（跳过 0 条）");

  await p.locator('[data-nav="year"]').click();
  await p.locator("#periodLabel").click();
  await p.locator("#periodMenu button").filter({ hasText: "2023年" }).click();
  await p.locator('.frequency-plot [data-bucket="2023-03"] .frequency-bar').hover();
  const times = p.locator(".tooltip.is-scrollable .tip-times");
  assert.equal((await times.innerText()).split("\n").length, 9);
  assert.match(await times.innerText(), /^03-02 09:00:00[\s\S]*03-02 09:00:08$/);
  await times.hover();
  await times.evaluate(e => { e.scrollTop = e.scrollHeight; });
  assert.ok(await times.evaluate(e => e.scrollTop > 0));

  const headBox = await p.locator("#trendTitle").boundingBox();
  await p.mouse.move(headBox.x + 10, headBox.y + 10);
  await p.clock.fastForward(100);
  await p.mouse.move(headBox.x + 30, headBox.y + 10);
  await p.clock.fastForward(100);
  assert.equal(await p.locator("#tooltip").isHidden(), true);

  await p.locator("#currentBtn").click();
  await p.locator('[data-nav="week"]').click();
  await p.locator("#periodLabel").click();
  await p.locator("#periodMenu button").filter({ hasText: "2023年 · 第09周" }).click();
  assert.equal(await p.locator(".chart[data-key='mental'] .delta-bad").innerText(), "回落 −3.00");
  assert.equal(await p.locator(".chart[data-key='anxiety'] .delta-good").innerText(), "改善 +3.00");
  assert.equal(await p.locator(".chart[data-key='free'] .delta-neutral").innerText(), "减少 −3.00");
  for (const tone of ["good", "bad", "neutral"]) {
    const matchesTone = await p.locator(".chart-stats dd.delta-" + tone).first().evaluate((dd, tone) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--" + tone + "-ink)";
      dd.append(probe);
      const matches = getComputedStyle(dd).color === getComputedStyle(probe).color;
      probe.remove();
      return matches;
    }, tone);
    assert.ok(matchesTone, tone);
  }
  await p.locator(".chart").first().locator(".day-range").last().hover();
  assert.match(await p.locator("#tooltip").innerText(), /09:00:00[\s\S]*09:00:08/);
});

test("跨周午夜跟随本期，窄屏和深色模式无横向溢出", async t => {
  const p = await openApp(t, undefined, new Date("2024-12-29T23:59:30+08:00"));
  await p.locator('[data-nav="week"]').click();
  await p.clock.fastForward(60000);
  assert.match(await p.locator("#periodLabel").innerText(), /2025年 · 第01周/);
  await p.emulateMedia({ colorScheme: "dark" });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator('[data-nav="entry"]').click();
  await selectAll(p);
  await p.locator(".btn-primary").click();
  for (const view of ["week", "month", "year"]) {
    await p.locator(`[data-nav="${view}"]`).click();
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  }
  const aligned = await p.locator("#charts").evaluate(charts => {
    const plots = [...charts.querySelectorAll(".stripe-plot")];
    const targets = [plots[0].querySelector("text"), ...plots.map(svg => svg.querySelector("[data-tip-head]"))];
    const before = targets.map(el => el.getBoundingClientRect().x);
    charts.scrollLeft = 200;
    return { offset: charts.scrollLeft, distances: targets.map((el, i) => before[i] - el.getBoundingClientRect().x) };
  });
  assert.equal(aligned.offset, 200);
  assert.equal(aligned.distances.length, 8);
  assert.ok(aligned.distances.every(dx => Math.abs(dx - 200) < 0.1));
});

test("桌面 Rust 命令桥接的慢写入、防连点、删除失败与焦点读竞态保护", async t => {
  const p = await openApp(t, () => {
    window.savedRecords = [];
    window.__TAURI__ = {
      core: {
        invoke: async (cmd, args) => {
          if (cmd === "get_sync_config") return { configured: false, auto: true };
          if (cmd === "load_records") {
            const snap = { version: 3, records: structuredClone(window.savedRecords), dataDir: "QA" };
            if (window.slowLoad) await new Promise(resolve => { window.finishSlowLoad = resolve; });
            return snap;
          }
          if (cmd === "import_records") return window.importJson;
          if (cmd === "add_record") {
            window.addCalls = (window.addCalls || 0) + 1;
            if (window.failSave) throw new Error("write failed");
            if (window.pauseSave !== false) await new Promise(resolve => { window.finishSave = resolve; });
            window.savedRecords.push(args.record);
            return { records: structuredClone(window.savedRecords), count: 1, skipped: 0, changed: true, backupError: null };
          }
          if (cmd === "delete_record") {
            if (window.failSave) throw new Error("write failed");
            const before = window.savedRecords.length;
            window.savedRecords = window.savedRecords.filter(r => r.id !== args.id);
            const removed = before - window.savedRecords.length;
            return { records: structuredClone(window.savedRecords), count: -removed, skipped: 0, changed: removed > 0, backupError: null };
          }
          if (cmd === "merge_records") {
            if (window.failSave) throw new Error("write failed");
            window.savedRecords.push(...args.records);
            return { records: structuredClone(window.savedRecords), count: args.records.length, skipped: 0, changed: true, backupError: null };
          }
        }
      }
    };
  });

  await selectAll(p);
  await p.keyboard.press("Control+Enter");
  await p.keyboard.press("Control+Enter");
  assert.equal(await p.evaluate(() => window.addCalls), 1);
  await p.evaluate(() => window.finishSave());
  await p.waitForSelector("[data-del]");

  await p.evaluate(() => { window.failSave = true; });
  await p.locator("[data-del]").click();
  await p.locator('[value="delete"]').click();
  await p.waitForFunction(() => document.querySelector("#archiveStatus").textContent.includes("write failed"));
  assert.equal(await p.locator("#statTotal").innerText(), "1 条");

  await p.evaluate(r => { window.importJson = JSON.stringify([r]); }, record("2024-03-01", 1, "other"));
  await openSettings(p);
  await p.locator("#importBtn").click();
  await closeSettings(p);
  assert.equal(await p.locator("#statTotal").innerText(), "1 条");
  assert.equal(await p.evaluate(() => window.savedRecords.length), 1);
  assert.doesNotMatch(await p.locator("#feedback").innerText(), /失败/);

  // 慢速焦点读同步与新提交竞态时，滞后返回的旧快照不得覆盖刚保存的新记录
  await p.evaluate(() => { window.failSave = false; window.pauseSave = false; window.slowLoad = true; });
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  await p.waitForFunction(() => typeof window.finishSlowLoad === "function");
  await p.evaluate(() => { window.slowLoad = false; });
  await selectAll(p, 4);
  await p.keyboard.press("Control+Enter");
  await p.waitForFunction(() => document.querySelector("#statTotal").textContent === "2 条");
  await p.evaluate(() => window.finishSlowLoad?.());
  await p.evaluate(() => new Promise(r => setTimeout(r, 0)));
  assert.equal(await p.locator("#statTotal").innerText(), "2 条");
});

test("菜单边缘点击不误关、跨视图锚点不漂移、历史明细删除与多标签同步", async t => {
  const p = await openApp(t);
  const rows = [
    record("2023-05-10", 2, "old-2023"),
    record("2024-01-10", 4, "jan-2024"),
    record("2024-03-01", 3, "cur-1"),
    { ...record("2024-03-01", 3, "cur-2"), ts: Date.parse("2024-03-01T09:00:05+08:00") }
  ];
  await importText(p, JSON.stringify(rows), "导入 4 条，恢复 0 条（跳过 0 条）");

  await p.locator('[data-nav="week"]').click();
  await p.locator("#periodLabel").click();
  const box = await p.locator("#periodMenu").boundingBox();
  await p.mouse.click(box.x + box.width - 2, box.y + 8);
  assert.equal(await p.locator("#periodPicker").evaluate(e => e.open), true);
  await p.keyboard.press("ArrowDown");
  assert.equal(await p.evaluate(() => document.activeElement?.closest("#periodMenu") !== null), true);
  await p.keyboard.press("Escape");

  // 周视图同分值多条记录在日区间节点中展示完整时间明细
  await p.locator(".chart").first().locator(".day-range").last().hover();
  assert.match(await p.locator("#tooltip").innerText(), /共 2 条[\s\S]*09:00:00[\s\S]*09:00:05/);

  // 年视图翻页再回到当年后，切回周视图仍停留在当前周而非年初第一周
  await p.locator('[data-nav="year"]').click();
  await p.locator("#prevBtn").click();
  assert.match(await p.locator("#periodLabel").innerText(), /2023年/);

  // 展开历史周期明细并删除 2023 年旧记录
  await p.locator("#periodRecords summary").click();
  await p.waitForSelector("[data-period-del]", { state: "attached" });
  assert.equal(await p.locator("[data-period-del]").count(), 1);
  const periodRow = p.locator("#periodLogBody tr").first();
  assert.equal(await p.locator("#periodLogBody :is([data-tip-head], [title])").count(), 0);
  await periodRow.locator("td").nth(1).hover();
  await p.locator("#tooltip").waitFor({ state: "hidden" });
  await p.locator("[data-period-del]").click();
  await p.locator('[value="delete"]').click();
  await p.waitForFunction(() => document.querySelector("#statTotal").textContent === "3 条");

  await p.locator("#nextBtn").click();
  assert.equal(await p.locator("#currentBtn").isHidden(), true);
  await p.locator('[data-nav="week"]').click();
  assert.match(await p.locator("#periodLabel").innerText(), /2024年 · 第09周/);

  // 外部窗口更新存档后获得焦点自动同步，窄屏展开明细表不溢出
  const other = await p.context().newPage();
  await other.goto(baseUrl);
  await importText(other, JSON.stringify([record("2024-03-01", 5, "ext-1")]), "导入 1 条，恢复 0 条（跳过 0 条）");
  await p.waitForFunction(() => document.querySelector("#statTotal").textContent === "4 条");
  await p.setViewportSize({ width: 390, height: 844 });
  assert.equal(await p.locator("#periodRecords").evaluate(e => e.open), true);
  assert.equal(await p.locator("[data-period-del]").count(), 3);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

  await p.locator("#prevBtn").click();
  assert.equal(await p.locator("#periodRecords").isHidden(), true);
  await p.locator("#nextBtn").click();
  assert.equal(await p.locator("#periodRecords").evaluate(e => e.open), true);
  assert.equal(await p.locator("[data-period-del]").count(), 3);
});

test("桌面使用旧侧栏、居中设置窗口和连续的录入与走势区域", async t => {
  const p = await openApp(t, () => {
    window.__TAURI__ = {
      core: {
        invoke: async cmd => {
          if (cmd === "load_records") return { version: 3, platform: "desktop", records: [], dataDir: "QA" };
          if (cmd === "get_sync_config") return { configured: true, auto: true, account: "a@b.c", server: "https://dav.example.com/", folder: "Saltlog" };
          return {};
        }
      }
    };
  }, now, baseUrl, { viewport: { width: 1280, height: 680 } });
  assert.equal(await p.title(), "Saltlog");
  assert.equal(await p.locator(".brand h1").innerText(), "Saltlog");
  const brandCenterDiff = await p.evaluate(() => {
    const b = document.querySelector(".brand").getBoundingClientRect();
    const h = document.querySelector(".brand h1").getBoundingClientRect();
    return Math.abs((h.left + h.right) / 2 - (b.left + b.right) / 2);
  });
  assert.ok(brandCenterDiff < 1.5, `PC 端左侧栏 Saltlog 应居中显示，当前偏移 ${brandCenterDiff.toFixed(2)}px`);
  assert.equal(await p.locator(".wordmark").innerText(), "Saltlog · v" + appVersion);
  assert.equal(await p.locator("#settingsBtn svg").count(), 0);
  assert.equal(await p.locator("#mobileSettingsBtn").isHidden(), true);
  assert.equal(await p.locator("#entrySection").isVisible(), true);
  assert.equal(await p.locator("#trendSection").isVisible(), true);
  assert.equal(await p.locator("#tabs").isVisible(), true);
  assert.equal(await p.locator("#legend").count(), 0);
  assert.equal(await p.locator("#compareUnit").count(), 0);
  assert.equal(await p.locator(".dist-key").count(), 0);

  // 默认开屏窗口高度（1280x680 模拟 720 窗口内高）下左侧边栏无滚动条
  const sidebarFit = await p.locator(".sidebar").evaluate(s => ({ scrollHeight: s.scrollHeight, clientHeight: s.clientHeight }));
  assert.ok(sidebarFit.scrollHeight <= sidebarFit.clientHeight, `侧边栏不应溢出滚动: ${JSON.stringify(sidebarFit)}`);

  // 立即同步按钮去掉左侧深色竖线与四周边框，仅保留浅色背景
  const syncBtnStyle = await p.locator("#sidebarSyncBtn").evaluate(b => {
    const cs = getComputedStyle(b);
    return {
      borderTopWidth: cs.borderTopWidth,
      borderRightWidth: cs.borderRightWidth,
      borderBottomWidth: cs.borderBottomWidth,
      borderLeftWidth: cs.borderLeftWidth,
      bg: cs.backgroundColor
    };
  });
  assert.equal(syncBtnStyle.borderTopWidth, "0px");
  assert.equal(syncBtnStyle.borderRightWidth, "0px");
  assert.equal(syncBtnStyle.borderBottomWidth, "0px");
  assert.equal(syncBtnStyle.borderLeftWidth, "0px");
  assert.notEqual(syncBtnStyle.bg, "rgba(0, 0, 0, 0)");

  // 周期箭头无外框背景
  const periodNavStyle = await p.locator(".period-nav").evaluate(el => {
    const cs = getComputedStyle(el);
    return { borderWidth: cs.borderTopWidth, bg: cs.backgroundColor };
  });
  assert.equal(periodNavStyle.borderWidth, "0px");
  assert.equal(periodNavStyle.bg, "rgba(0, 0, 0, 0)");

  // PC 设置弹窗：关闭按钮为 ×，点击外部不关闭，Esc 可关闭
  await openSettings(p);
  assert.equal(await p.locator("#settingsCloseBtn").innerText(), "×");
  const bounds = await p.locator("#settingsDialog").boundingBox();
  assert.ok(Math.abs(bounds.x + bounds.width / 2 - p.viewportSize().width / 2) < 10);
  await p.mouse.click(10, 10);
  assert.equal(await p.locator("#settingsDialog").evaluate(d => d.open), true, "PC 点击设置弹窗外部不应关闭");
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => !document.querySelector("#settingsDialog").open);

  await openSettings(p);
  await closeSettings(p);
  await p.locator("#tabs [data-view=year]").click();
  assert.equal(await p.locator("#charts").getAttribute("data-view"), "year");
});

test("手机仅可从左边缘向右打开抽屉、右边缘不触发、窄屏明细纯色块不溢出", async t => {
  const p = await openApp(t, undefined, now, baseUrl, { hasTouch: true, viewport: { width: 360, height: 780 } });
  await importText(p, JSON.stringify([record("2024-03-01", 3, "today-1")]), "导入 1 条，恢复 0 条（跳过 0 条）");

  // 今日明细在 360px 窄屏纯色块展示且零横向溢出
  const todayFit = await p.evaluate(() => {
    const wrap = document.querySelector("#todayPanel .table-wrap");
    const tbl = document.querySelector("#logTable");
    const txt = document.querySelector("#logBody .cell-text");
    const dot = document.querySelector("#logBody .cell-dot");
    return {
      overflow: tbl.scrollWidth > wrap.clientWidth,
      textDisplay: getComputedStyle(txt).display,
      dotW: Math.round(dot.getBoundingClientRect().width)
    };
  });
  assert.equal(todayFit.overflow, false, "手机端今日明细不应横向溢出");
  assert.equal(todayFit.textDisplay, "none");
  assert.equal(todayFit.dotW, 12);

  // 周/月/年本期记录明细在 360px 窄屏同样纯色块零溢出
  await p.locator('[data-nav="week"]').click();
  await p.locator("#periodRecords summary").click();
  await p.waitForSelector("[data-period-del]");
  const periodFit = await p.evaluate(() => {
    const wrap = document.querySelector("#periodRecords .table-wrap");
    const tbl = document.querySelector(".period-log");
    return { overflow: tbl.scrollWidth > wrap.clientWidth, distKeyCount: document.querySelectorAll(".dist-key").length };
  });
  assert.equal(periodFit.overflow, false, "手机端本期记录明细不应横向溢出");
  assert.equal(periodFit.distKeyCount, 0);

  async function drag(x, y, dx, dy) {
    await p.evaluate(([x, y, dx, dy]) => {
      const start = document.elementFromPoint(x, y);
      for (const [name, f] of [["touchstart", 0], ["touchmove", 0.5], ["touchmove", 1], ["touchend", 1]]) {
        const touch = new Touch({ identifier: 1, target: start, clientX: x + dx * f, clientY: y + dy * f });
        start.dispatchEvent(new TouchEvent(name, { bubbles: true, cancelable: true, changedTouches: [touch], touches: name === "touchend" ? [] : [touch] }));
      }
    }, [x, y, dx, dy]);
  }
  // 纵向滚动不打开抽屉
  await drag(12, 200, 4, 120);
  assert.equal(await p.locator("#settingsDialog").isVisible(), false);
  // 右边缘从右往左滑不再打开抽屉（修复 Bug）
  await drag(350, 220, -110, 2);
  assert.equal(await p.locator("#settingsDialog").isVisible(), false);
  // 左边缘从左往右滑正常打开抽屉，向左拖动关闭
  await drag(12, 220, 120, 2);
  assert.equal(await p.locator("#settingsDialog").isVisible(), true);
  await drag(170, 220, -110, 1);
  assert.equal(await p.locator("#settingsDialog").isVisible(), false);
});

test("Android 今日和本期明细只在时间列弹提示，色块无反馈且本期表可独立滚动", async t => {
  const p = await openApp(t, () => {
    const records = Array.from({ length: 24 }, (_, index) => ({
      id: "entry-" + index, ts: Date.now() - (index + 1) * 60000,
      mental: 3, physical: 3, anxiety: 3, work: 3, study: 3, free: 3
    }));
    window.__TAURI__ = { core: { invoke: async command => {
      if (command === "load_records") return { version: 3, platform: "android", records };
      if (command === "get_sync_config") return { configured: false };
    } } };
  }, now, baseUrl, { viewport: { width: 360, height: 780 }, hasTouch: true });
  const tooltip = p.locator("#tooltip");
  async function assertTimeOnly(selector) {
    const row = p.locator(selector + " tr").first();
    const time = row.locator("td").first();
    const metric = row.locator("td[data-level]").first();
    const dot = metric.locator(".cell-dot");
    const visual = () => metric.evaluate(cell => ({
      rowBackground: getComputedStyle(cell.parentElement).backgroundColor,
      dotFilter: getComputedStyle(cell.querySelector(".cell-dot")).filter
    }));
    const baseline = await visual();
    assert.equal(await metric.getAttribute("title"), null);
    await dot.tap();
    assert.equal(await tooltip.isHidden(), true);
    assert.deepEqual(await visual(), baseline);
    await time.tap();
    await p.waitForSelector("#tooltip:not([hidden])");
    await dot.tap();
    assert.equal(await tooltip.isHidden(), true);
    assert.equal(await time.evaluate(cell => getComputedStyle(cell.closest(".log")).userSelect), "none");

    const area = await time.boundingBox();
    await p.mouse.move(area.x + 2, area.y + area.height / 2);
    await p.mouse.down();
    await p.mouse.move(area.x + area.width - 2, area.y + area.height / 2, { steps: 4 });
    await p.mouse.up();
    assert.equal(await p.evaluate(() => getSelection().toString()), "");
  }

  await assertTimeOnly("#logBody");
  await p.locator('[data-nav="week"]').tap();
  await p.locator("#periodRecords summary").tap();
  await assertTimeOnly("#periodLogBody");
  const scroll = await p.locator("#periodRecords .table-wrap").evaluate(wrap => {
    wrap.scrollTop = 100;
    return {
      capped: wrap.clientHeight <= 420 && wrap.scrollHeight > wrap.clientHeight,
      overflow: getComputedStyle(wrap).overflowY,
      scrolled: wrap.scrollTop > 0
    };
  });
  assert.deepEqual(scroll, { capped: true, overflow: "auto", scrolled: true });
});

test("手机点击菜单图标打开抽屉时先离屏定位再动画，避免首帧闪烁", async t => {
  const p = await openApp(t, () => {
    const origShowModal = HTMLDialogElement.prototype.showModal;
    window.showModalStates = [];
    HTMLDialogElement.prototype.showModal = function () {
      if (this.id === "settingsDialog") {
        window.showModalStates.push({
          x: this.style.getPropertyValue("--drawer-x"),
          shade: this.style.getPropertyValue("--drawer-shade"),
          preopen: this.classList.contains("is-preopen")
        });
      }
      return origShowModal.call(this);
    };
  }, now, baseUrl, { hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: "no-preference" });

  await p.locator("#mobileSettingsBtn").click();
  await p.waitForFunction(() => {
    const d = document.querySelector("#settingsDialog");
    return d.open && d.getAnimations().length === 0;
  });
  const states = await p.evaluate(() => window.showModalStates);
  assert.deepEqual(states, [{ x: "-100%", shade: "0", preopen: true }]);
  const box = await p.locator("#settingsDialog").boundingBox();
  assert.equal(Math.round(box.x), 0);
});

test("月光灰与商务/粉蓝主题、原生桥接及全局中英文切换在 PC 与窄屏均正常持久化且不溢出", async t => {
  const p = await openApp(t, () => {
    window.nativeThemes = [];
    window.SaltlogAppearance = { setTheme: th => window.nativeThemes.push(th) };
    window.__TAURI__ = {
      core: {
        invoke: async cmd => {
          if (cmd === "load_records") return {
            version: 3,
            platform: "desktop",
            dataDir: "D:/Archive",
            records: [
              { id: "e0", ts: Date.parse("2024-02-22T09:00:00+08:00"), mental: 2, physical: 2, anxiety: 4, work: 2, study: 2, free: 2 },
              { id: "e1", ts: Date.parse("2024-02-29T09:00:00+08:00"), mental: 3, physical: 3, anxiety: 3, work: 2, study: 3, free: 2 },
              { id: "e2", ts: Date.parse("2024-03-01T10:30:00+08:00"), mental: 5, physical: 4, anxiety: 1, work: 5, study: 4, free: 5 }
            ]
          };
          if (cmd === "get_sync_config") return { configured: true, auto: true, account: "u@x.io", server: "https://dav.example.com/", folder: "Saltlog", syncedAt: Date.parse("2024-03-01T11:00:00+08:00") };
          return {};
        }
      }
    };
  }, now, baseUrl, { viewport: { width: 1280, height: 680 } });

  await openSettings(p);
  // 验证语言切换块位于外观正下方
  const blockIds = await p.locator("#settingsDialog .settings-block h3").evaluateAll(ns => ns.map(n => n.id));
  assert.equal(blockIds[0], "appearanceHeading");
  assert.equal(blockIds[1], "languageHeading");

  // 切换月光灰暗色、蓝白商务、粉蓝主题
  await p.locator('[data-theme-choice="dark"]').click();
  const darkBg = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--bg").trim());
  assert.equal(darkBg, "#3e424a", "夜间主题应为轻雾月光灰");
  await p.locator('[data-theme-choice="business"]').click();
  assert.equal(await p.locator("html").getAttribute("data-theme"), "business");
  await p.locator('[data-theme-choice="pinkblue"]').click();
  assert.equal(await p.locator("html").getAttribute("data-theme"), "pinkblue");
  assert.ok((await p.evaluate(() => window.nativeThemes)).includes("pinkblue"));

  // 切换全局英文
  await p.locator('[data-lang-choice="en"]').click();
  assert.equal(await p.locator("html").getAttribute("lang"), "en");
  assert.equal(await p.locator("#settingsTitle").innerText(), "Settings");
  assert.equal(await p.locator(".wordmark").innerText(), "Saltlog · v" + appVersion, "侧栏水印保持不变");
  await closeSettings(p);

  assert.equal(await p.locator("#entryTitle").innerText(), "State Entry");
  assert.equal(await p.locator(".btn-primary").innerText(), "Submit");
  assert.deepEqual(await p.locator('[data-key="mental"] .opt').allInnerTexts(), ["Awful", "Poor", "Fair", "Good", "Great"]);
  assert.equal(await p.locator("#logBody td").nth(1).innerText(), "Great");
  assert.match(await p.locator("#dateline").innerText(), /Fri, Mar 1, 2024/);

  // 英文下 PC 侧边栏同样不出现滚动条
  const sidebarFit = await p.locator(".sidebar").evaluate(s => s.scrollHeight <= s.clientHeight);
  assert.equal(sidebarFit, true, "英文模式下 PC 侧栏不应溢出滚动");

  // 走势区英文与刷新后持久化（主题 pinkblue + 语言 en）
  await p.reload();
  await p.waitForSelector('[data-del="e2"]');
  assert.equal(await p.locator("html").getAttribute("data-theme"), "pinkblue");
  assert.equal(await p.locator("html").getAttribute("lang"), "en");
  assert.equal(await p.locator("#entryTitle").innerText(), "State Entry");
  await p.locator('[data-nav="week"]').click();
  assert.match(await p.locator("#periodLabel").innerText(), /W09/);
  assert.match(await p.locator("#compositeStats").innerText(), /Improved/);

  // 窄屏（mobile 布局）英文模式在全部视图及展开明细时零横向溢出
  const mp = await openApp(t, () => {
    localStorage.setItem("state-log-ui-v1", JSON.stringify({ theme: "business", lang: "en" }));
    localStorage.setItem("state-log-v2", JSON.stringify({
      version: 2,
      records: [
        { id: "m1", ts: Date.parse("2024-02-29T09:00:00+08:00"), mental: 3, physical: 3, anxiety: 3, work: 3, study: 3, free: 3 },
        { id: "m2", ts: Date.parse("2024-03-01T10:30:00+08:00"), mental: 5, physical: 4, anxiety: 1, work: 5, study: 4, free: 5 }
      ]
    }));
  }, now, baseUrl, { hasTouch: true, viewport: { width: 360, height: 780 } });
  assert.equal(await mp.locator("html").getAttribute("data-layout"), "mobile");
  assert.equal(await mp.locator("html").getAttribute("data-theme"), "business");
  assert.equal(await mp.locator("html").getAttribute("lang"), "en");
  for (const view of ["entry", "week", "month", "year"]) {
    await mp.locator(`[data-nav="${view}"]`).click();
    if (view === "week") {
      await mp.locator("#periodRecords summary").click();
      await mp.waitForSelector("[data-period-del]");
    }
    assert.equal(await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `窄屏英文视图 ${view} 不应溢出`);
  }
});

test("桌面同步配置能输入口令，读档和本地写入按设置触发同步", async t => {
  const p = await openApp(t, () => {
    const data={version:3,platform:"desktop",records:[]};
    let cfg={configured:false,auto:true};
    window.syncCalls=0;
    window.loadCalls=0;
    window.__TAURI__={core:{invoke:async (cmd,args) => {
      if (cmd==="load_records") { window.loadCalls++; return structuredClone(data); }
      if (cmd==="get_sync_config") return {...cfg};
      if (cmd==="save_sync_config") {
        if (args.input.password!=="mock-app" || args.input.passphrase!=="mock-pass") throw new Error("mock credentials");
        cfg={configured:true,auto:true,account:args.input.account,server:args.input.server,folder:args.input.folder,hasPassphrase:true,hasPassword:true,password:args.input.password,passphrase:args.input.passphrase};
        return {...cfg};
      }
      if (cmd==="add_record") {data.records.push(args.record);return {records:structuredClone(data.records),count:1,changed:true};}
      if (cmd==="sync_now") {
        window.syncCalls++;
        if (window.syncOffline) throw new Error("HTTP 503");
        return {syncedAt:Date.now(),recordsChanged:false};
      }
      if (cmd==="clear_sync_config") { cfg={configured:false,auto:true}; return; }
      throw new Error("unexpected command " + cmd);
    }}};
  });
  await openSettings(p);
  assert.equal(await p.locator('input[name="folder"]').inputValue(), "Saltlog");
  await p.locator('input[name="account"]').fill("test@example.com");
  await p.locator('input[name="password"]').fill("mock-app");
  await p.locator('input[name="passphrase"]').fill("mock-pass");
  await p.locator("#syncForm button[type=submit]").click();
  await p.waitForFunction(() => window.syncCalls===1 && document.querySelector("#syncMessage").textContent==="已同步");
  // 已保存的凭据不进入输入框，用户新输入的内容可以切换可见性
  const pwInput = p.locator('input[name="password"]');
  const ppInput = p.locator('input[name="passphrase"]');
  const pwToggle = p.locator('[data-reveal="password"]');
  const ppToggle = p.locator('[data-reveal="passphrase"]');
  assert.equal(await pwInput.getAttribute("type"), "password");
  assert.equal(await pwInput.inputValue(), "");
  assert.equal(await ppInput.getAttribute("type"), "password");
  assert.equal(await ppInput.inputValue(), "");
  assert.equal(await pwInput.getAttribute("placeholder"), "已保存");
  await pwInput.fill("replacement");
  await ppInput.fill("replacement-phrase");
  await pwToggle.click();
  assert.equal(await pwInput.getAttribute("type"), "text");
  assert.equal(await pwToggle.innerText(), "隐藏");
  await pwToggle.click();
  assert.equal(await pwInput.getAttribute("type"), "password");
  assert.equal(await pwToggle.innerText(), "显示");
  await ppToggle.click();
  assert.equal(await ppInput.getAttribute("type"), "text");
  assert.equal(await ppToggle.innerText(), "隐藏");
  await closeSettings(p);
  // 关闭设置清空输入，重开后仅显示已保存提示
  assert.equal(await ppInput.getAttribute("type"), "password");
  await openSettings(p);
  assert.equal(await pwInput.getAttribute("type"), "password");
  assert.equal(await pwInput.inputValue(), "");
  assert.equal(await ppInput.getAttribute("type"), "password");
  assert.equal(await ppInput.inputValue(), "");
  await pwInput.fill("local-only");
  await ppInput.fill("local-only");
  await p.locator('input[name="server"]').fill("https://changed.invalid");
  assert.equal(await pwInput.inputValue(), "");
  assert.equal(await ppInput.inputValue(), "");
  assert.equal(await pwInput.getAttribute("placeholder"), "");
  assert.ok(await ppInput.evaluate(e => e.required));
  await closeSettings(p);
  assert.equal(await p.locator("#sidebarSyncText").innerText(),"已配置");
  await selectAll(p);
  await p.locator(".btn-primary").click();
  await p.waitForSelector("[data-del]");
  await p.clock.fastForward(400);
  await p.waitForFunction(() => window.syncCalls===2);
  assert.equal(await p.evaluate(() => window.loadCalls), 1);

  await openSettings(p);
  await p.evaluate(() => { window.syncOffline = true; });
  await p.locator("#syncNow").click();
  await p.waitForFunction(() => window.syncCalls === 3 && document.querySelector("#syncMessage").classList.contains("is-error"));
  await p.locator("#disconnectSync").click();
  await p.locator('#syncDecision [value="accept"]').click();
  await p.waitForFunction(() => document.querySelector("#syncStateLabel").textContent === "未配置");
  await p.clock.fastForward(16000);
  assert.equal(await p.evaluate(() => window.syncCalls), 3);

  await p.evaluate(() => { window.syncOffline = false; });
  await p.locator('input[name="account"]').fill("test@example.com");
  await pwInput.fill("mock-app");
  await ppInput.fill("mock-pass");
  await p.locator("#syncForm button[type=submit]").click();
  await p.waitForFunction(() => window.syncCalls === 4 && document.querySelector("#syncMessage").textContent === "已同步");
  assert.equal(await p.evaluate(() => window.loadCalls), 2);
  await closeSettings(p);
  await selectAll(p);
  await p.locator(".btn-primary").click();
  await p.waitForFunction(() => document.querySelectorAll("[data-del]").length === 2);
  await p.clock.fastForward(400);
  await p.waitForFunction(() => window.syncCalls === 5);
  assert.equal(await p.evaluate(() => window.loadCalls), 2);
});

test("同步折叠栏仍显示失败和删除待确认，恢复联网跳过旧退避", async t => {
  const p = await openApp(t, () => {
    window.syncCalls = 0;
    window.syncOutcome = "offline";
    window.__TAURI__ = { core: { invoke: async (command, args) => {
      if (command === "load_ui_preferences") return { preferences: { syncCollapsed: true } };
      if (command === "get_sync_config") return { configured: true, auto: true };
      if (command === "load_records") return { version: 3, platform: "desktop", records: [] };
      if (command === "sync_now") {
        window.syncCalls++;
        if (window.syncOutcome === "offline") throw new Error("无法连接同步服务器或请求超时");
        if (window.syncOutcome === "passphrase") throw new Error("加密口令不正确");
        if (!args.confirmation) return { needsConfirm: true, count: 3, token: "delete-three" };
        return { syncedAt: Date.now(), recordsChanged: false };
      }
    } } };
  });
  await p.waitForFunction(() => window.syncCalls === 1 && document.querySelector("#syncMessage").classList.contains("is-error"));
  await openSettings(p);
  const message = p.locator("#syncMessage");
  const fold = p.locator("#syncFoldBtn");
  const content = p.locator("#syncContent");
  assert.equal(await content.isHidden(), true);
  assert.equal(await message.isVisible(), true);
  assert.match(await message.innerText(), /无法连接/);

  async function resume(outcome) {
    await p.evaluate(value => {
      window.syncOutcome = value;
      window.dispatchEvent(new Event("online"));
    }, outcome);
    await p.clock.fastForward(550);
  }
  await resume("passphrase");
  await p.waitForFunction(() => window.syncCalls === 2);
  assert.equal(await message.isVisible(), true);
  assert.match(await message.innerText(), /口令/);
  await resume("confirm");
  await p.waitForFunction(() => window.syncCalls === 3 && document.querySelector("#syncMessage").textContent.includes("3"));
  assert.equal(await content.isHidden(), true);
  assert.equal(await message.isVisible(), true);
  assert.match(await message.innerText(), /3.*删除|删除.*3/);
  await resume("confirm");
  assert.equal(await p.evaluate(() => window.syncCalls), 3, "恢复联网不应越过删除确认");

  await fold.click();
  await p.locator("#syncNow").click();
  await p.locator('#syncDecision [value="accept"]').click();
  await p.waitForFunction(() => document.querySelector("#syncMessage").textContent === "已同步");
  await fold.click();
  assert.equal(await message.isHidden(), true);
});

test("损坏的本机同步配置在折叠栏可见且能够断开", async t => {
  const p = await openApp(t, () => {
    window.configInvalid = true;
    window.__TAURI__ = { core: { invoke: async command => {
      if (command === "load_ui_preferences") return { preferences: { syncCollapsed: true } };
      if (command === "load_records") return { version: 3, platform: "desktop", records: [] };
      if (command === "get_sync_config") return { configured: false, configInvalid: window.configInvalid };
      if (command === "clear_sync_config") window.configInvalid = false;
    } } };
  });
  await openSettings(p);
  const message = p.locator("#syncMessage");
  await message.waitFor({ state: "visible" });
  assert.match(await message.innerText(), /同步配置已损坏/);
  assert.equal(await p.locator("#syncContent").isHidden(), true);
  await p.locator("#syncFoldBtn").click();
  assert.equal(await p.locator("#syncDevices").isHidden(), true);
  await p.locator("#disconnectSync").click();
  await p.locator('#syncDecision [value="accept"]').click();
  await message.waitFor({ state: "hidden" });
  assert.equal(await p.evaluate(() => window.configInvalid), false);
});

test("设置折叠和四个走势组件的共用顺序保存在本机，设置行与日期适配桌面和安卓", async t => {
  const p = await openApp(t, () => {
    window.savedUi = JSON.parse(sessionStorage.getItem("savedUi") ?? "{}");
    window.__TAURI__ = { core: { invoke: async (command, args) => {
      if (command === "load_ui_preferences") return { preferences: window.savedUi };
      if (command === "save_ui_preferences") {
        Object.assign(window.savedUi, args.changes);
        sessionStorage.setItem("savedUi", JSON.stringify(window.savedUi));
      }
      if (command === "load_records") return {
        version: 3, platform: "desktop",
        records: [{ id: "module-spacing", ts: Date.now(), mental: 3, physical: 3, anxiety: 3, work: 3, study: 3, free: 3 }]
      };
      if (command === "get_sync_config") return { configured: true, auto: false };
    } } };
  }, now, baseUrl, { viewport: { width: 1280, height: 680 } });
  assert.deepEqual(await p.evaluate(() => {
    const sidebar = document.querySelector(".sidebar");
    const date = document.querySelector("#dateline");
    const archive = document.querySelector("#archivePanel");
    return [
      sidebar.scrollHeight <= sidebar.clientHeight,
      date.nextElementSibling === archive && date.getBoundingClientRect().bottom <= archive.getBoundingClientRect().top,
      getComputedStyle(date).textAlign
    ];
  }), [true, true, "center"]);
  await openSettings(p);
  const rowHeights = page => page.locator(".settings-single .settings-block-head:visible").evaluateAll(rows =>
    rows.map(row => row.getBoundingClientRect().height));
  assert.deepEqual(await rowHeights(p), Array(6).fill(32));
  const rowDividers = await p.locator(".settings-single:visible").evaluateAll(blocks =>
    blocks.map(block => ({
      border: getComputedStyle(block).borderBottomWidth,
      offset: block.getBoundingClientRect().bottom - block.querySelector(".settings-block-head").getBoundingClientRect().bottom
    })));
  assert.deepEqual(rowDividers, Array(6).fill({ border: "1px", offset: 9 }));
  assert.equal(await p.locator("#syncSection").evaluate(section => getComputedStyle(section).borderTopWidth), "0px");
  assert.equal(await p.locator("#syncStateLabel").innerText(), "已配置");
  await p.locator("#syncFoldBtn").click();
  assert.equal(await p.locator("#syncFoldBtn").getAttribute("aria-expanded"), "false");
  assert.equal(await p.locator("#syncContent").isVisible(), false);
  assert.equal(await p.locator("#syncStateLabel").innerText(), "已配置");
  const lang = p.locator(".lang-switch");
  assert.deepEqual(await lang.evaluate(group => {
    const frame = getComputedStyle(group);
    const track = getComputedStyle(document.querySelector("#soundToggle + .switch-track"));
    const selected = getComputedStyle(group.querySelector('[aria-pressed="true"]'));
    const unselected = getComputedStyle(group.querySelector('[aria-pressed="false"]'));
    return {
      languageFrame: frame.borderTopWidth,
      languageShadow: frame.boxShadow,
      languageBackdrop: frame.backgroundColor,
      soundFrame: track.borderTopWidth,
      selectedBackgroundMatches: selected.backgroundColor === track.backgroundColor,
      selectionVisible: selected.backgroundColor !== unselected.backgroundColor
    };
  }), {
    languageFrame: "0px",
    languageShadow: "none",
    languageBackdrop: "rgba(0, 0, 0, 0)",
    soundFrame: "0px",
    selectedBackgroundMatches: true,
    selectionVisible: true
  });
  const beforeLang = await lang.boundingBox();
  await p.locator('[data-lang-choice="ja"]').click();
  const afterLang = await lang.boundingBox();
  assert.equal(afterLang.width, beforeLang.width);
  assert.deepEqual(await rowHeights(p), Array(6).fill(32));
  assert.equal(await p.locator(".settings-body").evaluate(el => el.getAnimations().length), 0);
  await p.locator('[data-lang-choice="zh"]').click();

  const order = () => p.locator("[data-trend-module]").evaluateAll(modules => modules.map(el => el.dataset.trendModule));
  async function assertModuleSpacing() {
    const { paddings, recordsGap } = await p.evaluate(() => {
      const sections = [...document.querySelectorAll("#trendModules > [data-trend-module]")];
      return {
        paddings: sections.flatMap(section => {
          const { paddingTop, paddingBottom } = getComputedStyle(section);
          return [parseFloat(paddingTop), parseFloat(paddingBottom)];
        }),
        recordsGap: document.querySelector("#periodRecords").getBoundingClientRect().top - sections.at(-1).getBoundingClientRect().bottom
      };
    });
    assert.deepEqual(new Set(paddings), new Set([24]));
    assert.ok(Math.abs(recordsGap) < 1, "最后一块和本期明细之间不应叠加边距");
  }
  assert.deepEqual(await order(), ["composite", "overview", "comparison", "detail"]);
  await assertModuleSpacing();
  await p.locator("#trendModulesBtn").click();
  await p.getByRole("button", { name: "上移 · 详细走势" }).click();
  assert.deepEqual(await order(), ["composite", "overview", "detail", "comparison"]);
  await assertModuleSpacing();
  await p.keyboard.press("Escape");
  assert.equal(await p.locator("#settingsDialog").isVisible(), true);
  await closeSettings(p);
  for (const view of ["week", "month", "year"]) {
    await p.locator(`.sidebar [data-nav="${view}"]`).click();
    assert.deepEqual(await order(), ["composite", "overview", "detail", "comparison"]);
  }
  await p.waitForFunction(() => window.savedUi.syncCollapsed === true && window.savedUi.trendModuleOrder?.[2] === "detail");
  await p.reload();
  await p.waitForSelector("html.ready");
  assert.deepEqual(await order(), ["composite", "overview", "detail", "comparison"]);
  await openSettings(p);
  assert.equal(await p.locator("#syncFoldBtn").getAttribute("aria-expanded"), "false");
  await p.locator("#trendModulesBtn").click();
  await p.locator("#resetTrendModulesBtn").click();
  assert.deepEqual(await order(), ["composite", "overview", "comparison", "detail"]);
  for (let i = 0; i < 3; i++) await p.getByRole("button", { name: "上移 · 详细走势" }).click();
  assert.deepEqual(await order(), ["detail", "composite", "overview", "comparison"]);
  await assertModuleSpacing();
  await p.locator("#settingsDialog").evaluate(dialog => dialog.close());
  const active = p.locator(".sidebar [data-nav][aria-current=page]");
  const view = await active.getAttribute("data-nav");
  await p.keyboard.press("m");
  assert.equal(await active.getAttribute("data-nav"), view, "排序弹窗应拦截全局导航快捷键");
  await p.keyboard.press("Escape");

  const mobile = await openApp(t, null, now, baseUrl, { viewport: { width: 360, height: 700 }, hasTouch: true });
  assert.equal(await mobile.locator("#sidebarClock").isVisible(), false);
  await openSettings(mobile);
  assert.deepEqual(await rowHeights(mobile), Array(6).fill(44));
  assert.match(await mobile.locator("#settingsDate").innerText(), /2024年3月1日 周五/);
  assert.equal(await mobile.locator("#settingsDate").evaluate(date =>
    getComputedStyle(date).fontFamily === getComputedStyle(document.querySelector("#settingsTitle")).fontFamily
    && getComputedStyle(date).fontFamily.includes("Saltlog Serif")), true);
  await mobile.locator('[data-lang-choice="ja"]').click();
  assert.equal(await mobile.locator("#settingsDate").innerText(), "2024年3月1日（金）");
  await mobile.locator('[data-lang-choice="en"]').click();
  assert.deepEqual(await rowHeights(mobile), Array(6).fill(44));
  assert.equal(await mobile.locator(".settings-body").evaluate(body => body.scrollWidth <= body.clientWidth), true);
  for (const selector of ["#soundToggle", "#customToggle", ".lang-opt", ".theme-options button", "#trendModulesBtn"]) {
    assert.ok((await mobile.locator(selector).first().boundingBox()).height >= 44);
  }
  await mobile.setViewportSize({ width: 320, height: 700 });
  assert.deepEqual(await rowHeights(mobile), Array(6).fill(44));
});

test("录入音高递进，写入成功提示有回音，关闭音效后保持静音并持久化", async t => {
  const p = await openApp(t, installAudioCapture);
  const strikeCount = () => p.evaluate(() => window.tones.length / 2);
  const opts = p.locator('[data-key="mental"] .opt');
  for (let i = 0; i < 5; i++) await opts.nth(i).click();
  const levelTones = await p.evaluate(() => window.tones);
  assert.equal(levelTones.length, 10);
  const pitches = levelTones.filter((_, i) => i % 2 === 0).map(tone => tone.pitch);
  assert.ok(Math.abs(levelTones[0].volume - 0.065 * 1.5) < 1e-9, "音效增益应为原值的 1.5 倍");
  assert.ok(Math.abs(levelTones[1].volume - 0.065 * 0.26 * 1.5) < 1e-9, "泛音增益应同步为 1.5 倍");
  assert.ok(pitches[0] >= 550, "评分音高应比原音效明亮");
  assert.ok(pitches.every((pitch, index) => !index || pitch > pitches[index - 1]));
  for (const [i, base] of levelTones.entries()) {
    if (i % 2) continue;
    const overtone = levelTones[i + 1];
    assert.equal(overtone.start, base.start);
    assert.ok(overtone.pitch > base.pitch * 2 && overtone.end < base.end);
  }
  await opts.nth(4).click();
  assert.equal(await strikeCount(), 5, "取消档位应静音");
  await p.evaluate(() => { window.audioContexts[0].state = "closed"; });
  await opts.nth(4).click();
  assert.equal(await p.evaluate(() => window.audioContexts.length), 2, "关闭的 AudioContext 应重建");
  assert.equal(await strikeCount(), 6);
  for (const key of fields.slice(1)) await p.locator(`[data-key="${key}"] .opt`).nth(2).click();
  await p.locator(".btn-primary").click();
  await p.waitForSelector("[data-del]");
  const strikes = await p.evaluate(() => window.tones.filter((_, i) => i % 2 === 0));
  assert.equal(strikes.length, 17);
  assert.equal(strikes.at(-6).pitch, strikes.at(-5).pitch);
  assert.ok(strikes.at(-5).start > strikes.at(-6).start);
  assert.match(await p.locator("[data-del]").getAttribute("data-del"), /^[0-9a-z]+-[0-9a-f]{32}$/);
  await openSettings(p);
  assert.equal(await strikeCount(), 18);
  const theme = value => p.locator(`[data-theme-choice="${value}"]`);
  for (const value of ["dark", "light"]) {
    await theme(value).click();
    const dot = await theme(value).evaluate(button => {
      const ring = getComputedStyle(button, "::before");
      const backdrop = getComputedStyle(button.closest("dialog")).backgroundColor;
      function luminance(color) {
        const [r, g, b] = color.match(/\d+/g).slice(0, 3).map(channel => {
          const value = Number(channel) / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      const border = luminance(ring.borderColor) + 0.05;
      const inside = luminance(ring.backgroundColor) + 0.05;
      const outside = luminance(backdrop) + 0.05;
      const contrast = background => Math.max(border, background) / Math.min(border, background);
      return { inside: contrast(inside), outside: contrast(outside), scale: new DOMMatrixReadOnly(ring.transform).a };
    });
    assert.ok(dot.inside >= 3 && dot.outside >= 3 && dot.scale > 1, `${value} 圆点边框或选中态对比不足`);
  }
  assert.equal(await strikeCount(), 20);
  await theme("light").click();
  await p.locator('[data-lang-choice="zh"]').click();
  assert.equal(await strikeCount(), 20, "已选皮肤和语言不应重复发声");
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => !document.querySelector("#settingsDialog").open);
  assert.equal(await strikeCount(), 21, "Esc 关闭设置应发声一次");
  await p.locator(".sidebar [data-nav=entry]").click();
  assert.equal(await strikeCount(), 21, "当前 PC 导航不应重复发声");
  await openSettings(p);
  await p.locator("#soundToggle").uncheck();
  const soundCount = await p.evaluate(() => window.tones.length);
  await closeSettings(p);
  await p.locator(".sidebar [data-nav=week]").click();
  await opts.nth(1).click();
  assert.equal(await p.evaluate(() => window.tones.length), soundCount);
  await p.reload();
  await p.waitForSelector("html.ready");
  await openSettings(p);
  assert.equal(await p.locator("#soundToggle").isChecked(), false);
  assert.deepEqual(await p.evaluate(() => window.tones), []);
  assert.equal(await p.evaluate(() => window.audioContexts.length), 0);
});

for (const platform of ["desktop", "android"]) {
  test(`${platform} 最近记录同步更新，跨过午夜时改为相对日期`, async t => {
    const page = await openApp(t, () => {
      const record = (id, date) => ({
        id, ts: +new Date(date), mental: 3, physical: 3, anxiety: 3, work: 3, study: 3, free: 3
      });
      window.latestRecords = [];
      window.__TAURI__ = { core: { invoke: async cmd => {
        if (cmd === "get_sync_config") return { configured: true, auto: false };
        if (cmd === "load_records") return {
          version: 3, platform: /Android/.test(navigator.userAgent) ? "android" : "desktop", records: window.latestRecords
        };
        if (cmd === "sync_now") {
          window.latestRecords = [record("new", "2024-03-01T09:00:00+08:00"), record("old", "2023-12-01T09:00:00+08:00")];
          return { syncedAt: Date.now(), recordsChanged: true };
        }
      } } };
    }, new Date("2024-03-01T23:59:40+08:00"), baseUrl, platform === "android"
      ? { hasTouch: true, userAgent: "Android", viewport: { width: 320, height: 740 } }
      : { userAgent: "Windows", viewport: { width: 740, height: 560 } });
    const latest = page.locator("#statLatest, [data-stat=latest]");
    assert.deepEqual(await latest.allTextContents(), ["–", "–"]);
    await openSettings(page);
    await page.locator("#syncNow").click();
    await page.waitForFunction(() => document.querySelector("#statLatest").textContent === "今天");
    assert.deepEqual(await latest.allTextContents(), ["今天", "今天"]);
    assert.deepEqual(await page.locator("#statSince, [data-stat=since]").allTextContents(), ["2023-12-01", "2023-12-01"]);
    await page.clock.fastForward(25000);
    assert.deepEqual(await latest.allTextContents(), ["一天前", "一天前"]);
    await page.locator('[data-lang-choice="en"]').click();
    assert.deepEqual(await latest.allTextContents(), ["1 day ago", "1 day ago"]);
    assert.ok(await page.locator(".settings-stats").evaluate(node => node.scrollWidth <= node.clientWidth));
  });

  test(`${platform} 立即同步区分开始、成功、失败和待确认，自动同步保持安静`, async t => {
    const page = await openApp(t, [installAudioCapture, () => {
      window.syncCalls = 0;
      window.__TAURI__ = { core: { invoke: async cmd => {
        if (cmd === "get_sync_config") return { configured: true, auto: true };
        if (cmd === "load_records") return { version: 3, platform: /Android/.test(navigator.userAgent) ? "android" : "desktop", records: [] };
        if (cmd === "sync_now") {
          window.syncCalls++;
          if (window.syncCalls > 1) await new Promise(resolve => { window.finishManualSync = resolve; });
          if (window.syncCalls === 3) throw "WebDAV 账号或应用密码无效";
          if (window.syncCalls === 4) return { needsConfirm: true, count: 80, token: "confirm-test" };
          return { syncedAt: Date.now(), recordsChanged: false };
        }
      } } };
    }], now, baseUrl, platform === "android"
      ? { userAgent: "Android", hasTouch: true, viewport: { width: 390, height: 844 } }
      : { userAgent: "Windows" });
    await page.waitForFunction(() => document.querySelector("#syncMessage").textContent === "已同步");
    const strikes = () => page.evaluate(() => window.tones.filter((_, i) => i % 2 === 0));
    assert.deepEqual(await strikes(), []);
    if (platform === "android") await openSettings(page);
    const sync = page.locator(platform === "android" ? "#syncNow" : "#sidebarSyncBtn");
    const heard = [];
    for (const [call, result] of [[2, "已同步"], [3, "WebDAV"], [4, "同步中"]]) {
      const before = (await strikes()).length;
      if (platform === "android") await sync.tap();
      else await sync.click();
      await page.waitForFunction(call => window.syncCalls === call, call);
      const started = (await strikes()).slice(before);
      assert.equal(started.length, 1);
      await page.evaluate(() => window.finishManualSync());
      if (call === 4) await page.waitForFunction(() => document.querySelector("#syncDecision").open);
      else await page.waitForFunction(result => document.querySelector("#syncMessage").textContent.includes(result), result);
      await page.waitForFunction(before => window.tones.length === (before + 3) * 2, before);
      const [, first, second] = (await strikes()).slice(before);
      assert.ok(first.start >= started[0].end);
      heard.push(Math.sign(second.pitch - first.pitch));
    }
    assert.deepEqual(heard, [1, -1, 0]);
    await page.locator('#syncDecision [value="cancel"]').click();
    await page.waitForFunction(() => document.querySelector("#syncMessage").textContent === "同步已暂停");
    if (platform === "desktop") await openSettings(page);
    await page.locator("#soundToggle").uncheck();
    const muted = (await strikes()).length;
    await page.locator("#syncNow").click();
    await page.waitForFunction(() => window.syncCalls === 5);
    await page.evaluate(() => window.finishManualSync());
    await page.waitForFunction(() => document.querySelector("#syncMessage").textContent === "已同步");
    assert.equal((await strikes()).length, muted);
  });

  test(`${platform} 冷启动与回前台预热音频，延迟恢复只播放仍有效的操作`, async t => {
    const page = await openApp(t, [installAudioCapture, () => {
      window.startAudioSuspended = true;
      window.conditionalReads = 0;
      window.__TAURI__ = { core: { invoke: async (cmd, args) => {
        if (cmd === "load_ui_preferences") return { preferences: { soundEnabled: true } };
        if (cmd === "get_sync_config") return { configured: false };
        if (cmd === "load_records") {
          if (args?.knownRevision === "initial") { window.conditionalReads++; return null; }
          return { version: 3, platform: /Android/.test(navigator.userAgent) ? "android" : "desktop", revision: "initial", records: [] };
        }
      } } };
    }], now, baseUrl, platform === "android"
      ? { hasTouch: true, userAgent: "Android", viewport: { width: 390, height: 844 } }
      : { userAgent: "Windows" });

    const initial = await page.evaluate(() => {
      const [audio] = window.audioContexts;
      return [audio.options.latencyHint, audio.waiters.length, window.tones.length];
    });
    assert.deepEqual(initial, ["interactive", 1, 0]);
    await page.evaluate(() => {
      const options = document.querySelectorAll('[data-key="mental"] .opt');
      options[0].click();
      options[1].click();
    });
    await page.clock.fastForward(30);
    assert.equal(await page.evaluate(() => window.tones.length), 0);
    await page.evaluate(() => window.audioContexts[0].finishResume(7));
    const played = await page.evaluate(() => [window.tones.length, window.tones[0]?.pitch, window.tones[0]?.start]);
    assert.deepEqual(played, [2, 659.25, 7]);

    const snapshot = await page.locator("#snapshotPanel > :first-child").elementHandle();
    await page.evaluate(android => {
      const [audio] = window.audioContexts;
      audio.state = "suspended";
      document.querySelectorAll('[data-key="mental"] .opt')[2].click();
      if (android) {
        Object.defineProperty(document, "hidden", { configurable: true, value: true });
        document.dispatchEvent(new Event("visibilitychange"));
        delete document.hidden;
        document.dispatchEvent(new Event("visibilitychange"));
      } else {
        window.dispatchEvent(new Event("blur"));
        window.dispatchEvent(new Event("focus"));
      }
      audio.finishResume(11);
    }, platform === "android");
    await page.waitForFunction(() => window.conditionalReads > 0);
    assert.ok(await snapshot.evaluate(node => node.isConnected));
    assert.equal(await page.evaluate(() => window.tones.length), 2, "切回后应丢弃离开前的音符");

    await page.evaluate(() => {
      window.audioContexts[0].state = "interrupted";
      window.dispatchEvent(new Event("blur"));
      window.dispatchEvent(new Event("focus"));
    });
    assert.equal(await page.evaluate(() => window.audioContexts[0].waiters.length), 1, "应在点击前开始恢复");
    await page.evaluate(() => document.querySelectorAll('[data-key="mental"] .opt')[3].click());
    await page.clock.fastForward(400);
    await page.evaluate(() => window.audioContexts[0].finishResume(15));
    assert.equal(await page.evaluate(() => window.tones.length), 2, "过期音符应丢弃");
    const last = page.locator('[data-key="mental"] .opt').last();
    if (platform === "android") await last.tap();
    else await last.click();
    assert.deepEqual(await page.evaluate(() => [window.audioContexts.length, window.tones.length, window.tones[2].start]), [1, 4, 15]);
  });
}

test("Android 抽屉手势提交后才发声，排序弹窗按返回键逐层关闭且横屏数据按钮保留触控区", async t => {
  const p = await openApp(t, [installAudioCapture, () => {
    window.backListeners = [];
    window.__TAURI__ = {
      core: { invoke: async command => {
        if (command === "load_records") return { version: 3, platform: "android", records: [] };
        if (command === "get_sync_config") return { configured: false };
      } },
      app: { onBackButtonPress: async callback => {
        const handler = { callback, active: true };
        window.backListeners.push(handler);
        return { unregister: async () => { handler.active = false; } };
      } }
    };
  }], now, baseUrl, { viewport: { width: 360, height: 780 }, hasTouch: true });
  const strikeCount = () => p.evaluate(() => window.tones.length / 2);
  const settings = p.locator("#settingsDialog");
  const sort = p.locator("#trendModulesDialog");
  const settle = open => p.waitForFunction(value => document.querySelector("#settingsDialog").open === value, open);
  const swipe = (x, y, dx) => p.evaluate(({ x, y, dx }) => {
    const target = document.elementFromPoint(x, y);
    for (const [type, clientX] of [["touchstart", x], ["touchmove", x + dx], ["touchend", x + dx]]) {
      const point = new Touch({ identifier: 1, target, clientX, clientY: y });
      target.dispatchEvent(new TouchEvent(type, {
        touches: type === "touchend" ? [] : [point],
        changedTouches: [point], bubbles: true, cancelable: true
      }));
    }
  }, { x, y, dx });
  await swipe(12, 200, 36);
  await settle(false);
  assert.equal(await strikeCount(), 0);
  await swipe(12, 200, 120);
  await settle(true);
  assert.equal(await strikeCount(), 1);
  await swipe(158, 23, -36);
  assert.equal(await settings.isVisible(), true);
  assert.equal(await strikeCount(), 1);
  await swipe(158, 23, -120);
  await settle(false);
  assert.equal(await strikeCount(), 2);
  await openSettings(p);
  await p.mouse.click(355, 180);
  await settle(false);
  assert.equal(await strikeCount(), 4, "点击遮罩关闭应与打开各发声一次");

  await p.setViewportSize({ width: 844, height: 390 });
  for (const selector of [".opt", ".btn-primary"]) {
    assert.ok((await p.locator(selector).first().boundingBox()).height >= 44, selector);
  }
  await openSettings(p);
  for (const selector of ["#exportBtn", "#secureExportBtn", "#importBtn"]) {
    assert.ok((await p.locator(selector).boundingBox()).height >= 44, selector);
  }
  await p.locator("#trendModulesBtn").click();
  assert.equal(await sort.isVisible(), true);
  await p.waitForFunction(() => window.backListeners.some(handler => handler.active));
  const back = () => p.evaluate(() => window.backListeners.find(handler => handler.active).callback());
  const beforeSortBack = await strikeCount();
  await back();
  assert.equal(await sort.isHidden(), true);
  assert.equal(await settings.isVisible(), true);
  assert.equal(await strikeCount(), beforeSortBack + 1, "返回键关闭排序弹窗应发声一次");
  const beforeBack = await strikeCount();
  await back();
  await settle(false);
  assert.equal(await strikeCount(), beforeBack + 1);
  await p.waitForFunction(() => window.backListeners.every(handler => !handler.active));

  await openSettings(p);
  await settings.evaluate(dialog => dialog.close());
  const beforeReopen = await strikeCount();
  await openSettings(p);
  assert.equal(await strikeCount(), beforeReopen + 1, "原生关闭后再次打开抽屉仍应正常发声");
  await closeSettings(p);
});

test("PC 与 Android 从本机存档跨来源恢复全部界面偏好，窗口复原仅在 PC 提供", async t => {
  for (const platform of ["desktop", "android"]) {
    const android = platform === "android";
    const scoringMethod = android ? "baseline" : "output";
    const context = await browser.newContext({
      timezoneId: "Asia/Shanghai", reducedMotion: "reduce", hasTouch: android, colorScheme: "light",
      userAgent: android ? "Mozilla/5.0 (Linux; Android 14)" : "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      viewport: android ? { width: 360, height: 780 } : { width: 900, height: 680 }
    });
    t.after(() => context.close());
    const legacy = { theme: "business", lang: "en", overallChartType: "bar", yearChartMode: "heatmap" };
    let saved = null;
    const origins = [];
    const titleThemes = [];
    let resets = 0;
    let failChartSave = true;
    let pendingPreferences;
    await context.exposeFunction("testNativeInvoke", async (cmd, args) => {
      if (cmd === "load_ui_preferences") {
        origins.push(args.legacy);
        await pendingPreferences;
        saved ??= args.legacy;
        return { preferences: saved };
      }
      if (cmd === "save_ui_preferences") {
        if (failChartSave && args.changes.trendChartType === "line") {
          failChartSave = false;
          throw new Error("temporary write failure");
        }
        saved = { ...saved, ...args.changes };
        return;
      }
      if (cmd === "reset_window_size") { resets++; return; }
      if (cmd === "set_window_title_theme") { titleThemes.push(args); return; }
      if (cmd === "load_records") return { version: 3, platform, records: [record("2024-03-01", 3, "prefs")], dataDir: "QA" };
      return { configured: false };
    });
    await context.exposeFunction("testReadPreferences", () => saved);
    await context.addInitScript(prefs => {
      if (location.hostname === "127.0.0.1") localStorage.setItem("state-log-ui-v1", JSON.stringify(prefs));
      window.__TAURI__ = { core: { invoke: window.testNativeInvoke } };
    }, legacy);

    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.clock.install({ time: now });
    await page.goto(baseUrl);
    await page.waitForSelector("html.ready");
    assert.equal(await page.locator("html").getAttribute("data-theme"), "business");
    assert.equal(await page.locator("html").getAttribute("lang"), "en");
    assert.deepEqual(origins[0], legacy);
    assert.deepEqual(titleThemes, android ? [] : [{ theme: "business", followSystem: false }]);
    await page.locator("#entryFoldTrigger").click();
    await openSettings(page);
    assert.equal(await page.locator("#resetWindowBtn").isVisible(), !android);
    if (android) {
      await page.locator("#resetWindowBtn").evaluate(button => button.click());
      assert.equal(resets, 0);
      await page.locator("#swipeToggle").uncheck();
    } else {
      await page.getByRole("button", { name: "Restore Default Size" }).click();
      await page.waitForFunction(() => document.querySelector("#windowStatus").textContent === "Default window size restored");
      assert.equal(resets, 1);
    }
    await page.locator('[data-theme-choice="dark"]').click();
    await page.locator('[data-lang-choice="ja"]').click();
    await closeSettings(page);
    await page.locator('[data-nav="week"]').click();
    assert.equal(await page.locator("#trendChartType").getAttribute("data-value"), "bar");
    const line = page.locator('#trendChartType [data-value="line"]');
    await line.click();
    await page.waitForFunction(() => document.querySelector("#preferencesStatus").classList.contains("is-error"));
    await line.click();
    await page.waitForFunction(async () => (await window.testReadPreferences()).trendChartType === "line");
    await page.locator(`#overallScoring [data-value="${scoringMethod}"]`).click();
    await page.locator('#compareControls [data-key="free"]').click();
    await page.locator("#periodRecords summary").click();
    await page.locator('[data-nav="year"]').click();
    assert.equal(await page.locator("#trendChartType").getAttribute("data-value"), "heatmap");
    await page.locator('#trendChartType [data-value="bar"]').click();
    await page.waitForFunction(async ({ android, scoringMethod }) => {
      const prefs = await window.testReadPreferences();
      return prefs.theme === "dark" && prefs.lang === "ja" && prefs.entryCollapsed === true
        && prefs.periodRecordsExpanded === true && prefs.trendChartType === "line"
        && prefs.trendYearChartType === "bar" && prefs.overallScoring === scoringMethod
        && prefs.compareMetrics?.includes("free") && (!android || prefs.swipeEnabled === false);
    }, { android, scoringMethod });

    const otherOrigin = new URL(baseUrl);
    otherOrigin.hostname = "localhost";
    let finishPreferences;
    pendingPreferences = new Promise(resolve => { finishPreferences = resolve; });
    try {
      await page.goto(otherOrigin.href);
      assert.equal(await page.locator(".shell").isHidden(), true);
      assert.equal(await page.locator("html").evaluate(root => getComputedStyle(root).backgroundColor), "rgba(0, 0, 0, 0)");
    } finally {
      finishPreferences();
    }
    await page.waitForSelector("html.ready");
    assert.equal(await page.locator(".shell").isVisible(), true);
    assert.deepEqual(origins[1], {});
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
    assert.equal(await page.locator("html").getAttribute("lang"), "ja");
    assert.equal(await page.locator("#entryPanel").getAttribute("open"), null);
    if (android) assert.equal(await page.locator("#swipeToggle").isChecked(), false);
    await page.locator('[data-nav="week"]').click();
    assert.equal(await page.locator("#trendChartType").getAttribute("data-value"), "line");
    assert.equal(await page.locator("#overallScoring").getAttribute("data-value"), scoringMethod);
    assert.equal(await page.locator('#compareControls [data-key="free"]').getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("#periodRecords").evaluate(details => details.open), true);
    await page.locator('[data-nav="year"]').click();
    assert.equal(await page.locator("#trendChartType").getAttribute("data-value"), "bar");
    if (android) {
      assert.deepEqual(titleThemes, []);
    } else {
      assert.deepEqual(titleThemes.at(-1), { theme: "dark", followSystem: false });
      await openSettings(page);
      await page.locator('[data-theme-choice="system"]').click();
      await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
      await page.emulateMedia({ colorScheme: "dark" });
      await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
      assert.deepEqual(titleThemes.slice(-2), [
        { theme: "light", followSystem: true },
        { theme: "dark", followSystem: true }
      ]);
    }
    assert.deepEqual(errors, []);
  }
});

test("原生同步错误和已打开的设备列表随语言切换", async t => {
  const p = await openApp(t, () => {
    window.__TAURI__ = { core: { invoke: async command => {
      if (command === "load_records") return { version: 3, records: [], platform: "desktop" };
      if (command === "get_sync_config") return { configured: true, auto: false };
      if (command === "list_sync_devices") return [{ id: "this-device", own: true, updatedAt: null }];
      if (command === "sync_now") throw "无法连接同步服务器或请求超时";
    } } };
  });
  await openSettings(p);
  await p.locator("#syncDevices").click();
  await p.locator("#syncNow").click();
  await p.waitForFunction(() => document.querySelector("#syncMessage").textContent.includes("请求超时"));
  await p.locator('[data-lang-choice="en"]').click();
  assert.match(await p.locator("#syncMessage").innerText(), /timed out/);
  assert.match(await p.locator("#deviceList").innerText(), /This device.*this-device.*Cannot decrypt/);
  await closeSettings(p);
  assert.deepEqual(await p.locator('.scale[data-key="anxiety"] .opt').allInnerTexts(),
    ["Max", "High", "Mid", "Low", "None"]);
});

test("四套主题在 320px 下保持自由时间由深至浅（越多越浅），六项标签完整可见", async t => {
  const p = await openApp(t, undefined, now, baseUrl, { viewport: { width: 320, height: 740 } });
  await p.locator('[data-nav="week"]').click();
  await p.locator('#distMetric [data-value="free"]').click();
  const book = p.locator("#overallGuideToggle");
  const bookColors = () => book.evaluate(button => ({
    stroke: getComputedStyle(button.querySelector("path")).stroke,
    title: getComputedStyle(document.querySelector("#overallTitle")).color
  }));
  for (const theme of ["light", "dark", "business", "pinkblue"]) {
    await openSettings(p);
    await p.locator(`[data-theme-choice="${theme}"]`).click();
    await p.locator('[data-lang-choice="en"]').click();
    await closeSettings(p);
    const collapsed = await bookColors();
    assert.equal(collapsed.stroke, collapsed.title, theme + " collapsed");
    await book.hover();
    assert.deepEqual(await bookColors(), collapsed, theme + " hovered");
    await book.click();
    await p.locator("#overallTitle").hover();
    assert.deepEqual(await bookColors(), collapsed, theme + " expanded");
    await book.click();
    const values = await p.evaluate(() => {
      function luminance(hex) {
        const [r, g, b] = hex.match(/[0-9a-f]{2}/ig).map(pair => parseInt(pair, 16) / 255)
          .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      const palette = getComputedStyle(document.querySelector("#distribution"));
      const tags = [...document.querySelectorAll(".compare-tag")];
      return {
        brightness: [1, 2, 3, 4, 5].map(i => luminance(palette.getPropertyValue("--h" + i))),
        colors: tags.map(b => getComputedStyle(b).getPropertyValue("--s-ink").trim()),
        fits: tags.every(b => b.getBoundingClientRect().left >= 0 && b.getBoundingClientRect().right <= innerWidth)
      };
    });
    assert.ok(values.brightness.slice(1).every((v, i) => v > values.brightness[i]), theme);
    assert.equal(new Set(values.colors).size, 6, theme);
    assert.ok(values.fits, theme);
    if (theme === "dark") {
      await p.locator('[data-nav="entry"]').click();
      const contrasts = [];
      for (const option of await p.locator('.scale[data-key="free"] .opt').all()) {
        await option.click();
        contrasts.push(await option.evaluate(async button => {
          const style = getComputedStyle(button);
          void style.backgroundColor;
          await Promise.all(button.getAnimations().map(animation => animation.finished));
          const context = document.createElement("canvas").getContext("2d");
          function luminance(color) {
            context.fillStyle = color;
            context.fillRect(0, 0, 1, 1);
            const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3), value => value / 255)
              .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          }
          return (luminance(style.color) + 0.05) / (luminance(style.backgroundColor) + 0.05);
        }));
      }
      assert.equal(contrasts.length, 5);
      assert.ok(contrasts.every(ratio => ratio >= 4.5), `自由时间选中文字对比度 ${contrasts.join(", ")}`);
      assert.ok(contrasts.slice(1).every((ratio, i) => ratio < contrasts[i]), "选中背景应逐档变浅");
      await p.locator('[data-nav="week"]').click();
    }
  }
});

test("日语版全局切换、自由时间统一命名、错误翻译与 PC/窄屏零溢出", async t => {
  const p = await openApp(t, () => {
    window.__TAURI__ = {
      core: {
        invoke: async cmd => {
          if (cmd === "load_records") return {
            version: 3,
            platform: "desktop",
            dataDir: "D:/Archive",
            records: [
              { id: "j0", ts: Date.parse("2024-02-22T09:00:00+08:00"), mental: 2, physical: 2, anxiety: 4, work: 2, study: 2, free: 2 },
              { id: "j1", ts: Date.parse("2024-03-01T10:30:00+08:00"), mental: 5, physical: 4, anxiety: 1, work: 4, study: 4, free: 5 }
            ]
          };
          if (cmd === "get_sync_config") return { configured: true, auto: false, account: "u@x.io", server: "https://dav.example.com/", folder: "Saltlog", password: "pw", passphrase: "pp" };
          if (cmd === "sync_now") throw "无法连接同步服务器或请求超时";
          return {};
        }
      }
    };
  }, now, baseUrl, { viewport: { width: 1280, height: 680 } });

  // 统一为“自由时间”
  assert.equal(await p.locator('[data-key="free"] .scale-label').innerText(), "自由时间");

  await openSettings(p);
  await p.locator('[data-lang-choice="en"]').click();
  await closeSettings(p);
  assert.equal(await p.locator('[data-key="free"] .scale-label').innerText(), "Free Time");

  await openSettings(p);
  await p.locator('[data-lang-choice="ja"]').click();
  assert.equal(await p.locator("html").getAttribute("lang"), "ja");
  assert.equal(await p.locator("#settingsTitle").innerText(), "設定");
  assert.equal(await p.locator(".wordmark").innerText(), "Saltlog · v" + appVersion);
  await p.locator("#syncNow").click();
  await p.waitForFunction(() => document.querySelector("#syncMessage").textContent.includes("タイムアウト"));
  await closeSettings(p);

  assert.equal(await p.locator("#entryTitle").innerText(), "状態記録");
  assert.equal(await p.locator(".btn-primary").innerText(), "送信");
  assert.equal(await p.locator('[data-key="free"] .scale-label').innerText(), "自由時間");
  assert.deepEqual(await p.locator('[data-key="mental"] .opt').allInnerTexts(), ["最悪", "悪い", "普通", "良い", "最高"]);
  assert.deepEqual(await p.locator('[data-key="anxiety"] .opt').allInnerTexts(), ["最多", "多い", "普通", "少ない", "なし"]);
  assert.equal(await p.locator("#overallTitle").innerText(), "全体");
  await p.getByRole("button", { name: "全体スコアの見方" }).click();
  assert.match(await p.locator("#overallGuide dd").last().innerText(), /5 − 2×σ/);
  assert.match(await p.locator("#dateline").innerText(), /2024年3月1日（金）/);

  // 日语模式下 PC 侧栏无垂直滚动溢出
  const sidebarFit = await p.locator(".sidebar").evaluate(s => s.scrollHeight <= s.clientHeight);
  assert.equal(sidebarFit, true, "日语模式下 PC 侧栏不应溢出滚动");

  // 刷新后持久化日语
  await p.reload();
  await p.waitForSelector('[data-del="j1"]');
  assert.equal(await p.locator("html").getAttribute("lang"), "ja");
  assert.equal(await p.locator("#entryTitle").innerText(), "状態記録");
  await p.locator('[data-nav="week"]').click();
  assert.match(await p.locator("#periodLabel").innerText(), /第09週/);
  assert.equal(await p.locator("#periodCount").innerText(), "計 1 件");
  assert.equal(await p.locator("#trendDetailTitle").innerText(), "詳細推移");
  assert.deepEqual(await p.locator("#overallScoring .overall-opt").allInnerTexts(), ["総合", "心身", "成果", "緩急", "基準", "安定"]);

  // 窄屏（390px 首屏露出提交按钮 + 360px 全部视图零横向溢出）
  const mp = await openApp(t, () => {
    localStorage.setItem("state-log-ui-v1", JSON.stringify({ theme: "light", lang: "ja" }));
    localStorage.setItem("state-log-v2", JSON.stringify({
      version: 3,
      records: [
        { id: "jm1", ts: Date.parse("2024-02-29T09:00:00+08:00"), mental: 3, physical: 3, anxiety: 3, work: 3, study: 3, free: 3 },
        { id: "jm2", ts: Date.parse("2024-03-01T10:30:00+08:00"), mental: 5, physical: 4, anxiety: 1, work: 5, study: 4, free: 5 }
      ]
    }));
  }, now, baseUrl, { hasTouch: true, viewport: { width: 390, height: 844 } });
  assert.equal(await mp.locator("html").getAttribute("lang"), "ja");
  await mp.setViewportSize({ width: 360, height: 780 });
  for (const view of ["entry", "week", "month", "year"]) {
    await mp.locator(`[data-nav="${view}"]`).click();
    if (view === "week") {
      await mp.locator("#periodRecords summary").click();
      await mp.waitForSelector("[data-period-del]");
    }
    assert.equal(await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `窄屏日语视图 ${view} 不应溢出`);
  }
});

test("周期切换左右箭头与返回本期按钮在跨月跨年与多语言切换时保持位置固定", async t => {
  const rows = [
    record("2022-12-28", 3, "cross-year"),
    record("2024-01-01", 4, "new-year"),
    record("2024-03-01", 5, "cur")
  ];

  // 1. PC 桌面端：箭头固定在最左侧，返回本期固定在右侧且文案为 本周/本月/本年
  const p = await openApp(t, undefined, now, baseUrl, { viewport: { width: 1280, height: 860 } });
  await importText(p, JSON.stringify({ version: 3, records: rows }), "导入 3 条，恢复 0 条（跳过 0 条）");
  await p.locator('[data-nav="week"]').click();

  const rect = sel => p.locator(sel).boundingBox();
  const basePrev = await rect("#prevBtn");
  const baseNext = await rect("#nextBtn");
  const baseLabel = await rect("#periodLabel");
  assert.ok(baseNext.x + baseNext.width <= baseLabel.x, "左右箭头应固定在日期标题左侧");

  // 翻至上一周并检查跨年长标题周期
  await p.locator("#prevBtn").click();
  assert.equal(await p.locator("#currentBtn").innerText(), "↶ 本周");
  const curBtnWeek1 = await rect("#currentBtn");
  const countBox1 = await rect("#periodCount");
  assert.ok(curBtnWeek1.x > baseLabel.x && curBtnWeek1.x + curBtnWeek1.width <= countBox1.x, "返回本周按钮应固定在右侧计数左侧");

  await p.locator("#periodLabel").click();
  await p.locator("#periodMenu button").filter({ hasText: "2022年 · 第52周" }).click();
  assert.match(await p.locator("#periodLabel").innerText(), /2022年12月26日 – 2023年1月1日/);
  const crossPrev = await rect("#prevBtn");
  const crossNext = await rect("#nextBtn");
  const crossCur = await rect("#currentBtn");
  assert.ok(Math.abs(crossPrev.x - basePrev.x) < 0.5 && Math.abs(crossPrev.y - basePrev.y) < 0.5, "跨年周切换时左箭头位置不得偏移");
  assert.ok(Math.abs(crossNext.x - baseNext.x) < 0.5 && Math.abs(crossNext.y - baseNext.y) < 0.5, "跨年周切换时右箭头位置不得偏移");
  assert.ok(Math.abs(crossCur.x - curBtnWeek1.x) < 0.5 && Math.abs(crossCur.y - curBtnWeek1.y) < 0.5, "不同条数与标题长度下返回本周按钮位置不得偏移");

  // 月视图与年视图检查“本月”“本年”及箭头垂直水平坐标稳定
  await p.locator('[data-nav="month"]').click();
  await p.locator("#prevBtn").click();
  assert.equal(await p.locator("#currentBtn").innerText(), "↶ 本月");
  const monthPrev = await rect("#prevBtn");
  assert.ok(Math.abs(monthPrev.x - basePrev.x) < 0.5 && Math.abs(monthPrev.y - basePrev.y) < 0.5, "月视图箭头位置应与周视图一致");

  await p.locator('[data-nav="year"]').click();
  await p.locator("#prevBtn").click();
  assert.equal(await p.locator("#currentBtn").innerText(), "↶ 本年");
  const yearPrev = await rect("#prevBtn");
  assert.ok(Math.abs(yearPrev.x - basePrev.x) < 0.5 && Math.abs(yearPrev.y - basePrev.y) < 0.5, "年视图箭头位置应与周视图一致");

  // 2. 手机窄屏（320px）：顶部控制栏单行固定，日期切换及返回按钮弹出不位移、不溢出
  const mp = await openApp(t, undefined, now, baseUrl, { hasTouch: true, viewport: { width: 320, height: 740 } });
  await importText(mp, JSON.stringify({ version: 3, records: rows }), "导入 3 条，恢复 0 条（跳过 0 条）");
  await mp.locator('[data-nav="week"]').click();
  const mRect = sel => mp.locator(sel).boundingBox();
  const mBasePrev = await mRect("#prevBtn");
  const mBaseNext = await mRect("#nextBtn");
  const mBaseCopy = await mRect("#copyTrendBtn");
  const mBaseCount = await mRect("#periodCount");
  await mp.locator("#prevBtn").click();
  const mCur1 = await mRect("#currentBtn");
  assert.deepEqual(await mRect("#copyTrendBtn"), mBaseCopy);
  const mNewCount = await mRect("#periodCount");
  assert.equal(mNewCount.x, mBaseCount.x);
  assert.equal(mNewCount.width, mBaseCount.width);
  assert.ok(Math.abs(mCur1.y - mBasePrev.y) < 4, "窄屏下返回本期按钮应与左右箭头保持同一固定控制行");
  await mp.locator("#periodLabel").click();
  await mp.locator("#periodMenu button").filter({ hasText: "2022年 · 第52周" }).click();
  const mCrossPrev = await mRect("#prevBtn");
  const mCrossNext = await mRect("#nextBtn");
  const mCrossCur = await mRect("#currentBtn");
  assert.deepEqual(mCrossPrev, mBasePrev, "320px 历史周期切换不应移动左箭头");
  assert.deepEqual(mCrossNext, mBaseNext, "320px 历史周期切换不应移动右箭头");
  assert.ok(Math.abs(mCrossCur.x - mCur1.x) < 0.5 && Math.abs(mCrossCur.y - mCur1.y) < 0.5);
  assert.equal(await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

  // 英文 320px 下返回本周按钮同样不溢出
  await openSettings(mp);
  await mp.locator('[data-lang-choice="en"]').click();
  await closeSettings(mp);
  assert.equal(await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
});

test("安卓 320–412px 三语走势标题保持单行，荧光笔随文字定位且周期按钮无空洞", async t => {
  const p = await openApp(t, () => {
    window.__TAURI__ = { core: { invoke: async command => {
      if (command === "load_records") return { version: 3, platform: "android", records: [] };
      if (command === "get_sync_config") return { configured: false };
    } } };
  }, now, baseUrl, { viewport: { width: 320, height: 780 }, hasTouch: true });
  await p.evaluate(() => document.fonts.ready);
  const titles = {
    zh: ["周走势", "月走势", "年走势"],
    en: ["Weekly", "Monthly", "Yearly"],
    ja: ["週次推移", "月次推移", "年次推移"]
  };
  for (const width of [320, 360, 412]) {
    await p.setViewportSize({ width, height: 780 });
    for (const [lang, labels] of Object.entries(titles)) {
      await openSettings(p);
      await p.locator(`[data-lang-choice="${lang}"]`).click();
      await closeSettings(p);
      for (const [index, view] of ["week", "month", "year"].entries()) {
        const context = `${width}px ${lang} ${view}`;
        await p.locator(`[data-nav="${view}"]`).click();
        const title = p.locator("#trendTitle");
        assert.equal(await title.innerText(), labels[index], context);
        const current = p.locator("#currentBtn");
        assert.equal(await current.isHidden(), true, context);
        const prev = await p.locator("#prevBtn").boundingBox();
        await p.locator("#prevBtn").tap();
        assert.equal(await current.isVisible(), true, context);
        assert.deepEqual(await p.locator("#prevBtn").boundingBox(), prev, context);
        for (const historical of [true, false]) {
          if (!historical) await current.tap();
          const geometry = await title.evaluate(node => {
            const rect = node.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(node);
            const marker = getComputedStyle(node, "::before");
            const top = parseFloat(marker.top), left = parseFloat(marker.left), bottom = parseFloat(marker.bottom);
            const controls = ["#currentBtn", "#prevBtn", "#nextBtn", "#periodCount", "#copyTrendBtn"]
              .map(selector => document.querySelector(selector)).filter(control => !control.hidden);
            const bounds = controls.map(control => control.getBoundingClientRect());
            const targets = controls.filter(control => control.tagName === "BUTTON");
            return {
              singleLine: range.getClientRects().length === 1 && Math.abs(rect.height - parseFloat(getComputedStyle(node).lineHeight)) < 1,
              originalSize: getComputedStyle(node).fontSize,
              mark: marker.zIndex === "-1" && marker.position === "absolute" && marker.backgroundColor !== "rgba(0, 0, 0, 0)"
                && top > rect.height * 0.45 && top < rect.height * 0.6
                && left > rect.width * 0.1 && left < rect.width * 0.25 && bottom >= 0 && bottom < rect.height * 0.15,
              aligned: bounds.every((box, index) => (
                box.left >= (index ? bounds[index - 1].right : rect.right) - 0.5
                && (!index || box.left - bounds[index - 1].right <= 1.5)
                && box.right <= innerWidth
                && Math.abs((box.top + box.bottom - rect.top - rect.bottom) / 2) < 1
              )),
              touch: targets.every(target => target.offsetWidth >= 44 && target.offsetHeight >= 44)
            };
          });
          assert.deepEqual(geometry, { singleLine: true, originalSize: "22px", mark: true, aligned: true, touch: true }, context);
        }
      }
    }
  }
});

test("周/月/年状态复制按钮位置、多语言编码导出与 Android 剪贴板桥接", async t => {
  const rows = [
    record("2024-02-22", 2, "prev-wk"),
    record("2024-02-28", 3, "wk-1", { mental: 4, free: 5 }),
    record("2024-03-01", 4, "wk-2", { anxiety: 5, work: 4, study: 3, free: 2 })
  ];

  // 1. PC 端：按钮在“共？条”右侧，空周期禁用，复制内容跟随页面语言
  const p = await openApp(t, () => {
    window.copiedTexts = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async text => { window.copiedTexts.push(text); } },
      configurable: true
    });
  }, now, baseUrl, { viewport: { width: 1280, height: 860 } });

  await p.locator('[data-nav="week"]').click();
  assert.equal(await p.locator("#copyTrendBtn").isVisible(), true);
  assert.equal(await p.locator("#copyTrendBtn").isDisabled(), true, "空周期应禁用复制按钮");

  await importText(p, JSON.stringify({ version: 3, records: rows }), "导入 3 条，恢复 0 条（跳过 0 条）");
  assert.equal(await p.locator("#copyTrendBtn").isDisabled(), false);

  const pcPos = await p.evaluate(() => {
    const cnt = document.querySelector("#periodCount").getBoundingClientRect();
    const btn = document.querySelector("#copyTrendBtn").getBoundingClientRect();
    return { rightOfCount: btn.left >= cnt.right - 1, sameRow: Math.abs(btn.y + btn.height / 2 - (cnt.y + cnt.height / 2)) < 6 };
  });
  assert.deepEqual(pcPos, { rightOfCount: true, sameRow: true });

  await p.locator("#copyTrendBtn").click();
  await p.waitForSelector("#copyTrendBtn.is-copied");
  const zhText = await p.evaluate(() => window.copiedTexts.at(-1));
  assert.match(zhText, /^Saltlog \| 周 \|.*2 条 \/ 2 天/);
  assert.match(zhText, /总体\(综合\)/);
  assert.match(zhText, /02-28@090000:433335 \| 03-01@090000:445432/);

  // 切换评分方式立即重置复制对勾；复制失败显示红色 × 图标
  await p.locator('#overallScoring [data-value="rhythm"]').click();
  assert.equal(await p.locator("#copyTrendBtn").evaluate(b => b.classList.contains("is-copied")), false);
  await p.evaluate(() => {
    window.origClip = navigator.clipboard.writeText;
    navigator.clipboard.writeText = async () => { throw new Error("denied"); };
    document.execCommand = () => false;
  });
  await p.locator("#copyTrendBtn").click();
  await p.waitForSelector("#copyTrendBtn.is-error");
  assert.equal(await p.locator("#copyTrendBtn .ico-err").isVisible(), true);
  await p.evaluate(() => { navigator.clipboard.writeText = window.origClip; });
  await p.locator('#overallScoring [data-value="equal"]').click();

  // 切换英语与年视图，复制内容切换为英文年紧凑编码
  await openSettings(p);
  await p.locator('[data-lang-choice="en"]').click();
  await closeSettings(p);
  await p.locator('[data-nav="year"]').click();
  await p.locator("#copyTrendBtn").click();
  await p.waitForSelector("#copyTrendBtn.is-copied");
  const enYearText = await p.evaluate(() => window.copiedTexts.at(-1));
  assert.match(enYearText, /^Saltlog \| Year \| 2024 \[2024-01-01\.\.2024-12-31\] \| 3 entries \/ 3 days/);
  assert.match(enYearText, /Overall\(All\)/);
  assert.deepEqual(enYearText.split("\n").slice(3), [`02|${".".repeat(21)}333333.....755559`, "03|779753"]);

  // 2. Android / 移动端：复制按钮在总标题最右侧并优先走原生 SaltlogClipboard 桥接
  const droidCtx = await browser.newContext({ timezoneId: "Asia/Shanghai", reducedMotion: "reduce", viewport: { width: 360, height: 780 }, hasTouch: true });
  const ap = await droidCtx.newPage();
  const apErrors = [];
  ap.on("pageerror", e => apErrors.push(e.message));
  t.after(async () => { await droidCtx.close(); assert.deepEqual(apErrors, []); });
  await ap.clock.install({ time: now });
  await ap.addInitScript(seed => {
    window.nativeCopied = [];
    window.SaltlogClipboard = { copyText: text => { window.nativeCopied.push(text); return true; } };
    window.__TAURI__ = {
      core: { invoke: async cmd => {
        if (cmd === "get_sync_config") return { configured: false, auto: true };
        if (cmd === "load_records") return { version: 3, records: seed, platform: "android", dataDir: "/private" };
        return {};
      } }
    };
  }, rows);
  await ap.goto(baseUrl);
  await ap.waitForFunction(() => !document.querySelector(".btn-primary").disabled);
  await ap.locator('[data-nav="month"]').click();

  assert.equal(await ap.locator("#copyTrendBtn").isVisible(), true);
  const mobilePos = await ap.evaluate(() => {
    const h = document.querySelector("#trendTitle").getBoundingClientRect();
    const b = document.querySelector("#copyTrendBtn").getBoundingClientRect();
    return {
      rightOfTitle: b.left >= h.right,
      nearRightEdge: window.innerWidth - b.right < 32,
      sameRow: Math.abs(b.y + b.height / 2 - (h.y + h.height / 2)) < 8
    };
  });
  assert.deepEqual(mobilePos, { rightOfTitle: true, nearRightEdge: true, sameRow: true });

  await ap.locator("#copyTrendBtn").click();
  await ap.waitForSelector("#copyTrendBtn.is-copied");
  assert.match(await ap.evaluate(() => window.nativeCopied.at(-1)), /^Saltlog \| 月 \| 2024年3月.*1@090000:445432/s);
});

test("移动端滑动动画仅由手势触发、顶栏点击无动画，且设置开关默认开启并本地持久化", async t => {
  // 1. 桌面端隐藏滑动开关
  const pc = await openApp(t, undefined, now, baseUrl, { viewport: { width: 1280, height: 760 } });
  await openSettings(pc);
  assert.equal(await pc.locator(".swipe-settings").isVisible(), false, "桌面端不应显示页面滑动开关");

  // 2. 移动端开启动画检测（reducedMotion: no-preference）
  const p = await openApp(t, () => {
    window.animLog = [];
    const origAnimate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      if (this.id === "entrySection" || this.id === "trendSection") {
        window.animLog.push({ id: this.id, keyframes });
      }
      return origAnimate.call(this, keyframes, options);
    };
  }, now, baseUrl, { hasTouch: true, viewport: { width: 360, height: 780 }, reducedMotion: "no-preference" });

  // 点击顶部导航栏不应触发页面平移动画
  await p.locator('[data-nav="week"]').click();
  assert.equal(await p.evaluate(() => window.animLog.length), 0, "点击顶部导航栏不应播放切页平移动画");
  await p.locator('[data-nav="entry"]').click();
  assert.equal(await p.evaluate(() => window.animLog.length), 0);

  // 左右手势滑动应触发切页并播放滑动入场动画
  const cdp = await p.context().newCDPSession(p);
  async function swipe(x, y, dx) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (const f of [0.25, 0.6, 1]) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx * f, y }] });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  const y = await p.locator(".sidebar").evaluate(e => Math.ceil(e.getBoundingClientRect().bottom + 26));
  await swipe(240, y, -120);
  assert.equal(await p.locator("[data-nav][aria-current=page]").getAttribute("data-nav"), "week");
  const logAfterSwipe = await p.evaluate(() => window.animLog);
  assert.equal(logAfterSwipe.length, 1, "手势滑动切页应播放入场滑动动画");
  assert.equal(logAfterSwipe[0].id, "trendSection");
  assert.match(logAfterSwipe[0].keyframes[0].transform, /translateX\(36px\)/);

  // 在设置中关闭页面滑动，刷新后保持关闭状态，手势不再切页但左边缘抽屉仍可用
  await openSettings(p);
  assert.equal(await p.locator(".swipe-settings").isVisible(), true);
  assert.equal(await p.locator("#swipeToggle").isChecked(), true, "页面滑动应默认开启");
  await p.locator("#swipeToggle").uncheck();
  await closeSettings(p);

  await p.reload();
  await openSettings(p);
  assert.equal(await p.locator("#swipeToggle").isChecked(), false, "关闭滑动状态应在本地持久化");
  await closeSettings(p);

  await swipe(240, y, -120);
  assert.equal(await p.locator("[data-nav][aria-current=page]").getAttribute("data-nav"), "entry", "关闭页面滑动后手势不应切页");
  // 左边缘抽屉不受关闭页面滑动影响
  await swipe(12, y, 125);
  assert.equal(await p.locator("#settingsDialog").evaluate(d => d.open), true);
  await closeSettings(p);
});

test("英语与日语录入选项在窄屏手机（320px）与窄桌面（740px）下不贴边不溢出", async t => {
  const desktopInit = () => {
    window.__TAURI__ = {
      core: { invoke: async cmd => {
        if (cmd === "get_sync_config") return { configured: false, auto: true };
        if (cmd === "load_records") return { version: 3, records: [], platform: "desktop", dataDir: "QA" };
        return {};
      } }
    };
  };
  for (const [label, viewport, initScript] of [
    ["mobile-320", { width: 320, height: 740 }, undefined],
    ["desktop-740", { width: 740, height: 700 }, desktopInit]
  ]) {
    const p = await openApp(t, initScript, now, baseUrl, { viewport });
    for (const lang of ["en", "ja"]) {
      await openSettings(p);
      await p.locator(`[data-lang-choice="${lang}"]`).click();
      await closeSettings(p);
      const check = await p.evaluate(() => {
        const opts = [...document.querySelectorAll(".scale .opt")];
        const clipped = opts.filter(btn => {
          const span = btn.querySelector(".opt-t");
          const br = btn.getBoundingClientRect();
          const sr = span.getBoundingClientRect();
          return sr.left < br.left + 1 || sr.right > br.right - 1 || btn.scrollWidth > btn.clientWidth + 1;
        });
        return { count: opts.length, clipped: clipped.map(b => b.innerText) };
      });
      assert.equal(check.count, 30);
      assert.deepEqual(check.clipped, [], `${label} ${lang} 不应有贴边或截断的录入选项`);
    }
  }
});

test("双端矩阵适配：PC（1280/740）与 Android（竖屏 360/横屏 844）在三语、全视图与全图型下零溢出且控件就位", async t => {
  const scoringByLanguage = { zh: "output", en: "baseline", ja: "stability" };
  const sample = [
    record("2024-01-10", 2, "m-jan"),
    record("2024-02-22", 3, "m-prev"),
    record("2024-02-28", 4, "m-wed", { free: 5 }),
    record("2024-03-01", 5, "m-fri", { free: 1 })
  ];
  async function openNative(platform, viewport) {
    const ctx = await browser.newContext({
      timezoneId: "Asia/Shanghai",
      reducedMotion: "reduce",
      viewport,
      hasTouch: platform === "android"
    });
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", e => errs.push(e.message));
    t.after(async () => { await ctx.close(); assert.deepEqual(errs, []); });
    await page.clock.install({ time: now });
    await page.addInitScript(({ plat, seed }) => {
      window.__TAURI__ = {
        core: { invoke: async cmd => {
          if (cmd === "get_sync_config") return { configured: false, auto: true };
          if (cmd === "load_records") return { version: 3, records: seed, platform: plat, dataDir: "QA" };
          return {};
        } }
      };
    }, { plat: platform, seed: sample });
    await page.goto(baseUrl);
    await page.waitForFunction(() => !document.querySelector(".btn-primary").disabled);
    return page;
  }

  // 1. PC 桌面端（1280x720 与最小窗口 740x560）
  for (const vp of [{ width: 1280, height: 720 }, { width: 740, height: 560 }]) {
    const pc = await openNative("desktop", vp);
    assert.equal(await pc.locator("html").getAttribute("data-layout"), "desktop");
    await openSettings(pc);
    assert.equal(await pc.locator(".swipe-settings").isVisible(), false);
    await pc.locator('[data-theme-choice="dark"]').click();
    await closeSettings(pc);
    for (const lang of ["zh", "en", "ja"]) {
      await openSettings(pc);
      await pc.locator(`[data-lang-choice="${lang}"]`).click();
      await closeSettings(pc);
      for (const [view, types] of [["week", ["line", "bar"]], ["month", ["line", "bar"]], ["year", ["stripe", "heatmap", "line", "bar"]]]) {
        await pc.locator(`#tabs [data-view="${view}"]`).click();
        if (view === "week") await pc.locator(`#overallScoring [data-value="${scoringByLanguage[lang]}"]`).click();
        await assertScoringControlsFit(pc, `PC ${vp.width} ${lang} ${view}`);
        await assertDistControlsFit(pc, `PC ${vp.width} ${lang} ${view}`);
        const columns = await pc.locator("[data-trend-module=overview] .figure").evaluateAll(nodes => nodes.map(node => node.offsetTop));
        assert.equal(columns[0], columns[1], "记录频次和评分分布应并排");
        assert.ok(await pc.locator(".dist-legend").evaluate(node => node.scrollWidth <= node.clientWidth));
        assert.equal(await pc.locator("#copyTrendBtn").isVisible(), true);
        for (const type of types) {
          await pc.locator(`#trendChartType [data-value="${type}"]`).click();
          const ok = await pc.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
          assert.equal(ok, true, `PC ${vp.width} ${lang} ${view}/${type} 不应横向溢出`);
        }
      }
    }
  }

  // 2. Android 端（竖屏 360x780 与横屏 844x390）
  for (const vp of [{ width: 360, height: 780 }, { width: 844, height: 390 }]) {
    const ap = await openNative("android", vp);
    assert.equal(await ap.locator("html").getAttribute("data-layout"), "mobile");
    await openSettings(ap);
    const sw = await ap.locator(".swipe-settings .switch-toggle").boundingBox();
    assert.ok(sw.width >= 44 && sw.height >= 44, `Android ${vp.width} 滑动开关触控热区应 >= 44px`);
    await ap.locator('[data-theme-choice="dark"]').click();
    await closeSettings(ap);
    for (const lang of ["zh", "en", "ja"]) {
      await openSettings(ap);
      await ap.locator(`[data-lang-choice="${lang}"]`).click();
      await closeSettings(ap);
      for (const [view, types] of [["week", ["line", "bar"]], ["month", ["line", "bar"]], ["year", ["stripe", "heatmap", "line", "bar"]]]) {
        await ap.locator(`[data-nav="${view}"]`).click();
        if (view === "week") await ap.locator(`#overallScoring [data-value="${scoringByLanguage[lang]}"]`).tap();
        await assertScoringControlsFit(ap, `Android ${vp.width} ${lang} ${view}`);
        await assertDistControlsFit(ap, `Android ${vp.width} ${lang} ${view}`);
        assert.ok(await ap.locator(".dist-legend button").evaluateAll(nodes =>
          nodes.every(b => b.offsetHeight >= 44 && b.scrollWidth <= b.clientWidth)));
        const titleRow = await ap.locator("#trendTitle").evaluate(title => {
          const box = title.getBoundingClientRect();
          const center = box.y + box.height / 2;
          const controls = [...document.querySelectorAll("#prevBtn, #nextBtn, #periodCount, #copyTrendBtn")];
          const aligned = controls.every(control => {
            const r = control.getBoundingClientRect();
            return r.left >= box.right && r.right <= innerWidth && Math.abs(r.y + r.height / 2 - center) < 2;
          });
          const marker = getComputedStyle(title, "::before");
          const detailSize = parseFloat(getComputedStyle(document.querySelector("#trendDetailTitle")).fontSize);
          const subtitles = [...document.querySelectorAll("#overallTitle, .chart-head h4")];
          return aligned && marker.zIndex === "-1" && marker.backgroundColor !== "rgba(0, 0, 0, 0)"
            && subtitles.length === 7 && subtitles.every(node => parseFloat(getComputedStyle(node).fontSize) < detailSize);
        });
        assert.ok(titleRow, `Android ${vp.width} ${lang} ${view} 的周期控件和走势标题层级应正确`);
        assert.equal(await ap.locator("#copyTrendBtn").isVisible(), true);
        const copyBox = await ap.locator("#copyTrendBtn").boundingBox();
        assert.ok(copyBox.width >= 40 && copyBox.height >= 40, `Android ${vp.width} 复制按钮触控热区应 >= 40px`);
        for (const type of types) {
          await ap.locator(`#trendChartType [data-value="${type}"]`).click();
          const ok = await ap.evaluate(() => {
            const main = document.querySelector(".main");
            return document.documentElement.scrollWidth <= window.innerWidth && main.scrollWidth <= main.clientWidth;
          });
          assert.equal(ok, true, `Android ${vp.width} ${lang} ${view}/${type} 不应横向溢出`);
        }
      }
    }
  }
});

test("补记日期栏支持最远 7 天前并持久化，本期记录明细带动态前缀、两列显示且双端适配无遮挡", async t => {
  // 1. 桌面端完整流程：默认今天、切换昨天/前天/展开 5 天（3~7 天前）、本地持久化、提交与两列分色检查
  const p = await openApp(t, undefined, now, baseUrl, { viewport: { width: 1280, height: 720 } });
  assert.equal(await p.locator('#entryDayOptions [data-day-offset="0"]').getAttribute("aria-pressed"), "true");
  assert.equal(await p.locator("#entryDayMoreText").isHidden(), true);

  // 展开更早日期应恰好提供 5 个日期（3~7 天前），且支持方向键移入菜单
  await p.locator("#entryDayMoreBtn").click();
  assert.equal(await p.locator("#entryDayMenu").isVisible(), true);
  await p.locator("#entryDayMoreBtn").press("ArrowDown");
  assert.equal(await p.evaluate(() => document.activeElement?.dataset.dayOffset), "3");
  await p.keyboard.press("Escape");
  assert.equal(await p.locator("#entryDayMenu").isHidden(), true);
  assert.equal(await p.evaluate(() => document.activeElement?.id), "entryDayMoreBtn");
  await p.locator("#entryDayMoreBtn").click();
  assert.deepEqual(
    await p.locator("#entryDayMenu [data-day-offset]").evaluateAll(nodes => nodes.map(n => n.dataset.dayOffset)),
    ["3", "4", "5", "6", "7"]
  );
  assert.equal(await p.locator('#entryDayMenu [data-day-offset="7"] small').innerText(), "七天前");
  // 2024-03-01（闰年）前 7 天是 2024-02-23（02-23，上周五）
  await p.locator('#entryDayMenu [data-day-offset="7"]').click();
  assert.equal(await p.locator("#entryDayMenu").isHidden(), true);
  assert.equal(await p.locator("#entryDayMoreBtn").getAttribute("aria-pressed"), "true");
  assert.equal(await p.locator("#entryDayMoreText").innerText(), "02-23");
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("saltlog-ui-v1")).entryDayOffset), 7);

  // 重载后仍保留本地所选偏移（不重置为今天）
  await p.reload();
  await p.waitForSelector("html.ready");
  assert.equal(await p.locator("#entryDayMoreBtn").getAttribute("aria-pressed"), "true");
  assert.equal(await p.locator("#entryDayMoreText").innerText(), "02-23");

  // 提交一条 7 天前（上周五 2024-02-23）的跨周补记记录
  await selectAll(p, 5);
  await p.locator(".btn-primary").click();
  await p.waitForFunction(() => document.querySelector("#statTotal").textContent === "1 条");
  assert.match(await p.locator("#feedback").innerText(), /02-23/);

  // 切换到昨天（2024-02-29，同周周四）并提交一条记录，提交后保持昨天选中
  await p.locator('#entryDayOptions [data-day-offset="1"]').click();
  assert.equal(await p.locator('#entryDayOptions [data-day-offset="1"]').getAttribute("aria-pressed"), "true");
  assert.equal(await p.locator("#entryDayMoreText").isHidden(), true);
  await selectAll(p, 4);
  await p.locator(".btn-primary").click();
  await p.waitForFunction(() => document.querySelector("#statTotal").textContent === "2 条");
  assert.equal(await p.locator("#statToday").innerText(), "0 条");
  assert.equal(await p.locator('#entryDayOptions [data-day-offset="1"]').getAttribute("aria-pressed"), "true");
  assert.match(await p.locator("#feedback").innerText(), /02-29/);

  // 切回今天（2024-03-01，本周五）提交一条今日记录
  await p.locator('#entryDayOptions [data-day-offset="0"]').click();
  await selectAll(p, 2);
  await p.locator(".btn-primary").click();
  await p.waitForFunction(() => document.querySelector("#statTotal").textContent === "3 条");
  assert.equal(await p.locator("#statToday").innerText(), "1 条");

  // 展开周视图本期记录明细，核对动态前缀、两列表头、周相对显示与仅补记提交时间换色
  assert.equal(await p.locator("#periodRecordsTitle").innerText(), "2024年2月26日–3月3日 第09周 本期记录明细");
  await p.locator("#periodRecords summary").click();
  await p.waitForSelector("#periodLogBody tr");
  assert.equal(await p.locator("#periodLogBody :is([data-tip-head], [title])").count(), 0);
  const headLabels = await p.locator("#periodLogHead th .th-full").evaluateAll(nodes => nodes.slice(0, 2).map(n => n.textContent));
  assert.deepEqual(headLabels, ["所属日期", "提交时间"]);
  const tableCheck = await p.locator("#periodLogBody tr").evaluateAll(rows => rows.map(tr => {
    const cells = [...tr.querySelectorAll("td")];
    return {
      entryDate: cells[0].textContent.trim(),
      submitTime: (cells[1].querySelector(".dt-full") || cells[1]).textContent.trim(),
      entryBackfill: cells[0].classList.contains("is-backfill"),
      submitBackfill: cells[1].classList.contains("is-backfill"),
      entryColor: getComputedStyle(cells[0]).color,
      submitColor: getComputedStyle(cells[1]).color,
      metricColor: getComputedStyle(cells[2]).color
    };
  }));
  assert.equal(tableCheck.length, 2);
  const todayRow = tableCheck.find(r => r.entryDate === "周五");
  const yesterdayRow = tableCheck.find(r => r.entryDate === "周四");
  assert.ok(todayRow && yesterdayRow);
  assert.match(todayRow.submitTime, /^\d{2}:\d{2}$/, "同日提交时间应只显示 HH:MM");
  assert.match(yesterdayRow.submitTime, /^本周五 \d{2}:\d{2}$/, "同周补记应显示本周X HH:MM");
  assert.equal(todayRow.submitBackfill, false);
  assert.equal(yesterdayRow.entryBackfill, false);
  assert.equal(yesterdayRow.submitBackfill, true);
  assert.notEqual(yesterdayRow.submitColor, todayRow.submitColor, "非今日记录的提交时间列颜色应区分");
  assert.equal(yesterdayRow.entryColor, todayRow.entryColor, "所属日期列颜色保持一致");
  assert.equal(yesterdayRow.metricColor, todayRow.metricColor, "指标列文字颜色应保持一致");

  // 切到上一周（W08），核对标题前缀更新与下周补记显示为「下周五 HH:MM」
  await p.locator("#prevBtn").click();
  assert.equal(await p.locator("#periodRecordsTitle").innerText(), "2024年2月19日–25日 第08周 本期记录明细");
  const prevWeekRow = await p.locator("#periodLogBody tr").first().evaluate(tr => {
    const cells = [...tr.querySelectorAll("td")];
    return {
      entryDate: cells[0].textContent.trim(),
      submitTime: (cells[1].querySelector(".dt-full") || cells[1]).textContent.trim(),
      backfill: cells[1].classList.contains("is-backfill")
    };
  });
  assert.equal(prevWeekRow.entryDate, "周五");
  assert.match(prevWeekRow.submitTime, /^下周五 \d{2}:\d{2}$/);
  assert.equal(prevWeekRow.backfill, true);

  // 切到月视图与年视图，核对标题前缀及省去年份与秒的日期/时间显示
  await p.locator('#tabs [data-view="month"]').click();
  assert.equal(await p.locator("#periodRecordsTitle").innerText(), "2024年2月 本期记录明细");
  const febRows = await p.locator("#periodLogBody tr").evaluateAll(rows => rows.map(tr => {
    const cells = [...tr.querySelectorAll("td")];
    return {
      entryDate: cells[0].textContent.trim(),
      submitTime: (cells[1].querySelector(".dt-full") || cells[1]).textContent.trim()
    };
  }));
  assert.equal(febRows.length, 2);
  assert.deepEqual(febRows.map(r => r.entryDate), ["02-29", "02-23"]);
  for (const r of febRows) assert.match(r.submitTime, /^03-01 \d{2}:\d{2}$/);

  await p.locator("#nextBtn").click();
  assert.equal(await p.locator("#periodRecordsTitle").innerText(), "2024年3月 本期记录明细");
  const marRow = await p.locator("#periodLogBody tr").first().evaluate(tr => {
    const cells = [...tr.querySelectorAll("td")];
    return { entryDate: cells[0].textContent.trim(), submitTime: cells[1].textContent.trim() };
  });
  assert.equal(marRow.entryDate, "03-01");
  assert.match(marRow.submitTime, /^\d{2}:\d{2}$/);

  await p.locator('#tabs [data-view="year"]').click();
  assert.equal(await p.locator("#periodRecordsTitle").innerText(), "2024年 本期记录明细");
  assert.equal(await p.locator("#periodLogBody tr").count(), 3);

  // 切回本周 W09 检查评分分布弹窗与图表悬停浮层
  await p.locator('#tabs [data-view="week"]').click();
  if (await p.locator("#currentBtn").isVisible()) await p.locator("#currentBtn").click();

  // 评分分布弹窗中仅非今日记录的时间带 is-backfill
  await p.locator('#distribution .dist-legend button[data-level="4"]').click();
  await p.waitForSelector("#ratingDialog[open]");
  assert.equal(await p.locator("#ratingDialog .rating-entries time.is-backfill").count(), 1);
  await p.locator("#ratingDialog .settings-close").click();

  // 图表悬停浮层中非今日记录的时间带 is-backfill
  await p.locator(".chart").first().locator(".day-range").first().hover();
  await p.waitForSelector("#tooltip:not([hidden])");
  assert.equal(await p.locator("#tooltip .tip-times .is-backfill").count(), 1);

  // 仅点击标题行末尾处才折叠，点击标题或空白区域不误触折叠
  await p.locator("#entryTitle").click();
  assert.equal(await p.locator("#entryPanel").evaluate(d => d.open), true);
  await p.locator("#entryPanel > summary").click({ position: { x: 480, y: 16 } });
  assert.equal(await p.locator("#entryPanel").evaluate(d => d.open), true);
  await p.locator("#entryFoldTrigger").click();
  assert.equal(await p.locator("#entryPanel").evaluate(d => d.open), false);
  await p.locator("#entryFoldTrigger").click();
  assert.equal(await p.locator("#entryPanel").evaluate(d => d.open), true);

  // 桌面端最小原生窗口 740x560 下三语且选中更早日期时，日期栏紧邻提交、不重叠且不溢出
  const pc740 = await openApp(t, () => {
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        if (cmd === "get_sync_config") return { configured: false, auto: true };
        if (cmd === "load_ui_preferences") return { preferences: { ...args.legacy, entryDayOffset: 7 } };
        if (cmd === "save_ui_preferences") return null;
        if (cmd === "load_records") return { version: 3, records: [], platform: "desktop", dataDir: "C:/mock" };
        return null;
      } }
    };
  }, now, baseUrl, { viewport: { width: 740, height: 560 } });
  assert.equal(await pc740.locator("html").getAttribute("data-layout"), "desktop");
  assert.equal(await pc740.locator("#entryDayMoreText").innerText(), "02-23");
  for (const lang of ["zh", "en", "ja"]) {
    await openSettings(pc740);
    await pc740.locator(`[data-lang-choice="${lang}"]`).click();
    await closeSettings(pc740);
    await pc740.locator(".btn-primary").click();
    assert.ok(await pc740.locator("#feedback").innerText());
    const geom = await pc740.evaluate(() => {
      const bar = document.querySelector("#entryDayBar").getBoundingClientRect();
      const submit = document.querySelector(".entry-foot .btn-primary").getBoundingClientRect();
      return {
        sameRow: Math.abs(bar.top + bar.height / 2 - submit.top - submit.height / 2) < 2,
        nextToSubmit: bar.right <= submit.left - 4 && submit.left - bar.right <= 16,
        noOverflow: document.documentElement.scrollWidth <= window.innerWidth
      };
    });
    assert.deepEqual(geom, { sameRow: true, nextToSubmit: true, noOverflow: true }, `740px ${lang} 录入日期栏位置应无遮挡`);
  }

  // 2. Android 端：不溢出、返回键优先关闭日期展开栏、跨日自动刷新日期标签
  const ap = await openApp(t, () => {
    window.backListeners = [];
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        if (cmd === "get_sync_config") return { configured: false, auto: true };
        if (cmd === "load_ui_preferences") return { preferences: { ...args.legacy, entryDayOffset: 3 } };
        if (cmd === "save_ui_preferences") return null;
        if (cmd === "load_records") return { version: 3, records: [], platform: "android", dataDir: "/private" };
        throw new Error(`unexpected: ${cmd}`);
      } },
      app: {
        onBackButtonPress: async cb => {
          const entry = { cb, active: true };
          window.backListeners.push(entry);
          return { unregister: async () => { entry.active = false; } };
        }
      }
    };
  }, now, baseUrl, { viewport: { width: 360, height: 780 }, hasTouch: true });

  assert.equal(await ap.locator("#entryDayMoreText").innerText(), "02-27");
  assert.equal(await ap.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await ap.locator("#entryDayMoreBtn").tap();
  assert.equal(await ap.locator("#entryDayMenu").isVisible(), true);
  await ap.waitForFunction(() => window.backListeners.some(l => l.active));
  await ap.evaluate(() => window.backListeners.find(l => l.active).cb());
  assert.equal(await ap.locator("#entryDayMenu").isHidden(), true);
  await ap.waitForFunction(() => window.backListeners.every(l => !l.active));

  // 移动端同样仅点击末尾处才折叠，轻触标题不误触
  await ap.locator("#entryTitle").tap();
  assert.equal(await ap.locator("#entryPanel").evaluate(d => d.open), true);
  await ap.locator("#entryFoldTrigger").tap();
  assert.equal(await ap.locator("#entryPanel").evaluate(d => d.open), false);
  await ap.locator("#entryFoldTrigger").tap();
  assert.equal(await ap.locator("#entryPanel").evaluate(d => d.open), true);

  // 跨过午夜后，保留相同相对偏移（3 天前）并自动刷新显示日期为 02-28
  await ap.clock.fastForward(12 * 60 * 60 * 1000 + 60_000);
  await ap.waitForFunction(() => document.querySelector("#entryDayMoreText").textContent === "02-28");
});

test("年度明细分页限制节点数量，最后一页与周期切换正确", async t => {
  const p = await openApp(t, () => {
    window.__TAURI__ = { core: { invoke: async name => {
      if (name === "load_records") return { platform: "android", version: 6, records: Array.from({length: 1825}, (_, i) => ({
        id: "r" + i, ts: Date.UTC(2024, 0, 1, 0, i * 30), mental: 1, physical: 2, anxiety: 3, work: 4, study: 5, free: 3
      })) };
      if (name === "get_sync_config") return { configured: false };
      return {};
    } } };
  }, now, baseUrl, { viewport: { width: 360, height: 740 }, hasTouch: true });
  await p.locator('[data-nav="year"]').click();
  await p.locator("#periodRecords summary").click();
  await p.waitForSelector("#periodPages:not([hidden])");
  assert.equal(await p.locator("#periodLogBody tr").count(), 50);
  assert.equal(await p.locator("#periodPages span").innerText(), "1 / 37");
  await p.locator('#periodPages [data-step="1"]').click();
  assert.equal(await p.locator("#periodPages span").innerText(), "2 / 37");
  await p.evaluate(() => {
    const next = document.querySelector('#periodPages [data-step="1"]');
    for (let n = 0; n < 35; n++) next.click();
  });
  assert.equal(await p.locator("#periodLogBody tr").count(), 25);
  assert.equal(await p.locator('#periodPages [data-step="1"]').isDisabled(), true);
  assert.equal(await p.locator("[data-period-del]").last().getAttribute("data-period-del"), "r0");
  await p.locator('[data-nav="month"]').click();
  assert.equal(await p.locator("#periodPages").isVisible(), false);
});

test("原生启动解锁、加密导出和恢复的密码不回填，错误密码可重试", async t => {
  const p = await openApp(t, () => {
    let unlocked = false;
    window.__TAURI__ = { core: { invoke: async (name,args) => {
      if (name === "load_records") {
        if (!unlocked) throw "请先解锁应用";
        return { platform: "desktop", version: 6, startupLocked:true, records: [] };
      }
      if (name === "unlock_startup") {
        if (args.password !== "test-key") throw "启动密码不正确或锁文件已损坏";
        unlocked = true;
      }
      if (name === "set_startup_password") window.changedLock = !args.enable && args.password === "test-key";
      if (name === "get_sync_config") return { configured:false };
      if (name === "export_records") {
        window.exportedEncrypted = args.passphrase === "test-backup" && args.defaultName.endsWith(".encrypted.json");
        return "backup";
      }
      if (name === "import_records") return '{"saltlogBackup":1}';
      if (name === "decrypt_backup") {
        if (args.password !== "test-backup") throw "备份口令不正确或文件已损坏";
        return '{"version":6,"records":[]}';
      }
      if (name === "merge_records") { window.didMerge = true; return {records:[], count:0}; }
      return {};
    } } };
    window.addEventListener("DOMContentLoaded", () => {
      const timer = setInterval(() => {
        const d = document.querySelector("#privacyDialog");
        if (!d?.open) return;
        clearInterval(timer);
        window.mandatory = document.querySelector("#privacyCancel").hidden;
        document.querySelector("#privacyPassword").value = "test-key";
        document.querySelector("#privacyAccept").click();
      }, 10);
    });
  });
  assert.equal(await p.evaluate(() => window.mandatory), true);
  await openSettings(p);
  await p.locator("#startupLockBtn").click();
  assert.equal(await p.locator("#privacyPassword").inputValue(), "");
  await p.locator("#privacyPassword").fill("test-key");
  await p.locator("#privacyAccept").click();
  await p.waitForFunction(() => window.changedLock);
  const icons = await p.locator("#exportBtn .ico, #secureExportBtn .ico").evaluateAll(nodes =>
    nodes.map(svg => {
      const { width, height } = svg.getBBox();
      return [width, height, svg.getBoundingClientRect().left];
    })
  );
  assert.equal(icons.length, 2);
  assert.ok(icons[0][0] > 0 && icons[0][1] > 0);
  assert.deepEqual(icons[1], icons[0]);
  await p.locator("#secureExportBtn .ico").click();
  await p.locator("#privacyPassword").fill("test-backup");
  await p.locator("#privacyConfirmation").fill("different");
  await p.locator("#privacyAccept").click();
  assert.match(await p.locator("#privacyError").innerText(), /不一致/);
  await p.locator("#privacyConfirmation").fill("test-backup");
  await p.locator("#privacyAccept").click();
  await p.waitForFunction(() => window.exportedEncrypted);
  await p.locator("#importBtn").click();
  await p.locator("#privacyPassword").fill("wrong");
  await p.locator("#privacyAccept").click();
  await p.waitForFunction(() => document.querySelector("#privacyError").textContent.includes("口令"));
  assert.equal(await p.locator("#privacyPassword").inputValue(), "");
  assert.equal(await p.evaluate(() => window.didMerge), undefined);
  await p.locator("#privacyPassword").fill("test-backup");
  await p.locator("#privacyAccept").click();
  await p.waitForFunction(() => window.didMerge);
});

test("双端仅在主动检查后提供应用内下载与安装更新，Android 支持权限引导与结果状态反馈", async t => {
  for (const mobile of [false, true]) {
    const p = await openApp(t, () => {
      window.calls = [];
      window.installStep = 0;
      window.__TAURI__ = { core: { invoke: async (cmd, args) => {
        if (cmd === "load_ui_preferences") return { preferences: {} };
        if (cmd === "get_sync_config") return { configured: false };
        if (cmd === "load_records") return { platform: innerWidth < 400 ? "android" : "desktop", revision: "a", records: [], customStatuses: {} };
        if (cmd === "check_update") {
          window.calls.push(cmd);
          if (window.calls.length === 1) throw Error("offline");
          return "2.0.0";
        }
        if (cmd === "download_update") {
          window.calls.push([cmd, args.version]);
          if (window.forceMismatch) throw "mismatch";
          return null;
        }
        if (cmd === "install_update") {
          window.calls.push([cmd, args.version]);
          if (innerWidth < 400) {
            window.installStep++;
            return window.installStep === 1 ? "permission" : "installing";
          }
          return "installing";
        }
      } } };
    }, now, baseUrl, { viewport: mobile ? { width: 320, height: 640 } : { width: 1280, height: 720 } });
    await openSettings(p);
    assert.deepEqual(await p.evaluate(() => window.calls), []);
    await p.locator("#updateCheck").click();
    assert.match(await p.locator("#updateStatus").innerText(), /失败/);
    assert.equal(await p.locator("#updateAction").isVisible(), false);
    await p.locator("#updateCheck").click();
    assert.equal(await p.locator("#updateAction").innerText(), "下载更新");
    await p.locator("#updateAction").click();
    const expected = ["check_update", "check_update", ["download_update", "2.0.0"]];
    assert.deepEqual(await p.evaluate(() => window.calls), expected);
    if (mobile) {
      assert.match(await p.locator("#updateStatus").innerText(), /安装包与签名已验证/);
      assert.equal(await p.locator("#updateAction").innerText(), "安装更新");
      await p.locator("#updateAction").click();
      assert.match(await p.locator("#updateStatus").innerText(), /安装未知应用/);
      assert.equal(await p.locator("#updateAction").innerText(), "安装更新");
      await p.locator("#updateAction").click();
      assert.match(await p.locator("#updateStatus").innerText(), /已调起系统更新/);
      assert.deepEqual(await p.evaluate(() => window.calls.slice(-2)), [["install_update", "2.0.0"], ["install_update", "2.0.0"]]);
      await p.evaluate(() => window.dispatchEvent(new CustomEvent("saltlog-android-update", { detail: "cancelled" })));
      assert.match(await p.locator("#updateStatus").innerText(), /已取消安装/);
      assert.equal(await p.locator("#updateAction").innerText(), "安装更新");
      await p.evaluate(() => window.dispatchEvent(new CustomEvent("saltlog-android-update", { detail: "storage" })));
      assert.match(await p.locator("#updateStatus").innerText(), /存储空间不足/);
      await p.evaluate(() => window.dispatchEvent(new CustomEvent("saltlog-android-update", { detail: "conflict" })));
      assert.match(await p.locator("#updateStatus").innerText(), /不一致/);
      assert.equal(await p.locator("#updateAction").innerText(), "下载更新");
      await p.evaluate(() => { window.forceMismatch = true; });
      await p.locator("#updateAction").click();
      assert.match(await p.locator("#updateStatus").innerText(), /不一致/);
    } else {
      assert.match(await p.locator("#updateStatus").innerText(), /签名已验证/);
      assert.equal(await p.locator("#updateAction").innerText(), "安装并重启");
      await p.locator("#updateAction").click();
      assert.deepEqual(await p.evaluate(() => window.calls.at(-1)), ["install_update", "2.0.0"]);
    }
    assert.ok(await p.locator("#settingsDialog").evaluate(d => d.scrollWidth <= d.clientWidth + 1));
  }
});

test("状态录入标题旁显示上次记录时间，随记录变动、跨日和三语更新且不误触折叠", async t => {
  const clockNow = new Date("2026-03-02T14:30:00");
  const p = await openApp(t, null, clockNow, baseUrl, { viewport: { width: 1280, height: 720 } });
  // 空存档时隐藏
  assert.equal(await p.locator("#entryLastRecord").isVisible(), false);

  const p2 = await openApp(t, () => {
    localStorage.setItem("saltlog", JSON.stringify({
      version: 6,
      records: [
        { id: "r-prev", ts: +new Date("2026-02-28T21:15:00"), mental: 3, physical: 3, anxiety: 3, work: 3, study: 3, free: 3 },
        { id: "r-yest", ts: +new Date("2026-03-01T08:45:00"), mental: 4, physical: 4, anxiety: 4, work: 4, study: 4, free: 4 }
      ],
      customStatuses: {},
      deleted: {}
    }));
  }, clockNow, baseUrl, { viewport: { width: 360, height: 780 }, hasTouch: true });
  assert.equal(await p2.locator("#entryLastRecord").innerText(), "昨日记录于 08:45");
  // 点击上次记录时间不误触折叠
  await p2.locator("#entryLastRecord").click();
  assert.equal(await p2.locator("#entryPanel").evaluate(d => d.open), true);

  // 提交今日记录后立即更新为今日
  for (const key of ["mental", "physical", "anxiety", "work", "study", "free"]) {
    await p2.locator(`.scale[data-key="${key}"] .opt[data-value="4"]`).click();
  }
  await p2.locator("#entryForm .btn-primary").click();
  await p2.waitForFunction(() => document.querySelector("#entryLastRecord").textContent === "今日记录于 14:30");

  // 切换三语且窄屏不溢出
  for (const [lang, expected] of [["en", "Logged today at 14:30"], ["ja", "今日 14:30 に記録"], ["zh", "今日记录于 14:30"]]) {
    await openSettings(p2);
    await p2.locator(`[data-lang-choice="${lang}"]`).click();
    await closeSettings(p2);
    assert.equal(await p2.locator("#entryLastRecord").innerText(), expected);
    assert.equal(await p2.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  }

  // 删除今日记录后自动回退到昨日记录时间
  await p2.locator("#logBody [data-del]").first().click();
  await p2.locator("#deleteDialog .delete-confirm").click();
  await p2.waitForFunction(() => document.querySelector("#entryLastRecord").textContent === "昨日记录于 08:45");

  // 跨过午夜后昨日变为前日
  await p2.clock.fastForward(10 * 60 * 60 * 1000);
  await p2.waitForFunction(() => document.querySelector("#entryLastRecord").textContent === "前日记录于 08:45");
});

test("开启自动检查后启动只获取版本，24 小时内不重复请求，手动检查始终可用", async t => {
  const p = await openApp(t, () => {
    window.__TAURI__ = { core: { invoke: async cmd => {
      if (cmd === "load_ui_preferences") return { preferences: { autoUpdateCheck: true } };
      if (cmd === "get_sync_config") return { configured: false };
      if (cmd === "load_records") return { platform: "desktop", revision: "a", records: [], customStatuses: {} };
      if (cmd === "check_update") {
        localStorage.calls = Number(localStorage.calls || 0) + 1;
        return "2.0.0";
      }
      if (/^(download|install)_/.test(cmd)) localStorage.unexpected = "1";
    } } };
  });
  await p.waitForSelector("html[data-update]");
  assert.equal(await p.evaluate(() => localStorage.calls), "1");
  await p.reload();
  await p.waitForSelector("html.ready");
  assert.equal(await p.evaluate(() => localStorage.calls), "1");
  await openSettings(p);
  await p.locator("#updateCheck").click();
  assert.equal(await p.evaluate(() => localStorage.calls), "2");
  await p.evaluate(() => localStorage.setItem("saltlog-update-check", String(Date.now() - 86400001)));
  await p.reload();
  await p.waitForSelector("html[data-update]");
  assert.equal(await p.evaluate(() => localStorage.calls), "3");
  assert.equal(await p.evaluate(() => localStorage.unexpected), undefined);
});
