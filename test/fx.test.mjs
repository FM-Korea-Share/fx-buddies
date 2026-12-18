import test from "node:test";
import assert from "node:assert/strict";
import { run, makeDisk, makeNet, makeAlerts } from "./mock.mjs";

const API = "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@";
const ART = "https://cdn.jsdelivr.net/gh/FM-Korea-Share/fx-buddies@main/";
// 1 KRW in each currency. Older dates are a little lower, so the series rises.
const BASE = { jpy: 0.1238, cny: 0.005046, twd: 0.025, thb: 0.02561, myr: 0.003135, sgd: 0.000978, vnd: 19.73, php: 0.04845 };
const reply = url => {
  const tag = url.slice(API.length).split("/")[0];
  const date = tag === "latest" ? "2026-12-18" : tag;
  const back = (Date.UTC(2026, 11, 18) - Date.parse(date + "T00:00:00Z")) / 86400000;
  const k = 1 - back * 0.001;
  return { date, krw: { krw: 1, usd: 0.00068, ...Object.fromEntries(Object.entries(BASE).map(([c, v]) => [c, v * k])) } };
};
// ECB rates through Frankfurter: 1 KRW in each of the 6 ECB currencies, on weekdays only.
const ECB = "https://api.frankfurter.dev/v1/";
const weekdays = (from, to) => { const out = []; for (let t = Date.parse(from + "T00:00:00Z"); t <= Date.parse(to + "T00:00:00Z"); t += 86400000) { const d = new Date(t); if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); } return out; };
const ecbReply = (jpy = BASE.jpy) => url => {
  const start = url.slice(ECB.length).split("..")[0];
  const days = weekdays(start, "2026-12-18");
  return { amount: 1, base: "KRW", start_date: days[0], end_date: days.at(-1),
    rates: Object.fromEntries(days.map(d => { const back = (Date.UTC(2026, 11, 18) - Date.parse(d + "T00:00:00Z")) / 86400000, k = 1 - back * 0.001;
      return [d, { JPY: jpy * k, CNY: BASE.cny * k, THB: BASE.thb * k, MYR: BASE.myr * k, SGD: BASE.sgd * k, PHP: BASE.php * k }]; })) };
};
const online = (jpy) => makeNet({ [API + "*"]: reply, [ECB + "*"]: ecbReply(jpy), [ART + "*"]: "png" });
const offline = () => makeNet({});
const STATE = "/docs/fx-buddies/state.json", RATES = "/docs/fx-buddies/rates.json";
// objects made inside the script's sandbox have their own prototypes: compare them as plain data
const plain = x => JSON.parse(JSON.stringify(x));

// --- numbers -------------------------------------------------------------
test("rate between two currencies divides their per-won values", async () => {
  const { api } = await run({ net: online() });
  assert.equal(api.rateOf({ KRW: 1, JPY: 0.12, CNY: 0.005 }, "JPY", "CNY"), 0.005 / 0.12);
  assert.equal(api.rateOf({ KRW: 1, JPY: 0.12 }, "KRW", "JPY"), 0.12);
});

test("small rates are shown per 10, 100, 1000 so the number is readable", async () => {
  const { api } = await run({ net: online() });
  assert.equal(api.unitOf(8.07), 1);
  assert.equal(api.unitOf(0.1238), 100);
  assert.equal(api.unitOf(0.000978), 100000);
});

test("numbers: whole above 100, 2 decimals above 1, 3 figures below 1", async () => {
  const { api } = await run({ net: online() });
  assert.equal(api.fmt(1238.4), "1,238");
  assert.equal(api.fmt(12.384), "12.38");
  assert.equal(api.fmt(0.012345), "0.0123");
});

test("typed amounts accept commas and reject zero or words", async () => {
  const { api } = await run({ net: online() });
  assert.equal(api.parseAmount("10,000"), 10000);
  assert.equal(api.parseAmount(" 2500.5 "), 2500.5);
  assert.equal(api.parseAmount("0"), null);
  assert.equal(api.parseAmount("abc"), null);
  assert.equal(api.parseAmount(""), null);
});

