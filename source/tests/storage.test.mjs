import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createStore, readImport, mergeRecords, normalizeRecord, parseArchive, validateRecords } from "../src/store.js";
import { createBackStack } from "../src/backstack.js";
import { mergeStatuses, summarizeStatus } from "../src/custom-status.js";
import { verifyFontSubset } from "../scripts/build-font.mjs";
import { METRICS, STORAGE_KEY, normalizeEntryDayOffset } from "../src/config.js";
import { addDays, correctedRecordTimestamp, dayKey, entryRecordTimestamp, formatEntryLastRecord, formatLatestRecord, formatPeriodRecordCols, formatPeriodRecordsTitle, getPeriod, groupByDay, isBackfillRecord, splitPeriodRecords } from "../src/date.js";
import { fmtRecordAgo, setLang } from "../src/i18n.js";
import { formatPeriodReport } from "../src/export-text.js";
import { createUiPreferences } from "../src/preferences.js";
import { bucketMeans } from "../src/charts/frame.js";
import { monthChart } from "../src/charts/metrics.js";
import { createOverallRecordScorer, overallDayMeans, overallDayScores, overallScore } from "../src/charts/overall.js";

const keys = METRICS.map(m => m.key);

test("最近记录按日历日显示当天、日、周、月或原日期", () => {
  const today = "2024-03-31";
  const format = day => formatLatestRecord(day && +new Date(day + "T12:00:00"), new Date(today + "T12:00:00"));
  setLang("zh");
  for (const [day, label] of [
    [undefined, "–"], [today, "今天"], ["2024-03-30", "一天前"], ["2024-03-29", "两天前"],
    ["2024-03-28", "三天前"], ["2024-03-27", "四天前"], ["2024-03-26", "五天前"],
    ["2024-03-25", "六天前"], ["2024-03-24", "一周前"], ["2024-03-18", "一周前"],
    ["2024-03-17", "两周前"], ["2024-03-10", "三周前"], ["2024-03-04", "三周前"],
    ["2024-03-03", "一个月前"], ["2024-02-29", "一个月前"], ["2024-02-28", "2024-02-28"],
    ["2024-04-01", "2024-04-01"]
  ]) assert.equal(format(day), label);
  for (const [lang, label] of [["en", "1 week ago"], ["ja", "1 週間前"]]) {
    setLang(lang);
    assert.equal(format("2024-03-24"), label);
  }
  setLang("zh");
});

test("状态录入标题旁的上次记录时间按今日、昨日、前日、月日与跨年格式化", () => {
  const today = new Date("2025-01-01T15:30:00");
  const fmt = dt => formatEntryLastRecord(dt && +new Date(dt), today);
  setLang("zh");
  assert.equal(fmt(null), "");
  assert.equal(fmt("2025-01-01T09:05:00"), "今日记录于 09:05");
  assert.equal(fmt("2024-12-31T21:40:00"), "昨日记录于 21:40");
  assert.equal(fmt("2024-12-30T08:15:00"), "前日记录于 08:15");
  assert.equal(fmt("2024-12-29T18:00:00"), "2024年12月29日记录于 18:00");
  assert.equal(formatEntryLastRecord(+new Date("2025-03-05T07:08:00"), new Date("2025-03-10T12:00:00")), "3月5日记录于 07:08");

  setLang("en");
  assert.equal(fmt("2025-01-01T09:05:00"), "Logged today at 09:05");
  assert.equal(fmt("2024-12-31T21:40:00"), "Logged yesterday at 21:40");
  assert.equal(fmt("2024-12-30T08:15:00"), "Logged 2 days ago at 08:15");
  assert.equal(fmt("2024-12-29T18:00:00"), "Logged Dec 29, 2024 at 18:00");
  assert.equal(formatEntryLastRecord(+new Date("2025-03-05T07:08:00"), new Date("2025-03-10T12:00:00")), "Logged Mar 5 at 07:08");

  setLang("ja");
  assert.equal(fmt("2025-01-01T09:05:00"), "今日 09:05 に記録");
  assert.equal(fmt("2024-12-31T21:40:00"), "昨日 21:40 に記録");
  assert.equal(fmt("2024-12-30T08:15:00"), "一昨日 08:15 に記録");
  assert.equal(fmt("2024-12-29T18:00:00"), "2024年12月29日 18:00 に記録");
  assert.equal(formatEntryLastRecord(+new Date("2025-03-05T07:08:00"), new Date("2025-03-10T12:00:00")), "3月5日 07:08 に記録");
  setLang("zh");
});
const record = (id, score = 3, ts = 12345) => ({
  ...(id === undefined ? {} : { id }),
  ts,
  ...Object.fromEntries(keys.map(k => [k, score]))
});

test("本期和上期按本地时间左闭右开筛选，保留乱序存档中的顺序", () => {
  for (const view of ["week", "month", "year"]) {
    const current = getPeriod(view, new Date(2024, 0, 1));
    const previous = getPeriod(view, addDays(current.start, -1));
    const rows = [+current.end, +current.end - 1, +previous.start, +current.start,
      +previous.start - 1, +current.start - 1].map((ts, i) => record(String(i), 3, ts));
    const { records, prevRecords } = splitPeriodRecords(rows, current, previous);
    assert.deepEqual(records.map(r => r.id), ["1", "3"], view);
    assert.deepEqual(prevRecords.map(r => r.id), ["2", "5"], view);
  }
});

test("分组均值保留空白，周期参考线按记录条数加权", () => {
  const buckets = [[1], [], [3, 4, 4]].map(records => ({ records }));
  assert.deepEqual(bucketMeans(buckets, n => n), { means: [1, null, 11 / 3], periodMean: 3 });
  assert.deepEqual(bucketMeans([], n => n), { means: [], periodMean: null });
});

