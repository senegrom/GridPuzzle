/* What a person sees and does on a phone's screen: after every tap its answer
   can be read there; the crop editor has one dark button, Read puzzle, always
   in reach; a finger on the photograph scrolls the page, and one on a corner's
   handle moves that corner. In the app on the Home Screen a file goes to the
   share sheet. The reader's results are given, the solver is the real one. */
const assert = require("node:assert/strict");
const { PHONE, serve, engines, main, stubCamera } = require("./harness.cjs");

// What Safari leaves of an iPhone SE's and an iPhone 15's screen, upright and
// on its side. The last alone has the page's wide layout.
const SCREENS = [[375, 547], [393, 659], [667, 331], [852, 343]].map(([width, height]) => ({ width, height }));

async function open(page, base) {
  await page.goto(base);
  await page.waitForSelector('body[data-ready="true"]');
  return page.evaluate(async () => {
    const { Scanner } = await import("./scanner.js"), { demo } = await import("./model.js");
    const picture = (width, height) => {
      const canvas = document.createElement("canvas"), context = canvas.getContext("2d");
      canvas.width = width; canvas.height = height;
      context.fillStyle = "#e9e6df"; context.fillRect(0, 0, width, height);
      return canvas;
    };
    window.phone = { grid: true, clues: true, hold: false, reads: 0 };
    Scanner.prototype.detect = async ({ width: w, height: h }) => {
      if (phone.hold) await new Promise(() => {});
      const corners = [[0.1, 0.2], [0.9, 0.2], [0.9, 0.8], [0.1, 0.8]].map(([x, y]) => ({ x: x * w, y: y * h }));
      return phone.grid ? { corners, confidence: 0.99, rows: 9, cols: 9 } : { corners, confidence: 0, rows: 0, cols: 0 };
    };
    Scanner.prototype.read = async (_image, _corners, _type, _rows, _cols, progress) => {
      phone.reads++;
      progress("Reading printed clues…", 0.5);
      if (phone.hold) await new Promise(() => {});
      if (!phone.clues) throw Error("No printed clues found. Adjust the crop, dimensions or lighting.");
      return { puzzle: demo("sudoku"), cellUncertain: [0, 76], cageUncertain: [], needsReview: true, notes: [], rectified: picture(600, 600) };
    };
    const png = (canvas) => canvas.toDataURL("image/png").split(",")[1];
    return { photo: png(picture(900, 1200)), screenshot: png(picture(600, 1300)), wide: png(picture(1200, 500)) };
  });
}
// A person's next tap on another button at the same place comes later than the
// second one of a double tap, which presses nothing there (double-tap.js).
let last = { at: 0, x: 0, y: 0 };
async function tapOn(page, selector) {
  const node = page.locator(selector).first();
  await node.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await node.boundingBox(), next = { x: x + width / 2, y: y + height / 2 };
  if (Math.hypot(next.x - last.x, next.y - last.y) < 60) await page.waitForTimeout(Math.max(0, last.at + 400 - Date.now()));
  await page.tap(selector);
  last = { ...next, at: Date.now() };
}
const png = (picture) => ({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from(picture, "base64") });
const json = (text) => ({ name: "puzzle.json", mimeType: "application/json", buffer: Buffer.from(text) });
async function choose(page, button, { name, mimeType, buffer }) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), tapOn(page, button)]);
  await chooser.setFiles({ name, mimeType, buffer });
}
const top = (page) => page.evaluate(() => scrollTo(0, 0));

// What an iPhone's browser says of itself in the app on the Home Screen, with a
// stand-in for the share sheet, until the page is loaded anew.
const onHomeScreen = (page) => page.evaluate(() => {
  const is = (key, value) => Object.defineProperty(navigator, key, { configurable: true, value });
  window.shared = [];
  is("standalone", true); is("maxTouchPoints", 5); is("canShare", ({ files }) => files.length > 0);
  is("share", async ({ files }) => { shared.push(...files.map(({ name, type, size }) => ({ name, type, size }))); });
});

// The page with a picture under "Last saved picture".
async function savedPicture(page, base) {
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas"); canvas.width = 900; canvas.height = 1200;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    await (await import("./capture-store.js")).saveCapture(blob);
  });
  await open(page, base);
  await page.waitForSelector("#saved-capture");
}

