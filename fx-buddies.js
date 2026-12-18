// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: yellow; icon-glyph: coins;

// 환율 비교 (fx-buddies) — 아시아 9개국 통화를 캐릭터와 함께 비교하는 Scriptable 위젯
// 위젯을 누르면 메뉴가 열려요: 보낼 통화, 받을 통화, 금액 입력, 맞바꾸기.
// 환율: 7개국은 유럽중앙은행(ECB) 기준환율(Frankfurter), 대만 달러·베트남 동은 fawazahmed0/currency-api.
// 둘 다 원화 기준으로 맞춰 계산해요. 캐릭터: FM-Korea-Share/fx-buddies

const CUR = ["KRW", "JPY", "CNY", "TWD", "THB", "MYR", "SGD", "VND", "PHP"];
const SIGN = { KRW: "\u20A9", JPY: "\u00A5", CNY: "CN\u00A5", TWD: "NT$", THB: "\u0E3F", MYR: "RM", SGD: "S$", VND: "\u20AB", PHP: "\u20B1" };
const NAME = { KRW: "한국 원", JPY: "일본 엔", CNY: "중국 위안", TWD: "대만 달러", THB: "태국 바트", MYR: "말레이시아 링깃", SGD: "싱가포르 달러", VND: "베트남 동", PHP: "필리핀 페소" };
const BASE = { KRW: 10000, JPY: 1000, CNY: 100, TWD: 1000, THB: 1000, MYR: 100, SGD: 100, VND: 1000000, PHP: 1000 };   // 통화를 고르면 처음 금액
const START = { src: "KRW", dst: "JPY", qty: 10000 };
const ART = "https://cdn.jsdelivr.net/gh/FM-Korea-Share/fx-buddies@main/";
const API = "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@";
const ECB_API = "https://api.frankfurter.dev/v1/";
const ECB_CUR = ["KRW", "JPY", "CNY", "THB", "MYR", "SGD", "PHP"];   // ECB가 발표하는 통화 (TWD·VND는 없음)
const isEcb = c => ECB_CUR.includes(c);
const DAY = 86400000;

const fm = FileManager.local();
const DIR = fm.joinPath(fm.documentsDirectory(), "fx-buddies");
const STATE_FILE = fm.joinPath(DIR, "state.json");
const RATES_FILE = fm.joinPath(DIR, "rates.json");
if (!fm.fileExists(DIR)) fm.createDirectory(DIR, true);

// ---------- 숫자 ----------
const rateOf = (row, a, b) => row[b] / row[a];
const unitOf = r => (r >= 1 ? 1 : 10 ** (Math.ceil(-Math.log10(r)) + 1));
const fmt = v => new Intl.NumberFormat("ko-KR", v >= 100 ? { maximumFractionDigits: 0 } : v >= 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumSignificantDigits: 3 }).format(v);
const whole = v => new Intl.NumberFormat("ko-KR").format(v);
const money = (c, v) => SIGN[c] + fmt(v);
const parseAmount = s => { const v = Number(String(s ?? "").replace(/[,\s]/g, "")); return String(s ?? "").trim() !== "" && isFinite(v) && v > 0 ? v : null; };

// ---------- 상태 (통화와 금액) ----------
function loadState() {
  try {
    const s = JSON.parse(fm.readString(STATE_FILE));
    if (CUR.includes(s.src) && CUR.includes(s.dst) && s.src !== s.dst && s.qty > 0) return { src: s.src, dst: s.dst, qty: s.qty };
  } catch (e) {}
  return { ...START };
}
const saveState = s => fm.writeString(STATE_FILE, JSON.stringify(s));
function applyChoice(s, c) {
  const swap = () => ({ src: s.dst, dst: s.src, qty: BASE[s.dst] });
  if (c.kind === "swap") return swap();
  if (c.kind === "src") return c.code === s.dst ? swap() : c.code === s.src ? s : { src: c.code, dst: s.dst, qty: BASE[c.code] };
  if (c.kind === "dst") return c.code === s.src ? swap() : { ...s, dst: c.code };
  if (c.kind === "qty") return { ...s, qty: c.qty };
  return s;
}

