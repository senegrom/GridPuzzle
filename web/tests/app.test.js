// app.js and the page it drives: the Play view's photo and solution-only
// controls, production handler wiring, saved settings, and the HTML/CSS shell.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as model from "../model.js";
import { homography, project } from "../geometry.js";
import { CAMERA_START_HELP } from "../photo-flow.js";
import { PREVIEW_NAME } from "../live-camera.js";

const read = (name) =>
  fs.readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

test("production handlers use the shared helpers and solve-ready gate", () => {
  const source = read("app.js");
  assert.match(source, /moveIndex\(i, e\.key, state\.puzzle\.rows, state\.puzzle\.cols\)/);
  assert.match(source, /hasCageRemoval\(state\.puzzle, state\.selected\)/);
  assert.match(source, /hasInequalityRemoval\(state\.puzzle, state\.selected\)/);
  assert.ok((source.match(/checkSolveReady\(state\.puzzle\)/g) || []).length >= 2);
});

test("loading a board keeps the scan type preference; settings persist as v2", () => {
  const source = read("app.js");
  assert.equal(source.includes('$("puzzle-type").value = p.type'), false);
  assert.match(source, /storage\.set\("gridpuzzle-settings-v2"/);
  assert.match(source, /storage\.get\("gridpuzzle-settings-v2"\)/);
});

test("core HTML owns the safe-area and security polish without patch files", () => {
  const html = read("index.html"),
    css = read("style.css");
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  // WebAssembly runs in the workers alone, which this policy does not reach.
  assert.doesNotMatch(html, /unsafe-/);
  assert.match(html, /name="referrer" content="no-referrer"/);
  assert.doesNotMatch(html, /accessibility\.js|polish\.css/);
  assert.match(css, /safe-area-inset-top/);
});

// On a slow line, or where one of the app's files does not come, the page is
// there and looks finished, and no button answers.
test("the page does not say that it is ready before the app runs, nor over a line that came first", () => {
  const html = read("index.html"), css = read("style.css"), end = source.slice(source.lastIndexOf('$("build-label")'));
  assert.deepEqual(html.match(/<strong id="status-text">([^<]*)<\/strong><span id="status-detail">([^<]*)<\/span>/)?.slice(1), ["Starting…", ""]);
  // It lies over the logo, whose link was the only way to load the page again on the Home Screen: its last words are that link.
  assert.match(html, /<\/header>\s*<p id="starting"><span>The app is still loading\. If this line stays, check the connection and <a href="\.\/">reload the page<\/a>\.<\/span><\/p>/);
  assert.match(css, /#starting \{[^}]*animation: starting 0s 3s both;/);
  assert.match(css, /body\[data-ready\] #starting \{\s*display: none;/);
  for (const [first, then] of [["Starting…", "Ready when you are."], ["Your puzzle is still here.", "Your puzzle is still here."]]) {
    const nodes = { "status-text": { textContent: first }, "build-label": {} }, document = { body: { dataset: {} } };
    vm.runInNewContext(end, { $: (id) => nodes[id], document, status: (text) => { nodes["status-text"].textContent = text; } });
    assert.equal(nodes["status-text"].textContent, then);
    assert.equal(document.body.dataset.ready, "true");
  }
});

// The page plays the camera's video itself whenever it starts or resumes it
// (opening, Start preview, Clear). On a video with the autoplay attribute
// WebKit forces its native controls while Low Power Mode keeps its gesture
// restriction, and the live video is visible and tappable: the canvas over
// it is a transparent layer.
test("the camera's video plays muted and inline, without the autoplay attribute", () => {
  const video = read("index.html").match(/<video id="video"[^>]*>/)?.[0];
  assert.ok(video, "the camera's video element");
  assert.doesNotMatch(video, /\sautoplay\b/);
  assert.match(video, /\smuted\b/); assert.match(video, /\splaysinline\b/);
});

// The text the camera's panel starts with stays until the camera writes its
// first line, under every setting. It promises no solution: the previews show
// one only with automatic solving ticked and Editing not set to Play, and the
// camera's own aiming line says so there (live-camera.js). The page sets it
// at every opening (photo-flow.js CAMERA_START_HELP, since November 2026:
// until then a panel opened again showed the last line of the session before
// meanwhile), and index.html has the same words for the panel before any.
test("the camera panel's starting text promises no solution, in the page and in what each opening sets", () => {
  const help = read("index.html").match(/<p id="camera-help"[^>]*>([^<]*)<\/p>/)?.[1];
  assert.equal(help, "Hold the whole grid steady. Recognition appears here.");
  assert.equal(CAMERA_START_HELP, help);
});

// The preview canvas as the page has it before any session: named "Live
// camera preview", with no data attribute. The tap that opens the camera sets
// it back to exactly that (photo-flow.js openCamera, since November 2026), by
// the live camera's own word for an empty canvas (PREVIEW_NAME) and by taking
// every data attribute away: one the page gave the canvas itself would go at
// the first opening.
test("the preview canvas has its own name in the page and no data attribute, which is what each opening sets it back to", () => {
  const canvas = read("index.html").match(/<canvas id="live-preview"[^>]*>/)?.[0];
  assert.equal(canvas, '<canvas id="live-preview" role="img" aria-label="Live camera preview">');
  assert.equal(canvas.match(/aria-label="([^"]*)"/)[1], PREVIEW_NAME);
  assert.doesNotMatch(canvas, /\sdata-/);
});

// "Wait up to 3 s for clearer clues before freezing" sits right after the
// automatic-solving checkbox in the scanner settings, unticked by default. A
// no-break space keeps "3 s" on one line however narrow the label wraps.
test("the freeze's wait is a checkbox after automatic solving, off by default", () => {
  const html = read("index.html");
  assert.match(html, /<label class="check"><input id="auto-solve" type="checkbox" checked \/> Solve clear, unambiguous scans automatically<\/label>\s*<label class="check"><input id="freeze-wait" type="checkbox" \/> Wait up to 3&nbsp;s for clearer clues before freezing<\/label>/);
});

// The three camera checkboxes are restored from and saved to the stored
// settings alike: app.js's own code, run against plain nodes whose checked
// states are index.html's defaults.
test("the freeze's wait is saved and restored like the other camera checkboxes", () => {
  const defaults = { "auto-capture": true, "auto-solve": true, "freeze-wait": false };
  const values = { "puzzle-type": "auto", "time-limit": "90", "edit-tool": "value" };
  function page(stored) {
    const nodes = new Map(), saved = [];
    const $ = (id) => {
      if (!nodes.has(id)) nodes.set(id, { value: values[id] ?? "", checked: defaults[id] ?? false, listeners: [],
        addEventListener(type, fn) { if (type === "change") this.listeners.push(fn); } });
      return nodes.get(id);
    };
    const storage = { get: (key) => (key === "gridpuzzle-settings-v2" ? stored : null),
      set: (key, value) => saved.push([key, JSON.parse(JSON.stringify(value))]) };
    vm.runInContext(section('const prefs = storage.get("gridpuzzle-settings-v2");', "const layoutFields ="),
      vm.createContext({ $, storage, TYPES: model.TYPES }));
    const change = (id, checked) => { $(id).checked = checked; for (const fn of $(id).listeners) fn(); };
    return { checked: (id) => $(id).checked, saved, change };
  }
  const first = page(null);
  assert.equal(first.checked("freeze-wait"), false, "off until ticked");
  assert.deepEqual(first.saved, [], "restoring saves nothing");
  first.change("freeze-wait", true);
  assert.deepEqual(first.saved, [["gridpuzzle-settings-v2",
    { type: "auto", "auto-capture": true, "auto-solve": true, "freeze-wait": true, limit: "90", editing: "value" }]], "ticking it saves the settings");
  const reopened = page(first.saved.at(-1)[1]);
  assert.equal(reopened.checked("freeze-wait"), true, "restored ticked");
  reopened.change("freeze-wait", false);
  assert.equal(reopened.saved.at(-1)[1]["freeze-wait"], false);
  assert.equal(page(reopened.saved.at(-1)[1]).checked("freeze-wait"), false, "restored unticked");
  assert.equal(page({ "freeze-wait": "yes" }).checked("freeze-wait"), false, "only a saved true or false is restored");
  // Its neighbours keep working alongside it.
  const neighbours = page({ "auto-capture": false, "auto-solve": false, "freeze-wait": true });
  assert.deepEqual(["auto-capture", "auto-solve", "freeze-wait"].map(neighbours.checked), [false, false, true]);
});

// WCAG 2 relative luminance of a #rgb or #rrggbb colour, and the contrast
// ratio of two colours.
function luminance(hex) {
  const digits = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join("") : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16) / 255)
    .map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

test("the Frozen chip's text meets WCAG AA contrast for its small bold type", () => {
  const rule = read("style.css").match(/\.view-state\s*\{([^}]*)\}/)?.[1];
  assert.ok(rule, "the chip's rule");
  const colour = (property) => rule.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*(#[0-9a-f]{6}|#[0-9a-f]{3})\\b`, "i"))?.[1];
  const background = colour("background(?:-color)?"), text = colour("color");
  assert.ok(background && text, rule);
  // 0.8rem bold is not large text, so AA asks for 4.5:1.
  assert.ok(contrast(text, background) >= 4.5, `${text} on ${background} is ${contrast(text, background).toFixed(2)}:1`);
});

// WCAG 2.5.3 (Label in Name): a speech-input user says the words a control
// shows, so its accessible name begins with them. The name is the
// aria-label, else the text outside aria-hidden parts. Symbols such as ✕, ↺
// and ▣ are not words anyone says: the words shown are compared without
// them, and the name must not begin with one either (a shutter named
// "▣ Save picture" puts the symbol before the words).
test("every button's accessible name begins with the words it shows", () => {
  const html = read("index.html");
  // The markup's text: tags removed until none is left.
  const text = (markup) => {
    let previous;
    do {
      previous = markup;
      markup = markup.replace(/<[^>]+>/g, "");
    } while (markup !== previous);
    return markup;
  };
  const words = (value) => value.replace(/&amp;/g, "&").replace(/&\w+;/g, " ")
    .replace(/[^\p{L}\p{N}&]+/gu, " ").trim().toLowerCase();
  const buttons = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
  assert.ok(buttons.length > 20, "the page's buttons");
  for (const [, attributes, content] of buttons) {
    const shown = words(text(content));
    if (!shown) continue;
    const label = attributes.match(/\baria-label="([^"]*)"/)?.[1];
    const name = (label ?? text(content.replace(/<span aria-hidden="true">[\s\S]*?<\/span>/g, ""))).trim();
    assert.match(name, /^[\p{L}\p{N}]/u, `${attributes.trim()}: its name "${name}" begins with a symbol`);
    assert.ok(words(name).startsWith(shown), `${attributes.trim()}: its name "${words(name)}" does not begin with "${shown}"`);
  }
});

// The ground, the stroke and its width a board cell's square gets from
// style.css: the rules for ".cell-hit" and "<.classes and :focus> .cell-hit", by
// specificity and then order, for a cell with `classes` (and focus, if `focused`).
function cellLook(stylesheet, classes, focused = false) {
  const css = stylesheet.replace(/\/\*[\s\S]*?\*\//g, "");
  const root = Object.fromEntries([...css.match(/:root\s*\{([^}]*)\}/)[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)]
    .map(([, name, value]) => [name, value.trim()]));
  const won = {};
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].forEach(([, selectors, body], order) => {
    for (const selector of selectors.split(",").map((s) => s.trim())) {
      const compound = /^((?:\.[\w-]+|:focus)*) ?\.cell-hit$/.exec(selector)?.[1];
      if (compound === undefined) continue;
      const parts = compound.match(/\.[\w-]+|:focus/g) ?? [];
      if (!parts.every((part) => part === ":focus" ? focused : classes.includes(part.slice(1)))) continue;
      for (const [, property, value] of body.matchAll(/(fill|stroke(?:-width)?)\s*:\s*([^;]+);/g)) {
        const rank = [parts.length, order], held = won[property];
        if (!held || rank[0] > held.rank[0] || (rank[0] === held.rank[0] && rank[1] > held.rank[1]))
          won[property] = { rank, value: value.trim().replace(/var\((--[\w-]+)\)/, (_, name) => root[name]) };
      }
    }
  });
  return { fill: won.fill?.value, stroke: won.stroke?.value, width: won["stroke-width"]?.value };
}

