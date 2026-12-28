import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { downloadBlob, DOWNLOAD_URL_LIFETIME } from "../download.js";
import { createScanDiagnostics } from "../scan-diagnostics.js";
import { setupDiagnosticsUI } from "../diagnostics-ui.js";

function browser(t) {
  const created = [], revoked = [], clicks = [];
  const previous = { URL: globalThis.URL, document: globalThis.document, window: globalThis.window };
  globalThis.URL = { createObjectURL: (blob) => { created.push(blob); return `blob:${created.length}`; },
    revokeObjectURL: (url) => revoked.push(url) };
  globalThis.document = { createElement: () => ({ click() { clicks.push({ href: this.href, name: this.download }); } }) };
  globalThis.window = { addEventListener() {} };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => { for (const [key, value] of Object.entries(previous)) if (value === undefined) delete globalThis[key]; else globalThis[key] = value; });
  return { created, revoked, clicks };
}

test("a blob download keeps its object URL for a minute, since iOS prompts fetch it late", (t) => {
  const h = browser(t), blob = new Blob(["{}"]);
  downloadBlob(blob, "backup.json");
  assert.deepEqual(h.created, [blob]); assert.deepEqual(h.clicks, [{ href: "blob:1", name: "backup.json" }]);
  t.mock.timers.tick(3000);
  assert.deepEqual(h.revoked, [], "three seconds is too short for a late download prompt");
  t.mock.timers.tick(DOWNLOAD_URL_LIFETIME - 3000);
  assert.deepEqual(h.revoked, ["blob:1"]); assert.equal(DOWNLOAD_URL_LIFETIME, 60000);
});

test("a URL the caller keeps is reused and never revoked by the download", (t) => {
  const h = browser(t);
  downloadBlob(new Blob(["png"]), "scan.png", "blob:gallery");
  t.mock.timers.tick(2 * DOWNLOAD_URL_LIFETIME);
  assert.deepEqual(h.created, []); assert.deepEqual(h.revoked, []);
  assert.deepEqual(h.clicks, [{ href: "blob:gallery", name: "scan.png" }]);
});

// The browser the page runs in, with a stand-in for iOS's share sheet.
function device(t, { answer = async () => {}, ...own }) {
  const shared = [], said = [], before = ["navigator", "alert"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => { for (const [key, was] of before) if (was) Object.defineProperty(globalThis, key, was); else delete globalThis[key]; });
  const value = { canShare: ({ files }) => files.length > 0, share: async ({ files }) => { shared.push(...files); return answer(); }, ...own };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value });
  globalThis.alert = (text) => said.push(text);
  return { shared, said };
}
const HOME = { standalone: true, maxTouchPoints: 5 };
test("the app on an iPhone's Home Screen hands a file to the share sheet and downloads nothing", async (t) => {
  const h = browser(t), { shared, said } = device(t, HOME);
  downloadBlob(new Blob(["png"], { type: "image/png" }), "gridpuzzle-solution.png");
  downloadBlob(new Blob(["{}"], { type: "application/json" }), "backup.json", "blob:gallery");
  assert.deepEqual(shared.map((file) => [file.name, file.type]), [["gridpuzzle-solution.png", "image/png"], ["backup.json", "application/json"]]);
  assert.equal(await shared[0].text(), "png");
  assert.deepEqual([h.clicks, h.created, said], [[], [], []]);
});
for (const [where, own] of [["a page in Safari", { standalone: false, maxTouchPoints: 5 }], ["an app in a Mac's Dock", { standalone: true, maxTouchPoints: 0 }],
  ["an Android phone", { maxTouchPoints: 5 }], ["an iPhone that shares no files", { ...HOME, canShare: () => false }], ["an iPhone before the share sheet", { ...HOME, canShare: undefined }]])
  test(`${where} downloads as before`, (t) => {
    const h = browser(t), { shared } = device(t, own);
    downloadBlob(new Blob(["{}"]), "backup.json");
    assert.deepEqual([h.clicks, shared], [[{ href: "blob:1", name: "backup.json" }], []]);
  });
for (const [what, name, says] of [["that is closed", "AbortError", []], ["that is still open", "InvalidStateError", []],
  ["that a tap too long ago cannot open", "NotAllowedError", ["The file is not saved yet. Tap the button once more."]]])
  test(`a share sheet ${what} ${says.length ? "says what to do" : "says nothing"}`, async (t) => {
    const h = browser(t), { said } = device(t, { ...HOME, answer: async () => { throw new DOMException("", name); } });
    downloadBlob(new Blob(["{}"]), "backup.json");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual([said, h.clicks], [says, []]);
  });

test("the diagnostic report download uses the shared URL lifetime", (t) => {
  const h = browser(t), nodes = new Map();
  const get = (key) => { if (!nodes.has(key)) nodes.set(key, { textContent: "", checked: false, removeAttribute(name) { delete this[name]; } }); return nodes.get(key); };
  const panel = { querySelector: (selector) => get(selector.match(/"([^"\]]+)"/)[1]), addEventListener() {} };
  const diagnostics = createScanDiagnostics();
  setupDiagnosticsUI({ $: (id) => id === "scan-diagnostics" ? panel : null, diagnostics, getSource: () => ({ image: null, verified: false }) });
  diagnostics.begin("photo", {}); diagnostics.event({ stage: "reading", reason: "full-read" });
  get("prepare").onclick(); get("download").onclick();
  assert.deepEqual(h.clicks, [{ href: "blob:1", name: "gridpuzzle-diagnostic.json" }]);
  t.mock.timers.tick(DOWNLOAD_URL_LIFETIME - 1); assert.deepEqual(h.revoked, []);
  t.mock.timers.tick(1); assert.deepEqual(h.revoked, ["blob:1"]);
});

test("every runtime download link goes through the shared helper", () => {
  const web = new URL("../", import.meta.url);
  for (const name of readdirSync(web).filter((file) => file.endsWith(".js") && file !== "download.js")) {
    const source = readFileSync(new URL(name, web), "utf8");
    assert.equal(/\.download\s*=/.test(source), false, `${name} builds its own download link`);
  }
});