// Nothing runs any more, but for a task held open, and the page stands still.
// (The suite asks for less motion, so that the page jumps: where it
// glides, a busy host can be late to begin.)
const settled = (page) => page.evaluate(async () => {
  const until = performance.now() + 20000;
  for (let still = 0, last = null; still < 8; last = scrollY) {
    await new Promise(requestAnimationFrame);
    if (performance.now() > until) throw Error(`Still running or moving: ${document.getElementById("status-text").textContent}`);
    still = scrollY !== last || (!phone.hold && !document.getElementById("stop").hidden) ? 0 : still + 1;
  }
});

// The parts of a text that nobody can read now, outside the window or under
// something else: each line at its beginning, middle and end.
const unread = (page, ...ids) => page.evaluate((ids) => ids.flatMap((id) => {
  const node = document.getElementById(id), range = document.createRange(), lost = [];
  range.selectNodeContents(node);
  for (const { left, right, top, bottom } of range.getClientRects())
    for (const x of [left + 2, (left + right) / 2, right - 2]) {
      const y = (top + bottom) / 2, over = document.elementFromPoint(x, y);
      if (!node.contains(over)) lost.push(`${id} at ${Math.round(x)}, ${Math.round(y)} is ${over ? `under ${over.id || over.className || over.tagName}` : "outside the window"}`);
    }
  return lost;
}), ids);

// Whether the message lies over the buttons at the foot of the screen.
const overBar = (page) => page.evaluate(() => {
  const message = document.getElementById("status").getBoundingClientRect();
  return [...document.querySelectorAll(".solve-actions")].map((bar) => bar.getBoundingClientRect())
    .some((bar) => bar.width > 0 && bar.top < message.bottom && bar.bottom > message.top);
});

// From the top of the page to its end: where the bar at the foot lies over the
// message. It has its own part of the card, below the message, and scrolled past
// it goes under the message that stays at the head.
const meetings = (page) => page.evaluate(async () => {
  const message = document.getElementById("status"), bar = document.getElementById("solve").parentElement, met = [], from = scrollY;
  for (let y = 0; y <= document.documentElement.scrollHeight - innerHeight; y += 25) {
    scrollTo(0, y);
    await new Promise(requestAnimationFrame);
    const { left, width, top, bottom } = message.getBoundingClientRect(), { top: upper, bottom: lower } = bar.getBoundingClientRect(),
      first = Math.max(top, upper, 0), last = Math.min(bottom, lower, innerHeight);
    if (last - first > 4 && bar.contains(document.elementFromPoint(left + width / 3, (first + last) / 2))) met.push(`the bar lies over the message at ${y} px`);
  }
  scrollTo(0, from);
  return met;
});

// Whether a finger meets the middle of what `selector` names, or of one of it.
const inReach = (page, selector) => page.evaluate((selector) => [...document.querySelectorAll(selector)].some((node) => {
  const { left, top, width, height } = node.getBoundingClientRect();
  return width > 0 && node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
}), selector);

/* Every tap's answer on one screen. All problems are collected, so that a
   failure names every one of them. */