// --- state ---------------------------------------------------------------
test("first run starts at 10,000 KRW to JPY", async () => {
  const { api } = await run({ net: online() });
  assert.deepEqual(plain(api.loadState()), { src: "KRW", dst: "JPY", qty: 10000 });
});

test("swap trades the two currencies and starts the new source at its usual amount", async () => {
  const { api } = await run({ net: online() });
  assert.deepEqual(plain(api.applyChoice({ src: "KRW", dst: "JPY", qty: 5 }, { kind: "swap" })), { src: "JPY", dst: "KRW", qty: 1000 });
});

test("picking the source currency equal to the target swaps them", async () => {
  const { api } = await run({ net: online() });
  assert.deepEqual(plain(api.applyChoice({ src: "KRW", dst: "JPY", qty: 10000 }, { kind: "src", code: "JPY" })), { src: "JPY", dst: "KRW", qty: 1000 });
  assert.deepEqual(plain(api.applyChoice({ src: "KRW", dst: "JPY", qty: 10000 }, { kind: "dst", code: "VND" })), { src: "KRW", dst: "VND", qty: 10000 });
});

test("a broken state file falls back to the start state", async () => {
  const disk = makeDisk({ [STATE]: "{not json" });
  const { api } = await run({ net: online(), disk });
  assert.deepEqual(plain(api.loadState()), { src: "KRW", dst: "JPY", qty: 10000 });
});

// --- data ----------------------------------------------------------------
test("loading keeps a month of rates, one every 2 days plus today, oldest first", async () => {
  const { api, disk } = await run({ net: online() });
  const data = await api.loadRates();
  assert.equal(data.day, "2026-12-18");
  assert.equal(data.dates.length, 16);
  assert.equal(data.dates[0], "2026-11-18");
  assert.equal(data.dates.at(-1), "2026-12-18");
  assert.ok(disk.files.has(RATES), "rates are saved for offline use");
});

test("a second load the same day asks only for the latest rates", async () => {
  const net = online();
  const disk = makeDisk();
  await run({ net, disk });
  const before = net.seen.length;
  await run({ net, disk });
  const newRequests = net.seen.slice(before).filter(u => u.startsWith(API));
  assert.deepEqual(newRequests, [API + "latest/v1/currencies/krw.json"]);
});

// --- widget ----------------------------------------------------------------
for (const family of ["small", "medium", "large", "extraLarge", "accessoryRectangular", "accessoryInline", "accessoryCircular"]) {
  test(`the ${family} widget draws without errors`, async () => {
    const out = await run({ family, net: online() });
    assert.ok(out.widget, "a widget was set");
    assert.ok(out.completed, "the script completed");
    assert.ok(out.widget.texts().length > 0);
  });
}

test("medium shows both amounts and the rate line", async () => {
  const out = await run({ family: "medium", net: online() });
  const t = out.widget.texts();
  assert.ok(t.includes("10,000"), t.join("|"));
  assert.ok(t.includes("1,238"), t.join("|"));
  assert.ok(t.some(s => s.startsWith("100 KRW = 12.38 JPY")), t.join("|"));
});

test("small shows the mascots of both currencies and the converted amount", async () => {
  const out = await run({ family: "small", net: online() });
  const imgs = out.widget.images().map(i => i.name);
  assert.ok(imgs.some(n => n.endsWith("krw.png")) && imgs.some(n => n.endsWith("jpy.png")), imgs.join("|"));
  assert.ok(out.widget.texts().includes("\u00A51,238"));
});

test("medium fills its right side with a month chart and the change", async () => {
  const out = await run({ family: "medium", net: online() });
  assert.ok(out.widget.images().some(i => i.name.startsWith("chart:")), "a chart image is drawn");
  assert.ok(out.widget.texts().includes("한 달"), out.widget.texts().join("|"));
});

for (const family of ["small", "medium", "large"]) {
  test(`${family} shows when the rates were last updated`, async () => {
    const out = await run({ family, net: online(), now: Date.UTC(2026, 11, 18, 9, 5) });
    assert.ok(out.widget.texts().includes("12/18 09:05 업데이트"), out.widget.texts().join("|"));
  });
}