test("月图七日均线按日等权，包含闰日和前六天，并跳过不足三天的窗口", () => {
  const period = getPeriod("month", new Date(2024, 2, 1));
  const rows = [[-7, 5], [-6, 1], [-1, 5], [-1, 5], [0, 3]]
    .map(([offset, value], i) => record(String(i), value, +addDays(period.start, offset)));
  const byDay = groupByDay(rows);
  for (const type of ["line", "bar"]) {
    const svg = monthChart(METRICS[0], rows.slice(-1), period, byDay, 346, "2024-03-31", type);
    assert.match(svg, /class="ma" d="M31\.0,69\.0"/, type);
  }
});

test("历史评分随算法和存档刷新，天数相同的改动也会重新计算", () => {
  const rows = Array.from({ length: 8 }, (_, i) => record(String(i), 3, +new Date(2024, 0, i + 1)));
  const last = rows.at(-1);
  const first = groupByDay(rows);
  const changed = groupByDay(rows.map(r => r === last ? r : record(r.id, 1, r.ts)));
  assert.equal(createOverallRecordScorer("baseline", first)(last), 3);
  assert.equal(createOverallRecordScorer("stability", first)(last).toFixed(2), "5.00");
  assert.equal(createOverallRecordScorer("baseline", first)(last), 3);
  assert.equal(createOverallRecordScorer("baseline", changed)(last), 5);
  assert.deepEqual(overallDayMeans(groupByDay([last]), "baseline", changed), [5]);
  assert.equal(createOverallRecordScorer("baseline", groupByDay(rows.slice(1)))(last), null);
});

test("单日总体评分对有记录的日期等权，复制摘要和上期差值使用相同口径", () => {
  const anchor = new Date(2024, 2, 1, 12);
  const records = [
    record("low", 1, +anchor),
    ...Array.from({ length: 6 }, (_, i) => ({
      ...record("high-" + i, 5, +new Date(2024, 1, 29, 12, i)),
      free: 3
    }))
  ];
  const prevRecords = [record("before", 1, +new Date(2024, 1, 21, 12))];
  setLang("zh");
  for (const scoringMethod of ["equal", "wellbeing", "output", "rhythm"]) {
    const summary = formatPeriodReport({
      view: "week", period: getPeriod("week", anchor), records, prevRecords, scoringMethod
    });
    assert.match(summary, /总体\([^)]+\) 3\.00\(\+2\.00\)/, scoringMethod);
  }
});

function desktopMock(initial = []) {
  let doc = { version: 3, notes: "preserve", records: initial.slice() };
  const calls = [];
  return {
    calls,
    get data() { return doc; },
    async invoke(cmd, args) {
      calls.push({ cmd, args });
      if (cmd === "load_records") {
        return { version: doc.version, records: structuredClone(doc.records), dataDir: "C:/mock-data" };
      }
      if (cmd === "add_record") {
        const norm = normalizeRecord(args.record);
        if (!norm) throw new Error("记录内容或编号异常");
        if (doc.records.some(r => r.id === norm.id)) throw new Error("记录编号重复，请重试");
        doc.records.push(norm);
        return { records: structuredClone(doc.records), count: 1, skipped: 0, changed: true, backupError: null };
      }
      if (cmd === "delete_record") {
        const before = doc.records.length;
        doc.records = doc.records.filter(r => r.id !== args.id);
        const removed = before - doc.records.length;
        return { records: structuredClone(doc.records), count: -removed, skipped: 0, changed: removed > 0, backupError: null };
      }
      if (cmd === "merge_records") {
        const res = mergeRecords(doc.records, args.records, {}, args.legacy);
        doc.records = res.records;
        return { records: structuredClone(doc.records), count: res.added, skipped: res.skipped, changed: res.added > 0, backupError: null };
      }
      throw new Error(`unexpected cmd: ${cmd}`);
    }
  };
}

test("桌面端通过 Rust 命令执行加载、新增、删除与合并，不传输整份存档", async () => {
  const disk = desktopMock([record("old")]);
  const store = createStore({ invoke: disk.invoke });
  assert.equal(store.isDesktop, true);

  const loaded = await store.load();
  assert.equal(loaded.records.length, 1);
  assert.equal(loaded.dataDir, "C:/mock-data");

  const added = await store.add(record("A"), "2026-11-26");
  assert.equal(added.count, 1);
  assert.deepEqual(added.records.map(r => r.id), ["old", "A"]);
  assert.equal(disk.calls.at(-1).cmd, "add_record");
  assert.equal("expected" in disk.calls.at(-1).args, false);

  const merged = await store.merge([record("new"), record("new"), record("bad", 9)], "2026-11-26");
  assert.equal(merged.count, 1);
  assert.equal(merged.skipped, 2);
  assert.equal(disk.data.notes, "preserve");

  const deleted = await store.remove("old", "2026-11-26");
  assert.equal(deleted.count, -1);
  assert.deepEqual(deleted.records.map(r => r.id), ["A", "new"]);
});

test("Android 走原生存储和系统选档命令，不打开桌面存档目录", async () => {
  const disk = desktopMock();
  const files = [];
  const store = createStore({ invoke: async (cmd, args) => {
    if (cmd === "load_records") return { ...(await disk.invoke(cmd, args)), platform: "android" };
    if (cmd === "import_records") { files.push(cmd); return '{"version":2,"records":[]}'; }
    if (cmd === "export_records") { files.push({ cmd, args }); return "content://documents/backup.json"; }
    return disk.invoke(cmd, args);
  } });
  await store.load();
  assert.equal(store.isNative, true);
  assert.equal(store.isDesktop, false);
  assert.equal((await store.add(record("phone"))).count, 1);
  assert.equal((await store.load()).records[0].id, "phone");
  assert.equal((await store.remove("phone")).count, -1);
  assert.deepEqual((await store.load()).records, []);
  assert.equal(await store.openDir(), "");
  assert.equal(disk.calls.some(call => call.cmd === "open_data_dir"), false);
  assert.equal(await store.pickImportText(), '{"version":2,"records":[]}');
  assert.equal(await store.exportJson("backup.json", "now"), "content://documents/backup.json");
  assert.deepEqual(files, ["import_records", { cmd: "export_records", args: { defaultName: "backup.json", exportedAt: "now", title: "导出状态记录" } }]);
});

