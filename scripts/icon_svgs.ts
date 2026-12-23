/** SVG glyphs: white strokes, transparent background, no baked tile or accent. */

export const PS_ACCENT = "#31A8FF";
export const LR_ACCENT = "#7FC8FF";
export const TILE_BG = "#14161a";
export const TILE_FG = "#ffffff";
export const TILE_SIZE = 112;

/** Keys that keep a one-word OpenDeck title — glyph is shifted up. */
export const TITLED_ICON_FILES = new Set([
  "ps-curves",
  "ps-levels",
  "ps-hue",
  "ps-merge-down",
  "ps-merge-vis",
  "ps-blend",
  "ps-action",
]);

export type IconSpec = {
  file: string;
  app: "photoshop" | "lightroom" | "plugin";
  glyph: string;
};

const S =
  `fill="none" stroke="${TILE_FG}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"`;
const F = `fill="${TILE_FG}" stroke="none"`;

function tile(shift: boolean, inner: string): string {
  const ty = shift ? -12 : 0;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${TILE_SIZE} ${TILE_SIZE}" width="${TILE_SIZE}" height="${TILE_SIZE}">
  <g transform="translate(0 ${ty})">
    ${inner}
  </g>
</svg>
`;
}

function star(cx: number, cy: number, r: number, filled: boolean): string {
  const pts: string[] = [];
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + i * (2 * Math.PI / 5);
    pts.push(
      `${(cx + Math.cos(a) * r).toFixed(1)},${
        (cy + Math.sin(a) * r).toFixed(1)
      }`,
    );
    const b = a + Math.PI / 5;
    pts.push(
      `${(cx + Math.cos(b) * r * 0.4).toFixed(1)},${
        (cy + Math.sin(b) * r * 0.4).toFixed(1)
      }`,
    );
  }
  const attr = filled ? F : S;
  return `<polygon ${attr} points="${pts.join(" ")}"/>`;
}

function ratingGlyph(n: number): string {
  if (n <= 0) return star(56, 52, 28, false);
  if (n === 1) return star(56, 52, 28, true);
  const w = 16;
  const gap = 3;
  const total = n * w + (n - 1) * gap;
  const x0 = 56 - total / 2 + w / 2;
  const cy = 52;
  let s = "";
  for (let i = 0; i < n; i++) {
    s += star(x0 + i * (w + gap), cy, 8, true);
  }
  return s;
}

function knob(pips: number): string {
  let s =
    `<circle ${S} cx="56" cy="52" r="22"/><circle ${F} cx="56" cy="52" r="4"/>`;
  s += `<line ${S} x1="56" y1="52" x2="56" y2="34"/>`;
  for (let i = 0; i < pips; i++) {
    const a = -Math.PI / 2 + (i / Math.max(pips, 1)) * Math.PI * 1.2;
    const x = 56 + Math.cos(a) * 30;
    const y = 52 + Math.sin(a) * 30;
    s += `<circle ${F} cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3"/>`;
  }
  return s;
}