async function answers(page, base, screen) {
  await page.setViewportSize(screen);
  const { photo, screenshot, wide } = await open(page, base), problems = [], asked = [];
  const expect = (what, ok) => { if (!ok) problems.push(`${screen.width} x ${screen.height}, ${what}`); };
  async function answer(what, act, says) {
    await act();
    await page.waitForFunction((words) => new RegExp(words).test(document.getElementById("status-text").textContent), says.source, { timeout: 8000 }).catch(() => {});
    await settled(page);
    asked.push(what);
    const said = await page.textContent("#status-text");
    expect(`${what} says "${said}"`, says.test(said));
    const lost = await unread(page, "status-text", "status-detail");
    expect(`${what}: ${lost.length} places of its answer cannot be read, first ${lost[0]}`, !lost.length);
    expect(`${what}: the message lies over the buttons`, !(await overBar(page)));
  }
  const tap = (selector) => () => tapOn(page, selector);
  const editor = async (what) => {
    expect(`${what}: Read puzzle is out of reach`, await inReach(page, "#read-photo"));
    expect(`${what}: the board's Solve is there`, !(await page.locator("#solve").isVisible()));
  };
  // At the foot of the screen, whatever the height of the picture above it.
  const foot = async (what) => {
    const above = await page.evaluate(() => innerHeight - document.getElementById("read-photo").getBoundingClientRect().bottom);
    expect(`${what}: Read puzzle stands ${Math.round(above)} px above the foot of the screen`, above < 40);
  };

  await answer("Try an example", tap("#example"), /^Puzzle loaded\./);
  expect("Try an example: no cell of the board can be seen", await inReach(page, '[data-cell="4"]'));
  await top(page);
  await answer("Blank board", tap("#new-board"), /^Puzzle loaded\./);
  await top(page);
  await page.selectOption("#puzzle-type", "latinsquare");
  await answer("Use Latin square for the current board", tap("#use-type"), /^Using Latin square\./);
  await page.selectOption("#puzzle-type", "auto");

  // While a grid is looked for, Stop stands beside Read puzzle, which waits.
  await top(page);
  await page.evaluate(() => { phone.hold = true; });
  await answer("A photograph whose grid is looked for", () => choose(page, "#choose-photo", png(photo)), /^Finding the grid…/);
  await editor("A photograph whose grid is looked for");
  expect("A photograph whose grid is looked for: Stop is out of reach", await inReach(page, "#stop"));
  const [read, stop] = await Promise.all(["#read-photo", "#stop"].map((id) => page.locator(id).boundingBox()));
  expect(`Stop at ${stop.x}, ${stop.y} is not beside Read puzzle, which ends at ${read.x + read.width}, ${read.y}`,
    read.x + read.width <= stop.x && Math.abs(read.y - stop.y) < 2);
  await answer("Stop", tap("#stop"), /^Stopped\./);
  await page.evaluate(() => { phone.hold = false; });
  await top(page);
  await answer("A photograph wider than high", () => choose(page, "#choose-photo", png(wide)), /^Grid found\./);
  await editor("A photograph wider than high");
  await foot("A photograph wider than high");
  await top(page);
  await answer("A photograph with a grid", () => choose(page, "#choose-photo", png(photo)), /^Grid found\./);
  await editor("A photograph with a grid");
  await foot("A photograph with a grid");
  // The button stands below the picture, which has another height once turned.
  await answer("Rotate", tap("#rotate-photo"), /^Grid found\./);
  expect("Rotate: the turned picture is out of sight", await page.evaluate(() => {
    const { left, top, width } = document.getElementById("crop-canvas").getBoundingClientRect();
    return document.elementFromPoint(left + width / 2, top + 30)?.id === "crop-canvas";
  }));
  // What a Read says while it runs, tapped from the lower corners of the picture.
  await page.evaluate(() => { phone.hold = true; scrollBy(0, 200); });
  await answer("Read puzzle, at work", tap("#read-photo"), /^Reading printed clues/);
  await answer("Stop during a Read", tap("#stop"), /^Stopped\./);
  await page.evaluate(() => { phone.hold = false; });
  await page.evaluate(() => { phone.clues = false; });
  await answer("A Read that fails", tap("#read-photo"), /^No printed clues found\./);
  await editor("A Read that fails");
  await page.evaluate(() => { phone.clues = true; phone.grid = false; });
  await top(page);
  await answer("A photograph without a grid", () => choose(page, "#choose-photo", png(screenshot)), /^No grid found\./);
  await editor("A photograph without a grid");
  const size = await unread(page, "read-size");
  expect(`A photograph without a grid: the size it will be read with, first ${size[0]}`, !size.length && /9.×.9/.test(await page.textContent("#read-size")));
  // Its size is typed far above it, over a button that made a new board of it.
  await tapOn(page, "#layout-settings summary");
  await page.fill("#rows", "5");
  await page.fill("#cols", "5");
  await answer("Apply layout with a photograph open", tap("#apply-layout"), /^The puzzle will be read as 5.×.5\./);
  await editor("Apply layout with a photograph open");
  await page.fill("#rows", "9");
  await page.fill("#cols", "9");
  await tapOn(page, "#layout-settings summary");
  await answer("Hide photo", tap("#hide-photo"), /^The photo is hidden and not read yet\./);
  expect("Hide photo: the board's Solve is not back", await page.locator("#solve").isVisible());
  await answer("Adjust scan", tap("#show-crop"), /^Check the corners, then read the puzzle\./);
  await editor("Adjust scan");
  await page.evaluate(() => { phone.grid = true; });
  await answer("Find grid", tap("#detect-photo"), /^Grid found\./);
  await answer("Read puzzle", tap("#read-photo"), /^Puzzle read\./);
  expect("Read puzzle: no cell of the board can be seen", await inReach(page, "[data-cell]"));
  // From the first cell to the one at the foot of the board, with the page at its message.
  await page.tap('[data-cell="0"]');
  await page.waitForTimeout(400);
  await page.tap("#save-next");
  await page.waitForTimeout(400);
  await answer("Save & next on the last cell in doubt", tap("#save-next"), /^Highlighted readings checked\./);

  await top(page);
  await answer("A file that is no picture", () => choose(page, "#choose-photo", { ...png(photo), buffer: Buffer.from("text") }), /^The photo dimensions/);
  await top(page);
  await tapOn(page, "summary:text('Save, import & install')");
  await answer("An import that is refused", () => choose(page, "#import-json", json('{"version": 9}')), /^This file is not a whole puzzle or backup\./);
  await top(page);
  await answer("An import", () => choose(page, "#import-json", json(JSON.stringify({ version: 1, type: "latinsquare", rows: 3, cols: 3,
    cells: [1, null, null, 1, null, null, null, null, null] }))), /^Backup or puzzle imported\./);
  await answer("Solve", async () => { await tapOn(page, "#solve"); await tapOn(page, "#confirm-solve"); }, /^No solution to these clues\./);
  await top(page);
  await tapOn(page, "summary:text('Save, import & install')");
  await tapOn(page, "#layout-settings summary");
  await page.fill("#cols", "26");
  await answer("Apply layout, refused", tap("#apply-layout"), /1 to 25/);
  // Another size alone is enough: its usual boxes come with the rows.
  await page.selectOption("#puzzle-type", "sudoku");
  await page.fill("#rows", "6");
  await page.fill("#cols", "6");
  page.once("dialog", (dialog) => dialog.accept());
  await answer("Apply layout", tap("#apply-layout"), /^Puzzle loaded\./);
  const board = await page.evaluate(() => [document.getElementById("board-meta").textContent, document.getElementById("box-rows").value, document.getElementById("box-cols").value].join(", "));
  expect(`Apply layout: ${board}`, board === "Sudoku · 6 × 6 · 0 printed clues, 2, 3");
  await page.selectOption("#puzzle-type", "auto");
  await tapOn(page, "#layout-settings summary");

  // A small phone needs its room for the Cages tool: the message lets go there,
  // and the tool's own line says what saving does.
  if (screen.width < 400 && screen.height <= 600) {
    await page.selectOption("#puzzle-type", "killersudoku");
    await tapOn(page, "#example");
    await page.selectOption("#edit-tool", "cage");
    await tapOn(page, '[data-cell="1"]');
    await page.evaluate(() => document.getElementById("cage-editor").scrollIntoView());
    await settled(page);
    const says = await page.textContent("#cage-help"), lost = await unread(page, "cage-help");
    expect(`Cages: the tool says "${says}"`, /^Saving now leaves 3 cells without a cage/.test(says));
    expect(`Cages: the tool's line cannot be read, first ${lost[0]}`, !lost.length);
    const under = await page.evaluate(() => { const { top } = document.getElementById("cage-editor").getBoundingClientRect(); scrollBy(0, top - 10); return document.getElementById("status").getBoundingClientRect().bottom; });
    expect(`Cages: the message stays over the tool, down to ${Math.round(under)}`, under < 10);
    await page.selectOption("#edit-tool", "value");
    await page.selectOption("#puzzle-type", "auto");
    await top(page);
  }

  await tapOn(page, "#example");
  await settled(page);
  await page.selectOption("#edit-tool", "play");
  await tapOn(page, '[data-cell="78"]');
  await page.fill("#cell-value", "1");
  // The page does not move for every answer: on a phone the message stays at
  // the top, and in the wide layout the digit in its cell must do.
  if (screen.width <= 760) await answer("Save answer", tap("#save-cell"), /^1 of 51 cells filled\./);
  else await tapOn(page, "#save-cell");
  await answer("Check answers", tap("#check-play"), /^1 right · 0 wrong · 50 to go$/);
  // Still in Play, whose three buttons take two lines of the bar upright.
  await top(page);
  await stubCamera(page, "denied");
  await answer("A camera that is refused", tap("#camera"), /^Live camera could not open\./);
  await onHomeScreen(page);
  await answer("A camera that is refused on the Home Screen", tap("#camera"), /^Live camera could not open\./);
  const way = await page.textContent("#status-detail");
  expect(`A camera that is refused on the Home Screen: ${way}`, /^The iPhone refused the camera\. .*close the app completely and open it again\./.test(way));
  await page.evaluate(() => window.__camera.restore());
  await page.selectOption("#edit-tool", "value");

  // A picture that the camera saved another day stands below the board, not
  // between the message and the puzzle read now.
  await savedPicture(page, base);
  await choose(page, "#choose-photo", png(photo));
  await settled(page);
  await answer("Read puzzle, with a saved picture", tap("#read-photo"), /^Puzzle read\./);
  expect("Read puzzle, with a saved picture: no cell of the board can be seen", await inReach(page, "[data-cell]"));
  const over = await meetings(page);
  expect(`On the way down the page ${over[0]}`, !over.length);
  await tapOn(page, "#delete-capture");
  await page.waitForSelector("#saved-capture", { state: "hidden" });
  return { problems, asked };
}