test("浏览器端在共享锁内重新读取、紧凑存储并去重重复导入", async () => {
  let raw = null, locked = false, writes = 0;
  let queue = Promise.resolve();
  const storage = {
    getItem(key) { assert.equal(key, STORAGE_KEY); assert.ok(locked); return raw; },
    setItem(key, value) { assert.equal(key, STORAGE_KEY); assert.ok(locked); raw = value; writes++; }
  };
  const locks = {
    request(key, action) {
      assert.equal(key, STORAGE_KEY);
      queue = queue.then(() => {
        locked = true;
        try { return action(); } finally { locked = false; }
      });
      return queue;
    }
  };

  const a = createStore({ invoke: null, storage, locks });
  const b = createStore({ invoke: null, storage, locks });
  const incoming = [record(undefined), record(8)];
  const results = await Promise.all([a.merge(incoming), b.merge(incoming)]);
  assert.deepEqual(results.map(r => r.count), [2, 0]);
  assert.equal(writes, 1);
  assert.equal(raw.includes("\n"), false, "主存档应使用紧凑 JSON");
  assert.equal(JSON.parse(raw).records[1].id, "8");
});

test("删除全部要求精确口令和一致的存档版本，并清除删除标记和旧备份", async () => {
  const files = new Map([[STORAGE_KEY + "-before-v3", "old"]]);
  const storage = {
    getItem: key => files.get(key) ?? null,
    setItem: (key, value) => files.set(key, value),
    removeItem: key => files.delete(key)
  };
  const store = createStore({ invoke: null, storage, locks: { request: (_, write) => write() } });
  const old = await store.merge([record("one"), record("two")]);
  const current = await store.remove("two");
  await assert.rejects(store.deleteAll("delete ", current.revision));
  await assert.rejects(store.deleteAll("delete", old.revision));
  assert.equal((await store.load()).records.length, 1);
  const empty = await store.deleteAll("delete", current.revision);
  assert.equal(files.size, 1);
  assert.deepEqual(JSON.parse(empty.revision), { version: 6, records: [], customStatuses: {}, deleted: {} });
  assert.equal((await store.load()).records.length, 0);
});

test("兼容带 BOM 存档、拦截越界时间戳与空白编号、拒绝重复编号", () => {
  assert.equal(parseArchive('\uFEFF{"version":2,"records":[]}').records.length, 0);
  const badList = [
    { ...record("neg"), ts: -1 },
    { ...record("far"), ts: 300_000_000_000_000 },
    { ...record("blank"), id: "   " },
    record("\uFEFF"),
    { ...record("oob"), work: 6 }
  ];
  const merged = mergeRecords([], badList);
  assert.equal(merged.added, 0);
  assert.equal(merged.skipped, badList.length);
  assert.deepEqual(validateRecords([record("\u0085"), record("\uFEFFx")]).map(r => r.id), ["\u0085", "\uFEFFx"]);
  assert.throws(() => validateRecords([record("dup"), record("dup")]), /内容或编号异常/);
});

test("浏览器端保留旧存档附加字段且同条数据无变化时不重复写入", async () => {
  let raw = JSON.stringify({ version: 6, notes: "keep-me", records: [record("A")] });
  let writes = 0;
  const storage = {
    getItem: () => raw,
    setItem: (_, v) => { raw = v; writes++; }
  };
  const store = createStore({ invoke: null, storage, locks: { request: (_, write) => write() } });

  const noopDel = await store.remove("missing");
  assert.equal(noopDel.changed, false);
  assert.equal(writes, 0);

  const dupMerge = await store.merge([record("A")]);
  assert.equal(dupMerge.changed, false);
  assert.equal(writes, 0);

  const addRes = await store.add(record("B"));
  assert.equal(addRes.changed, true);
  assert.equal(writes, 1);
  assert.equal(JSON.parse(raw).notes, "keep-me");
});

test("Android 返回栈仅在弹层打开时注册监听，按 LIFO 关闭并在清空后注销", async () => {
  let bound = 0;
  let unbound = 0;
  let triggerBack = null;
  let resolveRegister = null;
  const api = {
    onBackButtonPress(cb) {
      bound++;
      triggerBack = cb;
      if (resolveRegister) {
        return new Promise(resolve => {
          const done = resolveRegister;
          resolveRegister = null;
          done(() => resolve({ unregister: async () => { unbound++; triggerBack = null; } }));
        });
      }
      return Promise.resolve({ unregister: async () => { unbound++; triggerBack = null; } });
    }
  };

  // 非 Android 端绝不注册
  const desktopStack = createBackStack({ shouldBind: () => false, getAppApi: () => api });
  await desktopStack.push("dialog", () => {});
  assert.equal(bound, 0);

  // Android 端按 LIFO 逐层关闭并在最后一层关闭后注销
  const closed = [];
  const stack = createBackStack({ shouldBind: () => true, getAppApi: () => api });
  await stack.push("settings", () => closed.push("settings"));
  await stack.push("delete", () => closed.push("delete"));
  assert.equal(bound, 1);
  assert.equal(unbound, 0);

  triggerBack();
  await stack.whenIdle();
  assert.deepEqual(closed, ["delete"]);
  assert.equal(unbound, 0);

  triggerBack();
  await stack.whenIdle();
  assert.deepEqual(closed, ["delete", "settings"]);
  assert.equal(unbound, 1);

  // 快速打开又在注册完成前关闭时，完成注册后应立即注销避免泄漏
  let finishAsync;
  resolveRegister = fn => { finishAsync = fn; };
  const pPush = stack.push("picker", () => {});
  await Promise.resolve();
  const pRemove = stack.remove("picker");
  finishAsync();
  await Promise.all([pPush, pRemove]);
  assert.equal(bound, 2);
  assert.equal(unbound, 2);
});

