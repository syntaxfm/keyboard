// Checks that the UI exposes every physical control at the right matrix index. No keyboard needed.
// usage: node --test tools/test-layout.mjs   (W909_WEB=<dir> tests another copy of web/)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const web = process.env.W909_WEB || path.join(root, "web");
const read = (f) => readFileSync(path.join(web, f), "utf8");

const ctx = {};
vm.runInNewContext(read("w909-keys.js") + "\nthis.W909Keys = W909Keys;", ctx);
const html = read("index.html");
const app = read("app.js");
const board3d = read("w909-board3d.js");

// Every <button> with a data-key in index.html, attributes in any order, and whether it sits on the 3D-mounted #board.
const boardEnd = html.indexOf('class="extras"');
const htmlSlots = [...html.matchAll(/<button\b([^>]*)>/g)].map((m) => {
  const attrs = Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
  return { cls: (attrs.class || "").split(/\s+/), index: Number(attrs["data-key"]), name: attrs["data-name"], onBoard: m.index < boardEnd };
}).filter((s) => !Number.isNaN(s.index));

// LAYOUT in app.js is a plain object literal; evaluate it instead of scraping its text.
const layoutStart = app.indexOf("{", app.indexOf("const LAYOUT ="));
let depth = 0, layoutEnd = layoutStart;
for (; layoutEnd < app.length; layoutEnd++) {
  if (app[layoutEnd] === "{") depth++;
  if (app[layoutEnd] === "}" && --depth === 0) break;
}
const LAYOUT = vm.runInNewContext(`(${app.slice(layoutStart, layoutEnd + 1)})`);
const layoutIndexes = Object.values(LAYOUT).flat().map(([i]) => i);
const uiIndexes = [...htmlSlots.map((s) => s.index), ...layoutIndexes];

const factory = new Map(ctx.W909Keys.FACTORY.keys);
const factoryLabel = (i) => ctx.W909Keys.describe(factory.get(i)).label;
const slotNamed = (name) => htmlSlots.find((s) => s.name === name);

test("every factory-programmed matrix index has a slot in the UI", () => {
  // Array.from copies out of the vm realm, so deepEqual compares like with like.
  const missing = Array.from(ctx.W909Keys.FACTORY.keys, ([i]) => i).filter((i) => !uiIndexes.includes(i));
  assert.deepEqual(missing, []);
});

test("no matrix index has two slots", () => {
  const dupes = uiIndexes.filter((i, n) => uiIndexes.indexOf(i) !== n);
  assert.deepEqual(dupes, []);
});

test("the knob press is matrix index 34 (factory: profile cycle)", () => {
  assert.equal(slotNamed("Knob press")?.index, 34);
  assert.equal(factoryLabel(34), "Profile cycle");
});

test("the RGB switch on the underside is matrix index 2 (factory: LED mode cycle)", () => {
  assert.equal(slotNamed("RGB switch")?.index, 2);
  assert.equal(factoryLabel(2), "LED mode cycle");
});

test("the joystick press and directions are at their matrix indexes", () => {
  const got = Object.fromEntries(["Joystick press", "Joystick up", "Joystick down", "Joystick left", "Joystick right"]
    .map((n) => [n, slotNamed(n)?.index]));
  assert.deepEqual(got, { "Joystick press": 42, "Joystick up": 74, "Joystick down": 66, "Joystick left": 50, "Joystick right": 58 });
});

// The 3D board picks its knob and joystick out of #board with special(selector). Selecting by class (not by a
// hard-coded data-key) keeps it on whatever index the 2D button uses.
const specials = [...board3d.matchAll(/special\((['"])(.+?)\1\)/g)].map((m) => m[2]);

test("the 3D board finds the knob and joystick by class, not by index", () => {
  assert.deepEqual(specials, [".knob-cap", ".joy-cap"]);
});

test("each 3D selector matches exactly one button on #board: the knob (34) and the joystick press (42)", () => {
  const match = (sel) => htmlSlots.filter((s) => s.onBoard && s.cls.includes(sel.slice(1)));
  assert.deepEqual(specials.map((sel) => match(sel).map((s) => s.index)), [[34], [42]]);
});