// ---------- 환율 (한 달, 2일 간격 + 오늘) ----------
async function getDay(tag) {
  const req = new Request(API + tag + "/v1/currencies/krw.json");
  req.timeoutInterval = 10;
  const j = await req.loadJSON(), k = (j && j.krw) || {}, row = {};
  for (const c of CUR) row[c] = c === "KRW" ? 1 : k[c.toLowerCase()];
  if (!(row.JPY > 0) || !j.date) throw new Error("bad rates " + tag);
  return { date: j.date, row };
}
// ECB: 한 달 치 영업일을 요청 한 번에, 1원당 값으로
async function getEcb() {
  const start = new Date(Date.now() - 32 * DAY).toISOString().slice(0, 10);
  const req = new Request(ECB_API + start + "..?base=KRW&symbols=" + ECB_CUR.slice(1).join(","));
  req.timeoutInterval = 10;
  const j = await req.loadJSON(), rows = {};
  for (const [d, r] of Object.entries((j && j.rates) || {})) if (r && r.JPY > 0) rows[d] = { KRW: 1, ...r };
  const dates = Object.keys(rows).sort();
  if (!dates.length) throw new Error("bad ECB rates");
  return { day: dates[dates.length - 1], rows };
}
function readCache() { try { const c = JSON.parse(fm.readString(RATES_FILE)); if (c && c.rows && c.day) return c; } catch (e) {} return null; }
function shape(cache, stale) { return { day: cache.day, rows: cache.rows, dates: Object.keys(cache.rows).sort(), at: cache.at, ecb: cache.ecb || null, stale }; }
const two = n => String(n).padStart(2, "0");
const stamp = at => { const d = new Date(at); return (d.getMonth() + 1) + "/" + d.getDate() + " " + two(d.getHours()) + ":" + two(d.getMinutes()) + " 업데이트"; };
async function loadRates() {
  const cache = readCache() || { day: "", rows: {} };
  const [latest, ecbNew] = await Promise.all([getDay("latest").catch(() => null), getEcb().catch(() => null)]);
  const ecb = ecbNew || cache.ecb || null;
  if (!latest) return cache.day ? shape({ ...cache, ecb }, true) : null;
  const rows = { ...cache.rows, [latest.date]: latest.row }, base = Date.parse(latest.date + "T00:00:00Z"), want = [];
  for (let k = 2; k <= 30; k += 2) { const d = new Date(base - k * DAY).toISOString().slice(0, 10); if (!rows[d]) want.push(d); }
  const got = await Promise.all(want.map(d => getDay(d).catch(() => null)));
  for (const g of got) if (g) rows[g.date] = g.row;
  for (const d of Object.keys(rows)) if (Date.parse(d + "T00:00:00Z") < base - 31 * DAY) delete rows[d];
  const fresh = { day: latest.date, rows, at: Date.now(), ecb };
  fm.writeString(RATES_FILE, JSON.stringify(fresh));
  return shape(fresh, false);
}

// 화면에 쓰는 값들
// 어느 자료로 계산할지: 두 통화가 모두 ECB면 ECB, 하나만 ECB면 섞어서, 둘 다 아니면 기타
function sourceFor(s, data) {
  const ecb = data.ecb;
  if (ecb && isEcb(s.src) && isEcb(s.dst)) { const dates = Object.keys(ecb.rows).sort(); return { name: "ECB", dates, day: ecb.day, val: (d, c) => ecb.rows[d][c] }; }
  if (ecb && (isEcb(s.src) || isEcb(s.dst))) {
    const ed = Object.keys(ecb.rows).sort();
    const ecbAt = d => { let pick = ed[0]; for (const x of ed) if (x <= d) pick = x; return ecb.rows[pick]; };   // 그날 또는 그 전 마지막 영업일
    return { name: "ECB\u00B7기타", dates: data.dates, day: data.day, val: (d, c) => (isEcb(c) ? ecbAt(d)[c] : data.rows[d][c]) };
  }
  return { name: "기타", dates: data.dates, day: data.day, val: (d, c) => data.rows[d][c] };
}
function facts(s, data) {
  const src = sourceFor(s, data);
  const series = src.dates.map(d => [src.val(d, s.src), src.val(d, s.dst)]).filter(([a, b]) => a > 0 && b > 0).map(([a, b]) => b / a);
  const rate = series[series.length - 1], was = series.length > 1 ? series[series.length - 2] : rate, u = unitOf(rate);
  const pct = Math.round((rate / was - 1) * 10000) / 100;
  return { series, rate, u, pct, conv: s.qty * rate, updated: data.at ? stamp(data.at) : "", source: src.name,
    rateLine: whole(u) + " " + s.src + " = " + fmt(u * rate) + " " + s.dst,
    change: (pct > 0 ? "\u25B2 " : pct < 0 ? "\u25BC " : "") + Math.abs(pct).toFixed(2) + "%",
    date: new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "short", timeZone: "UTC" }).format(new Date(src.day + "T12:00:00Z")) };
}

