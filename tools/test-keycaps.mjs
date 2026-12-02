// Unit tests for web/w909-keycaps.js (no keyboard needed).
// usage: node --test tools/test-keycaps.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const ctx = vm.createContext({});
vm.runInContext(readFileSync(path.join(root, "web/w909-keycaps.js"), "utf8") + "\nthis.W909Keycaps = W909Keycaps;", ctx);
const C = ctx.W909Keycaps;
const plain = (o) => JSON.parse(JSON.stringify(o)); // vm objects have another realm's prototypes

const INDEXES = [40, 32, 1, 26];
const memStorage = (entries) => {
  const mem = new Map(entries);
  return { mem, getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
};

test("clean keeps valid legends and colors for known keys", () => {
  const got = C.clean({ 40: { legend: "A", color: "#7C3AED" }, 32: { color: "light" }, 1: { legend: "" } }, INDEXES);
  assert.deepEqual(plain(got), { 40: { legend: "A", color: "#7c3aed" }, 32: { color: "light" }, 1: { legend: "" } });
});

test("clean drops unknown keys, bad colors and junk", () => {
  const got = C.clean({ 99: { legend: "X" }, 32: { color: "purple" }, 1: { color: "#12345" }, 26: "nope", 40: { legend: 5 } }, INDEXES);
  assert.deepEqual(plain(got), {});
  assert.deepEqual(plain(C.clean(null, INDEXES)), {});
  assert.deepEqual(plain(C.clean("x", INDEXES)), {});
});

test("clean trims legends and caps them at MAX_LEGEND characters", () => {
  const got = C.clean({ 40: { legend: "  Hello world  " }, 32: { legend: "🎹🎹🎹🎹🎹🎹🎹🎹🎹🎹" } }, INDEXES);
  assert.equal(got[40].legend, "Hello wo");
  assert.equal([...got[32].legend].length, C.MAX_LEGEND);
});

test("resolve applies an override on top of the factory keycap", () => {
  assert.deepEqual(plain(C.resolve({ legend: "1", color: "orange" }, undefined)), { legend: "1", color: "orange" });
  assert.deepEqual(plain(C.resolve({ legend: "1", color: "orange" }, { legend: "Esc" })), { legend: "Esc", color: "orange" });
  assert.deepEqual(plain(C.resolve({ legend: "1", color: "orange" }, { color: "#000000" })), { legend: "1", color: "#000000" });
});

test("paint returns the real keycap colors for presets", () => {
  assert.deepEqual(plain(C.paint("orange")), { base: "#e07c12", ink: "#4f3c2c" });
  assert.deepEqual(plain(C.paint("dark")), { base: "#252629", ink: "#f3f3f3" });
  assert.deepEqual(plain(C.paint("light")), { base: "#8c8d90", ink: "#ffffff" });
});

test("paint picks readable ink for custom colors", () => {
  assert.equal(C.paint("#ffffff").ink, C.INK_DARK);
  assert.equal(C.paint("#ffe066").ink, C.INK_DARK);  // pale yellow
  assert.equal(C.paint("#000000").ink, C.INK_LIGHT);
  assert.equal(C.paint("#1e3a8a").ink, C.INK_LIGHT); // navy
  assert.equal(C.paint("#7c3aed").base, "#7c3aed");
});

test("paint falls back to dark for anything unknown", () => {
  assert.deepEqual(plain(C.paint("nope")), plain(C.paint("dark")));
});

test("load and save round-trip through storage and survive broken storage", () => {
  const storage = memStorage();
  C.save(storage, { 40: { legend: "A" } });
  assert.deepEqual(plain(C.load(storage, INDEXES)), { 40: { legend: "A" } });

  storage.mem.set(C.STORAGE_KEY, "{not json");
  assert.deepEqual(plain(C.load(storage, INDEXES)), {});

  const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  assert.deepEqual(plain(C.load(throwing, INDEXES)), {});
  assert.doesNotThrow(() => C.save(throwing, { 40: { legend: "A" } }));
});

test("the spare caps from the box have their real colors", () => {
  assert.deepEqual(plain(C.paint("syntax")), { base: "#1e1c1b", ink: "#fabf46" }); // yellow print on black
  assert.deepEqual(plain(C.paint("shipit")), { base: "#ecebe8", ink: "#e0452b" }); // red print on white
  assert.deepEqual(plain(C.paint("white")), { base: "#ecebe8", ink: C.INK_DARK });
  assert.equal(C.paint("red").ink, "#ffffff");
  assert.equal(C.paint("yellow").ink, C.INK_DARK);
  assert.ok(C.SWATCHES.includes("white"));
  const pick = (n) => plain(C.SPARE_CAPS.find((x) => x.name === n));
  assert.deepEqual(pick("Ship it!"), { name: "Ship it!", legend: "SHIP IT!", color: "shipit" });
  assert.deepEqual(pick("A"), { name: "A", legend: "A", color: "yellow" });
  assert.deepEqual(pick("E"), { name: "E", legend: "E", color: "yellow" });
  assert.deepEqual(pick("S"), { name: "S", legend: "S", color: "white" });
});

test("every spare cap survives clean() unchanged and fits the legend limit", () => {
  assert.equal(C.SPARE_CAPS.length, 10);
  for (const s of C.SPARE_CAPS) {
    assert.ok([...s.legend].length <= C.MAX_LEGEND, `${s.name} legend fits`);
    assert.ok(s.name, "has a name");
    const cap = { legend: s.legend, color: s.color };
    assert.deepEqual(plain(C.clean({ 40: cap }, INDEXES)[40]), cap, s.name);
  }
});

test("spare caps list the specials first, then letters A to Z", () => {
  const names = plain(C.SPARE_CAPS).map((s) => s.name);
  assert.deepEqual(names.slice(0, 3), ["Syntax.", "Ship it!", "Escape"]);
  const letters = names.slice(3);
  assert.deepEqual(letters, [...letters].sort());
  assert.ok(letters.every((n) => /^[A-Z]$/.test(n)));
});

test("clean ignores prototype names, extra fields and malformed hex", () => {
  assert.deepEqual(plain(C.clean({ 40: { color: "toString" }, 32: { color: "constructor" } }, INDEXES)), {});
  assert.deepEqual(plain(C.clean({ 40: { legend: "A", color: "bad", extra: 1 } }, INDEXES)), { 40: { legend: "A" } });
  assert.deepEqual(plain(C.clean({ 40: {} }, INDEXES)), {});
  for (const color of ["#fff", "#ffffff00", "ffffff", "#gggggg"]) assert.deepEqual(plain(C.clean({ 40: { color } }, INDEXES)), {}, color);
  assert.deepEqual(plain(C.paint("constructor")), plain(C.paint("dark")));
});

test("paint handles uppercase hex and empty values, and never hands out a shared preset object", () => {
  assert.equal(C.paint("#7C3AED").base, "#7c3aed");
  for (const v of [null, undefined, ""]) assert.deepEqual(plain(C.paint(v)), plain(C.paint("dark")));
  C.paint("orange").base = "#000000";
  assert.equal(C.paint("orange").base, "#e07c12");
});

test("load copes with null or empty storage and strips bad stored entries", () => {
  assert.deepEqual(plain(C.load(null, INDEXES)), {});
  const storage = memStorage([[C.STORAGE_KEY, JSON.stringify({ 40: { legend: "A" }, 99: { legend: "X" }, 32: { color: "nope" } })]]);
  assert.deepEqual(plain(C.load(storage, INDEXES)), { 40: { legend: "A" } });
  assert.deepEqual(plain(C.load({ getItem: () => null }, INDEXES)), {});
});

test("every swatch is a preset and every preset is valid #rrggbb", () => {
  for (const s of C.SWATCHES) assert.ok(Object.hasOwn(C.PRESETS, s), s);
  for (const [name, { base, ink }] of Object.entries(C.PRESETS)) {
    assert.match(base, /^#[0-9a-f]{6}$/, `${name} base`);
    assert.match(ink, /^#[0-9a-f]{6}$/, `${name} ink`);
  }
  for (const s of C.SHIPPED) assert.ok(C.SWATCHES.includes(s), s);
});

test("fitLegend trims and caps by characters, not UTF-16 units", () => {
  assert.equal(C.fitLegend("  Esc "), "Esc");
  assert.equal(C.fitLegend("🎹🎹🎹🎹🎹🎹🎹🎹🎹"), "🎹🎹🎹🎹🎹🎹🎹🎹");
  assert.equal(C.fitLegend(""), "");
});

test("override keeps only what differs from the factory cap, after normalising", () => {
  const factory = { legend: "1", color: "orange" };
  assert.equal(C.override(factory, { legend: " 1 " }), undefined); // padded factory legend is no change
  assert.equal(C.override(factory, { legend: "1", color: "orange" }), undefined);
  assert.deepEqual(plain(C.override(factory, { legend: " Esc ", color: "orange" })), { legend: "Esc" });
  assert.deepEqual(plain(C.override(factory, { color: "#7C3AED" })), { color: "#7c3aed" });
  assert.deepEqual(plain(C.override(factory, { legend: "" })), { legend: "" }); // a blank cap is a real choice
  assert.equal(C.override({ legend: "", color: "dark" }, { legend: "   " }), undefined);
});

test("swatchFor says which swatch is selected for a color", () => {
  assert.equal(C.swatchFor("orange"), "orange");
  assert.equal(C.swatchFor("white"), "white");
  assert.equal(C.swatchFor("#7c3aed"), "any");
  assert.equal(C.swatchFor("syntax"), null); // spare-cap-only colors light up no swatch
  assert.equal(C.swatchFor("shipit"), null);
});

test("tone says whether a cap is dark (light legend) or light", () => {
  for (const c of ["dark", "black", "syntax", "red", "#000000", "#1e3a8a"]) assert.equal(C.tone(c), "dark", c);
  for (const c of ["orange", "white", "shipit", "yellow", "green", "#ffffff"]) assert.equal(C.tone(c), "light", c);
});
