// Keycap legends and colors for swapped caps. Display only: the keyboard can't store them, so they live in
// localStorage and backup files. Only changed caps are stored, as { [matrix index]: { legend?, color? } };
// a color is a preset name or "#rrggbb".
const W909Keycaps = (() => {
  const STORAGE_KEY = "w909-keycaps";
  const MAX_LEGEND = 8;
  const INK_DARK = "#2b2b2b", INK_LIGHT = "#f3f3f3";
  // Real keycap colors (base) and legend ink, also used by the 3D board. "syntax" is the black cap with the yellow
  // logo print, "shipit" the white cap with red print.
  const PRESETS = {
    orange: { base: "#e07c12", ink: "#4f3c2c" },
    dark: { base: "#252629", ink: "#f3f3f3" },
    light: { base: "#8c8d90", ink: "#ffffff" },
    black: { base: "#1e1c1b", ink: "#ffffff" },
    white: { base: "#ecebe8", ink: INK_DARK },
    yellow: { base: "#f0b548", ink: INK_DARK },
    red: { base: "#d7362b", ink: "#ffffff" },
    green: { base: "#7cc35b", ink: INK_DARK },
    syntax: { base: "#1e1c1b", ink: "#fabf46" },
    shipit: { base: "#ecebe8", ink: "#e0452b" },
  };
  // The colors the pad ships with; style.css has gradients for these.
  const SHIPPED = ["orange", "dark", "light"];
  // Swatches in the editor. "syntax" and "shipit" only come with their own spare caps.
  const SWATCHES = ["orange", "dark", "light", "black", "white", "yellow", "red", "green"];
  // Spare caps from the box: the specials, then letters A to Z.
  const SPARE_CAPS = [
    { name: "Syntax.", legend: "Syntax.", color: "syntax" },
    { name: "Ship it!", legend: "SHIP IT!", color: "shipit" },
    { name: "Escape", legend: "⎋", color: "green" },
    { name: "A", legend: "A", color: "yellow" },
    { name: "E", legend: "E", color: "yellow" },
    { name: "H", legend: "H", color: "yellow" },
    { name: "M", legend: "M", color: "yellow" },
    { name: "N", legend: "N", color: "black" },
    { name: "R", legend: "R", color: "red" },
    { name: "S", legend: "S", color: "white" },
  ];
  const HEX = /^#[0-9a-f]{6}$/i;

  const isColor = (c) => typeof c === "string" && (Object.hasOwn(PRESETS, c) || HEX.test(c));

  // WCAG relative luminance of "#rrggbb".
  function luminance(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.substr(i, 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

  // { base, ink } for a preset name or "#rrggbb"; ink is whichever legend color reads better.
  function paint(color) {
    if (Object.hasOwn(PRESETS, color)) return { ...PRESETS[color] };
    if (!HEX.test(color || "")) return { ...PRESETS.dark };
    const base = color.toLowerCase(), l = luminance(base);
    const ink = contrast(l, luminance(INK_DARK)) >= contrast(l, luminance(INK_LIGHT)) ? INK_DARK : INK_LIGHT;
    return { base, ink };
  }

  // Keeps only well-formed entries for the given matrix indexes (data from storage or a backup file is untrusted).
  function clean(raw, indexes) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    for (const i of indexes) {
      const e = raw[i];
      if (!e || typeof e !== "object") continue;
      const cap = {};
      if (typeof e.legend === "string") cap.legend = fitLegend(e.legend);
      if (isColor(e.color)) cap.color = HEX.test(e.color) ? e.color.toLowerCase() : e.color;
      if (Object.keys(cap).length) out[i] = cap;
    }
    return out;
  }

  // Trimmed and cut to MAX_LEGEND characters (code points, so an emoji counts once).
  const fitLegend = (s) => [...s.trim()].slice(0, MAX_LEGEND).join("");

  // The factory { legend, color } with any override on top.
  const resolve = (factory, override) => ({ ...factory, ...(override || {}) });

  // The override to store for a cap, without fields that match the factory cap once cleaned; undefined if none.
  function override(factory, cap) {
    const out = clean({ 0: cap }, [0])[0] || {};
    for (const k of ["legend", "color"]) if (out[k] === factory[k]) delete out[k];
    return Object.keys(out).length ? out : undefined;
  }

  // Which editor swatch is selected for a color: its name, "any" for a custom hex, or null for spare-cap-only colors.
  const swatchFor = (color) => (SWATCHES.includes(color) ? color : HEX.test(color || "") ? "any" : null);

  // "dark" when the legend is lighter than the cap, else "light".
  function tone(color) {
    const { base, ink } = paint(color);
    return luminance(ink) > luminance(base) ? "dark" : "light";
  }

  function load(storage, indexes) {
    try { return clean(JSON.parse(storage?.getItem(STORAGE_KEY) || "{}"), indexes); } catch { return {}; }
  }

  function save(storage, caps) {
    try { storage.setItem(STORAGE_KEY, JSON.stringify(caps)); } catch {}
  }

  return {
    STORAGE_KEY, MAX_LEGEND, INK_DARK, INK_LIGHT, PRESETS, SHIPPED, SWATCHES, SPARE_CAPS,
    paint, clean, fitLegend, resolve, override, swatchFor, tone, load, save,
  };
})();