// ---------- 캐릭터 그림 (한 번 받으면 폰에 저장) ----------
async function art(code) {
  const p = fm.joinPath(DIR, code.toLowerCase() + ".png");
  if (fm.fileExists(p)) return fm.readImage(p);
  try { const img = await new Request(ART + code.toLowerCase() + ".png").loadImage(); fm.writeImage(p, img); return img; } catch (e) { return null; }
}

// ---------- 색과 글자 ----------
const dyn = (l, d) => Color.dynamic(new Color(l), new Color(d));
const C = { ground: dyn("#FAF6EC", "#241C14"), ink: dyn("#2E2418", "#F5EEDF"), gray: dyn("#6E6457", "#BDB3A3"), accent: dyn("#9A6A00", "#F2B93B"), line: dyn("#E7DCC4", "#3A2E21") };
const F = { hero: n => Font.boldRoundedSystemFont(n), semi: n => Font.semiboldRoundedSystemFont(n), reg: n => Font.regularRoundedSystemFont(n) };
function text(parent, s, font, color, o = {}) {
  const t = parent.addText(String(s)); t.font = font; t.textColor = color; t.lineLimit = o.lines || 1;
  if (o.scale) t.minimumScaleFactor = o.scale;
  if (o.right) t.rightAlignText();
  return t;
}
function picture(parent, img, size) {
  if (!img) { const s = parent.addStack(); s.size = new Size(size, size); return s; }
  const i = parent.addImage(img); i.imageSize = new Size(size, size); i.applyFittingContentMode(); return i;
}
function chart(series, w, h) {
  const d = new DrawContext(); d.size = new Size(w, h); d.opaque = false; d.respectScreenScale = true;
  const lo = Math.min(...series), hi = Math.max(...series), pad = 6;
  const pts = series.map((v, i) => new Point(pad + (w - 2 * pad) * (series.length > 1 ? i / (series.length - 1) : 1), pad + (h - 2 * pad) * (hi > lo ? 1 - (v - lo) / (hi - lo) : 0.5)));
  const p = new Path(); p.move(pts[0]); for (const q of pts.slice(1)) p.addLine(q);
  d.addPath(p); d.setStrokeColor(Device.isUsingDarkAppearance() ? new Color("#F2B93B") : new Color("#9A6A00")); d.setLineWidth(3); d.strokePath();
  const last = pts[pts.length - 1];
  d.setFillColor(Device.isUsingDarkAppearance() ? new Color("#F2B93B") : new Color("#9A6A00")); d.fillEllipse(new Rect(last.x - 5, last.y - 5, 10, 10));
  return d.getImage();
}