test("offline, the update time stays at the last successful load", async () => {
  const disk = makeDisk();
  await run({ net: online(), disk, now: Date.UTC(2026, 11, 18, 9, 5) });
  const out = await run({ family: "medium", net: offline(), disk, now: Date.UTC(2026, 11, 18, 11, 40) });
  assert.ok(out.widget.texts().includes("12/18 09:05 업데이트"), out.widget.texts().join("|"));
});

test("large draws a month chart", async () => {
  const out = await run({ family: "large", net: online() });
  assert.ok(out.widget.images().some(i => i.name.startsWith("chart:")));
});

test("offline with saved rates still shows the last values", async () => {
  const disk = makeDisk();
  await run({ net: online(), disk });
  const out = await run({ family: "medium", net: offline(), disk });
  assert.ok(out.widget.texts().includes("1,238"));
});

test("offline with nothing saved says there are no rates yet", async () => {
  const out = await run({ family: "medium", net: offline() });
  assert.ok(out.widget.texts().some(s => s.includes("환율을 불러오지 못했어요")), out.widget.texts().join("|"));
});

// --- ECB as the main source ------------------------------------------------
const withState = s => makeDisk({ [STATE]: JSON.stringify(s) });

test("ECB currencies use the ECB rate, and the widget says so", async () => {
  // ECB says 1 KRW = 0.12 JPY, the other source says 0.1238
  const out = await run({ family: "medium", net: online(0.12) });
  const t = out.widget.texts();
  assert.ok(t.includes("1,200"), t.join("|"));
  assert.ok(t.some(s => s.startsWith("ECB \u00B7")), t.join("|"));
});

test("a pair with TWD uses the other source for TWD and is marked ECB·기타", async () => {
  const out = await run({ family: "medium", net: online(0.12), disk: withState({ src: "JPY", dst: "TWD", qty: 1000 }) });
  const t = out.widget.texts();
  // 1000 JPY = 1000 / 0.12 KRW = 8,333 KRW = 8,333 * 0.025 TWD = 208.33
  assert.ok(t.includes("208"), t.join("|"));
  assert.ok(t.some(s => s.startsWith("ECB\u00B7기타 \u00B7")), t.join("|"));
});

test("TWD to VND uses only the other source and is marked 기타", async () => {
  const out = await run({ family: "medium", net: online(0.12), disk: withState({ src: "TWD", dst: "VND", qty: 1000 }) });
  assert.ok(out.widget.texts().some(s => s.startsWith("기타 \u00B7")), out.widget.texts().join("|"));
});

test("the ECB month chart has a point for each ECB working day", async () => {
  const { api } = await run({ net: online(0.12) });
  const data = await api.loadRates();
  const f = api.facts({ src: "KRW", dst: "JPY", qty: 10000 }, data);
  assert.equal(f.series.length, weekdays("2026-11-16", "2026-12-18").length);
  assert.equal(f.source, "ECB");
});

test("ECB is asked once per load, for a month from base KRW without TWD or VND", async () => {
  const net = online();
  await run({ net });
  const asks = net.seen.filter(u => u.startsWith(ECB));
  assert.equal(asks.length, 1);
  assert.match(asks[0], /^https:\/\/api\.frankfurter\.dev\/v1\/2026-11-16\.\.\?base=KRW&symbols=JPY,CNY,THB,MYR,SGD,PHP$/);
});

test("if ECB cannot be reached and nothing is saved, the other source fills in and is marked 기타", async () => {
  const net = makeNet({ [API + "*"]: reply, [ART + "*"]: "png" });
  const out = await run({ family: "medium", net });
  const t = out.widget.texts();
  assert.ok(t.includes("1,238"), t.join("|"));
  assert.ok(t.some(s => s.startsWith("기타 \u00B7")), t.join("|"));
});