test("内嵌宋体子集覆盖全部衬线标题与日期数字字符", async () => {
  const info = await verifyFontSubset();
  assert.ok(info.count >= 30, "应覆盖全部标题与日期数字字符");
  assert.ok(info.bytes > 1000 && info.bytes < 60_000, `字体体积应在合理区间，当前 ${info.bytes} B`);
});

test("浏览器删除后导入同一份备份仅恢复一次，旧编号仍有墓碑", async () => {
  let raw = null;
  const store = createStore({ invoke: null, storage: {getItem: () => raw, setItem: (_, next) => {raw=next;}}, locks: {request: (_, action) => action()} });
  const original=record("__proto__");
  await store.add(original);
  await store.remove(original.id);
  const first=await store.merge([original, original]);
  assert.equal(first.restored,1);
  assert.equal(first.skipped,1);
  assert.notEqual(first.records[0].id,original.id);
  assert.equal(Object.hasOwn(JSON.parse(raw).deleted,original.id),true);
  assert.equal((await store.merge([original])).changed,false);
});

test("批量恢复时按最新所属时间去重，同一时刻不同指标保留", () => {
  const original = record("moving", 3, 100);
  const incoming = [
    record("first", 2, 100),
    { ...original, ts: 200, recordedAt: 100, dateRevision: "1".repeat(32) },
    record("old", 3, 100), record("new", 3, 200), record("first", 2, 100),
    record("added", 4, 300), record("duplicate", 4, 300)
  ];
  const result = mergeRecords([original], incoming, { first: 1, old: 1, new: 1, duplicate: 1 });
  assert.deepEqual([result.added, result.restored, result.updated, result.skipped], [3, 2, 1, 3]);
  assert.deepEqual(result.records.map(row => [row.ts, row.mental]), [[200, 3], [100, 2], [100, 3], [300, 4]]);
});

test("读档连续跳过已删行后保留后续记录，已删行仍须通过校验", () => {
  const rows = ["a", "b", "c", "d", "e"].map(id => record(id));
  const archive = { version: 6, deleted: { a: 10, b: 11, d: 12 }, records: rows };
  assert.deepEqual(parseArchive(JSON.stringify(archive)).records, [rows[2], rows[4]]);
  rows[0].customAnswers = { unknown: "invalid" };
  assert.throws(() => parseArchive(JSON.stringify(archive)), /自定义状态答案无效/);
});

test("旧版存档和备份只转换一次，保留自动编号、删除标记及附加字段", async () => {
  const row = { ...record(undefined, 2), note: "keep" };
  const id = normalizeRecord(row).id;
  const old = { version: 2, notes: "keep", deleted: { gone: 100 }, records: [row, record("gone")] };
  let raw = JSON.stringify(old);
  let writes = 0;
  const store = createStore({ invoke: null, storage: {
    getItem: () => raw,
    setItem: (_, value) => { raw = value; writes++; }
  }, locks: { request: (_, action) => action() } });
  const expected = { ...row, id, anxiety: 4 };
  for (let i = 0; i < 2; i++) {
    const snapshot = await store.load();
    assert.deepEqual(snapshot, { version: 6, customStatuses: {}, records: [expected], dataDir: "", revision: raw });
    assert.equal(await store.load(snapshot.revision), null);
  }
  assert.deepEqual(JSON.parse(raw), { ...old, version: 6, customStatuses: {}, records: [expected] });
  for (const backup of [[row], { records: [row] }, { version: 2, records: [row] }, JSON.parse(raw)]) {
    const imported = readImport(backup);
    assert.deepEqual(mergeRecords([], imported.records, {}, imported.legacy).records, [expected]);
    assert.equal((await store.merge(imported.records, undefined, imported.legacy)).count, 0);
  }
  assert.equal(writes, 1);
  assert.throws(() => readImport({ version: 7, records: [row] }));
});

test("旧版损坏行保留原文，可迁移的记录仍可使用", async () => {
  const original = JSON.stringify({ version: 2, records: [record("good", 1), record("invalid", 0), record("good", 4)] });
  const files = new Map([[STORAGE_KEY, original]]);
  const store = createStore({ invoke: null, storage: {
    getItem: key => files.get(key), setItem: (key, value) => files.set(key, value)
  }, locks: { request: (_, action) => action() } });
  assert.deepEqual((await store.load()).records, [{ ...record("good", 1), anxiety: 5 }]);
  assert.equal(files.get(STORAGE_KEY + "-before-v3"), original);
  assert.equal((await store.add(record("new", 3))).count, 1);
  const brokenList = '{"version":2,"records":null,"deleted":{"gone":1}}';
  files.set(STORAGE_KEY, brokenList);
  assert.deepEqual((await store.load()).records, []);
  assert.equal(files.get(STORAGE_KEY + "-before-v3"), brokenList);
  assert.deepEqual(JSON.parse(files.get(STORAGE_KEY)).deleted, { gone: 1 });
});

test("v3 原分值升级到 v6，问题及选项无损往返，重复导入不会撤销归档", async () => {
  const old = record("pre-v4", 1);
  let raw = JSON.stringify({ version: 3, records: [old] });
  const store = createStore({ invoke: null, storage: {
    getItem: () => raw, setItem: (_, s) => { raw = s; }
  }, locks: { request: (_, action) => action() } });
  const id = "a".repeat(32);
  const status = { kind: "binary", title: "做饭", archived: false,
    options: ["有", "没有"].map((label, color) => ({ label, color, id: String(color).repeat(32) })) };
  assert.deepEqual((await store.load()).records, [old]);
  const created = await store.merge([], undefined, false, { [id]: status });
  assert.equal(created.changed, true);
  assert.equal(created.count, 0);
  const answer = { ...record("with-answer"), customAnswers: { [id]: status.options[1].id } };
  await store.add(answer);
  await store.add(record("blank"));
  const backup = readImport(JSON.parse(raw));
  await store.merge([], undefined, false, { [id]: { ...status, archived: true } });
  const result = await store.merge(backup.records, undefined, backup.legacy, backup.customStatuses);
  assert.equal(result.changed, false);
  assert.equal(result.customStatuses[id].archived, true);
  const before = raw;
  await assert.rejects(store.merge([], undefined, false, { [id]: { ...status, title: "冲突" } }));
  await assert.rejects(store.add({ ...record("unknown"), customAnswers: { [id]: "missing" } }));
  assert.equal(raw, before);
  raw = null;
  const restored = await store.merge(backup.records, undefined, backup.legacy, backup.customStatuses);
  assert.deepEqual(restored.records, [old, answer, record("blank")]);
  assert.deepEqual(restored.customStatuses, { [id]: status });
  const manual = status.options.map(o => ({ ...record(undefined, 2), customAnswers: { [id]: o.id } }));
  assert.equal((await store.merge(manual)).count, 2);
  assert.equal((await store.merge(manual)).count, 0);
});