// ---------- 위젯 ----------
// 누르는 곳마다 다른 곳으로: 캐릭터 → 통화 목록, 금액 → 금액 입력, 나머지 → 메뉴
const link = go => URLScheme.forRunningScript() + "?go=" + go;
async function buildWidget(family, s, data) {
  const w = new ListWidget();
  w.url = URLScheme.forRunningScript();
  w.refreshAfterDate = new Date(Date.now() + 60 * 60 * 1000);
  const accessory = String(family).startsWith("accessory");
  if (!accessory) { w.backgroundColor = C.ground; w.setPadding(14, 16, 14, 16); }

  if (!data) {
    if (family === "accessoryInline") { w.addText("환율을 불러오지 못했어요"); return w; }
    text(w, "환율을 불러오지 못했어요", F.semi(15), accessory ? Color.white() : C.ink, { lines: 2 });
    if (!accessory) { w.addSpacer(4); text(w, "인터넷에 연결된 뒤 다시 열어 주세요", F.reg(13), C.gray, { lines: 2 }); }
    return w;
  }
  const f = facts(s, data);

  if (family === "accessoryInline") { w.addText(s.src + "/" + s.dst + " " + fmt(f.u * f.rate)); return w; }
  if (family === "accessoryCircular") {
    w.addAccessoryWidgetBackground = true;
    const t1 = w.addText(s.dst); t1.font = Font.semiboldSystemFont(12); t1.centerAlignText();
    const t2 = w.addText(fmt(f.u * f.rate)); t2.font = Font.boldSystemFont(15); t2.minimumScaleFactor = 0.6; t2.centerAlignText();
    return w;
  }
  if (family === "accessoryRectangular") {
    const t1 = w.addText(s.src + " \u2192 " + s.dst); t1.font = Font.semiboldSystemFont(14);
    const t2 = w.addText(money(s.src, s.qty) + " = " + money(s.dst, f.conv)); t2.font = Font.systemFont(14); t2.minimumScaleFactor = 0.6;
    const t3 = w.addText(f.rateLine); t3.font = Font.systemFont(13); t3.textOpacity = 0.7; t3.minimumScaleFactor = 0.6;
    return w;
  }

  const [srcArt, dstArt] = await Promise.all([art(s.src), art(s.dst)]);

  if (family === "small") {
    const top = w.addStack(); top.centerAlignContent();
    picture(top, srcArt, 40); top.addSpacer(4); text(top, "\u2192", F.semi(15), C.gray); top.addSpacer(4); picture(top, dstArt, 40);
    w.addSpacer();
    text(w, money(s.src, s.qty), F.reg(13), C.gray, { scale: 0.7 });
    text(w, money(s.dst, f.conv), F.hero(26), C.accent, { scale: 0.5 });
    w.addSpacer(2);
    text(w, f.rateLine, F.reg(11), C.gray, { scale: 0.7 });
    const meta = w.addStack();
    text(meta, f.source + " \u00B7", F.reg(11), C.gray); meta.addSpacer(3);
    if (f.updated) text(meta, f.updated, F.reg(11), C.gray, { scale: 0.7 });
    return w;
  }

  if (family === "medium") {
    w.setPadding(12, 16, 12, 16);
    const body = w.addStack(); body.centerAlignContent();
    // 왼쪽: 두 통화 (캐릭터 + 코드 + 금액)
    const left = body.addStack(); left.layoutVertically();
    const row = (code, img, value, color, go) => {
      const r = left.addStack(); r.centerAlignContent();
      picture(r, img, 52).url = link(go); r.addSpacer(6);
      text(r, code, F.semi(15), C.gray).url = link(go); r.addSpacer(8);
      text(r, value, F.hero(28), color, { scale: 0.5 }).url = link("qty"); r.addSpacer();
    };
    row(s.src, srcArt, whole(s.qty), C.ink, "src");
    left.addSpacer(2);
    row(s.dst, dstArt, fmt(f.conv), C.accent, "dst");
    body.addSpacer(10);
    // 오른쪽: 한 달 그래프와 등락률
    const right = body.addStack(); right.layoutVertically();
    const ci = right.addImage(chart(f.series.map(v => v * f.u), 104, 64)); ci.imageSize = new Size(104, 64);
    right.addSpacer(4);
    const lab = right.addStack(); lab.size = new Size(104, 0);
    text(lab, "한 달", F.reg(13), C.gray); lab.addSpacer(); text(lab, f.change, F.reg(13), C.gray);
    w.addSpacer();
    const b = w.addStack(); b.centerAlignContent();
    text(b, f.rateLine, F.reg(13), C.gray, { scale: 0.8 }); b.addSpacer(8);
    text(b, f.source + " \u00B7", F.reg(12), C.gray); b.addSpacer(3);
    if (f.updated) text(b, f.updated, F.reg(12), C.gray);
    return w;
  }

  // large, extraLarge
  const head = w.addStack(); head.centerAlignContent();
  text(head, "환율 비교", F.semi(17), C.ink); head.addSpacer(); text(head, f.date + " \u00B7 " + f.source, F.reg(13), C.gray);
  w.addSpacer(10);
  const pics = w.addStack(); pics.centerAlignContent();
  picture(pics, srcArt, 84).url = link("src"); pics.addSpacer(); text(pics, "\u2192", F.semi(22), C.gray); pics.addSpacer(); picture(pics, dstArt, 84).url = link("dst");
  w.addSpacer(6);
  const nums = w.addStack(); nums.bottomAlignContent();
  const left = nums.addStack(); left.layoutVertically();
  text(left, NAME[s.src], F.reg(15), C.gray).url = link("src"); text(left, whole(s.qty), F.hero(28), C.ink, { scale: 0.5 }).url = link("qty");
  nums.addSpacer(12);
  const right = nums.addStack(); right.layoutVertically();
  const rn = right.addStack(); rn.addSpacer(); text(rn, NAME[s.dst], F.reg(15), C.gray, { right: true }).url = link("dst");
  const rv = right.addStack(); rv.addSpacer(); text(rv, fmt(f.conv), F.hero(28), C.accent, { scale: 0.5, right: true }).url = link("qty");
  w.addSpacer(8);
  const rl = w.addStack(); text(rl, f.rateLine, F.reg(15), C.gray, { scale: 0.85 }); rl.addSpacer(8); text(rl, f.change, F.reg(15), C.gray); rl.addSpacer();
  w.addSpacer(8);
  const xl = family === "extraLarge";
  const ch = w.addImage(chart(f.series.map(v => v * f.u), 300, xl ? 120 : 90)); ch.imageSize = new Size(306, xl ? 120 : 90);
  w.addSpacer(4);
  const lh = w.addStack();
  text(lh, "한 달 최저 " + fmt(f.u * Math.min(...f.series)) + " \u00B7 최고 " + fmt(f.u * Math.max(...f.series)), F.reg(13), C.gray, { scale: 0.8 });
  lh.addSpacer(8);
  if (f.updated) text(lh, f.updated, F.reg(13), C.gray);
  if (xl) {
    w.addSpacer(12);
    text(w, "빠른 환산", F.semi(15), C.ink);
    const k = BASE[s.src] / 100;
    for (const a of [1, 5, 10, 50, 100, 500]) {
      w.addSpacer(6);
      const r = w.addStack(); text(r, whole(a * k) + " " + s.src, F.semi(15), C.ink); r.addSpacer(); text(r, money(s.dst, a * k * f.rate), F.reg(15), C.accent);
    }
  }
  w.addSpacer();
  return w;
}