// WCAG 2.4.7 (Focus Visible): in the Cages and Inequalities tools Enter and
// Space select the focused cell, so focus sits on a selected cell after
// every selection, and it must still show there. A stroke of the selection's
// own colour, a pixel or two wider, is not a mark anyone tells apart: focus
// changes the colour.
test("a focused board cell keeps a visible mark when it is also selected", () => {
  const css = read("style.css"), look = (classes, focused) => cellLook(css, ["board-cell", ...classes], focused);
  assert.notDeepEqual(look([], true), look([], false), "focus marks a plain cell");
  for (const state of [[], ["uncertain"], ["conflict"]]) {
    const selected = [...state, "selected"], focused = look(selected, true), plain = look(selected, false);
    assert.notEqual(focused.stroke, plain.stroke,
      `focus on a selected ${state.join(" ")} cell changes its colour, not only its width: ${JSON.stringify([focused, plain])}`);
  }
  // Non-text contrast (WCAG 1.4.11) of that mark against the selected fill.
  const fill = css.match(/\.board-cell\.selected \.cell-hit\s*\{[^}]*fill:\s*(#[0-9a-f]{6})/i)[1];
  const mark = look(["selected"], true).stroke;
  assert.ok(contrast(mark, fill) >= 3, `${mark} on ${fill} is ${contrast(mark, fill).toFixed(2)}:1`);
});

// Every clue of a Kakuro stands on a black cell, and so do some of a Str8ts:
// "tap a highlighted cell" needs a look of its own for a black cell in doubt.
test("a black cell in doubt, one in a clash and a checked one have three grounds, and focus shows on the first two", () => {
  const css = read("style.css"), look = (classes, focused) => cellLook(css, ["board-cell", "blocked", ...classes], focused);
  const [checked, doubt, clash] = [[], ["uncertain"], ["conflict"]].map((classes) => look(classes).fill);
  assert.equal(new Set([checked, doubt, clash]).size, 3, JSON.stringify([checked, doubt, clash]));
  assert.equal(look(["uncertain", "conflict"]).fill, clash, "a clash shows on a cell in doubt too, as on a white one");
  // The white cells keep their pale grounds, on which digits of every colour can be read.
  for (const [state, black] of [["uncertain", doubt], ["conflict", clash]]) assert.notEqual(cellLook(css, ["board-cell", state]).fill, black);
  for (const classes of [["uncertain"], ["conflict"], ["uncertain", "conflict"]]) {
    const { fill, stroke } = look(classes, true);
    assert.ok(contrast(stroke, fill) >= 3, `focus on a ${classes.join(" ")} black cell: ${stroke} on ${fill} is ${contrast(stroke, fill).toFixed(2)}:1`);
  }
});

const source = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");

function section(first, last) {
  const start = source.indexOf(first), end = source.indexOf(last, start);
  assert.ok(start >= 0 && end > start, `Missing production section: ${first}`);
  return source.slice(start, end);
}

function viewHarness() {
  const nodes = new Map();
  const $ = (id) => {
    if (!nodes.has(id)) nodes.set(id, {
      value: "", hidden: false, disabled: false, textContent: "", attributes: {},
      options: [], selectedOptions: [], setAttribute(k, v) { this.attributes[k] = v; },
    });
    return nodes.get(id);
  };
  const state = { puzzle: model.demo("latinsquare"), layout: null, history: [],
    uncertain: new Set(), cageUncertain: new Set(), notes: [], needsReview: false,
    selected: [], photo: {}, corners: [], rectified: {}, puzzleSource: 7, photoSource: 7,
    photoRows: 4, photoCols: 4, view: "photo", play: [], result: { solutions: [{ cells: [] }, { cells: [] }] } };
  let overlays = 0, exports = 0;
  const statuses = [], downloads = [];
  $("solution-photo").toBlob = () => exports++;
  $("edit-tool").value = "value";
  const context = vm.createContext({ ...model, $, state, setLayout() {}, typeControl() {},
    reviewCells: () => new Set([...state.uncertain, ...state.cageUncertain]), drawBoard() {}, stopTask() {}, status: (...lines) => statuses.push(lines),
    drawOverlay: () => overlays++, download() {}, downloadBlob: (...args) => downloads.push(args), renderedJson: "", tapLine: null });
  vm.runInContext([
    section("function playMode()", "function openPlayCell("),
    section("function canOverlay()", "function clearPhotoMapping("),
    section("function render(", "const boxDefault ="),
    section('$("edit-tool").onchange =', '$("clear-selection").onclick ='),
    section('$("clean-view").onclick =', '$("example").onclick ='),
    section('$("save-photo").onclick =', '$("import-json").onclick ='),
    "globalThis.api = { render, canOverlay };",
  ].join("\n"), context);
  return { $, state, statuses, downloads, ...context.api, counts: () => ({ overlays, exports }) };
}

// The board as drawBoard writes it: each cell's class, name and texts.
function drawn(puzzle, { uncertain = [], cageUncertain = [], tool = "value", play = [], result = null, selected = [], height = 547 } = {}) {
  const make = (tag) => ({ tag, attributes: {}, children: [], textContent: "", style: { setProperty(k, v) { this[k] = v; } },
    setAttribute(k, v) { this.attributes[k] = v; }, append(...nodes) { this.children.push(...nodes); }, replaceChildren() { this.children = []; } });
  const nodes = new Map(), $ = (id) => { if (!nodes.has(id)) nodes.set(id, make(id)); return nodes.get(id); };
  $("edit-tool").value = tool;
  const state = { puzzle, play: model.fitPlay(puzzle, play), hints: new Set(), playFeedback: null, result, solution: 0, selected,
    uncertain: new Set(uncertain), cageUncertain: new Set(cageUncertain) };
  vm.runInContext([section("function svg(", "function canOverlay()"), section("function reviewCells()", '$("puzzle-type").addEventListener("change", typeControl);'),
    section("function playMode()", "function openPlayCell("), section("const lowScreen =", "const toBoard ="), section("function cageLine(", "function cellAction("), "drawBoard();"].join("\n"),
    vm.createContext({ ...model, matchMedia: (query) => ({ matches: query === `(max-height: 600px)` && height <= 600 }), $, state, focused: 0, NS: "", document: { createElementNS: (_, tag) => make(tag) } }));
  const all = $("board").children;
  return { cells: all.filter((n) => "data-cell" in n.attributes).map((g) => ({ classes: g.attributes.class.split(" "), name: g.attributes["aria-label"],
      texts: g.children.filter((n) => n.tag === "text").map((n) => n.textContent), y: Number(g.children.find((n) => n.tag === "text")?.attributes.y) })),
    labels: all.filter((n) => n.tag === "text"), clash: !$("legend-clash").hidden, tool: $("cage-help").textContent };
}
// The message is out of sight there while the tool is open (style.css).
test("on a low screen the Cages tool says itself what saving does with the cells that are selected", () => {
  const p = model.makePuzzle("killersudoku", 4), says = (...selected) => drawn(p, { tool: "cage", selected }).tool;
  p.cages = [[0, 1], [2, 3, 7]].map((cells) => ({ cells, target: 5, op: "+" }));
  assert.equal(says(), "Select the cells of a cage. Saving replaces any intersecting cages.");
  assert.ok(fs.readFileSync(new URL("../index.html", import.meta.url), "utf8").includes(`<p id="cage-help">${says()}</p>`));
  assert.equal(says(12), "Enter the target and save the cage.");
  assert.equal(says(0, 1), "Check the target and operator, then save the cage.");
  assert.equal(says(1, 2), "Saving now leaves 3 cells without a cage: select them too if they belong here.");
  assert.equal(says(0, 1, 2, 3, 7), "Saving now makes one cage of these 2.");
  assert.equal(drawn(p, { tool: "cage", selected: [1, 2], height: 659 }).tool, says(), "said above it by the message that stays");
});
// Colour is not the only cue: the legend names a clash while there is one, and
// so does the cell's name.
test("a clash is told in the legend and in the names of its cells, in Play too", () => {
  const p = model.demo("sudoku"), calm = drawn(p);
  assert.equal(calm.clash, false); assert.equal(calm.cells[0].name, "Row 1, column 1: 5");
  const answers = []; answers[2] = 5;
  const clash = drawn(p, { tool: "play", play: answers, uncertain: [0] });
  assert.equal(clash.clash, true);
  assert.equal(clash.cells[0].name, "Row 1, column 1: 5, check reading, clash"); assert.equal(clash.cells[2].name, "Row 1, column 3: your answer 5, clash");
  assert.equal(drawn(p, { play: answers }).clash, true, "an answer clashes under Clues as well");
});
// What the board draws as lines and signs says nothing to who hears it.
test("a cell's name tells its cage, the signs to its neighbours and the lines of a solved loop, and nothing on the board is read out without a place", () => {
  const names = (puzzle, result) => { const { cells, labels } = drawn(puzzle, { result });
    assert.ok(labels.every((text) => text.attributes["aria-hidden"] === "true"), puzzle.type); return cells.map(({ name }) => name.replace(/^Row \d, column \d: /, "")); };
  const killer = names(model.demo("killersudoku"));
  assert.deepEqual([killer[0], killer[1], killer[4]], ["blank, cage of 4 cells, sum 10", "2", "blank, cage of 4 cells, sum 10"]);
  const kenken = model.makePuzzle("kenken", 4), cages = [[[5, 1, 0], 8, "*"], [[2, 6], 3, "-"], [[3], 4, "="], [[8, 4], 2, "/"], [[7, 11], null, "+"], [[9], 3]];
  kenken.cages = cages.map(([cells, target, op]) => ({ cells, target, op }));
  assert.deepEqual(names(kenken).slice(0, 12), ["blank, cage of 3 cells, product 8", "blank", "blank, cage of 2 cells, difference 3", "blank, cage of 1 cell, number 4",
    "blank, cage of 2 cells, ratio 2", "blank", "blank", "blank, cage of 2 cells, no number", "blank", "blank, cage of 1 cell, number 3", "blank", "blank"]);
  const signs = model.makePuzzle("futoshiki", 3); signs.cells[4] = 2; signs.inequalities = [[4, 5], [1, 4], [4, 3], [7, 4]].map(([less, greater]) => ({ less, greater }));
  assert.deepEqual(names(signs), ["blank", "blank, smaller than the cell below", "blank", "blank, larger than the cell to the right",
    "2, smaller than the cell to the right, larger than the cell above, smaller than the cell to the left, larger than the cell below", "blank, larger than the cell to the left", "blank", "blank, smaller than the cell above", "blank"]);
  const loop = model.demo("slitherlink"), edges = [["H", 0, 0], ["V", 0, 1], ["H", 1, 1], ["V", 1, 2], ["H", 2, 1], ["H", 2, 0], ["V", 1, 0], ["V", 0, 0]];
  assert.deepEqual(names(loop), ["2", "2", "2", "2"]);
  assert.deepEqual(names(loop, { solutions: [{ cells: [], edges }] }), ["2, line above, line on the right, line on the left", "2, line below, line on the left",
    "2, line below, line on the left", "2, line above, line on the right, line below"]);
});
test("a Kakuro corner whose run has no sum shows a question mark and says so, and no other corner does", () => {
  const p = model.demo("kakuro"), corners = (board) => [0, 1, 2, 3, 6].map((i) => board.cells[i].texts.join("/"));
  assert.deepEqual(corners(drawn(p)), ["", "4", "6", "3", "7"]);
  p.clues = [{ cell: 1, down: 4 }, { cell: 6, across: 20 }];
  const board = drawn(p, { uncertain: [6] });
  assert.deepEqual(corners(board), ["", "4", "?", "?", "20"]);
  assert.equal(board.cells[3].name, "Row 2, column 1: blocked, no across sum"); assert.equal(board.cells[2].name, "Row 1, column 3: blocked, no down sum");
  assert.equal(board.cells[6].name, "Row 3, column 1: blocked, across 20, check reading, clash");
  assert.deepEqual(board.cells[6].classes, ["board-cell", "blocked", "uncertain", "conflict"]);
});

test("a Kakuro typed by hand shows no clash before every run has its sum, and a scanned one at once", () => {
  // Down 4 over three white cells is too little, but the fourth row's black cell is still to come.
  const p = model.makePuzzle("kakuro", 4); p.cells[1] = "#"; p.clues = [{ cell: 1, down: 4 }];
  const typed = drawn(p); assert.equal(typed.clash, false); assert.deepEqual(typed.cells[1].classes, ["board-cell", "blocked"]);
  assert.equal(drawn(p, { uncertain: [1] }).clash, true);
  const whole = model.demo("kakuro"); assert.equal(drawn(whole).clash, false);
  whole.clues.find((clue) => clue.cell === 6).across = 20; assert.equal(drawn(whole).clash, true, "all sums are there, and one does not fit");
});

// A 9 × 9 Killer showed its sums in type of 6.4 px on an iPhone. The board is
// 311 px wide there at the least, and a cell never narrower than 34 px.
test("cage numbers can be read on a phone, clear a digit below them, and a long product stays in its cell", () => {
  const label = (cols, target) => {
    const p = model.makePuzzle("kenken", cols); p.cages = [{ cells: [0, 1, cols, cols + 1], target, op: "*" }]; p.cells[0] = 1;
    const { labels: [text], cells: [digit] } = drawn(p), [font, x, y] = ["font-size", "x", "y"].map((name) => Number(text.attributes[name]));
    return { text: text.textContent, font, x, y, digit: digit.y };
  };
  for (const cols of [4, 5, 6, 7, 8, 9, 12, 16, 25]) {
    const { font, y, digit } = label(cols, 24), pixels = font * Math.max(34, 311 / cols) / 72;
    assert.ok(pixels >= 10, `${cols} columns: ${pixels.toFixed(1)} px`);
    assert.ok(y - 0.72 * font > 4 && y + 5 < digit - 0.72 * 30 && digit < 60, `${cols} columns: between the cage's line and the digit, with room`);
    for (const target of [1680, 15120, 1e6, 1e12]) {
      const long = label(cols, target); // Digits of a phone's own font are 0.62 of its size wide.
      assert.ok(long.x + 0.62 * long.font * long.text.length <= 68, `${long.text} in ${cols} columns`);
    }
  }
});
test("a KenKen's cage of one cell shows its number alone, as it is printed, whatever sign it was saved with", () => {
  const p = model.makePuzzle("kenken", 4);
  p.cages = ["+", "*", "=", undefined].map((op, i) => ({ cells: [i], target: 5 + i, op })).concat({ cells: [4], target: null, op: "+" }, { cells: [8, 9], target: 3, op: "+" });
  assert.deepEqual(drawn(p).labels.map((n) => n.textContent), ["5", "6", "7", "8", "?", "3+"]);
  assert.match(model.sumsToMend(p), /^These cage numbers do not fit their cells: 5 in row 1, column 1; /m);
});
// The note below the board. A tap opens every cell in doubt only while Editing is
// set to Clues; elsewhere, and where a cage puzzle's cells are all marked, the
// button below the note is the way.
test("the review note counts in words that fit the number, and names a way that works", () => {
  const h = viewHarness(), lines = () => { h.render(); return h.$("review-note").textContent.split("\n"); };
  h.state.uncertain = new Set([0, 1]);
  assert.deepEqual(lines(), ["2 cells need checking. Tap a highlighted cell to compare it with the photograph."]);
  assert.equal(h.$("review-clues").textContent, "Review 2 highlighted clues");
  h.state.uncertain = new Set([0]);
  assert.deepEqual(lines(), ["1 cell needs checking. Tap a highlighted cell to compare it with the photograph."]);
  assert.equal(h.$("review-clues").textContent, "Review 1 highlighted clue");
  h.state.rectified = null; // The photograph is no longer open: after a reload, or with another one chosen.
  assert.deepEqual(lines(), ["1 cell needs checking. Check the highlighted clues against the original puzzle."]);
  h.state.rectified = {}; h.$("edit-tool").value = "play";
  assert.deepEqual(lines(), ["1 cell needs checking. The button below opens it."]);
  h.$("edit-tool").value = "value"; h.state.uncertain = new Set([0, 1]); h.state.cageUncertain = new Set([0, 1, 2, 3]);
  assert.equal(lines()[0], "2 cells need checking. The button below opens them one by one.");
});
// A note about highlighted cells goes with the last of them; the reading keeps
// it, so that Undo and a failed solve bring it back.
test("notes about highlighted cells are shown only while a cell is highlighted for them", () => {
  const h = viewHarness(), about = "2 highlighted digits are much smaller than the grid's other clues.", rules = "Rules changed to Sudoku. Printed clues have been kept.";
  h.state.notes = [about, rules]; h.state.needsReview = true; h.state.uncertain = new Set([3]); h.render();
  assert.match(h.$("review-note").textContent, /2 highlighted digits.*\nRules changed/);
  h.state.uncertain = new Set(); h.render();
  assert.equal(h.$("review-note").textContent, `Check the puzzle type.\n${rules}`); assert.deepEqual(h.state.notes, [about, rules]);
  // On a cage board the cells stay yellow for their cages: the digits are checked all the same.
  h.state.cageUncertain = new Set([0, 1]); h.render(); assert.doesNotMatch(h.$("review-note").textContent, /highlighted digits/);
});
test("the review note names the cage numbers that do not fit, after what is to be checked and before the reading's notes", () => {
  const h = viewHarness(), p = model.makePuzzle("killersudoku", 4); p.cages = [{ cells: [0, 1], target: 1, op: "+" }];
  Object.assign(h.state, { puzzle: p, cageUncertain: new Set([0, 1]), needsReview: true, notes: ["Cages detected."] }); h.render();
  assert.deepEqual(h.$("review-note").textContent.split("\n").slice(2), ["This cage number does not fit its cells: 1 in row 1, column 1. Correct it with Cages under Editing.", "Cages detected."]);
  p.cages[0].target = 3; h.render(); assert.doesNotMatch(h.$("review-note").textContent, /does not fit/);
});

// Save overlay hands the canvas to the browser to encode. A canvas it cannot
// encode, for lack of memory as a rule, gives no blob: the tap then says so,
// where it used to do nothing at all.
test("Save overlay says so when the browser gives no picture, and saves the one it gives", () => {
  const h = viewHarness(); h.render();
  assert.deepEqual(h.statuses, []);
  h.$("solution-photo").toBlob = (done) => done(null);
  h.$("save-photo").onclick();
  assert.deepEqual(h.downloads, []);
  assert.deepEqual(h.statuses, [["Could not save the overlay.",
    "The browser could not make the picture, usually for lack of memory. Close other tabs or apps and try again.", "warning"]]);
  const picture = { png: true };
  h.$("solution-photo").toBlob = (done) => done(picture);
  h.$("save-photo").onclick();
  assert.deepEqual(h.downloads, [[picture, "gridpuzzle-solution.png"]]);
  assert.equal(h.statuses.length, 1, "a picture that was saved says nothing more");
});

// The Photo view, which Save overlay saves: where the corners of a photograph
// that is 300 wide and 400 high, and the answers of a solved 4 × 4 Latin square
// on it, come to lie, and how the answers are turned. The canvas stands in for a
// browser's: it keeps its transform.
function overlaid(corners) {
  const picture = [], answers = [], kept = [], puzzle = model.demo("latinsquare");
  let m = [1, 0, 0, 1, 0, 0];
  const by = (a, b, c, d, e, f) => { const [A, B, C, D, E, F] = m; m = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F]; };
  const at = (x, y) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
  const context = { save: () => kept.push(m), restore() { m = kept.pop(); }, translate: (x, y) => by(1, 0, 0, 1, x, y),
    rotate: (angle) => by(Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0),
    drawImage: ({ width, height }, x, y) => { for (const [right, down] of [[0, 0], [1, 0], [1, 1], [0, 1]]) picture.push(at(x + right * width, y + down * height)); },
    strokeText() {}, fillText: (text, x, y) => answers.push({ text, ...at(x, y), angle: (Math.atan2(m[1], m[0]) * 180) / Math.PI }) };
  const out = { getContext: () => context }, cells = [1, 2, 3, 4, 3, 4, 1, 2, 2, 1, 4, 3, 4, 3, 2, 1];
  puzzle.cells = puzzle.cells.map((value, i) => (i % 4 === 3 ? null : value));
  vm.runInContext(`${section("function drawOverlay()", "function render(")}\ndrawOverlay();`, vm.createContext({ Math, homography, project, canOverlay: () => true, $: () => out,
    state: { photo: { width: 300, height: 400 }, corners, puzzle, solution: 0, result: { solutions: [{ cells }] } } }));
  return { size: [out.width, out.height], picture: picture.map(({ x, y }) => [Math.round(x), Math.round(y)]), answers, kept: kept.length };
}
// The corners of a page that lies turned by so many degrees, the first one the
// grid's top left whatever its place in the photograph.
const lying = (degrees) => [225, 315, 45, 135].map((corner) => ((corner + degrees) * Math.PI) / 180).map((a) => ({ x: 150 + 140 * Math.cos(a), y: 200 + 140 * Math.sin(a) }));
test("the solution's photograph is drawn the right way up, however the page lies in it, and each answer runs with its row", () => {
  for (const [degrees, tilt, size, first] of [[0, 0, [300, 400], [0, 0]], [90, 0, [400, 300], [0, 300]], [180, 0, [300, 400], [300, 400]], [270, 0, [400, 300], [400, 0]],
    [8, 8, [300, 400], [0, 0]], [98, 8, [400, 300], [0, 300]], [172, -8, [300, 400], [300, 400]], [-98, -8, [400, 300], [400, 0]]]) {
    const { size: drawn, picture, answers, kept } = overlaid(lying(degrees)), [w, h] = size;
    assert.deepEqual(drawn, size, `${degrees} degrees`); assert.deepEqual(picture[0], first, `${degrees} degrees: the photograph's first corner`);
    assert.deepEqual(picture.map(String).sort(), [[0, 0], [w, 0], [w, h], [0, h]].map(String).sort(), `${degrees} degrees: the whole photograph fills the picture`);
    // Two answers a row, the first and the last cell of it.
    assert.deepEqual(answers.map(({ text }) => text).join(""), "14322341"); assert.equal(kept, 0);
    for (let i = 0; i < answers.length; i += 2) {
      const [left, right] = answers.slice(i, i + 2), run = (Math.atan2(right.y - left.y, right.x - left.x) * 180) / Math.PI;
      for (const angle of [run, left.angle, right.angle]) assert.ok(Math.abs(angle - tilt) < 0.01, `${degrees} degrees: ${angle.toFixed(1)}, not ${tilt}`);
      if (i) assert.ok(left.y > answers[i - 2].y, `${degrees} degrees: the next row stands below`);
    }
  }
});

test("entering Play hides the solved photo and disables solution-only controls", () => {
  const h = viewHarness(); h.render();
  assert.equal(h.$("solution-photo").hidden, false);
  assert.equal(h.canOverlay(), true);
  h.$("edit-tool").value = "play"; h.$("edit-tool").onchange();
  assert.equal(h.state.view, "board");
  assert.equal(h.$("solution-photo").hidden, true);
  assert.equal(h.$("board-scroll").hidden, false);
  assert.equal(h.$("photo-view").disabled, true);
  assert.equal(h.$("save-photo").hidden, true);
  assert.equal(h.$("next-solution").hidden, true);
});

test("Play cannot redraw or export a retained full solution through photo controls", () => {
  const h = viewHarness(); h.render(); const before = h.counts();
  h.$("edit-tool").value = "play"; h.$("edit-tool").onchange();
  h.$("photo-view").onclick(); h.$("save-photo").onclick();
  assert.equal(h.canOverlay(), false);
  assert.equal(h.state.view, "board");
  assert.deepEqual(h.counts(), before);
});

test("leaving Play can show the retained solution photo again without losing answers", () => {
  const h = viewHarness(); h.state.play = [2];
  const result = h.state.result;
  h.$("edit-tool").value = "play"; h.$("edit-tool").onchange();
  h.$("edit-tool").value = "value"; h.$("edit-tool").onchange();
  assert.equal(h.canOverlay(), true);
  assert.equal(h.$("photo-view").disabled, false);
  assert.equal(h.$("next-solution").hidden, false);
  h.$("photo-view").onclick();
  assert.equal(h.$("solution-photo").hidden, false);
  assert.equal(h.state.result, result);
  assert.deepEqual(h.state.play, [2]);
});