/* Where the middle of the first corner's handle is in the window: that of the
   dark pixels in the photograph's upper left quarter. */
const handle = (page) => page.evaluate(() => {
  const canvas = document.getElementById("crop-canvas"), { left, top, width: shown } = canvas.getBoundingClientRect(),
    width = canvas.width / 2, height = canvas.height / 2, { data } = canvas.getContext("2d").getImageData(0, 0, width, height);
  let x = 0, y = 0, n = 0;
  for (let i = 0; i < data.length; i += 4)
    if (data[i] === 0x12 && data[i + 1] === 0x3b && data[i + 2] === 0x3b) { x += (i / 4) % width; y += Math.floor(i / 4 / width); n++; }
  const scale = shown / canvas.width;
  return { x: left + (x / n) * scale, y: top + (y / n) * scale };
});
const near = (actual, expected, what) => assert.ok(Math.hypot(actual.x - expected.x, actual.y - expected.y) < 3,
  `${what}: at ${Math.round(actual.x)}, ${Math.round(actual.y)}, not ${Math.round(expected.x)}, ${Math.round(expected.y)}`);

/* The photograph under a finger and a mouse, on a solved board. */
async function photograph(page, base, name) {
  await page.setViewportSize(SCREENS[1]);
  const { photo } = await open(page, base);
  const solved = async () => {
    if (await page.locator("#show-crop").isVisible()) await tapOn(page, "#show-crop");
    else await choose(page, "#choose-photo", png(photo));
    await settled(page);
    await tapOn(page, "#read-photo"); await settled(page);
    await tapOn(page, "#solve"); await tapOn(page, "#confirm-solve"); await settled(page);
    await tapOn(page, "#show-crop"); await settled(page);
    assert.equal(await page.locator("#photo-view").isEnabled(), true, "the solution is there over the photograph");
  };
  const lost = async (how) => {
    assert.equal(await page.locator("#photo-view").isEnabled(), false, `${how}: the solution stood on the corners from before`);
    assert.equal(await page.locator("#save-photo").evaluate((button) => button.hidden), true, how);
  };
  await solved();
  if (name === "chromium") {
    // WebKit has no way to scroll by touch under Playwright.
    const cdp = await page.context().newCDPSession(page);
    const finger = async (from, by) => {
      const send = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints }), before = await page.evaluate(() => scrollY);
      await send("touchStart", [from]);
      for (let i = 1; i <= 12; i++) await send("touchMove", [{ x: from.x + (by.x * i) / 12, y: from.y + (by.y * i) / 12 }]);
      await send("touchEnd", []);
      await settled(page);
      return (await page.evaluate(() => scrollY)) - before;
    };
    const first = await handle(page);
    assert.ok(await finger({ x: first.x + 40, y: first.y }, { x: 0, y: -80 }) > 40, "a finger beside a handle scrolls the page");
    assert.equal(await page.locator("#photo-view").isEnabled(), true, "and the solution stays");
    const corner = await handle(page), start = { x: corner.x + 15, y: corner.y + 10 };
    assert.equal(await finger(start, { x: 24, y: 36 }), 0, "the page stays under a finger on a handle");
    near(await handle(page), { x: corner.x + 24, y: corner.y + 36 }, "the corner moves by the finger's way");
    await lost("a finger");
    await solved();
  }
  // A mouse takes a corner from further away, and the corner comes to it.
  const corner = await handle(page);
  await page.mouse.move(corner.x + 35, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x + 20, corner.y + 30);
  await lost("a mouse");
  await page.mouse.up();
  near(await handle(page), { x: corner.x + 20, y: corner.y + 30 }, "the corner comes to the mouse");
}