const PS: Record<string, string> = {
  "ps-undo":
    `<path ${S} d="M78 44c0-10-10-18-22-18s-22 8-22 18"/><polyline ${S} points="28,40 34,48 42,36"/>`,
  "ps-redo":
    `<path ${S} d="M34 44c0-10 10-18 22-18s22 8 22 18"/><polyline ${S} points="84,40 78,48 70,36"/>`,
  "ps-brush":
    `<path ${S} d="M36 78l8-8 28-28 8 8-28 28-8 8z"/><path ${S} d="M72 42l8-14 6 6-14 8"/><path ${F} d="M34 80l6 6 8-8-6-6z"/>`,
  "ps-eraser":
    `<path ${S} d="M30 64l20-20 32 18-20 20z"/><line ${S} x1="50" y1="44" x2="62" y2="64"/><line ${S} x1="28" y1="84" x2="84" y2="84"/>`,
  "ps-clone":
    `<rect ${S} x="38" y="50" width="36" height="28" rx="4"/><rect ${S} x="46" y="36" width="20" height="16" rx="3"/><line ${S} x1="56" y1="28" x2="56" y2="36"/>`,
  "ps-heal":
    `<path ${S} d="M34 48h44v16H34z"/><rect ${S} x="48" y="36" width="16" height="40" rx="2"/><line ${S} x1="40" y1="48" x2="40" y2="64"/><line ${S} x1="72" y1="48" x2="72" y2="64"/>`,
  "ps-lasso":
    `<path ${S} d="M40 40c8-12 32-12 36 4 4 16-8 28-22 28-12 0-20-10-18-20 2-8 12-10 16-4"/><path ${S} d="M52 64c4 8 2 18-6 22"/>`,
  "ps-move":
    `<line ${S} x1="56" y1="28" x2="56" y2="76"/><line ${S} x1="32" y1="52" x2="80" y2="52"/><polyline ${S} points="48,36 56,28 64,36"/><polyline ${S} points="48,68 56,76 64,68"/><polyline ${S} points="40,44 32,52 40,60"/><polyline ${S} points="72,44 80,52 72,60"/>`,
  "ps-crop":
    `<polyline ${S} points="36,28 36,76 84,76"/><polyline ${S} points="76,84 76,36 28,36"/><line ${S} x1="36" y1="28" x2="36" y2="22"/><line ${S} x1="76" y1="84" x2="76" y2="90"/>`,
  "ps-layer-new":
    `<rect ${S} x="30" y="40" width="40" height="28" rx="3"/><rect ${S} x="42" y="32" width="40" height="28" rx="3"/><line ${S} x1="62" y1="40" x2="62" y2="52"/><line ${S} x1="56" y1="46" x2="68" y2="46"/>`,
  "ps-layer-dup":
    `<rect ${S} x="28" y="42" width="40" height="28" rx="3"/><rect ${S} x="44" y="30" width="40" height="28" rx="3"/>`,
  "ps-merge-down":
    `<rect ${S} x="32" y="28" width="48" height="18" rx="3"/><rect ${S} x="32" y="62" width="48" height="18" rx="3"/><polyline ${S} points="48,50 56,58 64,50"/><line ${S} x1="56" y1="46" x2="56" y2="58"/>`,
  "ps-merge-vis":
    `<rect ${S} x="30" y="26" width="52" height="16" rx="2"/><rect ${S} x="30" y="46" width="52" height="16" rx="2"/><polyline ${S} points="46,70 56,80 66,70"/>`,
  "ps-mask":
    `<circle ${S} cx="56" cy="52" r="24"/><path ${F} d="M56 28a24 24 0 0 0 0 48z"/>`,
  "ps-mask-inv":
    `<circle ${S} cx="56" cy="52" r="24"/><path ${F} d="M56 28a24 24 0 0 1 0 48z"/>`,
  "ps-curves":
    `<rect ${S} x="28" y="28" width="56" height="52" rx="2"/><path ${S} d="M32 72c10-2 12-32 24-32s12 28 24 28"/>`,
  "ps-levels":
    `<line ${S} x1="30" y1="78" x2="82" y2="78"/><rect ${S} x="34" y="50" width="10" height="28"/><rect ${S} x="51" y="32" width="10" height="46"/><rect ${S} x="68" y="44" width="10" height="34"/>`,
  "ps-hue":
    `<circle ${S} cx="56" cy="52" r="24"/><path ${S} d="M56 28a24 24 0 0 1 0 48"/><circle ${S} cx="56" cy="52" r="8"/>`,
  "ps-blend":
    `<circle ${S} cx="44" cy="52" r="20"/><circle ${S} cx="68" cy="52" r="20"/>`,
  "ps-flip-h":
    `<polyline ${S} points="50,36 28,52 50,68"/><line ${S} x1="28" y1="52" x2="50" y2="52"/><polyline ${S} points="62,36 84,52 62,68"/><line ${S} x1="62" y1="52" x2="84" y2="52"/>`,
  "ps-flip-v":
    `<polyline ${S} points="36,46 56,26 76,46"/><line ${S} x1="56" y1="26" x2="56" y2="46"/><polyline ${S} points="36,58 56,78 76,58"/><line ${S} x1="56" y1="58" x2="56" y2="78"/>`,
  "ps-rotate":
    `<path ${S} d="M76 52a20 20 0 1 1-8-16"/><polyline ${S} points="78,28 76,44 60,36"/>`,
  "ps-action": `<polygon ${F} points="42,30 42,74 82,52"/>`,
  "ps-size":
    `<circle ${S} cx="56" cy="52" r="10"/><circle ${S} cx="56" cy="52" r="22"/><circle ${S} cx="56" cy="52" r="32"/>`,
  "ps-hard":
    `<circle ${F} cx="56" cy="52" r="24"/><circle ${S} cx="56" cy="52" r="32"/>`,
  "ps-opacity":
    `<rect ${F} x="32" y="32" width="12" height="12"/><rect ${F} x="56" y="32" width="12" height="12"/><rect ${F} x="44" y="44" width="12" height="12"/><rect ${F} x="68" y="44" width="12" height="12"/><rect ${F} x="32" y="56" width="12" height="12"/><rect ${F} x="56" y="56" width="12" height="12"/><circle ${S} cx="56" cy="52" r="28"/>`,
  "ps-flow":
    `<path ${S} d="M56 26c14 22 22 32 22 42a22 22 0 0 1-44 0c0-10 8-20 22-42z"/>`,
  "ps-zoom":
    `<circle ${S} cx="48" cy="46" r="18"/><line ${S} x1="62" y1="60" x2="80" y2="78"/><line ${S} x1="42" y1="46" x2="54" y2="46"/><line ${S} x1="48" y1="40" x2="48" y2="52"/>`,
  "ps-history":
    `<circle ${S} cx="56" cy="52" r="26"/><polyline ${S} points="56,38 56,52 70,52"/><polyline ${S} points="36,34 32,44 42,42"/>`,
};