test("自定义状态的归档和编辑独立合并，恢复后旧备份不会再次归档，删除仍优先", () => {
  const id = "a".repeat(32);
  const status = { kind: "binary", archived: true, title: "读书",
    options: ["是", "否"].map((label, color) => ({ label, color, id: String(color).repeat(32) })) };
  const restored = { ...status, archived: false, archiveRevision: "2".repeat(32) };
  const edited = { ...status, title: "阅读", revision: "3".repeat(32) };
  for (const [a, b] of [[restored, edited], [edited, restored]]) {
    const { statuses } = mergeStatuses({ [id]: a }, { [id]: b });
    assert.deepEqual(statuses[id], { ...edited, archived: false, archiveRevision: restored.archiveRevision });
    assert.equal(mergeStatuses(statuses, { [id]: status }).changed, false);
    assert.equal(mergeStatuses(statuses, { [id]: { ...status, archiveRevision: "1".repeat(32) } }).changed, false);
    assert.equal(mergeStatuses({ [id]: null }, statuses).statuses[id], null);
  }
  assert.throws(() => mergeStatuses({}, { [id]: { ...status, archiveRevision: "invalid" } }));
});

test("v5 改日期保留编号、提交时间与答案，重复导入和过期编辑不会回退或复活记录", async () => {
  const id = "c".repeat(32);
  const status = { kind: "binary", archived: false, title: "阅读",
    options: ["是", "否"].map((label, color) => ({ label, color, id: String(color).repeat(32) })) };
  const row = { ...record("move", 4, +new Date(2024, 2, 1, 19, 2, 3, 4)), note: "保留", customAnswers: { [id]: status.options[0].id } };
  let raw = JSON.stringify({ version: 5, records: [row], customStatuses: { [id]: status } });
  const store = createStore({ invoke: null, storage: {
    getItem: () => raw, setItem: (_, value) => { raw = value; }
  }, locks: { request: (_, write) => write() } });
  const ts = correctedRecordTimestamp(row, "2024-02-29");
  assert.equal(ts, +new Date(2024, 1, 29, 19, 2, 3, 4));
  assert.ok(Number.isNaN(correctedRecordTimestamp(row, "2023-02-29")));
  const result = await store.move(row, ts);
  const moved = result.records[0];
  assert.match(moved.dateRevision, /^[a-f0-9]{32}$/);
  assert.deepEqual(moved, { ...row, ts, recordedAt: row.ts, dateRevision: moved.dateRevision });
  assert.deepEqual(mergeRecords([row], [moved]).records, [moved]);
  assert.deepEqual(mergeRecords([row], [{ ...moved, work: 1 }]).records, [row]);
  assert.equal(normalizeRecord({ ...row, dateRevision: moved.dateRevision }), null);
  assert.equal(normalizeRecord({ ...moved, dateRevision: "oops" }), null);
  assert.equal((await store.merge([row])).changed, false);
  assert.equal((await store.move(row, ts - 1)).changed, false);
  const back = (await store.move(moved, correctedRecordTimestamp(moved, "2024-03-01"))).records[0];
  assert.ok(back.dateRevision > moved.dateRevision);
  assert.equal(back.ts, row.ts);
  assert.equal(isBackfillRecord(back), false);
  assert.equal((await store.merge([moved])).changed, false);
  await store.remove(row.id);
  assert.equal((await store.move(back, ts)).changed, false);
  assert.deepEqual((await store.load()).records, []);
});

test("测试存档涵盖全部模板，示例周中每项的每个选项至少计入两次", async () => {
  const raw = await readFile(new URL("./fixtures/saltlog-custom-v6.json", import.meta.url), "utf8");
  const { customStatuses, records } = parseArchive(raw);
  const week = records.filter(r => r.ts >= Date.parse("2026-12-14T00:00:00+08:00"));
  const kinds = new Set();
  for (const [id, status] of Object.entries(customStatuses)) {
    kinds.add(status.kind + status.options.length);
    assert.ok(summarizeStatus(id, status, week).counts.every(n => n >= 2), status.title);
  }
  assert.deepEqual(kinds, new Set(["binary2", "ordinal3", "ordinal4", "ordinal5", "category4", "category5"]));
  assert.equal(Object.values(customStatuses).filter(s => s.archived).length, 1);
  assert.equal(mergeRecords(records, records, {}, false, customStatuses).added, 0);
  assert.ok(records.some(isBackfillRecord) && records.some(r => !r.customAnswers));
});

test("自定义走势按所属日统计，留空、补录、重复类别和删除使用各自口径", () => {
  const date = +new Date(2024, 1, 29, 12);
  const key = dayKey(new Date(date));
  const rows = [
    { id: "a", ts: date, recordedAt: date + 86400000, customAnswers: { food: "one" } },
    { id: "b", ts: date + 1, customAnswers: { food: "three" } },
    { id: "z", ts: date + 2 }
  ];
  const summarize = (kind, records) => summarizeStatus("food", { kind, options: ["one", "two", "three"].map(id => ({ id })) }, records);
  assert.deepEqual(summarize("binary", rows).counts, [1, 0, 0]);
  assert.equal(summarize("ordinal", rows).days.get(key).value, 2);
  assert.deepEqual(summarize("category", [...rows, rows[0]]).counts, [2, 0, 1]);
  assert.equal(summarize("ordinal", rows.slice(1)).days.get(key).value, 3);
  assert.equal(summarize("binary", rows.slice(2)).total, 0);
});