/* What the keyboard reaches comes out from under the message, a button that
   goes with its bar hands its focus on, and one that stands in the bar moves
   nothing as it gets it. */
async function keyboard(page, base) {
  await page.setViewportSize(SCREENS[1]);
  const { photo } = await open(page, base);
  await tapOn(page, "#example");
  await settled(page);
  await page.evaluate(() => scrollBy(0, document.querySelector('[data-cell="0"]').getBoundingClientRect().top - 10));
  assert.equal(await inReach(page, '[data-cell="0"]'), false, "the first cell stands under the message");
  await page.focus('[data-cell="0"]');
  await settled(page);
  assert.equal(await inReach(page, '[data-cell="0"]'), true, "and comes out with the focus");
  await choose(page, "#choose-photo", png(photo));
  await settled(page);
  for (const [button, next] of [["hide-photo", "show-crop"], ["show-crop", "crop-canvas"], ["read-photo", "solve"]]) {
    await page.focus(`#${button}`);
    await page.keyboard.press("Enter");
    await settled(page);
    assert.equal(await page.evaluate(() => document.activeElement.id), next, `the focus after ${button}`);
  }
  const before = await page.evaluate(() => { document.activeElement.blur(); return scrollY; });
  await page.focus("#solve");
  await settled(page);
  assert.equal(await page.evaluate(() => scrollY), before, "the page stays under the bar's own buttons");
}