// ---------- 앱에서 열면: 메뉴 ----------
async function pickCurrency(title, current) {
  const a = new Alert(); a.title = title;
  for (const c of CUR) a.addAction((c === current ? "\u2713 " : "") + c + "  " + NAME[c]);
  a.addCancelAction("취소");
  const i = await a.presentSheet();
  return i >= 0 && i < CUR.length ? CUR[i] : null;
}
async function askAmount(s) {
  const a = new Alert(); a.title = "금액 입력"; a.message = NAME[s.src] + "(" + s.src + ")로 얼마를 바꿀까요?";
  a.addTextField("예: 50000", whole(s.qty));
  a.addAction("저장"); a.addCancelAction("취소");
  const i = await a.presentAlert();
  return i === 0 ? parseAmount(a.textFieldValue(0)) : null;
}
async function menu(data) {
  let s = loadState();
  for (;;) {
    const a = new Alert(), f = data ? facts(s, data) : null;
    a.title = "환율 비교";
    a.message = f ? money(s.src, s.qty) + " = " + money(s.dst, f.conv) + "\n" + f.rateLine + " (" + f.date + ", " + f.source + ")" : s.src + " \u2192 " + s.dst + "\n환율을 아직 불러오지 못했어요";
    a.addAction("보낼 통화 바꾸기 (지금 " + s.src + ")");
    a.addAction("받을 통화 바꾸기 (지금 " + s.dst + ")");
    a.addAction("금액 입력 (지금 " + whole(s.qty) + ")");
    a.addAction("두 통화 맞바꾸기");
    a.addCancelAction("닫기");
    const i = await a.presentSheet();
    let next = null;
    if (i === 0) { const c = await pickCurrency("보낼 통화", s.src); if (c) next = applyChoice(s, { kind: "src", code: c }); }
    else if (i === 1) { const c = await pickCurrency("받을 통화", s.dst); if (c) next = applyChoice(s, { kind: "dst", code: c }); }
    else if (i === 2) { const q = await askAmount(s); if (q) next = applyChoice(s, { kind: "qty", qty: q }); }
    else if (i === 3) next = applyChoice(s, { kind: "swap" });
    else break;
    if (next) { s = next; saveState(s); }
  }
}

// 위젯의 한 부분을 눌러 열었을 때: 메뉴 없이 그 일만 하고 끝
async function direct(go) {
  const s = loadState();
  let next = null;
  if (go === "qty") { const q = await askAmount(s); if (q) next = applyChoice(s, { kind: "qty", qty: q }); }
  else if (go === "src") { const c = await pickCurrency("보낼 통화", s.src); if (c) next = applyChoice(s, { kind: "src", code: c }); }
  else if (go === "dst") { const c = await pickCurrency("받을 통화", s.dst); if (c) next = applyChoice(s, { kind: "dst", code: c }); }
  if (next) saveState(next);
}

globalThis.FX ={ rateOf, unitOf, fmt, parseAmount, loadState, saveState, applyChoice, loadRates, facts, buildWidget };

const rates = await loadRates();
const go = (args.queryParameters || {}).go;
if (config.runsInApp && ["qty", "src", "dst"].includes(go)) await direct(go);
else if (config.runsInApp) await menu(rates);
else Script.setWidget(await buildWidget(config.widgetFamily || "medium", loadState(), rates));
Script.complete();