test("本机偏好写入失败后可以重新选择同一项重试", async () => {
  const changes = [];
  let notify;
  const preferences = createUiPreferences({
    invoke: async (command, args) => {
      if (command === "load_ui_preferences") return { preferences: { theme: "light" } };
      assert.equal(command, "save_ui_preferences");
      changes.push(args.changes);
      if (changes.length === 1) throw new Error("temporary write failure");
    },
    onError: status => notify(status)
  });
  await preferences.load();

  const failed = new Promise(resolve => { notify = resolve; });
  preferences.set("theme", "dark");
  assert.equal(await failed, "settings.preferencesSaveFailed");

  const saved = new Promise(resolve => { notify = resolve; });
  preferences.set("theme", "dark");
  assert.equal(await saved, "");
  assert.deepEqual(changes, [{ theme: "dark" }, { theme: "dark" }]);
});

test("六种总体算法公式、空白日跳空与历史窗口边界正确，导出使用本地化模式名", () => {
  const anchor = new Date(2024, 2, 1, 12);
  const mkDay = (ymd, overrides = {}) => ({
    ...record(`d-${ymd}`, 3, new Date(`${ymd}T12:00:00`).getTime()),
    ...overrides
  });

  // 1. 身心、产出、劳逸、综合的精确边界
  assert.equal(overallScore(mkDay("2024-03-01", { mental: 5, physical: 5, anxiety: 1 }), "wellbeing").toFixed(2), "2.33");
  assert.equal(overallScore(mkDay("2024-03-01", { work: 5, study: 1 }), "output"), 5);
  assert.equal(overallScore(mkDay("2024-03-01", { work: 3, study: 3 }), "output"), 4);
  assert.equal(overallScore(mkDay("2024-03-01", { work: 2, study: 2 }), "output"), 2.75);
  assert.equal(overallScore(mkDay("2024-03-01", { work: 5, study: 1, free: 3 }), "rhythm"), 5);
  assert.equal(overallScore(mkDay("2024-03-01", { work: 5, study: 1, free: 1 }), "rhythm"), 3);
  assert.equal(overallScore(mkDay("2024-03-01", { work: 1, study: 1, free: 5 }), "rhythm"), 5);
  assert.equal(overallScore(mkDay("2024-03-01", { work: 1, study: 1, free: 1 }), "rhythm"), 1);
  assert.equal(overallScore(mkDay("2024-03-01", { work: 5, study: 5, free: 5 }), "rhythm"), 4);
  assert.equal(overallScore(mkDay("2024-03-01", { mental: 3, physical: 3, anxiety: 3, work: 3, study: 3, free: 3 }), "equal").toFixed(2), "3.90");
  assert.equal(overallScore(record("min", 1), "equal"), 1);
  assert.equal(overallScore(mkDay("2024-03-01", { mental: 5, physical: 5, anxiety: 5, work: 5, study: 1, free: 3 }), "equal"), 5);

  // 2. 基线（跳过空白日取此前最多 28 个有记录日中位数，至少 7 天）与稳定（近 14 自然日内最近最多 7 个有记录日，至少 3 天）
  const historyRows = [
    // 7 个早期平稳日（中间夹空白日，每日综合均为 3.90）
    mkDay("2024-01-01"), mkDay("2024-01-03"), mkDay("2024-01-06"), mkDay("2024-01-10"),
    mkDay("2024-01-14"), mkDay("2024-01-18"), mkDay("2024-01-22"),
    // 停更超过 14 天后于 2024-02-28 回归（当日综合 5.00）、2024-02-29（1.00）、2024-03-01（3.90）
    mkDay("2024-02-28", { mental: 5, physical: 5, anxiety: 5, work: 5, study: 1, free: 3 }),
    mkDay("2024-02-29", { mental: 1, physical: 1, anxiety: 1, work: 1, study: 1, free: 1 }),
    mkDay("2024-03-01")
  ];
  const allByDay = new Map();
  for (const r of historyRows) {
    const key = r.id.slice(2);
    allByDay.set(key, [r]);
  }
  const baseScores = overallDayScores(allByDay, "baseline");
  assert.equal(baseScores.get("2024-01-22"), null, "第 7 个有记录日尚无 7 天前置历史");
  assert.equal(baseScores.get("2024-02-28"), 5, "停更后回归仍能对照此前 7 个有记录日中位数：3+2*(5-3.9)=5.2→5");
  assert.equal(baseScores.get("2024-02-29"), 1, "3+2*(1-3.9)=-2.8→1");
  assert.equal(baseScores.get("2024-03-01"), 3, "与历史中位数 3.90 持平时基线为 3.00");

  const stabScores = overallDayScores(allByDay, "stability");
  assert.equal(stabScores.get("2024-01-01"), null);
  assert.equal(stabScores.get("2024-01-03"), null);
  assert.equal(stabScores.get("2024-01-06"), 5, "近 14 日内满 3 天且全部相等时标准差为 0 → 5");
  assert.equal(stabScores.get("2024-02-28"), null, "停更超过 14 自然日回归首日不拿陈旧记录凑数");
  assert.equal(stabScores.get("2024-02-29"), null, "停更回归第 2 日仍不足 3 天");
  assert.equal(stabScores.get("2024-03-01").toFixed(2), "1.63", "回归满 3 日后按近 14 日内 3 日 [5,1,3.9] 的标准差出分");

  const weekRecs = historyRows.slice(-3);
  assert.deepEqual(overallDayMeans(new Map(weekRecs.map(r => [r.id.slice(2), [r]])), "stability", allByDay).map(v => v.toFixed(2)), ["1.63"]);

  // 3. 本地化模式名导出（含跨期全量历史传入）
  const period = getPeriod("week", anchor);
  const localized = [
    { method: "output", lang: "zh", label: "总体(产出)", score: "3.33" },
    { method: "baseline", lang: "en", label: "Overall(Base)", score: "3.00" },
    { method: "stability", lang: "ja", label: "全体(安定)", score: "1.63" }
  ];
  try {
    for (const { method, lang, label, score } of localized) {
      setLang(lang);
      const text = formatPeriodReport({ view: "week", period, records: weekRecs, byDay: allByDay, scoringMethod: method });
      assert.ok(text.includes(`${label} ${score}`), `${method} 导出应包含 ${label} ${score}，实际：${text}`);
    }
  } finally {
    setLang("zh");
  }
});