/* In the app on an iPhone's Home Screen a download puts a page of iOS's own in
   the place of the app. So there each of the seven buttons that save a file hands
   it to the share sheet, under the name that it has as a download elsewhere, and
   the solved photograph stays. It stays under a tap on the logo too. */
async function files(page, base) {
  await page.setViewportSize(SCREENS[1]);
  const { photo } = await open(page, base);
  await savedPicture(page, base);
  await choose(page, "#choose-photo", png(photo));
  await settled(page);
  await tapOn(page, "#read-photo"); await settled(page);
  await tapOn(page, "#solve"); await tapOn(page, "#confirm-solve"); await settled(page);
  // Two of the seven are in the camera's panel, which opens with a camera only.
  const REPORT = '[data-diagnostic="download"]', buttons = { "#download-capture": /^gridpuzzle-scan-[\dTZ-]+\.png$/, "#download-live-capture": /^gridpuzzle-scan-[\dTZ-]+\.png$/,
    "#save-photo": /^gridpuzzle-solution\.png$/, "#export-json": /^gridpuzzle-sudoku-backup\.json$/, "#export-definition": /^gridpuzzle-sudoku\.json$/,
    [`#scan-diagnostics ${REPORT}`]: /^gridpuzzle-diagnostic\.json$/, [`#live-diagnostics ${REPORT}`]: /^gridpuzzle-diagnostic\.json$/ };
  await page.evaluate(() => {
    for (const id of ["scan-diagnostics", "live-diagnostics"]) document.querySelector(`#${id} [data-diagnostic="prepare"]`).click();
  });
  const press = (selector) => page.evaluate((selector) => document.querySelector(selector).click(), selector), downloads = [];
  page.on("download", (download) => downloads.push(download.suggestedFilename()));
  for (const [button, name] of Object.entries(buttons)) {
    await Promise.all([page.waitForEvent("download"), press(button)]);
    assert.match(downloads.at(-1), name, button);
  }
  await onHomeScreen(page);
  for (const button of Object.keys(buttons)) {
    const before = await page.evaluate(() => shared.length);
    await press(button);
    await page.waitForFunction((before) => shared.length > before, before);
  }
  const shared = await page.evaluate(() => window.shared);
  assert.deepEqual(shared.map(({ name }) => name), downloads.slice(0, 7), "the same files");
  assert.deepEqual(shared.map(({ type }) => type), downloads.slice(0, 7).map((name) => (name.endsWith(".png") ? "image/png" : "application/json")));
  assert.ok(shared.every(({ size }) => size > 100), JSON.stringify(shared));
  assert.equal(downloads.length, 7, "and no download");
  await page.evaluate(() => scrollTo(0, 20));
  await tapOn(page, ".brand");
  await page.waitForFunction(() => scrollY === 0);
  assert.equal(await page.locator("#photo-view").isEnabled(), true, "the solution is still there over the photograph");
  await tapOn(page, "#delete-capture");
  await page.waitForSelector("#saved-capture", { state: "hidden" });
}

