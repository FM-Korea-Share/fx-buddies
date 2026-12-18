// A small stand-in for the Scriptable app's API, so the script can run under Node.
// It records what the widget draws (texts, images, stacks) so tests can read it.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const SCRIPT = path.join(here, "..", "fx-buddies.js");

class Color { constructor(hex, alpha = 1) { this.hex = hex; this.alpha = alpha; } static dynamic(light, dark) { const c = new Color(light.hex, light.alpha); c.dark = dark; return c; } static clear() { return new Color("#000000", 0); } }
class Font { constructor(name, size) { this.name = name; this.size = size; } }
for (const n of ["boldSystemFont", "systemFont", "semiboldSystemFont", "mediumSystemFont", "boldRoundedSystemFont", "semiboldRoundedSystemFont", "mediumRoundedSystemFont", "regularRoundedSystemFont", "heavyRoundedSystemFont", "boldMonospacedSystemFont"]) Font[n] = size => new Font(n, size);
class Size { constructor(w, h) { this.width = w; this.height = h; } }
class Point { constructor(x, y) { this.x = x; this.y = y; } }
class Rect { constructor(x, y, w, h) { Object.assign(this, { x, y, width: w, height: h }); } }
class Path { constructor() { this.ops = []; } move(p) { this.ops.push(["M", p]); } addLine(p) { this.ops.push(["L", p]); } addCurve(p, a, b) { this.ops.push(["C", p, a, b]); } addQuadCurve(p, c) { this.ops.push(["Q", p, c]); } closeSubpath() { this.ops.push(["Z"]); } addEllipse(r) { this.ops.push(["E", r]); } }
class FakeImage { constructor(name) { this.name = name; this.size = new Size(256, 256); } }
const Image = { fromFile: p => new FakeImage(p), fromData: () => new FakeImage("data") };
class DrawContext { constructor() { this.size = new Size(100, 100); this.paths = []; } setStrokeColor() {} setFillColor() {} setLineWidth() {} addPath(p) { this.paths.push(p); } strokePath() {} fillPath() {} fillEllipse() {} fillRect() {} setTextColor() {} setFont() {} drawTextInRect() {} getImage() { return new FakeImage("chart:" + this.paths.length); } }
class LinearGradient { constructor() { this.colors = []; this.locations = []; } }

class Node {
  constructor(kind) { this.kind = kind; this.children = []; }
  addText(s) { const n = new Node("text"); n.text = String(s); this.children.push(n); return n; }
  addDate(d) { const n = new Node("date"); n.date = d; this.children.push(n); return n; }
  addImage(img) { const n = new Node("image"); n.image = img; this.children.push(n); return n; }
  addStack() { const n = new Node("stack"); this.children.push(n); return n; }
  addSpacer(len) { const n = new Node("spacer"); n.length = len; this.children.push(n); return n; }
  setPadding() {} layoutHorizontally() { this.layout = "h"; } layoutVertically() { this.layout = "v"; }
  centerAlignContent() {} topAlignContent() {} bottomAlignContent() {}
  leftAlignText() {} rightAlignText() {} centerAlignText() {}
  leftAlignImage() {} rightAlignImage() {} centerAlignImage() {} applyFittingContentMode() {}
  all() { return [this, ...this.children.flatMap(c => c.all())]; }
  texts() { return this.kind === "text" ? [this.text] : this.children.flatMap(c => c.texts()); }
  images() { return this.kind === "image" ? [this.image] : this.children.flatMap(c => c.images()); }
}
class ListWidget extends Node { constructor() { super("widget"); } async presentSmall() {} async presentMedium() {} async presentLarge() {} }

// files: an in-memory disk that the test can look at and preload
export function makeDisk(initial = {}) {
  const files = new Map(Object.entries(initial));
  const fm = {
    documentsDirectory: () => "/docs", cacheDirectory: () => "/cache", libraryDirectory: () => "/lib",
    joinPath: (a, b) => a.replace(/\/$/, "") + "/" + b,
    fileExists: p => files.has(p) || [...files.keys()].some(k => k.startsWith(p + "/")),
    isDirectory: p => [...files.keys()].some(k => k.startsWith(p + "/")),
    createDirectory: () => {},
    readString: p => (files.has(p) ? files.get(p) : null),
    writeString: (p, s) => files.set(p, String(s)),
    writeImage: (p, img) => files.set(p, img),
    readImage: p => (files.has(p) ? files.get(p) : null),
    remove: p => files.delete(p),
    isFileStoredIniCloud: () => false, downloadFileFromiCloud: async () => {},
    modificationDate: () => new Date(0),
  };
  return { files, FileManager: { local: () => fm, iCloud: () => fm } };
}