const LR: Record<string, string> = {
  "lr-r0": ratingGlyph(0),
  "lr-r1": ratingGlyph(1),
  "lr-r2": ratingGlyph(2),
  "lr-r3": ratingGlyph(3),
  "lr-r4": ratingGlyph(4),
  "lr-r5": ratingGlyph(5),
  "lr-pick":
    `<path ${S} d="M40 78V32l32 10-32 10"/><line ${S} x1="40" y1="32" x2="40" y2="78"/>`,
  "lr-reject":
    `<path ${S} d="M40 78V32l32 10-32 10"/><line ${S} x1="36" y1="70" x2="76" y2="34"/>`,
  "lr-unflag":
    `<path ${S} d="M40 78V32l32 10-32 10" stroke-dasharray="7 6"/><line ${S} x1="40" y1="32" x2="40" y2="78"/>`,
  "lr-next": `<polyline ${S} points="40,32 72,52 40,72"/>`,
  "lr-prev": `<polyline ${S} points="72,32 40,52 72,72"/>`,
  "lr-copy":
    `<rect ${S} x="34" y="36" width="32" height="40" rx="3"/><rect ${S} x="46" y="28" width="32" height="40" rx="3"/>`,
  "lr-paste":
    `<rect ${S} x="34" y="38" width="44" height="42" rx="4"/><rect ${S} x="46" y="28" width="20" height="16" rx="3"/><line ${S} x1="44" y1="54" x2="68" y2="54"/><line ${S} x1="44" y1="64" x2="62" y2="64"/>`,
  "lr-ba":
    `<rect ${S} x="28" y="30" width="56" height="48" rx="3"/><line ${S} x1="56" y1="30" x2="56" y2="78"/><path ${F} d="M28 30h28v48H28z" opacity="0.35"/>`,
  "lr-auto":
    `<line ${S} x1="36" y1="72" x2="62" y2="32"/><circle ${S} cx="68" cy="28" r="6"/><line ${S} x1="72" y1="22" x2="78" y2="16"/><line ${S} x1="74" y1="30" x2="82" y2="30"/><line ${S} x1="72" y1="36" x2="78" y2="42"/>`,
  "lr-reset":
    `<path ${S} d="M76 48a20 20 0 1 1-6-14"/><polyline ${S} points="80,28 74,44 58,36"/><line ${S} x1="36" y1="78" x2="76" y2="78"/>`,
  "lr-crop":
    `<polyline ${S} points="36,28 36,76 84,76"/><polyline ${S} points="76,84 76,36 28,36"/>`,
  "lr-preset":
    `<line ${S} x1="40" y1="32" x2="40" y2="76"/><line ${S} x1="56" y1="32" x2="56" y2="76"/><line ${S} x1="72" y1="32" x2="72" y2="76"/><circle ${F} cx="40" cy="48" r="5"/><circle ${F} cx="56" cy="64" r="5"/><circle ${F} cx="72" cy="40" r="5"/>`,
  "lr-lib":
    `<rect ${S} x="30" y="30" width="22" height="22" rx="2"/><rect ${S} x="60" y="30" width="22" height="22" rx="2"/><rect ${S} x="30" y="60" width="22" height="22" rx="2"/><rect ${S} x="60" y="60" width="22" height="22" rx="2"/>`,
  "lr-dev":
    `<line ${S} x1="36" y1="36" x2="76" y2="36"/><line ${S} x1="36" y1="52" x2="76" y2="52"/><line ${S} x1="36" y1="68" x2="76" y2="68"/><circle ${F} cx="64" cy="36" r="5"/><circle ${F} cx="48" cy="52" r="5"/><circle ${F} cx="58" cy="68" r="5"/>`,
  "lr-page":
    `<rect ${S} x="34" y="28" width="36" height="48" rx="3"/><rect ${S} x="42" y="36" width="36" height="48" rx="3"/><line ${S} x1="50" y1="48" x2="70" y2="48"/><line ${S} x1="50" y1="58" x2="66" y2="58"/>`,
  "lr-k1": knob(1),
  "lr-k2": knob(2),
  "lr-k3": knob(3),
  "lr-k4": knob(4),
  "lr-exposure":
    `<circle ${S} cx="56" cy="52" r="16"/><line ${S} x1="56" y1="24" x2="56" y2="32"/><line ${S} x1="56" y1="72" x2="56" y2="80"/><line ${S} x1="28" y1="52" x2="36" y2="52"/><line ${S} x1="76" y1="52" x2="84" y2="52"/><line ${S} x1="36" y1="32" x2="42" y2="38"/><line ${S} x1="70" y1="66" x2="76" y2="72"/><line ${S} x1="36" y1="72" x2="42" y2="66"/><line ${S} x1="70" y1="38" x2="76" y2="32"/>`,
  "lr-contrast":
    `<circle ${S} cx="56" cy="52" r="26"/><path ${F} d="M56 26a26 26 0 0 1 0 52z"/>`,
  "lr-highlights":
    `<path ${S} d="M28 72h56L70 44 56 58 42 36z"/><circle ${F} cx="72" cy="32" r="6"/>`,
  "lr-shadows":
    `<path ${S} d="M28 32h56L70 60 56 46 42 68z"/><circle ${F} cx="40" cy="72" r="6"/>`,
  "lr-whites":
    `<rect ${S} x="30" y="30" width="52" height="48" rx="4"/><rect ${F} x="38" y="38" width="36" height="32" rx="2" opacity="0.85"/>`,
  "lr-blacks":
    `<rect ${S} x="30" y="30" width="52" height="48" rx="4"/><rect ${F} x="38" y="38" width="36" height="32" rx="2"/>`,
  "lr-temp":
    `<path ${S} d="M52 28c-6 0-10 5-10 12v20a14 14 0 1 0 20 0V40c0-7-4-12-10-12z"/><circle ${F} cx="52" cy="68" r="6"/><line ${S} x1="72" y1="36" x2="84" y2="28"/><line ${S} x1="74" y1="44" x2="86" y2="44"/><line ${S} x1="72" y1="52" x2="84" y2="60"/>`,
  "lr-tint":
    `<circle ${S} cx="40" cy="52" r="16"/><circle ${S} cx="72" cy="52" r="16"/><circle ${F} cx="40" cy="52" r="6"/><circle ${S} cx="72" cy="52" r="6"/>`,
  "lr-vibrance":
    `<path ${S} d="M28 64c8-24 20-36 28-36s20 12 28 36"/><path ${S} d="M36 64c6-16 14-24 20-24s14 8 20 24"/>`,
  "lr-saturation":
    `<circle ${S} cx="56" cy="52" r="26"/><circle ${F} cx="56" cy="52" r="12"/>`,
  "lr-texture":
    `<circle ${F} cx="36" cy="36" r="3"/><circle ${F} cx="56" cy="32" r="3"/><circle ${F} cx="76" cy="38" r="3"/><circle ${F} cx="44" cy="52" r="3"/><circle ${F} cx="64" cy="48" r="3"/><circle ${F} cx="34" cy="64" r="3"/><circle ${F} cx="52" cy="68" r="3"/><circle ${F} cx="72" cy="62" r="3"/><circle ${F} cx="84" cy="52" r="3"/>`,
  "lr-clarity":
    `<polygon ${S} points="56,24 84,52 56,80 28,52"/><polygon ${F} points="56,40 68,52 56,64 44,52"/>`,
  "lr-dehaze":
    `<path ${S} d="M28 40h40c8 0 14 6 14 12s-6 12-14 12H40"/><path ${S} d="M36 72h32"/><path ${S} d="M44 80h24"/>`,
};