/* "Use … for the current board" goes with its tap, and the page to the board.
   A second tap on the same place must not meet Try an example there. */
async function secondTap(page, base) {
  await page.setViewportSize(SCREENS[1]);
  await open(page, base);
  await page.selectOption("#puzzle-type", "latinsquare");
  await page.locator("#use-type").scrollIntoViewIfNeeded();
  await settled(page);
  const { x, y, width, height } = await page.locator("#use-type").boundingBox();
  const board = await page.textContent("#board-meta");
  for (let tap = 0; tap < 2; tap++) {
    await page.touchscreen.tap(x + width / 2, y + height / 2);
    await settled(page);
  }
  assert.equal(await page.textContent("#board-meta"), board.replace("Sudoku", "Latin square"), "the board, and not the example");
}

/* The second tap of a double tap does not press what the first one has put
   under the finger: another bar, another button in it, the board. */
async function doubleTaps(page, base) {
  await page.setViewportSize(SCREENS[1]);
  const { photo } = await open(page, base);
  const twice = async (selector, at = 0.5) => {
    await page.waitForTimeout(400);
    const { x, y, width, height } = await page.locator(selector).boundingBox();
    for (let tap = 0; tap < 2; tap++) {
      await page.touchscreen.tap(x + at * width, y + height / 2);
      await page.waitForTimeout(100);
    }
  };
  const now = () => page.evaluate(() => ({ reads: phone.reads, says: document.getElementById("status-text").textContent,
    editor: !document.getElementById("photo-panel").hidden, stop: !document.getElementById("stop").hidden, window: document.getElementById("cell-dialog").open }));
  await choose(page, "#choose-photo", png(photo));
  await settled(page);
  await tapOn(page, "#read-photo");
  await settled(page);
  await twice("#show-crop");
  await settled(page);
  assert.deepEqual(await now(), { reads: 1, says: "Puzzle read.", editor: true, stop: false, window: false }, "Adjust scan does not read the photograph again");
  // The board's cells that lie under a button of the window which a tap on them
  // opens: the clue would be confirmed, or cleared, unseen.
  await page.tap("#hide-photo");
  await settled(page);
  await page.waitForTimeout(400);
  await page.tap('[data-cell="40"]');
  const buttons = await Promise.all(["save-next", "save-cell", "clear-cell"].map((id) => page.locator(`#${id}`).boundingBox()));
  await page.waitForTimeout(400);
  await page.tap("#close-cell");
  const under = await page.evaluate((buttons) => [...document.querySelectorAll("[data-cell]")].flatMap((cell) => {
    const { left, top, width, height } = cell.getBoundingClientRect(), x = left + width / 2, y = top + height / 2;
    return buttons.some((b) => x > b.x + 4 && x < b.x + b.width - 4 && y > b.y + 4 && y < b.y + b.height - 4) ? [Number(cell.dataset.cell)] : [];
  }), buttons.filter(Boolean));
  assert.ok(under.length > 0, "no cell lies under a button");
  const board = () => page.evaluate(() => document.getElementById("board").textContent), was = await board();
  for (const cell of [under[0], under.at(-1)]) {
    await twice(`[data-cell="${cell}"]`);
    assert.equal(await page.textContent("#cell-title"), `Row ${Math.floor(cell / 9) + 1} · Column ${cell % 9 + 1}`, "the window of the cell that was tapped");
    assert.equal((await now()).window, true, `cell ${cell}: its window stays open`);
    await page.waitForTimeout(400);
    await page.tap("#close-cell");
    assert.equal(await board(), was);
  }
  await page.waitForTimeout(400);
  await page.tap("#show-crop");
  await settled(page);
  await page.evaluate(() => { phone.hold = true; });
  await twice("#read-photo", 0.97);
  assert.deepEqual(await now(), { reads: 2, says: "Reading printed clues…", editor: true, stop: true, window: false }, "Read puzzle is not stopped");
  await twice("#stop");
  assert.deepEqual(await now(), { reads: 2, says: "Stopped.", editor: true, stop: false, window: false }, "nor does Stop start it again");
  await page.locator("#hide-photo").evaluate((button) => button.scrollIntoView({ block: "center" }));
  await twice("#hide-photo");
  await settled(page);
  assert.deepEqual(await now(), { reads: 2, says: "Stopped.", editor: false, stop: false, window: false }, "Hide photo opens no window");
}