// net: a map from URL (or URL prefix ending in *) to a reply. A reply of Error makes the request fail.
export function makeNet(replies) {
  const seen = [];
  const find = url => { if (url in replies) return replies[url]; const k = Object.keys(replies).find(k => k.endsWith("*") && url.startsWith(k.slice(0, -1))); return k ? replies[k] : new Error("offline " + url); };
  class Request {
    constructor(url) { this.url = url; this.timeoutInterval = 60; }
    async loadJSON() { seen.push(this.url); const r = find(this.url); if (r instanceof Error) throw r; return typeof r === "function" ? r(this.url) : JSON.parse(JSON.stringify(r)); }
    async loadImage() { seen.push(this.url); const r = find(this.url); if (r instanceof Error) throw r; return new FakeImage(this.url); }
  }
  return { Request, seen };
}

// alerts: a script of answers. Each presented Alert takes the next answer: a number (action index) or {text, index}.
export function makeAlerts(answers = []) {
  const shown = [];
  class Alert {
    constructor() { this.actions = []; this.fields = []; }
    addAction(t) { this.actions.push(t); } addDestructiveAction(t) { this.actions.push(t); } addCancelAction(t) { this.cancel = t; }
    addTextField(p, v = "") { this.fields.push(v); } textFieldValue(i) { return this.fields[i]; }
    async next() { shown.push({ title: this.title, message: this.message, actions: this.actions.slice() }); const a = answers.shift(); if (a === undefined) return -1; if (typeof a === "object") { this.fields[0] = a.text; return a.index ?? 0; } return a; }
    async presentSheet() { return this.next(); } async present() { return this.next(); } async presentAlert() { return this.next(); }
  }
  return { Alert, shown };
}

// web: a script of answers for WebView pages. Each page's evaluateJavaScript(js, true) resolves with the next answer
// (a string the page passed to completion), or never resolves when the answer is null (the person closed the sheet).
export function makeWeb(answers = []) {
  const pages = [];
  class WebView {
    async loadHTML(html) { this.html = html; pages.push(this); }
    evaluateJavaScript(js, useCallback) { this.js = js; const a = answers.shift(); return a == null ? new Promise(() => {}) : Promise.resolve(a); }
    async present() { this.presented = true; }
  }
  return { WebView, pages };
}

// Runs the script once, as Scriptable would, and returns what it set as the widget plus its helpers.
export async function run({ family = "medium", inApp = false, disk = makeDisk(), net = makeNet({}), alerts = makeAlerts(), web = makeWeb(), now = Date.UTC(2026, 11, 18, 9, 0), parameter = null, query = {} } = {}) {
  const out = { widget: null, completed: false };
  const RealDate = Date;
  class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
  const sandbox = {
    console, Intl, JSON, Math, Promise, Object, Array, String, Number, Map, Set, Error, isNaN, parseFloat, parseInt,
    Date: FixedDate,
    Color, Font, Size, Point, Rect, Path, Image, DrawContext, LinearGradient, ListWidget,
    FileManager: disk.FileManager, Request: net.Request, Alert: alerts.Alert, WebView: web.WebView,
    config: { widgetFamily: inApp ? undefined : family, runsInWidget: !inApp, runsInApp: inApp, runsWithSiri: false },
    args: { widgetParameter: parameter, queryParameters: query },
    Script: { setWidget: w => { out.widget = w; }, complete: () => { out.completed = true; }, name: () => "fx-buddies" },
    Device: { locale: () => "ko_KR", language: () => "ko", isUsingDarkAppearance: () => false, screenScale: () => 3 },
    App: { close: () => {} },
    URLScheme: { forRunningScript: () => "scriptable:///run/fx-buddies" },
  };
  sandbox.globalThis = sandbox;
  const src = fs.readFileSync(SCRIPT, "utf8");
  vm.createContext(sandbox);
  await vm.runInContext("(async () => {\n" + src + "\n})()", sandbox, { filename: "fx-buddies.js" });
  out.api = sandbox.FX;
  out.disk = disk; out.net = net; out.alerts = alerts; out.web = web;
  return out;
}