test("周/月/年紧凑状态文本导出跟随语言，全年 366 天防溢出且编码精确", () => {
  const mk = (ymd, hms, vals) => ({
    id: `${ymd}-${hms}`,
    ts: new Date(`${ymd}T${hms}`).getTime(),
    mental: vals[0], physical: vals[1], anxiety: vals[2], work: vals[3], study: vals[4], free: vals[5]
  });
  const weekRecs = [
    mk("2024-02-28", "09:15:00", [2, 3, 4, 2, 3, 4]),
    mk("2024-03-01", "09:00:01", [3, 3, 3, 3, 3, 3]),
    mk("2024-03-01", "09:00:59.042", [5, 4, 1, 5, 4, 2])
  ];
  const prevRecs = [mk("2024-02-22", "09:00:00", [2, 2, 2, 2, 2, 2])];
  const anchor = new Date(2024, 2, 1, 12);
  try {
    setLang("zh");
    const wp = getPeriod("week", anchor);
    const zhWeek = formatPeriodReport({ view: "week", period: wp, records: weekRecs, prevRecords: prevRecs, scoringMethod: "equal" });
    assert.match(zhWeek, /^Saltlog \| 周 \|.*\[2024-02-26\.\.2024-03-03\] \| 3 条 \/ 2 天/);
    assert.match(zhWeek, /总体\(综合\)/);
    assert.match(zhWeek, /默认UTC偏移[+-]\d{4,6}/);
    assert.match(zhWeek, /02-28@091500:234234 \| 03-01@090001:333333,090059\.042:541542/);

    setLang("en");
    const mp = getPeriod("month", anchor);
    const enMonth = formatPeriodReport({ view: "month", period: mp, records: weekRecs.slice(1), prevRecords: [], scoringMethod: "rhythm" });
    assert.match(enMonth, /^Saltlog \| Month \| Mar 2024 \[2024-03-01\.\.2024-03-31\] \| 2 entries \/ 1 day/);
    assert.match(enMonth, /Overall\(Pace\)/);
    assert.match(enMonth, /Awful\/Poor\/Fair\/Good\/Great/);
    assert.match(enMonth, /None\/Low\/Mid\/High\/Max/);
    assert.match(enMonth, /Data: 1@090001:333333,090059\.042:541542/);

    setLang("ja");
    const yp = getPeriod("year", anchor);
    const jaYear = formatPeriodReport({ view: "year", period: yp, records: weekRecs, prevRecords: [], scoringMethod: "equal" });
    assert.match(jaYear, /^Saltlog \| 年 \| 2024年 \[2024-01-01\.\.2024-12-31\] \| 3 件 \/ 2 日/);
    assert.match(jaYear, /全体\(総合\)/);
    assert.deepEqual(jaYear.split("\n").slice(3), [`02|${".".repeat(27)}357357`, "03|763764|2"]);

    // 闰年每天 100 条。三种语言均按实际 UTF-8 字节数校验。
    const fullYear = [];
    for (let d = new Date(2024, 0, 1); d.getFullYear() === 2024; d.setDate(d.getDate() + 1)) {
      for (let i = 0; i < 100; i++) {
        fullYear.push({ id: String(fullYear.length), ts: +d + i, mental: 4, physical: 4, anxiety: 5, work: 3, study: 4, free: 2 });
      }
    }
    assert.equal(fullYear.length, 36600);
    for (const lang of ["zh", "en", "ja"]) {
      setLang(lang);
      const dense = formatPeriodReport({ view: "year", period: getPeriod("year", anchor), records: fullYear, prevRecords: prevRecs, scoringMethod: "equal" });
      const bytes = Buffer.byteLength(dense, "utf8");
      const lines = dense.split("\n");
      assert.ok(bytes < 4800, `${lang} 全年导出为 ${bytes} 字节`);
      assert.equal(lines.length, 3 + 12);
      assert.equal(lines[4], `02|${"779573".repeat(29)}|${Array(29).fill("2s").join(",")}`);
    }
  } finally {
    setLang("zh");
  }
});

test("补记日期偏移、时间戳构造与 recordedAt 校验正确", () => {
  for (let i = 0; i <= 7; i++) assert.equal(normalizeEntryDayOffset(i), i);
  for (const bad of [-1, 8, 1.5, "1", null, undefined]) assert.equal(normalizeEntryDayOffset(bad), 0);
  setLang("zh");
  assert.equal(fmtRecordAgo(7, "day"), "七天前");

  const now = new Date(2024, 2, 1, 8, 30, 12, 345);
  assert.equal(entryRecordTimestamp(0, now), now.getTime());
  const yTs = entryRecordTimestamp(1, now);
  assert.equal(dayKey(new Date(yTs)), "2024-02-29");
  assert.equal(new Date(yTs).getHours(), 8);
  assert.equal(new Date(yTs).getMinutes(), 30);
  const sevenAgo = entryRecordTimestamp(7, now);
  assert.equal(dayKey(new Date(sevenAgo)), "2024-02-23");

  const normal = normalizeRecord({ ...record("n1", 3, now.getTime()) });
  assert.equal(isBackfillRecord(normal), false);
  const sameDay = normalizeRecord({ ...record("n2", 3, now.getTime()), recordedAt: now.getTime() + 1000 });
  assert.equal(isBackfillRecord(sameDay), false);
  const backfill = normalizeRecord({ ...record("b1", 4, yTs), recordedAt: now.getTime() });
  assert.equal(backfill.recordedAt, now.getTime());
  assert.equal(isBackfillRecord(backfill), true);

  for (const badRecordedAt of [-1, 300_000_000_000_000, "123", 1.5, null]) {
    assert.equal(normalizeRecord({ ...record("bad", 3, yTs), recordedAt: badRecordedAt }), null);
  }
});