/* With the Cages and Inequalities tools one cell is tapped right after the
   other, and every tap and every button changes the lines above the board. It
   stays where it is on the screen, also in a browser that does not keep the page
   still by itself: the second tap would meet another cell. */
async function neighbours(page, base) {
  const problems = [];
  await open(page, base);
  await page.evaluate(() => { document.body.style.overflowAnchor = "none"; });
  for (const screen of SCREENS) for (const [type, tool, editor, button] of [["killersudoku", "cage", "cage-editor", "save-cage"], ["futoshiki", "inequality", "inequality-editor", "save-inequality"]]) {
    await page.setViewportSize(screen);
    await page.selectOption("#puzzle-type", type);
    await tapOn(page, "#new-board");
    await page.selectOption("#edit-tool", tool);
    // The tool's fields at the head of the screen, or the board, below the message where that stays.
    for (const head of [editor, "board-scroll"]) {
      await page.evaluate((id) => {
        const message = document.getElementById("status");
        scrollBy(0, document.getElementById(id).getBoundingClientRect().top - 10 - (getComputedStyle(message).position === "sticky" ? message.offsetHeight + 12 : 0));
      }, head);
      await settled(page);
      const board = () => page.evaluate(() => document.getElementById("board").getBoundingClientRect().top), from = await board();
      const still = async (what) => {
        const moved = Math.round((await board()) - from);
        if (Math.abs(moved) > 1) problems.push(`${screen.width} x ${screen.height}, ${tool}, ${head} at the head: the board moved ${moved} px under ${what}`);
      };
      for (const cells of [[0, 1], [2, 3]]) {
        const places = await page.evaluate((cells) => cells.map((cell) => {
          const { left, top, width, height } = document.querySelector(`[data-cell="${cell}"] rect`).getBoundingClientRect();
          return { x: left + width / 2, y: top + height / 2 };
        }), cells);
        for (const { x, y } of places) {
          await page.touchscreen.tap(x, y);
          await page.waitForTimeout(100);
          await still("a tap");
        }
        const got = await page.evaluate(() => [...document.querySelectorAll("#board .selected")].map((cell) => Number(cell.dataset.cell)));
        if (String(got) !== String(cells)) problems.push(`${screen.width} x ${screen.height}, ${tool}, ${head} at the head: cells ${cells} were tapped, and ${got} are selected`);
        await page.evaluate((id) => { document.getElementById("cage-target").value = "10"; document.getElementById(id).click(); }, button);
        await still("its button");
      }
    }
    await page.selectOption("#edit-tool", "value");
  }
  assert.deepEqual(problems, [], "a board that moves under the finger");
}

/* The page glides to an answer, and jumps for who asked for less motion. */
async function motion(page, base) {
  await page.setViewportSize(SCREENS[1]);
  // Where the page is as the tap's own work is done.
  const tap = async (reducedMotion) => {
    await page.emulateMedia({ reducedMotion });
    await open(page, base);
    return page.evaluate(() => { document.getElementById("example").click(); return scrollY; });
  };
  const end = await tap("reduce");
  assert.ok(end > 100, `jumps: at ${end}`);
  assert.ok(await tap("no-preference") < end, "glides");
  await page.waitForFunction((end) => Math.abs(scrollY - end) < 2, end);
}

async function run() {
  const server = await serve({ pages: true });
  try {
    await engines("phone-screen.json", async (page, report, name) => {
      const problems = [];
      for (const screen of SCREENS) {
        const found = await answers(page, server.base, screen);
        report.asked = found.asked;
        problems.push(...found.problems);
      }
      assert.deepEqual(problems, [], `${name}: answers that nobody can read`);
      await photograph(page, server.base, name);
      await keyboard(page, server.base);
      await files(page, server.base);
      await secondTap(page, server.base);
      await doubleTaps(page, server.base);
      await neighbours(page, server.base);
      await motion(page, server.base);
      console.log(`${name}: phone screen regressions passed (${report.asked.length} answers on ${SCREENS.length} screens)`);
    }, { context: { ...PHONE, viewport: SCREENS[0], reducedMotion: "reduce", acceptDownloads: true }, doubleTaps: true });
  } finally {
    server.close();
  }
}
module.exports = { run, unread };
main(module, run);