const PLUGIN_GLYPH =
  `<rect ${S} x="24" y="34" width="12" height="12" rx="2"/><rect ${S} x="40" y="34" width="12" height="12" rx="2"/><rect ${S} x="56" y="34" width="12" height="12" rx="2"/><rect ${S} x="72" y="34" width="12" height="12" rx="2"/><rect ${S} x="24" y="54" width="12" height="12" rx="2"/><rect ${S} x="40" y="54" width="12" height="12" rx="2"/><rect ${S} x="56" y="54" width="12" height="12" rx="2"/><rect ${S} x="72" y="54" width="12" height="12" rx="2"/>`;

export const ICON_SPECS: IconSpec[] = [
  { file: "plugin", app: "plugin", glyph: PLUGIN_GLYPH },
  ...Object.entries(PS).map(([file, glyph]) => ({
    file,
    app: "photoshop" as const,
    glyph,
  })),
  ...Object.entries(LR).map(([file, glyph]) => ({
    file,
    app: "lightroom" as const,
    glyph,
  })),
];

export function svgFor(spec: IconSpec): string {
  return tile(TITLED_ICON_FILES.has(spec.file), spec.glyph);
}

export function contactSheetSvg(
  specs: IconSpec[],
  opts: {
    cell: number;
    captions: boolean;
    titles: Record<string, string>;
  },
): string {
  const cols = 8;
  const pad = 12;
  const captionH = opts.captions ? 22 : 0;
  const cellW = opts.cell + pad;
  const cellH = opts.cell + pad + captionH;
  const rows = Math.ceil(specs.length / cols);
  const width = pad + cols * cellW;
  const height = pad + rows * cellH + 36;
  const parts: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect width="${width}" height="${height}" fill="#0b0c0e"/>`,
    `<text x="${pad}" y="24" fill="#9aa3ad" font-family="sans-serif" font-size="14">LumenDeck icons (${opts.cell}px)</text>`,
  ];
  specs.forEach((spec, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const x = pad + c * cellW;
    const y = 36 + r * cellH;
    const inner = svgFor(spec)
      .replace(/<\?xml[^>]*>/, "")
      .replace(/<\/?svg[^>]*>/g, "")
      .trim();
    parts.push(
      `<svg x="${x}" y="${y}" width="${opts.cell}" height="${opts.cell}" viewBox="0 0 ${TILE_SIZE} ${TILE_SIZE}">${inner}</svg>`,
    );
    const title = opts.titles[spec.file];
    if (title) {
      const tx = x + opts.cell / 2;
      const ty = y + opts.cell - 10;
      parts.push(
        `<text x="${tx}" y="${ty}" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="${
          Math.max(10, Math.round(opts.cell * 0.12))
        }" stroke="#000" stroke-width="3" paint-order="stroke">${title}</text>`,
      );
    }
    if (opts.captions) {
      parts.push(
        `<text x="${x + opts.cell / 2}" y="${
          y + opts.cell + 16
        }" text-anchor="middle" fill="#8a9099" font-family="sans-serif" font-size="11">${spec.file}</text>`,
      );
    }
  });
  parts.push(`</svg>`);
  return parts.join("\n");
}