test("本期记录明细标题前缀、两列格式与周相对判定正确", () => {
  try {
    setLang("zh");
    assert.equal(
      formatPeriodRecordsTitle("week", getPeriod("week", new Date(2026, 11, 9))),
      "2026年12月7日–13日 第50周 本期记录明细"
    );
    assert.equal(
      formatPeriodRecordsTitle("week", getPeriod("week", new Date(2024, 2, 1))),
      "2024年2月26日–3月3日 第09周 本期记录明细"
    );
    assert.equal(
      formatPeriodRecordsTitle("week", getPeriod("week", new Date(2025, 11, 31))),
      "2025年12月29日–2026年1月4日 第01周 本期记录明细"
    );
    assert.equal(
      formatPeriodRecordsTitle("month", getPeriod("month", new Date(2026, 11, 9))),
      "2026年12月 本期记录明细"
    );
    assert.equal(
      formatPeriodRecordsTitle("year", getPeriod("year", new Date(2026, 11, 9))),
      "2026年 本期记录明细"
    );

    const w49 = getPeriod("week", new Date(2026, 11, 3));
    const m12 = getPeriod("month", new Date(2026, 11, 3));
    const y26 = getPeriod("year", new Date(2026, 11, 3));

    const sameDay = record("s1", 3, new Date(2026, 11, 5, 9, 30, 45).getTime());
    assert.deepEqual(formatPeriodRecordCols(sameDay, "week", w49), {
      entryText: "周六",
      submitFull: "09:30",
      submitCompact: ["09:30"],
      backfill: false,
      tipHead: "2026-12-05 09:30"
    });
    assert.equal(formatPeriodRecordCols(sameDay, "month", m12).entryText, "12-05");
    assert.equal(formatPeriodRecordCols(sameDay, "month", m12).submitFull, "09:30");

    const sameWeekBackfill = {
      ...record("b1", 3, new Date(2026, 11, 1, 21, 10, 33).getTime()),
      recordedAt: new Date(2026, 11, 4, 21, 10, 33).getTime()
    };
    assert.deepEqual(formatPeriodRecordCols(sameWeekBackfill, "week", w49), {
      entryText: "周二",
      submitFull: "本周五 21:10",
      submitCompact: ["本周五", "21:10"],
      backfill: true,
      tipHead: "所属日期 2026-12-01 · 提交时间 2026-12-04 21:10"
    });
    assert.equal(formatPeriodRecordCols(sameWeekBackfill, "month", m12).submitFull, "12-04 21:10");

    const nextWeekBackfill = {
      ...record("b2", 3, new Date(2026, 10, 30, 8, 5, 19).getTime()),
      recordedAt: new Date(2026, 11, 7, 8, 5, 19).getTime()
    };
    assert.deepEqual(formatPeriodRecordCols(nextWeekBackfill, "week", w49), {
      entryText: "周一",
      submitFull: "下周一 08:05",
      submitCompact: ["下周一", "08:05"],
      backfill: true,
      tipHead: "所属日期 2026-11-30 · 提交时间 2026-12-07 08:05"
    });

    const crossWeekBackfill = {
      ...record("b3", 3, new Date(2026, 11, 1, 14, 25, 0).getTime()),
      recordedAt: new Date(2026, 11, 21, 14, 25, 0).getTime()
    };
    assert.deepEqual(formatPeriodRecordCols(crossWeekBackfill, "week", w49), {
      entryText: "周二",
      submitFull: "跨周 12-21 14:25",
      submitCompact: ["跨周一", "14:25"],
      backfill: true,
      tipHead: "所属日期 2026-12-01 · 提交时间 2026-12-21 14:25"
    });

    const crossYearBackfill = {
      ...record("b4", 3, new Date(2026, 11, 31, 10, 5, 0).getTime()),
      recordedAt: new Date(2027, 0, 2, 10, 5, 0).getTime()
    };
    const w53 = getPeriod("week", new Date(2026, 11, 31));
    assert.equal(formatPeriodRecordCols(crossYearBackfill, "week", w53).submitFull, "本周六 10:05");
    assert.equal(formatPeriodRecordCols(crossYearBackfill, "month", m12).submitFull, "2027-01-02 10:05");
    assert.equal(formatPeriodRecordCols(crossYearBackfill, "year", y26).submitFull, "2027-01-02 10:05");

    setLang("en");
    assert.equal(
      formatPeriodRecordsTitle("week", getPeriod("week", new Date(2026, 11, 9))),
      "Dec 7–13, 2026 · W50 Period Entries"
    );
    assert.equal(formatPeriodRecordCols(nextWeekBackfill, "week", getPeriod("week", new Date(2026, 11, 3))).entryText, "Mon");
    assert.equal(formatPeriodRecordCols(nextWeekBackfill, "week", getPeriod("week", new Date(2026, 11, 3))).submitFull, "Next Mon 08:05");

    setLang("ja");
    assert.equal(
      formatPeriodRecordsTitle("week", getPeriod("week", new Date(2026, 11, 9))),
      "2026年12月7日–13日 第50週 この期間の明細"
    );
    assert.equal(formatPeriodRecordCols(nextWeekBackfill, "week", getPeriod("week", new Date(2026, 11, 3))).entryText, "月曜");
    assert.equal(formatPeriodRecordCols(nextWeekBackfill, "week", getPeriod("week", new Date(2026, 11, 3))).submitFull, "翌週月 08:05");
  } finally {
    setLang("zh");
  }
});