test("if ECB cannot be reached, saved ECB rates are kept", async () => {
  const disk = makeDisk();
  await run({ net: online(0.12), disk });
  const out = await run({ family: "medium", disk, net: makeNet({ [API + "*"]: reply, [ART + "*"]: "png" }) });
  assert.ok(out.widget.texts().includes("1,200"), out.widget.texts().join("|"));
});

test("large names the source next to the date", async () => {
  const out = await run({ family: "large", net: online(0.12) });
  assert.ok(out.widget.texts().some(s => /12월 18일.*\u00B7 ECB$/.test(s)), out.widget.texts().join("|"));
});

// --- menu in the app ---------------------------------------------------------
test("in the app, typing an amount saves it", async () => {
  const disk = makeDisk();
  // menu: pick "금액 입력" (index 2), type 50,000, then close (cancel)
  await run({ inApp: true, net: online(), disk, alerts: makeAlerts([2, { text: "50,000", index: 0 }, -1]) });
  assert.equal(JSON.parse(disk.files.get(STATE)).qty, 50000);
});

test("in the app, choosing a target currency saves it", async () => {
  const disk = makeDisk();
  // menu: "받을 통화" (index 1), then the 8th currency in the list (VND, index 7), then close
  await run({ inApp: true, net: online(), disk, alerts: makeAlerts([1, 7, -1]) });
  assert.equal(JSON.parse(disk.files.get(STATE)).dst, "VND");
});

test("in the app, swap from the menu saves the swapped pair", async () => {
  const disk = makeDisk();
  await run({ inApp: true, net: online(), disk, alerts: makeAlerts([3, -1]) });
  assert.deepEqual(JSON.parse(disk.files.get(STATE)), { src: "JPY", dst: "KRW", qty: 1000 });
});

// --- tap zones: each part of the widget opens its own step ----------------
const urlOf = (widget, pick) => widget.all().find(pick)?.url;
for (const family of ["medium", "large"]) {
  test(`${family}: mascots open their currency list and the amount opens the keyboard`, async () => {
    const out = await run({ family, net: online() });
    const w = out.widget;
    assert.match(String(urlOf(w, n => n.kind === "image" && String(n.image.name).endsWith("krw.png"))), /go=src$/);
    assert.match(String(urlOf(w, n => n.kind === "image" && String(n.image.name).endsWith("jpy.png"))), /go=dst$/);
    assert.match(String(urlOf(w, n => n.kind === "text" && n.text === "10,000")), /go=qty$/);
    assert.match(String(w.url), /\/run\/fx-buddies$/, "the rest of the widget still opens the menu");
  });
}

test("opened from the amount, the app asks for the amount at once and saves it", async () => {
  const disk = makeDisk(), alerts = makeAlerts([{ text: "30,000", index: 0 }]);
  await run({ inApp: true, query: { go: "qty" }, net: online(), disk, alerts });
  assert.equal(JSON.parse(disk.files.get(STATE)).qty, 30000);
  assert.equal(alerts.shown.length, 1, "no menu before or after");
});

test("opened from the target mascot, the app shows the currency list at once", async () => {
  const disk = makeDisk(), alerts = makeAlerts([2]);
  await run({ inApp: true, query: { go: "dst" }, net: online(), disk, alerts });
  assert.equal(JSON.parse(disk.files.get(STATE)).dst, "CNY");
  assert.equal(alerts.shown.length, 1);
});

test("opened from the source mascot, picking a currency sets the source", async () => {
  const disk = makeDisk(), alerts = makeAlerts([5]);
  await run({ inApp: true, query: { go: "src" }, net: online(), disk, alerts });
  assert.deepEqual(JSON.parse(disk.files.get(STATE)), { src: "MYR", dst: "JPY", qty: 100 });
});

test("a typed amount that is not a number changes nothing", async () => {
  const disk = makeDisk();
  await run({ inApp: true, net: online(), disk, alerts: makeAlerts([2, { text: "많이", index: 0 }, -1]) });
  assert.equal(disk.files.has(STATE) ? JSON.parse(disk.files.get(STATE)).qty : 10000, 10000);
});