function checkerboardPattern(id: string, size = 8): string {
  return `<pattern id="${id}" width="${size * 2}" height="${
    size * 2
  }" patternUnits="userSpaceOnUse">
    <rect width="${size * 2}" height="${size * 2}" fill="#e6e6e6"/>
    <rect width="${size}" height="${size}" fill="#ffffff"/>
    <rect x="${size}" y="${size}" width="${size}" height="${size}" fill="#ffffff"/>
  </pattern>`;
}

/** Two-panel sheet: glyphs on #14161a (key default) and on a checkerboard (alpha). */
export function transparencyProofSheetSvg(specs: IconSpec[]): string {
  const cols = 8;
  const cell = TILE_SIZE;
  const pad = 12;
  const captionH = 18;
  const cellW = cell + pad;
  const cellH = cell + pad + captionH;
  const rows = Math.ceil(specs.length / cols);
  const gridW = pad + cols * cellW;
  const gridH = pad + rows * cellH;
  const headerH = 36;
  const sectionGap = 28;
  const width = gridW;
  const height = headerH + 28 + gridH + sectionGap + 28 + gridH + pad;
  const parts: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<defs>${checkerboardPattern("chk")}</defs>`,
    `<rect width="${width}" height="${height}" fill="#2a2d33"/>`,
    `<text x="${pad}" y="24" fill="#e8eaed" font-family="sans-serif" font-size="16">LumenDeck glyphs — transparent PNG</text>`,
  ];

  function section(
    y0: number,
    label: string,
    fill: string,
    pattern?: string,
  ): void {
    parts.push(
      `<text x="${pad}" y="${
        y0 + 18
      }" fill="#b0b4ba" font-family="sans-serif" font-size="13">${label}</text>`,
    );
    const gy = y0 + 28;
    parts.push(
      `<rect x="0" y="${gy}" width="${width}" height="${gridH}" fill="${
        pattern ? `url(#${pattern})` : fill
      }"/>`,
    );
    specs.forEach((spec, i) => {
      const c = i % cols;
      const r = Math.floor(i / cols);
      const x = pad + c * cellW;
      const y = gy + pad + r * cellH;
      const inner = svgFor(spec)
        .replace(/<\?xml[^>]*>/, "")
        .replace(/<\/?svg[^>]*>/g, "")
        .trim();
      parts.push(
        `<svg x="${x}" y="${y}" width="${cell}" height="${cell}" viewBox="0 0 ${TILE_SIZE} ${TILE_SIZE}">${inner}</svg>`,
        `<text x="${x + cell / 2}" y="${
          y + cell + 14
        }" text-anchor="middle" fill="${
          pattern ? "#333" : "#8a9099"
        }" font-family="sans-serif" font-size="10">${spec.file}</text>`,
      );
    });
  }

  section(
    headerH,
    `On ${TILE_BG} (OpenDeck key background_colour default)`,
    TILE_BG,
  );
  section(
    headerH + 28 + gridH + sectionGap,
    "On checkerboard (proves alpha; no baked tile)",
    "#ffffff",
    "chk",
  );
  parts.push(`</svg>`);
  return parts.join("\n");
}
