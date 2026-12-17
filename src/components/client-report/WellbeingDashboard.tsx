"use client";

import { toJpeg } from "html-to-image";
import { jsPDF } from "jspdf";
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui";

const EXPORT_COLOR_STYLE_PROPS = [
  "color",
  "background-color",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "outline-color",
  "text-decoration-color",
  "fill",
  "stroke",
] as const;

function cssColorNeedsSanitize(value: string) {
  return /oklch|oklab|lab\(|lch\(|color-mix\(/i.test(value);
}

let colorConvertCanvas: HTMLCanvasElement | null = null;
let colorConvertCtx: CanvasRenderingContext2D | null = null;
const colorConvertCache = new Map<string, string>();

/** Convert modern CSS colors to rgba() via one shared canvas (html-to-image cannot parse lab/oklch). */
function cssColorToRgba(color: string): string {
  const value = String(color || "").trim();
  if (!value || value === "transparent") return value || "rgba(0, 0, 0, 0)";
  if (!cssColorNeedsSanitize(value)) return value;
  const cached = colorConvertCache.get(value);
  if (cached) return cached;
  try {
    if (!colorConvertCanvas || !colorConvertCtx) {
      colorConvertCanvas = document.createElement("canvas");
      colorConvertCanvas.width = 1;
      colorConvertCanvas.height = 1;
      colorConvertCtx = colorConvertCanvas.getContext("2d", { willReadFrequently: true });
    }
    const ctx = colorConvertCtx;
    if (!ctx) return "rgba(0, 0, 0, 0)";
    ctx.fillStyle = "#000000";
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    const next = `rgba(${r}, ${g}, ${b}, ${a / 255})`;
    colorConvertCache.set(value, next);
    return next;
  } catch {
    return "rgba(0, 0, 0, 0)";
  }
}

/**
 * html-to-image copies getComputedStyle onto the clone. Tailwind v4 lab()/oklch() values
 * then crash SVG foreignObject parsing. Force rgba() inline on the live tree first.
 */
function sanitizeLiveTreeColorsForExport(root: HTMLElement, remember: (el: HTMLElement) => void) {
  const nodes = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];
  for (const el of nodes) {
    const cs = window.getComputedStyle(el);
    let touched = false;
    for (const prop of EXPORT_COLOR_STYLE_PROPS) {
      const raw = cs.getPropertyValue(prop);
      if (!cssColorNeedsSanitize(raw)) continue;
      if (!touched) {
        remember(el);
        touched = true;
      }
      el.style.setProperty(prop, cssColorToRgba(raw));
    }
    const shadow = cs.boxShadow;
    if (shadow && shadow !== "none" && cssColorNeedsSanitize(shadow)) {
      if (!touched) {
        remember(el);
        touched = true;
      }
      el.style.boxShadow = "none";
    }
  }
}

function isEmptyHighlightsHtml(html: string) {
  return !html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type HighlightsColumnCount = 1 | 2 | 3;

const HIGHLIGHTS_COLUMNS_ATTR = "data-highlights-columns";

function unwrapHighlightsColumns(html: string): {
  html: string;
  columns: HighlightsColumnCount;
} {
  if (typeof window === "undefined" || !html.trim()) {
    return { html, columns: 1 };
  }
  const template = document.createElement("template");
  template.innerHTML = html.trim();
  const root = template.content.firstElementChild;
  if (
    root instanceof HTMLElement &&
    template.content.childElementCount === 1 &&
    root.hasAttribute(HIGHLIGHTS_COLUMNS_ATTR)
  ) {
    const raw = Number(root.getAttribute(HIGHLIGHTS_COLUMNS_ATTR));
    const columns: HighlightsColumnCount = raw === 2 || raw === 3 ? raw : 1;
    return { html: root.innerHTML, columns };
  }
  return { html, columns: 1 };
}

function wrapHighlightsColumns(html: string, columns: HighlightsColumnCount): string {
  const { html: inner } = unwrapHighlightsColumns(html);
  if (columns === 1) return inner;
  return `<div ${HIGHLIGHTS_COLUMNS_ATTR}="${columns}" style="column-count:${columns};column-gap:1.25rem;column-fill:balance;">${inner}</div>`;
}

function runHighlightsFormat(command: string, value?: string) {
  document.execCommand(command, false, value);
}

function rangeIsInEditor(editor: HTMLElement, range: Range) {
  return editor === range.commonAncestorContainer || editor.contains(range.commonAncestorContainer);
}

function restoreHighlightsRange(editor: HTMLElement | null, savedRange?: Range | null) {
  if (!editor) return null;
  editor.focus();
  const selection = window.getSelection();
  if (!selection) return null;
  if (savedRange) {
    try {
      selection.removeAllRanges();
      selection.addRange(savedRange);
    } catch {
      /* range can go stale after DOM edits */
    }
  }
  if (selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  return rangeIsInEditor(editor, range) ? range : null;
}

function placeCaretInNode(node: Node, offset = node.childNodes.length) {
  const selection = window.getSelection();
  const next = document.createRange();
  next.setStart(node, offset);
  next.collapse(true);
  selection?.removeAllRanges();
  selection?.addRange(next);
}

/** Caret only: new typing after the cursor uses these styles. Existing text is unchanged. */
function insertTypingStyleSpan(range: Range, styles: Record<string, string>) {
  const span = document.createElement("span");
  for (const [prop, value] of Object.entries(styles)) {
    span.style.setProperty(prop, value);
  }
  span.appendChild(document.createTextNode("\u200B"));
  range.insertNode(span);
  placeCaretInNode(span.firstChild as Text, 1);
}

function applyStyleToRange(range: Range, styles: Record<string, string>) {
  const span = document.createElement("span");
  for (const [prop, value] of Object.entries(styles)) {
    span.style.setProperty(prop, value);
  }
  try {
    range.surroundContents(span);
  } catch {
    const fragment = range.extractContents();
    span.appendChild(fragment);
    range.insertNode(span);
  }
  const selection = window.getSelection();
  selection?.removeAllRanges();
  const next = document.createRange();
  next.selectNodeContents(span);
  selection?.addRange(next);
}

function applyHighlightsInlineStyle(
  editor: HTMLElement | null,
  styles: Record<string, string>,
  savedRange?: Range | null,
) {
  const range = restoreHighlightsRange(editor, savedRange);
  if (!editor || !range) return;
  if (range.collapsed) {
    insertTypingStyleSpan(range, styles);
    return;
  }
  applyStyleToRange(range, styles);
}

function rewriteMarkerFontSizes(root: ParentNode, fontSize: string) {
  root.querySelectorAll("font, span").forEach((el) => {
    if (!(el instanceof HTMLElement)) return;
    const attrSize = el.getAttribute("size");
    const cssSize = el.style.fontSize;
    if (
      attrSize === "7" ||
      cssSize === "xxx-large" ||
      cssSize === "-webkit-xxx-large" ||
      cssSize === "x-large"
    ) {
      el.removeAttribute("size");
      el.style.setProperty("font-size", fontSize);
    }
  });
}

/**
 * Selected text: resize only that range.
 * Caret: size applies to characters typed after the cursor.
 */
function applyHighlightsFontSize(
  editor: HTMLElement | null,
  fontSize: string,
  savedRange?: Range | null,
) {
  if (!editor || !fontSize) return;
  const range = restoreHighlightsRange(editor, savedRange);
  if (!range) return;
  if (range.collapsed) {
    insertTypingStyleSpan(range, { "font-size": fontSize });
    return;
  }
  document.execCommand("styleWithCSS", false, "true");
  document.execCommand("fontSize", false, "7");
  rewriteMarkerFontSizes(editor, fontSize);
}

const HIGHLIGHTS_FORMAT_ACTIONS: Array<{
  label: string;
  title: string;
  run: () => void;
}> = [
  { label: "B", title: "Bold", run: () => runHighlightsFormat("bold") },
  { label: "I", title: "Italic", run: () => runHighlightsFormat("italic") },
  { label: "U", title: "Underline", run: () => runHighlightsFormat("underline") },
  {
    label: "H",
    title: "Heading",
    run: () => runHighlightsFormat("formatBlock", "h3"),
  },
  {
    label: "P",
    title: "Normal paragraph",
    run: () => runHighlightsFormat("formatBlock", "p"),
  },
  {
    label: "• List",
    title: "Bullet list",
    run: () => runHighlightsFormat("insertUnorderedList"),
  },
  {
    label: "1. List",
    title: "Numbered list",
    run: () => runHighlightsFormat("insertOrderedList"),
  },
  {
    label: "⟸",
    title: "Align left",
    run: () => runHighlightsFormat("justifyLeft"),
  },
  {
    label: "≡",
    title: "Align center",
    run: () => runHighlightsFormat("justifyCenter"),
  },
  {
    label: "⟹",
    title: "Align right",
    run: () => runHighlightsFormat("justifyRight"),
  },
];

const HIGHLIGHTS_FONT_SIZES = [
  { label: "12", value: "12px" },
  { label: "14", value: "14px" },
  { label: "16", value: "16px" },
  { label: "18", value: "18px" },
  { label: "20", value: "20px" },
  { label: "24", value: "24px" },
];

const HIGHLIGHTS_LINE_HEIGHTS = [
  { label: "1", value: "1" },
  { label: "1.2", value: "1.2" },
  { label: "1.5", value: "1.5" },
  { label: "1.8", value: "1.8" },
  { label: "2", value: "2" },
];

type HighlightsToolbarState = {
  fontSize: string;
  lineHeight: string;
  color: string;
  highlight: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  heading: boolean;
};

const DEFAULT_HIGHLIGHTS_TOOLBAR: HighlightsToolbarState = {
  fontSize: "14px",
  lineHeight: "1.5",
  color: "#334155",
  highlight: "#ffffff",
  bold: false,
  italic: false,
  underline: false,
  heading: false,
};

function nearestToolbarOption(value: number, options: Array<{ value: string }>) {
  let best = options[0]?.value || "";
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const opt of options) {
    const diff = Math.abs(Number.parseFloat(opt.value) - value);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = opt.value;
    }
  }
  return best;
}

function cssColorToHex(color: string) {
  const value = String(color || "").trim();
  if (!value || value === "transparent" || value === "rgba(0, 0, 0, 0)") return "#ffffff";
  if (value.startsWith("#")) {
    if (value.length === 4) {
      return `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`.toLowerCase();
    }
    return value.slice(0, 7).toLowerCase();
  }
  const match = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (!match) return "#334155";
  return `#${[match[1], match[2], match[3]]
    .map((part) => Number(part).toString(16).padStart(2, "0"))
    .join("")}`;
}

function elementAtHighlightsRange(range: Range | null, editor: HTMLElement) {
  if (!range) return editor;
  let node: Node | null = range.startContainer;
  if (node.nodeType === Node.TEXT_NODE) node = node.parentNode;
  if (node instanceof HTMLElement && (editor === node || editor.contains(node))) return node;
  return editor;
}

function readHighlightsToolbar(editor: HTMLElement, range: Range | null): HighlightsToolbarState {
  const el = elementAtHighlightsRange(range, editor);
  const computed = window.getComputedStyle(el);
  const fontPx = Number.parseFloat(computed.fontSize) || 14;
  const lineHeight = computed.lineHeight;
  const lineRatio =
    lineHeight === "normal" || !Number.parseFloat(lineHeight)
      ? 1.5
      : Number.parseFloat(lineHeight) / fontPx;
  let highlight = "#ffffff";
  let walk: HTMLElement | null = el;
  while (walk && walk !== editor) {
    const inlineBg = walk.style.backgroundColor;
    if (inlineBg) {
      highlight = cssColorToHex(inlineBg);
      break;
    }
    walk = walk.parentElement;
  }
  const block = String(document.queryCommandValue("formatBlock") || "").toLowerCase();
  return {
    fontSize: nearestToolbarOption(fontPx, HIGHLIGHTS_FONT_SIZES),
    lineHeight: nearestToolbarOption(lineRatio, HIGHLIGHTS_LINE_HEIGHTS),
    color: cssColorToHex(computed.color),
    highlight,
    bold: document.queryCommandState("bold"),
    italic: document.queryCommandState("italic"),
    underline: document.queryCommandState("underline"),
    heading: block === "h3" || block === "h2" || block === "h1",
  };
}

const HIGHLIGHTS_COLUMN_OPTIONS: Array<{
  cols: HighlightsColumnCount;
  label: string;
  title: string;
}> = [
  { cols: 1, label: "1", title: "1 column width" },
  { cols: 2, label: "2", title: "2 column width" },
  { cols: 3, label: "3", title: "3 column width" },
];

const HIGHLIGHTS_CONTENT_CLASS =
  "text-[14px] leading-relaxed text-slate-700 [&_h3]:mb-1.5 [&_h3]:break-inside-avoid [&_h3]:font-semibold [&_h3]:text-slate-800 [&_li]:break-inside-avoid [&_ol]:my-1.5 [&_ol]:break-inside-avoid [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:mb-1.5 [&_p]:break-inside-avoid [&_ul]:my-1.5 [&_ul]:break-inside-avoid [&_ul]:list-disc [&_ul]:pl-5";

const HIGHLIGHTS_TOOLBAR_SELECT_CLASS =
  "h-7 rounded border border-slate-200 bg-white px-1.5 text-[11px] font-medium text-slate-700 outline-none hover:bg-sky-50";

const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export type DashboardWellbeingRow = {
  month: number;
  year: number;
  wellbeingIndex: number | null;
  /** Brew + gratitude + MM counts — used to weight WI across orgs/months. */
  totalCount?: number | null;
  /** Daily Brew session/check-in count for Top Features. */
  brewCount?: number | null;
  /** Mindful Minute answer count for Top Features. */
  mmCount?: number | null;
  /** Stress Buster starts (Σ Brew.stressBustersStartCount) for Top Features. */
  stressBustersStartCount?: number | null;
  helpful: number | null;
  notHelpful: number | null;
  effectiveness: number | null;
  starRating: number | null;
  starRatingCount: number | null;
};

export type DashboardCategoryRow = {
  month: number;
  year: number;
  categories: Record<
    string,
    {
      avgScore: number | null;
      pctAtOrAboveThreshold: number | null;
      usersWithData: number;
      usersAtOrAboveThreshold?: number;
    }
  >;
};

export type DashboardFeatureRow = {
  month: number;
  year: number;
  page: string;
  label: string;
  usersWithFeature: number;
  totalViews: number | null;
};

export type DashboardSummaryRow = {
  summaryRow: {
    registeredUsers: number | null;
    activeUsers: number | null;
    repeatUsers: number | null;
    [key: string]: number | string | null | undefined;
  } | null;
};

export type DashboardChatMonthlyRow = {
  year: number;
  month: number;
  type: string;
  sessionCount: number;
  uniqueUsers?: number;
};

export type DashboardMauMonthRow = {
  year: number;
  month: number;
  activeUsers: number;
};

/** Period-weighted WI bar for Type 3 department/location charts. */
export type DashboardWiBar = {
  label: string;
  wellbeingIndex: number;
  totalCount?: number;
  /** totalCount ≤ 10 — muted bar at end labeled insufficient data. */
  insufficientData?: boolean;
};

type Props = {
  year: number;
  months: number[];
  platformName: string;
  /** Tenant label for export filename (org name, All, or N_Tenants). */
  tenantName?: string;
  wellbeingRows: DashboardWellbeingRow[];
  categoryRows: DashboardCategoryRow[];
  featureRows: DashboardFeatureRow[];
  /** Lifetime / year-to-date org MAU (unfiltered). */
  orgSummaryRows: DashboardSummaryRow[];
  /** Selected months + dept/location filters MAU. */
  orgPeriodSummaryRows?: DashboardSummaryRow[];
  chatMonthlyRows?: DashboardChatMonthlyRow[];
  mauMonthlyRows?: DashboardMauMonthRow[];
  /** Type 3: department-wise period WI bars. */
  departmentWiBars?: DashboardWiBar[];
  /** Type 3: location-wise period WI bars. */
  locationWiBars?: DashboardWiBar[];
  /** Selected department filter values (empty = all). */
  selectedDepartments?: string[];
  /** Selected office location filter values (empty = all). */
  selectedLocations?: string[];
};

/** Filename-safe token: letters/digits only, underscores between words. */
function sanitizeExportToken(value: string, fallback: string): string {
  const cleaned = String(value || "")
    .replace(/\(Inactive\)/gi, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || fallback;
}

/**
 * Export name: Joye_WI_{Platform}_{Tenant}_{YYYY}_{Mon}_{DD}_{HH}_{mm}
 * Example: Joye_WI_Visit_Wipro_2026_Oct_26_12_15
 */
function buildWellbeingDashboardExportName(
  platformName: string,
  tenantName: string,
  at = new Date(),
): string {
  const platform = sanitizeExportToken(platformName, "Platform");
  const tenant = sanitizeExportToken(tenantName, "Tenant");
  const yyyy = String(at.getFullYear());
  const mon = MONTH_SHORT[at.getMonth()] || "Mon";
  const dd = String(at.getDate()).padStart(2, "0");
  const hh = String(at.getHours()).padStart(2, "0");
  const mm = String(at.getMinutes()).padStart(2, "0");
  return `Joye_WI_${platform}_${tenant}_${yyyy}_${mon}_${dd}_${hh}_${mm}.pdf`;
}

function formatMonthsTenure(year: number, months: number[]): string {
  const sorted = [...months].map(Number).sort((a, b) => a - b);
  if (!sorted.length) return String(year);
  const labels = sorted.map((m) => MONTH_SHORT[m - 1] || String(m));
  if (sorted.length === 1) return `${labels[0]} ${year}`;
  return `${labels.join(", ")} ${year}`;
}

function avg(values: number[]): number | null {
  if (!values.length) return null;
  return Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(1));
}

/**
 * Count-weighted average: Σ(score × users) ÷ Σ(users).
 * Example: ((9.73×932) + (6.01×1832)) ÷ (932+1832) ≈ 7.26
 * (Not a plain mean of scores, and not Σ(score×users) without dividing.)
 */
function weightedAverageScore(
  parts: Array<{ score: number | null | undefined; users: number | null | undefined }>,
  digits = 1,
): number | null {
  let weightedSum = 0;
  let usersSum = 0;
  for (const part of parts) {
    const score = part.score == null ? NaN : Number(part.score);
    const users = Number(part.users) || 0;
    if (!Number.isFinite(score) || users <= 0) continue;
    weightedSum += score * users;
    usersSum += users;
  }
  if (usersSum <= 0) return null;
  return Number((weightedSum / usersSum).toFixed(digits));
}

/** Inclusive lookback window ending at selected year/month (handles year wrap). */
function monthsEndingAt(
  year: number,
  month: number,
  count: number,
): Array<{ year: number; month: number; label: string; key: string }> {
  const out: Array<{ year: number; month: number; label: string; key: string }> = [];
  let y = year;
  let m = month;
  for (let i = 0; i < count; i++) {
    out.unshift({
      year: y,
      month: m,
      label: MONTH_SHORT[m - 1] || `M${m}`,
      key: `${y}-${m}`,
    });
    m -= 1;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

/** Make Today Great + Better Week roll up as a single Top Features row. */
const MTG_FEATURE_PAGES = new Set([
  "make-today-great",
  "today-great",
  "better-week",
  "better_week",
  "bw",
]);

function normalizeFeaturePage(page: string): { page: string; label: string } {
  const key = String(page || "")
    .trim()
    .toLowerCase();
  if (MTG_FEATURE_PAGES.has(key)) {
    return { page: "mtg", label: "Make Today Great" };
  }
  if (key === "insight" || key === "insights") {
    return { page: "insight", label: "Trends" };
  }
  return { page: key || page, label: "" };
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

/**
 * RISKS avg score (lower is better) — opposite of Drivers:
 * ≤3.9 green, 4–5 light green (same as WI 6–7), >5 & <7 orange, ≥7 red.
 */
function riskAvgBarColor(score: number | null): string {
  if (score == null) return "#cbd5e1";
  if (score <= 3.9) return "#16a34a";
  if (score <= 5) return "#84cc16";
  if (score < 7) return "#eab308";
  return "#dc2626";
}

/**
 * RISKS color from % of users with score ≥7.
 * <33.3 Caution (orange) · 33.3–66.6 Urgent (light red) · >66.6 Crisis (red).
 */
function riskPctBarColor(pctAtOrAbove7: number | null): string {
  if (pctAtOrAbove7 == null) return "#cbd5e1";
  if (pctAtOrAbove7 < 33.3) return "#eab308";
  if (pctAtOrAbove7 < 66.6) return "#f87171";
  return "#dc2626";
}

/**
 * DRIVERS avg score (higher is better):
 * ≤3.9 red, ≥4 & <6 orange, 6–7 light green (same as WI), ≥7 green.
 */
function driverAvgBarColor(score: number | null): string {
  if (score == null) return "#cbd5e1";
  if (score <= 3.9) return "#dc2626";
  if (score < 6) return "#eab308";
  if (score < 7) return "#84cc16";
  return "#16a34a";
}

/**
 * DRIVERS color from % of users with score ≥7.
 * <33.3 Concern (orange) · 33.3–66.6 Positive (light green) · >66.6 Excellent (dark green).
 */
function driverPctBarColor(pctAtOrAbove7: number | null): string {
  if (pctAtOrAbove7 == null) return "#cbd5e1";
  if (pctAtOrAbove7 < 33.3) return "#eab308";
  if (pctAtOrAbove7 < 66.6) return "#84cc16";
  return "#16a34a";
}

type ChartInfoTip = {
  record: string;
  fields: string;
  tenure: string;
  formula: string;
  /** Optional separate formula for the pinned All summary bar. */
  allFormula?: string;
  note?: string;
};

function chartInfoAriaLabel(info: ChartInfoTip): string {
  return [
    `Record: ${info.record}`,
    `Fields: ${info.fields}`,
    `Tenure: ${info.tenure}`,
    `Formula: ${info.formula}`,
    info.allFormula ? `All formula: ${info.allFormula}` : null,
    info.note ? `Note: ${info.note}` : null,
  ]
    .filter(Boolean)
    .join(". ");
}

/** Hover/focus “i” tip describing where a chart’s numbers come from. */
function ChartInfoIcon({ info }: { info: ChartInfoTip }) {
  const [tip, setTip] = useState<{ top: number; left: number } | null>(null);

  const placeTip = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const width = 320;
    const padding = 8;
    const centerX = rect.left + rect.width / 2;
    const left = Math.min(
      Math.max(centerX, padding + width / 2),
      window.innerWidth - padding - width / 2,
    );
    setTip({ top: rect.bottom + 6, left });
  };

  const rows: Array<{ label: string; value: string }> = [
    { label: "Record", value: info.record },
    { label: "Fields", value: info.fields },
    { label: "Tenure", value: info.tenure },
    { label: "Formula", value: info.formula },
  ];
  if (info.allFormula) rows.push({ label: "All formula", value: info.allFormula });
  if (info.note) rows.push({ label: "Note", value: info.note });

  return (
    <span className="relative ml-1 inline-flex align-middle">
      <button
        type="button"
        className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-slate-400 text-[9px] font-bold leading-none text-slate-500 opacity-70 hover:opacity-100 focus:opacity-100 focus:outline-none"
        aria-label={chartInfoAriaLabel(info)}
        onMouseEnter={(e) => placeTip(e.currentTarget)}
        onMouseLeave={() => setTip(null)}
        onFocus={(e) => placeTip(e.currentTarget)}
        onBlur={() => setTip(null)}
      >
        i
      </button>
      {tip ? (
        <span
          role="tooltip"
          className="pointer-events-none fixed z-[100] w-80 -translate-x-1/2 whitespace-normal break-words rounded-md bg-gray-900 px-3 py-2 text-left text-[11px] font-normal normal-case leading-snug tracking-normal text-white shadow-lg"
          style={{ top: tip.top, left: tip.left }}
        >
          <span className="flex flex-col gap-1.5">
            {rows.map((row) => (
              <span key={row.label} className="block">
                <span className="font-semibold text-sky-200">{row.label}: </span>
                <span className="text-white/95">{row.value}</span>
              </span>
            ))}
          </span>
        </span>
      ) : null}
    </span>
  );
}

function Panel({
  label,
  subtitle,
  info,
  children,
  className = "",
  panelRef,
  headerAction,
  exportAttr,
  hideHeaderOnExport = false,
  titleClassName,
  headerClassName,
  contentClassName,
}: {
  label?: string;
  /** Optional period/tenure line under the title (same selected months). */
  subtitle?: string;
  /** Structured note on record, fields, tenure, and formula (shown via “i”). */
  info?: ChartInfoTip;
  children: ReactNode;
  className?: string;
  panelRef?: RefObject<HTMLDivElement | null>;
  headerAction?: ReactNode;
  /** Sets data-export-{exportAttr} for PDF-only layout targeting. */
  exportAttr?: string;
  /** Hide the panel header (title / i) in PDF capture. */
  hideHeaderOnExport?: boolean;
  /** Optional override for the panel title text size. */
  titleClassName?: string;
  /** Optional override for the header padding/spacing. */
  headerClassName?: string;
  /** Optional override for the body padding/spacing. */
  contentClassName?: string;
}) {
  const showHeader = Boolean(label || subtitle || headerAction);
  return (
    <div
      ref={panelRef}
      {...(exportAttr ? ({ [`data-export-${exportAttr}`]: "true" } as Record<string, string>) : {})}
      className={`flex min-h-0 flex-col overflow-hidden rounded-md border border-sky-300/80 bg-white shadow-sm ${className}`}
    >
      {showHeader ? (
        <div
          className={`relative flex shrink-0 flex-col items-center justify-center px-3 pb-2 pt-2.5 ${headerClassName ?? ""}`}
          {...(hideHeaderOnExport ? { "data-export-hide-header": "true" } : {})}
        >
          {label ? (
            <p
              className={`text-center font-semibold tracking-[0.08em] text-slate-800 ${
                titleClassName ?? "text-[12px]"
              }`}
            >
              <span className="inline-flex items-center justify-center">
                {label}
                {info ? (
                  <span data-export-ignore="true">
                    <ChartInfoIcon info={info} />
                  </span>
                ) : null}
              </span>
            </p>
          ) : null}
          {subtitle ? (
            <p className="mt-0.5 text-center text-[10px] font-medium text-slate-500">{subtitle}</p>
          ) : null}
          {headerAction ? (
            <div className="absolute right-3 top-2.5 shrink-0">{headerAction}</div>
          ) : null}
        </div>
      ) : null}
      <div
        className={`flex min-h-0 min-w-0 flex-1 flex-col px-3 pb-3 ${showHeader ? "pt-0" : "pt-3"} ${contentClassName ?? ""}`}
      >
        {children}
      </div>
    </div>
  );
}

/** Polar helper: score 0–10 maps left→right across a semicircle. */
function gaugePoint(cx: number, cy: number, radius: number, score: number) {
  const t = clamp(score, 0, 10) / 10;
  const angle = Math.PI * (1 - t);
  return {
    x: cx + radius * Math.cos(angle),
    y: cy - radius * Math.sin(angle),
  };
}

function gaugeArc(cx: number, cy: number, radius: number, from: number, to: number) {
  const start = gaugePoint(cx, cy, radius, from);
  const end = gaugePoint(cx, cy, radius, to);
  const large = to - from > 5 ? 1 : 0;
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${large} 1 ${end.x} ${end.y}`;
}

/** Full-scale zones: red → amber → light green (6–7) → full green (>7). */
const GAUGE_ZONES: Array<{ from: number; to: number; color: string }> = [
  { from: 0, to: 2, color: "#dc2626" },
  { from: 2, to: 4, color: "#ea580c" },
  { from: 4, to: 6, color: "#eab308" },
  { from: 6, to: 7, color: "#84cc16" },
  { from: 7, to: 10, color: "#16a34a" },
];

/** Same zone colors as the Wellbeing Index ODU meter (0–10). */
function wiGaugeBarColor(score: number | null): string {
  if (score == null) return "#cbd5e1";
  const s = clamp(score, 0, 10);
  if (s < 2) return "#dc2626";
  if (s < 4) return "#ea580c";
  if (s < 6) return "#eab308";
  if (s < 7) return "#84cc16";
  return "#16a34a";
}

/** Type 3: 2 columns on screen; 4 columns for single-page PDF export. */
function wiBarColumnCount(barCount: number, forExport = false): number {
  if (barCount <= 0) return 1;
  return forExport ? 4 : 2;
}

function SemiGauge({ value, caption }: { value: number | null; caption: string }) {
  const r = 40;
  const stroke = 9;
  const cx = 64;
  const cy = 54;
  // Stop short of the arc's inner edge (arc is centered on r with stroke width).
  const tip = value == null ? null : gaugePoint(cx, cy, r - stroke / 2 - 3, value);
  const labelR = r + stroke / 2 + 9;
  const scaleLabels = [0, 2, 4, 6, 7, 10];

  return (
    <div className="flex w-[8.5rem] shrink-0 flex-col items-center">
      <svg viewBox="0 0 128 72" className="h-[5rem] w-[8.5rem]">
        {GAUGE_ZONES.map((zone) => (
          <path
            key={`${zone.from}-${zone.to}`}
            d={gaugeArc(cx, cy, r, zone.from, zone.to)}
            fill="none"
            stroke={zone.color}
            strokeWidth={stroke}
            strokeLinecap="butt"
          />
        ))}

        {scaleLabels.map((n) => {
          const p = gaugePoint(cx, cy, labelR, n);
          return (
            <text
              key={n}
              x={p.x}
              y={p.y}
              textAnchor="middle"
              dominantBaseline="middle"
              fill="#64748b"
              style={{ fontSize: 8.5, fontWeight: 600 }}
            >
              {n}
            </text>
          );
        })}

        {tip ? (
          <g>
            <line
              x1={cx}
              y1={cy}
              x2={tip.x}
              y2={tip.y}
              stroke="#1e293b"
              strokeWidth="2.25"
              strokeLinecap="round"
            />
            <circle cx={cx} cy={cy} r="3.75" fill="#1e293b" />
            <circle cx={cx} cy={cy} r="1.6" fill="#fff" />
          </g>
        ) : null}
      </svg>
      <p className="-mt-0.5 text-center text-xl font-bold tracking-tight text-slate-900">
        {value == null ? "—" : value.toFixed(1)}
      </p>
      <p className="text-center text-[11px] font-semibold tracking-wide text-slate-600">
        {caption}
      </p>
    </div>
  );
}

function formatTrendValue(value: number, valueDomain: "auto" | "wellbeing" = "auto"): string {
  if (valueDomain === "wellbeing") return Number(value).toFixed(1);
  return Math.round(value).toLocaleString();
}

function AreaTrend({
  points,
  valueDomain = "auto",
  stroke = "#0ea5e9",
  fill = "#38bdf8",
  pointFill = "#0284c7",
  showMonthLabels = true,
  compact = false,
}: {
  points: Array<{ label: string; value: number | null }>;
  /** "wellbeing" keeps the 0–10-ish padding used by wellbeing charts. */
  valueDomain?: "auto" | "wellbeing";
  stroke?: string;
  fill?: string;
  pointFill?: string;
  /** When false, hide Jul/Aug/… labels (Type 4 risks/drivers trends). */
  showMonthLabels?: boolean;
  /** Tighter top spacing / domain — used by Type 4 TRENDS under the title. */
  compact?: boolean;
}) {
  const uid = useId().replace(/:/g, "");
  const fillId = `area-fill-${uid}`;
  const w = 320;
  const h = compact ? (showMonthLabels ? 84 : 76) : showMonthLabels ? 96 : 88;
  const padX = 14;
  const padY = compact ? 12 : 16;
  const padBottom = showMonthLabels ? (compact ? 12 : padY) : 10;
  const vals = points.map((p) => p.value).filter((v): v is number => v != null);
  let min: number;
  let max: number;
  if (!vals.length) {
    min = valueDomain === "wellbeing" ? 4 : 0;
    max = valueDomain === "wellbeing" ? 8 : 1;
  } else if (valueDomain === "wellbeing") {
    if (compact) {
      const lo = Math.min(...vals);
      const hi = Math.max(...vals);
      const pad = Math.max((hi - lo) * 0.35, 0.25);
      min = Math.max(0, lo - pad);
      max = Math.min(10, hi + pad);
    } else {
      min = Math.min(...vals, 4) - 0.4;
      max = Math.max(...vals, 7) + 0.4;
    }
  } else {
    // MAU / count charts: start the axis half the minimum below 0 so zero months
    // float above the month labels and the series does not hug the floor.
    const hi = Math.max(...vals);
    const positive = vals.filter((v) => v > 0);
    const lo = positive.length ? Math.min(...positive) : Math.min(...vals);
    min = lo > 0 ? -(lo / 2) : 0;
    const pad = Math.max((hi - Math.max(min, 0)) * 0.08, hi * 0.02, 1);
    max = hi + pad;
  }
  const usableW = w - padX * 2;
  const usableH = h - padY - padBottom;
  const yBottom = h - padBottom;

  const coords = points.map((p, i) => {
    const x = padX + (points.length <= 1 ? usableW / 2 : (i / (points.length - 1)) * usableW);
    let y: number | null = null;
    if (p.value != null) {
      const rawY = padY + usableH - ((p.value - min) / (max - min || 1)) * usableH;
      y = Math.min(yBottom, Math.max(padY, rawY));
    }
    return { ...p, x, y };
  });

  const pathPts = coords.filter((c) => c.y != null) as Array<{
    x: number;
    y: number;
    value: number;
    label: string;
  }>;
  const line =
    pathPts.length > 1
      ? pathPts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ")
      : "";
  const area =
    pathPts.length > 1
      ? `${line} L ${pathPts[pathPts.length - 1].x} ${h - padBottom} L ${pathPts[0].x} ${h - padBottom} Z`
      : "";

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className={`${compact ? "mt-0 h-[5.25rem]" : "mt-1 h-24"} w-full shrink-0`}
    >
      <defs>
        <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={fill} stopOpacity="0.35" />
          <stop offset="100%" stopColor={fill} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      {area && <path d={area} fill={`url(#${fillId})`} />}
      {line && <path d={line} fill="none" stroke={stroke} strokeWidth="2.25" />}
      {coords.map((c, i) => (
        <g key={`${c.label}-${i}`}>
          {c.y != null && (
            <>
              <circle cx={c.x} cy={c.y} r="3" fill={pointFill} />
              <text
                x={c.x}
                y={c.y - 9}
                textAnchor="middle"
                fill="#334155"
                style={{ fontSize: 11, fontWeight: 700 }}
              >
                {formatTrendValue(Number(c.value), valueDomain)}
              </text>
            </>
          )}
          {showMonthLabels ? (
            <text
              x={c.x}
              y={h - 2}
              textAnchor="middle"
              fill="#64748b"
              style={{ fontSize: 10, fontWeight: 600 }}
            >
              {c.label}
            </text>
          ) : null}
        </g>
      ))}
    </svg>
  );
}

type ZoneMeterItem = {
  title: string;
  /** Average score on 0–10 scale (first bar). */
  avgScore: number | null;
  avgColor: string;
  /** % of users with score ≥7 (second bar). */
  pctAtOrAbove7: number | null;
  pctColor: string;
  /** Short metric definition shown under the bars. */
  description?: string;
};

type ZoneMeterMarker = { at: number; color: string; label?: string };

const INSUFFICIENT_DATA_LABEL = "insufficient data";

function ZoneMeterBar({
  title,
  barPct,
  color,
  valueLabel,
  markers,
  minFill = 14,
  markerEdges = "both",
  hasData = true,
}: {
  title?: string;
  barPct: number;
  color: string;
  valueLabel: string;
  markers: ZoneMeterMarker[];
  minFill?: number;
  /** Which scale ticks to draw: first row uses top, last row uses bottom. */
  markerEdges?: "top" | "bottom" | "both" | "none";
  hasData?: boolean;
}) {
  const onFill = barPct >= 88;
  const fillWidth = Math.max(barPct, barPct > 0 ? minFill : 0);
  const showTop = markerEdges === "top" || markerEdges === "both";
  const showBottom = markerEdges === "bottom" || markerEdges === "both";
  const hasMarkerLabels = showTop && markers.some((m) => m.label);

  if (!hasData) {
    return (
      <div className={`relative isolate h-6 ${hasMarkerLabels ? "mt-5" : ""}`}>
        <div
          className="absolute inset-0 z-0 flex items-center justify-center overflow-hidden rounded-md px-2"
          style={{ background: "#e2e8f0" }}
        >
          {title ? (
            <span className="absolute left-2 truncate text-[9px] font-bold uppercase tracking-wide text-slate-500">
              {title}
            </span>
          ) : null}
          <span className="text-center text-[9px] font-medium italic text-slate-500">
            {INSUFFICIENT_DATA_LABEL}
          </span>
        </div>
        {markers.length > 0 && markerEdges !== "none" ? (
          <div className="pointer-events-none absolute inset-0 z-[5]" aria-hidden>
            {markers.map((m) => (
              <Fragment key={`${m.at}-${m.color}`}>
                {showTop && m.label ? (
                  <span
                    className="absolute bottom-full mb-2.5 -translate-x-1/2 text-[9px] font-normal tabular-nums leading-none"
                    style={{ left: `${m.at}%`, color: m.color }}
                  >
                    {m.label}
                  </span>
                ) : null}
                {showTop ? (
                  <div
                    className="absolute bottom-full h-1.5 w-0.5 opacity-55"
                    style={{ left: `${m.at}%`, background: m.color }}
                  />
                ) : null}
                {showBottom ? (
                  <div
                    className="absolute top-full h-1.5 w-0.5 opacity-55"
                    style={{ left: `${m.at}%`, background: m.color }}
                  />
                ) : null}
              </Fragment>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className={`relative isolate h-6 ${hasMarkerLabels ? "mt-5" : ""}`}>
      {/* Track + fill clipped to the rounded bar */}
      <div className="absolute inset-0 z-0 overflow-hidden rounded-md">
        <div className="absolute inset-0" style={{ background: "#e2e8f0" }} />
        <div
          className={`absolute inset-y-0 left-0 z-10 flex items-center transition-all ${
            title ? "min-w-[3.5rem] px-2" : ""
          }`}
          style={{
            width: `${fillWidth}%`,
            background: color,
          }}
        >
          {title ? (
            <span className="truncate text-[9px] font-bold uppercase tracking-wide text-white drop-shadow-sm">
              {title}
            </span>
          ) : null}
        </div>
      </div>
      {/* Scale ticks sit on the bar border — top on first row, bottom on last row */}
      {markers.length > 0 && markerEdges !== "none" ? (
        <div className="pointer-events-none absolute inset-0 z-[5]" aria-hidden>
          {markers.map((m) => (
            <Fragment key={`${m.at}-${m.color}`}>
              {showTop && m.label ? (
                <span
                  className="absolute bottom-full mb-2.5 -translate-x-1/2 text-[9px] font-normal tabular-nums leading-none"
                  style={{ left: `${m.at}%`, color: m.color }}
                >
                  {m.label}
                </span>
              ) : null}
              {showTop ? (
                <div
                  className="absolute bottom-full h-1.5 w-0.5 opacity-55"
                  style={{ left: `${m.at}%`, background: m.color }}
                />
              ) : null}
              {showBottom ? (
                <div
                  className="absolute top-full h-1.5 w-0.5 opacity-55"
                  style={{ left: `${m.at}%`, background: m.color }}
                />
              ) : null}
            </Fragment>
          ))}
        </div>
      ) : null}
      <span
        className={`absolute right-1.5 top-1/2 z-20 -translate-y-1/2 text-[9px] font-bold tabular-nums ${
          onFill ? "text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.55)]" : "text-slate-900"
        }`}
      >
        {valueLabel}
      </span>
    </div>
  );
}

/** Map avg score on a 1–10 scale onto bar width (score 1 → 0%, score 10 → 100%). */
function avgScoreBarPct(score: number): number {
  return clamp(((score - 1) / 9) * 100, 0, 100);
}

/**
 * Each metric plots two adjacent bars: avg score (1–10) | % users with >7.
 * Left markers at score 4/7 (≈33.3%/66.7%); right markers at 33.3%/66.6%.
 */
function stripMarkerLabels(markers: ZoneMeterMarker[]): ZoneMeterMarker[] {
  return markers.map(({ at, color }) => ({ at, color }));
}

function ZoneMeterGroup({
  items,
  markers,
  zones,
  avgMarkers = [],
  avgZones = [],
  avgCaption = "Average score",
  avgHint,
  pctCaption = "% users with score >7",
}: {
  items: ZoneMeterItem[];
  /** Marker positions as % of the right-hand bar track (33.3 / 66.6). */
  markers: ZoneMeterMarker[];
  zones: Array<{ label: string; color: string }>;
  /** Marker positions on the average (left) bars — score 4 → ≈33.3%, score 7 → ≈66.7%. */
  avgMarkers?: ZoneMeterMarker[];
  /** Colored zone labels under the average (left) bars — same style as Caution/Urgent/etc. */
  avgZones?: Array<{ label: string; color: string }>;
  /** Caption under the left-hand (average score) bars. */
  avgCaption?: string;
  /** Parenthetical good/ideal tip — emerald like Wellbeing Index. */
  avgHint?: string;
  /** Caption under the right-hand (% users) bars. */
  pctCaption?: string;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col justify-center gap-1">
      <div className="space-y-2 py-0.5">
        {items.map((item, index) => {
          const avgPct = item.avgScore == null ? 0 : avgScoreBarPct(item.avgScore);
          const usersPct = item.pctAtOrAbove7 == null ? 0 : clamp(item.pctAtOrAbove7, 0, 100);
          const isFirst = index === 0;
          const isLast = index === items.length - 1;
          // Top ticks + numbers on first row; bottom ticks on last row; nothing between.
          const markerEdges: "top" | "bottom" | "both" | "none" =
            isFirst && isLast ? "both" : isFirst ? "top" : isLast ? "bottom" : "none";
          const rowAvgMarkers = isFirst ? avgMarkers : stripMarkerLabels(avgMarkers);
          const rowPctMarkers = isFirst ? markers : stripMarkerLabels(markers);
          return (
            <div key={item.title} className="space-y-1">
              <div className="grid grid-cols-2 gap-2">
                <ZoneMeterBar
                  title={item.title}
                  barPct={avgPct}
                  color={item.avgColor}
                  markers={markerEdges === "none" ? [] : rowAvgMarkers}
                  markerEdges={markerEdges}
                  valueLabel={item.avgScore == null ? "—" : item.avgScore.toFixed(1)}
                  minFill={item.avgScore == null ? 0 : 28}
                  hasData={item.avgScore != null}
                />
                <ZoneMeterBar
                  barPct={usersPct}
                  color={item.pctColor}
                  markers={markerEdges === "none" ? [] : rowPctMarkers}
                  markerEdges={markerEdges}
                  valueLabel={
                    item.pctAtOrAbove7 == null ? "—" : `${Math.round(item.pctAtOrAbove7)}%`
                  }
                  minFill={item.pctAtOrAbove7 == null ? 0 : 22}
                  hasData={item.pctAtOrAbove7 != null}
                />
              </div>
              {item.description ? (
                <p
                  className={`pt-1 text-[8px] font-medium leading-tight text-slate-500 ${
                    isLast ? "pb-0.5" : "pb-1"
                  }`}
                >
                  {item.description}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="space-y-2">
        {/* Zone scales — left avg bars (1–4 / 4–7 / 7–10) | right % users (equal thirds) */}
        <div className="grid grid-cols-2 gap-2">
          <div className="grid grid-cols-3 gap-1">
            {avgZones.map((zone) => (
              <p
                key={`avg-${zone.label}`}
                className="text-center text-[9px] font-medium leading-tight"
                style={{ color: zone.color }}
              >
                {zone.label}
              </p>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-1">
            {zones.map((zone) => (
              <p
                key={zone.label}
                className="text-center text-[9px] font-medium leading-tight"
                style={{ color: zone.color }}
              >
                {zone.label}
              </p>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 pt-0.5">
          <p className="text-center text-[10px] font-medium leading-snug text-black">
            {avgCaption}
            {avgHint ? (
              <span className="text-[11px] text-emerald-800">{` (${avgHint})`}</span>
            ) : null}
          </p>
          <p className="text-center text-[10px] font-medium leading-none text-black">
            {pctCaption}
          </p>
        </div>
      </div>
    </div>
  );
}

type DashboardChartType = "type1a" | "type1b" | "type2" | "type3" | "type4";

const CHART_TYPE_OPTIONS: Array<{ value: DashboardChartType; label: string }> = [
  { value: "type1a", label: "Type 1a" },
  { value: "type1b", label: "Type 1b" },
  { value: "type2", label: "Type 2" },
  { value: "type3", label: "Type 3" },
  { value: "type4", label: "Type 4" },
];

/** Structured source / fields / tenure / formula notes for chart “i” tips. */
const CHART_INFO: Record<string, ChartInfoTip> = {
  wellbeingIndex: {
    record: "Wellbeing analytics",
    fields:
      "wellbeingIndex, totalCount, year, month (wellbeingIndex built from brew, brewCount, gratitude, gratitudeCount, mm, mmCount)",
    tenure:
      "Month dial = latest selected month · Period dial = all selected months · Trend = last 6 months",
    formula:
      "Period = Σ(wellbeingIndex × totalCount) ÷ Σ(totalCount). Score is 0–10 (Brew + Gratitude + Mindful Minute, count-weighted).",
    note: "Above 6 is good; above 7 is ideal.",
  },
  mau: {
    record: "Organisation analytics summary",
    fields:
      "activeUsers, repeatUsers, registeredUsers (Enabled); trend uses activeUsers, year, month",
    tenure:
      "Lifetime/Total = overall summary · Period = selected months only · Trend = last 6 months",
    formula: "Active % = activeUsers ÷ registeredUsers · Repeat % = repeatUsers ÷ activeUsers",
    note: "Uses the same department / location filters when set.",
  },
  risks: {
    record: "Emotional category analytics",
    fields:
      "categoryKey (burnoutRisk, stress), avgScore, usersWithData, usersAtOrAboveThreshold / pctAtOrAboveThreshold, year, month",
    tenure: "All selected months",
    formula:
      "Average = Σ(avgScore × usersWithData) ÷ Σ(usersWithData) · % bar = users with score > 7 ÷ usersWithData (higher risk)",
  },
  trends: {
    record: "Emotional category analytics",
    fields:
      "categoryKey (burnoutRisk, stress, belonging, energy), avgScore, usersWithData, year, month",
    tenure: "Rolling 6 months ending at the latest selected month",
    formula:
      "Two plots in one panel (same style as Wellbeing Index): Risks = weighted avg of Burnout Risk + Stress · Drivers = weighted avg of Belonging + Energy — each Σ(avgScore×users)÷Σ(users) for that month",
  },
  drivers: {
    record: "Emotional category analytics",
    fields:
      "categoryKey (belonging, energy), avgScore, usersWithData, usersAtOrAboveThreshold / pctAtOrAboveThreshold, year, month",
    tenure: "All selected months",
    formula:
      "Average = Σ(avgScore × usersWithData) ÷ Σ(usersWithData) · % bar = users with score > 7 ÷ usersWithData (more driven)",
  },
  effectiveness: {
    record: "Wellbeing analytics (Feature_Feedback thumbs)",
    fields: "helpful, notHelpful, year, month",
    tenure: "Rolling 6 months ending at the latest selected month",
    formula: "helpful ÷ (helpful + notHelpful) × 100 · Green = helpful · Red = notHelpful",
  },
  starRatingCount: {
    record: "Wellbeing analytics (Feature_Feedback app stars)",
    fields: "starRatingCount, year, month",
    tenure: "Rolling 6 months ending at the latest selected month",
    formula: "Σ starRatingCount for in-app Feature_Feedback ratings (feature = app, 1–5)",
  },
  topFeatures: {
    record: "Feature usage + wellbeing analytics (+ chat monthly for Chat)",
    fields:
      "page, label, usersWithFeature, totalViews · Daily Brew = brewCount · Mindful Minute = mmCount · Stress Buster = stressBustersStartCount · Chat = sessionCount",
    tenure: "All selected months",
    formula:
      "Most features: Σ usersWithFeature · Daily Brew: Σ brewCount · Mindful Minute: Σ mmCount · Stress Buster: Σ Brew.stressBustersStartCount · Chat: Σ sessionCount; top 10 by that value",
    note: "Excludes page: home, app-open, error, dashboard, personalize, super-power, inclusion, jumpstart.",
  },
  personalize: {
    record: "Feature usage analytics + organisation summary",
    fields:
      "page (= personalize), usersWithFeature, year, month · denominator: summary activeUsers",
    tenure: "Rolling 6 months for Personalize users; activeUsers prefers Period MAU",
    formula: "usersWithFeature ÷ activeUsers × 100 (capped at 100%)",
  },
  byLocation: {
    record: "Wellbeing analytics (viewMode: location)",
    fields: "officeLocation, wellbeingIndex, totalCount, year, month",
    tenure: "All selected months",
    formula:
      "Per location: Σ(wellbeingIndex × totalCount) ÷ Σ(totalCount) · n > 10 plotted normally · n ≤ 10 listed at end as Insufficient data",
    allFormula: "All = Σ(WI × totalCount) ÷ Σ(totalCount) across locations with n > 10 only",
  },
  byDepartment: {
    record: "Wellbeing analytics (viewMode: department)",
    fields: "department, wellbeingIndex, totalCount, year, month",
    tenure: "All selected months",
    formula:
      "Per department: Σ(wellbeingIndex × totalCount) ÷ Σ(totalCount) · n > 10 plotted normally · n ≤ 10 listed at end as Insufficient data",
    allFormula: "All = Σ(WI × totalCount) ÷ Σ(totalCount) across departments with n > 10 only",
  },
  highlights: {
    record: "Not from analytics — manual notes",
    fields: "None (editor text only)",
    tenure: "N/A",
    formula: "N/A — free-text insights / talking points for this report",
  },
};

/** Session-only rich-text highlights panel (editable; included in PDF export). */
function EditableHighlightsPanel({
  label = "Highlights",
  className = "min-h-[7rem] w-full",
  /** Type 4 PDF: page 1 stays with charts; page 2 is highlights-only. */
  highlightsPage,
}: {
  label?: string;
  className?: string;
  highlightsPage?: 1 | 2;
}) {
  const [highlightsHtml, setHighlightsHtml] = useState("");
  const [highlightsEditing, setHighlightsEditing] = useState(false);
  const [highlightsColumns, setHighlightsColumns] = useState<HighlightsColumnCount>(1);
  const highlightsEditorRef = useRef<HTMLDivElement>(null);
  const highlightsSavedRangeRef = useRef<Range | null>(null);
  const [highlightsToolbar, setHighlightsToolbar] = useState<HighlightsToolbarState>(
    DEFAULT_HIGHLIGHTS_TOOLBAR,
  );

  const saveHighlightsSelection = () => {
    const editor = highlightsEditorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (
      editor === range.commonAncestorContainer ||
      editor.contains(range.commonAncestorContainer)
    ) {
      highlightsSavedRangeRef.current = range.cloneRange();
      setHighlightsToolbar(readHighlightsToolbar(editor, range));
    }
  };

  const openHighlightsEditor = () => {
    const { columns } = unwrapHighlightsColumns(highlightsHtml);
    setHighlightsColumns(columns);
    setHighlightsEditing(true);
  };

  useEffect(() => {
    if (!highlightsEditing) return;
    const el = highlightsEditorRef.current;
    if (!el) return;
    const { html } = unwrapHighlightsColumns(highlightsHtml);
    el.innerHTML = html || "";
    el.focus();
    setHighlightsToolbar(readHighlightsToolbar(el, null));
    // Only seed the editor when entering edit mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: seed once per edit session
  }, [highlightsEditing]);

  useEffect(() => {
    if (!highlightsEditing) return;
    const onSelectionChange = () => {
      const editor = highlightsEditorRef.current;
      const selection = window.getSelection();
      if (!editor || !selection || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      if (
        editor === range.commonAncestorContainer ||
        editor.contains(range.commonAncestorContainer)
      ) {
        highlightsSavedRangeRef.current = range.cloneRange();
        setHighlightsToolbar(readHighlightsToolbar(editor, range));
      }
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, [highlightsEditing]);

  const saveHighlights = () => {
    const raw = highlightsEditorRef.current?.innerHTML || "";
    if (isEmptyHighlightsHtml(raw)) {
      setHighlightsHtml("");
      setHighlightsColumns(1);
      setHighlightsEditing(false);
      return;
    }
    setHighlightsHtml(wrapHighlightsColumns(raw, highlightsColumns));
    setHighlightsEditing(false);
  };

  const cancelHighlightsEdit = () => {
    setHighlightsEditing(false);
  };

  return (
    <div
      className="w-full"
      {...(highlightsPage
        ? ({ "data-export-highlights-page": String(highlightsPage) } as Record<string, string>)
        : {})}
    >
      <Panel
        label={label}
        info={CHART_INFO.highlights}
        className={className}
        exportAttr="bottom-panel"
        hideHeaderOnExport
        headerAction={
          !highlightsEditing ? (
            <div data-export-ignore="true">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={openHighlightsEditor}
                className="!h-7 !px-2 !text-[10px]"
              >
                Edit
              </Button>
            </div>
          ) : null
        }
      >
        {highlightsEditing ? (
          <div className="flex h-full min-h-0 flex-col gap-2">
            <div
              className="flex flex-wrap items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 p-1.5"
              data-export-ignore="true"
            >
              {HIGHLIGHTS_FORMAT_ACTIONS.map((action) => {
                const pressed =
                  (action.label === "B" && highlightsToolbar.bold) ||
                  (action.label === "I" && highlightsToolbar.italic) ||
                  (action.label === "U" && highlightsToolbar.underline) ||
                  (action.label === "H" && highlightsToolbar.heading);
                return (
                  <button
                    key={action.title}
                    type="button"
                    title={action.title}
                    aria-pressed={pressed}
                    className={`rounded border px-2 py-1 text-[11px] font-semibold hover:bg-sky-50 ${
                      pressed
                        ? "border-sky-400 bg-sky-100 text-sky-800"
                        : "border-slate-200 bg-white text-slate-700"
                    } ${
                      action.label === "B"
                        ? "font-bold"
                        : action.label === "I"
                          ? "italic"
                          : action.label === "U"
                            ? "underline"
                            : ""
                    }`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      highlightsEditorRef.current?.focus();
                      action.run();
                      saveHighlightsSelection();
                    }}
                  >
                    {action.label}
                  </button>
                );
              })}
              <label className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-600">
                Color
                <input
                  type="color"
                  value={highlightsToolbar.color}
                  title="Font color"
                  className="h-7 w-8 cursor-pointer rounded border border-slate-200 bg-white p-0.5"
                  onMouseDown={(e) => e.preventDefault()}
                  onChange={(e) => {
                    const value = e.target.value;
                    highlightsEditorRef.current?.focus();
                    runHighlightsFormat("foreColor", value);
                    setHighlightsToolbar((prev) => ({ ...prev, color: value }));
                    saveHighlightsSelection();
                  }}
                />
              </label>
              <label className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-600">
                Highlight
                <input
                  type="color"
                  value={highlightsToolbar.highlight}
                  title="Highlight color"
                  className="h-7 w-8 cursor-pointer rounded border border-slate-200 bg-white p-0.5"
                  onMouseDown={(e) => e.preventDefault()}
                  onChange={(e) => {
                    const value = e.target.value;
                    highlightsEditorRef.current?.focus();
                    if (!document.execCommand("hiliteColor", false, value)) {
                      runHighlightsFormat("backColor", value);
                    }
                    setHighlightsToolbar((prev) => ({ ...prev, highlight: value }));
                    saveHighlightsSelection();
                  }}
                />
              </label>
              <label className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-600">
                Size
                <select
                  className={HIGHLIGHTS_TOOLBAR_SELECT_CLASS}
                  value={highlightsToolbar.fontSize}
                  title="Font size"
                  onMouseDown={() => saveHighlightsSelection()}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (!value) return;
                    applyHighlightsFontSize(
                      highlightsEditorRef.current,
                      value,
                      highlightsSavedRangeRef.current,
                    );
                    setHighlightsToolbar((prev) => ({ ...prev, fontSize: value }));
                    saveHighlightsSelection();
                  }}
                >
                  {HIGHLIGHTS_FONT_SIZES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}px
                    </option>
                  ))}
                </select>
              </label>
              <label className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-600">
                Line
                <select
                  className={HIGHLIGHTS_TOOLBAR_SELECT_CLASS}
                  value={highlightsToolbar.lineHeight}
                  title="Line height"
                  onMouseDown={() => saveHighlightsSelection()}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (!value) return;
                    applyHighlightsInlineStyle(
                      highlightsEditorRef.current,
                      { "line-height": value },
                      highlightsSavedRangeRef.current,
                    );
                    setHighlightsToolbar((prev) => ({ ...prev, lineHeight: value }));
                    saveHighlightsSelection();
                  }}
                >
                  {HIGHLIGHTS_LINE_HEIGHTS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="ml-0.5 inline-flex items-center gap-1 border-l border-slate-200 pl-2">
                <span className="text-[10px] font-medium text-slate-600">Cols</span>
                {HIGHLIGHTS_COLUMN_OPTIONS.map((option) => (
                  <button
                    key={option.cols}
                    type="button"
                    title={option.title}
                    aria-pressed={highlightsColumns === option.cols}
                    className={`min-w-7 rounded border px-2 py-1 text-[11px] font-semibold ${
                      highlightsColumns === option.cols
                        ? "border-sky-400 bg-sky-100 text-sky-800"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-sky-50"
                    }`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      highlightsEditorRef.current?.focus();
                      setHighlightsColumns(option.cols);
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <div
              ref={highlightsEditorRef}
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              aria-label={`${label} editor`}
              className={`min-h-[8rem] flex-1 overflow-y-auto rounded-md border border-slate-200 px-3 py-2 text-slate-800 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-200 empty:before:pointer-events-none empty:before:text-slate-400 empty:before:content-[attr(data-placeholder)] ${HIGHLIGHTS_CONTENT_CLASS}`}
              onMouseUp={saveHighlightsSelection}
              onKeyUp={saveHighlightsSelection}
              style={
                highlightsColumns > 1
                  ? {
                      columnCount: highlightsColumns,
                      columnGap: "1.25rem",
                      columnFill: "balance",
                    }
                  : undefined
              }
              data-placeholder="Write highlights for this report…"
            />
            <div className="flex items-center justify-between gap-2" data-export-ignore="true">
              <p className="text-[10px] text-slate-400">
                Session only — included in PDF export, not saved to the database.
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={cancelHighlightsEdit}
                  className="!h-7 !px-2 !text-[10px]"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={saveHighlights}
                  className="!h-7 !px-2 !text-[10px]"
                >
                  Save
                </Button>
              </div>
            </div>
          </div>
        ) : highlightsHtml ? (
          <div
            className={`highlights-content ${HIGHLIGHTS_CONTENT_CLASS}`}
            dangerouslySetInnerHTML={{ __html: highlightsHtml }}
          />
        ) : (
          <p className="py-8 text-center text-xs text-slate-400">
            No highlights yet. Press Edit to add notes for this view and export.
          </p>
        )}
      </Panel>
    </div>
  );
}

export function WellbeingDashboard({
  year,
  months,
  platformName,
  tenantName = "Tenant",
  wellbeingRows,
  categoryRows,
  featureRows,
  orgSummaryRows,
  orgPeriodSummaryRows = [],
  chatMonthlyRows = [],
  mauMonthlyRows = [],
  departmentWiBars = [],
  locationWiBars = [],
  selectedDepartments = [],
  selectedLocations = [],
}: Props) {
  const dashboardExportRef = useRef<HTMLDivElement>(null);
  const [exportingDashboard, setExportingDashboard] = useState(false);
  const [chartType, setChartType] = useState<DashboardChartType>("type1a");
  /** Type 1a/1b/4 keep Active % + Enabled columns; Type 2 hides them. */
  const showMauActivePctAndEnabled =
    chartType === "type1a" || chartType === "type1b" || chartType === "type4";
  /** Type 1a/2/4: Period + Lifetime. Type 1b: Lifetime only, labeled Total. */
  const showMauPeriodRow = chartType !== "type1b";
  const mauLifetimeLabel = chartType === "type1b" ? "Total" : "Lifetime";

  const selectedMonths = useMemo(() => [...months].map(Number).sort((a, b) => a - b), [months]);

  // Dashboard always keys off a single selected month (last selected if multiple).
  const selectedMonth = selectedMonths[selectedMonths.length - 1] || null;

  const monthsTenure = useMemo(() => {
    if (!selectedMonths.length) return String(year);
    return formatMonthsTenure(year, selectedMonths);
  }, [year, selectedMonths]);

  const departmentsLabel = useMemo(() => {
    if (!selectedDepartments.length) return "All departments";
    return selectedDepartments.join(", ");
  }, [selectedDepartments]);

  const locationsLabel = useMemo(() => {
    if (!selectedLocations.length) return "All locations";
    return selectedLocations.join(", ");
  }, [selectedLocations]);

  /**
   * Count-weighted WI for a calendar month (matches backend:
   * wellbeingIndex already uses brew+gratitude+MM sums / totalCount per org row).
   */
  const valueFor = useCallback(
    (y: number, m: number) => {
      let weighted = 0;
      let weight = 0;
      for (const row of wellbeingRows) {
        if (row.year !== y || row.month !== m || row.wellbeingIndex == null) continue;
        const w = row.totalCount != null && row.totalCount > 0 ? row.totalCount : 1;
        weighted += row.wellbeingIndex * w;
        weight += w;
      }
      if (weight <= 0) return null;
      return Number((weighted / weight).toFixed(1));
    },
    [wellbeingRows],
  );

  /** 6-month chart: selected month + 5 prior months. */
  const sixMonthTrendPoints = useMemo(() => {
    if (selectedMonth == null) return [];
    return monthsEndingAt(year, selectedMonth, 6).map((slot) => ({
      label: slot.label,
      value: valueFor(slot.year, slot.month),
    }));
  }, [year, selectedMonth, valueFor]);

  /** MAU active-users trend over the same rolling 6 months. */
  const mauSixMonthTrendPoints = useMemo(() => {
    if (selectedMonth == null) return [];
    const byKey = new Map<string, number>();
    for (const row of mauMonthlyRows) {
      const key = `${row.year}-${row.month}`;
      byKey.set(key, (byKey.get(key) || 0) + (row.activeUsers || 0));
    }
    return monthsEndingAt(year, selectedMonth, 6).map((slot) => ({
      label: slot.label,
      value: byKey.has(slot.key) ? byKey.get(slot.key)! : null,
    }));
  }, [year, selectedMonth, mauMonthlyRows]);

  /** Latest selected month (rightmost month in the filter). */
  const latestWellbeing = selectedMonth == null ? null : valueFor(year, selectedMonth);

  /**
   * Period WI: count-weighted across all selected months (and orgs), not a plain
   * average of monthly averages — so a busy month outweighs a sparse one.
   */
  const periodWellbeingAvg = useMemo(() => {
    if (!selectedMonths.length) return null;
    const selected = new Set(selectedMonths);
    let weighted = 0;
    let weight = 0;
    for (const row of wellbeingRows) {
      if (row.year !== year || !selected.has(row.month) || row.wellbeingIndex == null) continue;
      const w = row.totalCount != null && row.totalCount > 0 ? row.totalCount : 1;
      weighted += row.wellbeingIndex * w;
      weight += w;
    }
    if (weight <= 0) return null;
    return Number((weighted / weight).toFixed(1));
  }, [selectedMonths, year, wellbeingRows]);

  const sumMauFromRows = (rows: DashboardSummaryRow[]) => {
    let registered = 0;
    let active = 0;
    let repeat = 0;
    for (const row of rows) {
      registered += row.summaryRow?.registeredUsers ?? 0;
      active += row.summaryRow?.activeUsers ?? 0;
      repeat += row.summaryRow?.repeatUsers ?? 0;
    }
    const pct = registered > 0 ? Math.round((active / registered) * 100) : null;
    const repeatPct = active > 0 ? Math.round((repeat / active) * 100) : null;
    return { registered, active, repeat, pct, repeatPct };
  };

  /** Lifetime / year-to-date MAU (same department/location filters as Period when applied). */
  const mau = useMemo(() => sumMauFromRows(orgSummaryRows), [orgSummaryRows]);

  /** Selected months + department/location filters. */
  const selectedPeriodMau = useMemo(
    () => sumMauFromRows(orgPeriodSummaryRows.length ? orgPeriodSummaryRows : orgSummaryRows),
    [orgPeriodSummaryRows, orgSummaryRows],
  );

  /**
   * Same metrics as RISKS / DRIVERS panels (Average score + % score>7).
   * `monthFilter` null = all selected months (panel period); otherwise one calendar month.
   */
  const categoryMetrics = useCallback(
    (key: string, monthFilter: { year: number; month: number } | null) => {
      const selected = new Set(selectedMonths.map(Number));
      const parts: Array<{ score: number | null; users: number }> = [];
      let usersWithData = 0;
      let usersAtOrAbove = 0;
      for (const row of categoryRows) {
        const rowYear = Number(row.year);
        const rowMonth = Number(row.month);
        if (monthFilter) {
          if (rowYear !== monthFilter.year || rowMonth !== monthFilter.month) continue;
        } else {
          if (rowYear !== year || !selected.has(rowMonth)) continue;
        }
        const metric = row.categories[key];
        if (!metric) continue;
        const withData = Number(metric.usersWithData) || 0;
        if (metric.avgScore == null || withData <= 0) continue;
        parts.push({ score: metric.avgScore, users: withData });
        usersWithData += withData;
        if (metric.usersAtOrAboveThreshold != null) {
          usersAtOrAbove += Number(metric.usersAtOrAboveThreshold) || 0;
        } else if (metric.pctAtOrAboveThreshold != null) {
          usersAtOrAbove += (Number(metric.pctAtOrAboveThreshold) / 100) * withData;
        }
      }
      return {
        score: weightedAverageScore(parts, 1),
        pctAtOrAbove7:
          usersWithData >= 10 ? Number(((usersAtOrAbove / usersWithData) * 100).toFixed(1)) : null,
      };
    },
    [categoryRows, selectedMonths, year],
  );

  const categoryScores = useMemo(
    () => ({
      burnoutRisk: categoryMetrics("burnoutRisk", null),
      stress: categoryMetrics("stress", null),
      belonging: categoryMetrics("belonging", null),
      energy: categoryMetrics("energy", null),
    }),
    [categoryMetrics],
  );

  /** 6 months ending at latest selected month — same Average score metric as RISKS/DRIVERS panels. */
  const riskDriverTrendWindow = useMemo(() => {
    if (selectedMonth == null) return [] as Array<{ year: number; month: number; label: string }>;
    return monthsEndingAt(year, selectedMonth, 6);
  }, [year, selectedMonth]);

  /**
   * One monthly weighted avg across the given category keys (no per-key lines).
   * ((s1×n1)+(s2×n2)+…) ÷ (n1+n2+…) using the same usersWithData weights as the panels.
   */
  const combinedCategoryMonthScore = useCallback(
    (keys: string[], slotYear: number, slotMonth: number): number | null => {
      const parts: Array<{ score: number | null; users: number }> = [];
      for (const row of categoryRows) {
        if (Number(row.year) !== slotYear || Number(row.month) !== slotMonth) continue;
        for (const key of keys) {
          const metric = row.categories[key];
          if (!metric) continue;
          const withData = Number(metric.usersWithData) || 0;
          if (metric.avgScore == null || withData <= 0) continue;
          parts.push({ score: metric.avgScore, users: withData });
        }
      }
      return weightedAverageScore(parts, 1);
    },
    [categoryRows],
  );

  const RISK_TREND_KEYS = ["burnoutRisk", "stress"] as const;
  const DRIVER_TREND_KEYS = ["belonging", "energy"] as const;

  /** Period combined scores (same formula as monthly trend points, across selected months). */
  const periodCombinedScores = useMemo(() => {
    const selected = new Set(selectedMonths.map(Number));
    const collect = (keys: readonly string[]) => {
      const parts: Array<{ score: number | null; users: number }> = [];
      for (const row of categoryRows) {
        if (Number(row.year) !== year || !selected.has(Number(row.month))) continue;
        for (const key of keys) {
          const metric = row.categories[key];
          if (!metric) continue;
          const withData = Number(metric.usersWithData) || 0;
          if (metric.avgScore == null || withData <= 0) continue;
          parts.push({ score: metric.avgScore, users: withData });
        }
      }
      return weightedAverageScore(parts, 1);
    };
    return {
      risks: collect(RISK_TREND_KEYS),
      drivers: collect(DRIVER_TREND_KEYS),
    };
  }, [categoryRows, selectedMonths, year]);

  /** Type 4 TRENDS panel: same AreaTrend style as Wellbeing Index (no month axis). */
  const riskTrendPoints = useMemo(
    () =>
      riskDriverTrendWindow.map((s) => ({
        label: s.label,
        value: combinedCategoryMonthScore([...RISK_TREND_KEYS], s.year, s.month),
      })),
    [riskDriverTrendWindow, combinedCategoryMonthScore],
  );

  const driverTrendPoints = useMemo(
    () =>
      riskDriverTrendWindow.map((s) => ({
        label: s.label,
        value: combinedCategoryMonthScore([...DRIVER_TREND_KEYS], s.year, s.month),
      })),
    [riskDriverTrendWindow, combinedCategoryMonthScore],
  );

  const riskTrendColor = riskAvgBarColor(periodCombinedScores.risks);
  const driverTrendColor = driverAvgBarColor(periodCombinedScores.drivers);

  /** Top Features uses the full selected duration (all selected months). */
  const topFeatureMonths = useMemo(() => new Set(selectedMonths), [selectedMonths]);

  const topFeatures = useMemo(() => {
    // Exclude shell/session pages, dashboard/sliders, personalize (own panel), and errors.
    const EXCLUDED_TOP_FEATURE_PAGES = new Set([
      "home",
      "app-open",
      "error",
      "dashboard",
      "personalize",
      "super-power",
      "inclusion",
      "jumpstart",
    ]);
    const byPage = new Map<string, { label: string; users: number; views: number }>();
    for (const row of featureRows) {
      if (row.year !== year || !topFeatureMonths.has(row.month)) continue;
      const pageKey = String(row.page || "").toLowerCase();
      if (
        EXCLUDED_TOP_FEATURE_PAGES.has(pageKey) ||
        pageKey.startsWith("error") ||
        pageKey.startsWith("super-power") ||
        pageKey.startsWith("inclusion") ||
        pageKey.startsWith("jumpstart")
      ) {
        continue;
      }
      const normalized = normalizeFeaturePage(row.page);
      const page = normalized.page;
      const label = normalized.label || row.label;
      const existing = byPage.get(page) || { label, users: 0, views: 0 };
      existing.users += row.usersWithFeature || 0;
      existing.views += row.totalViews || 0;
      if (normalized.label) existing.label = normalized.label;
      byPage.set(page, existing);
    }

    // Daily Brew / MM / Stress Buster: use wellbeing count fields (not unique users / app stars).
    let brewCountSum = 0;
    let mmCountSum = 0;
    let stressBustersStartSum = 0;
    for (const row of wellbeingRows) {
      if (row.year !== year || !topFeatureMonths.has(row.month)) continue;
      brewCountSum += row.brewCount || 0;
      mmCountSum += row.mmCount || 0;
      stressBustersStartSum += row.stressBustersStartCount || 0;
    }
    if (brewCountSum > 0) {
      byPage.set("daily-brew", { label: "Daily Brew", users: brewCountSum, views: 0 });
    }
    if (mmCountSum > 0) {
      byPage.set("mindful-minute", { label: "Mindful Minute", users: mmCountSum, views: 0 });
    }
    if (stressBustersStartSum > 0) {
      byPage.set("stress-buster", {
        label: "Stress Buster",
        users: stressBustersStartSum,
        views: 0,
      });
    }

    // Chat = total sessions for the same selected duration as Monthly Chat Total Sessions.
    let chatSessions = 0;
    for (const row of chatMonthlyRows) {
      if (row.year !== year || !topFeatureMonths.has(row.month)) continue;
      chatSessions += row.sessionCount || 0;
    }
    if (chatSessions > 0) {
      byPage.set("lifecoach-chat", {
        label: "Chat",
        users: chatSessions,
        views: 0,
      });
    }

    return [...byPage.entries()]
      .map(([page, v]) => ({ page, ...v }))
      .sort((a, b) => b.users - a.users)
      .slice(0, 10);
  }, [featureRows, chatMonthlyRows, wellbeingRows, topFeatureMonths, year]);

  const maxFeatureUsers = Math.max(...topFeatures.map((f) => f.users), 1);
  /**
   * Feature / Personalize bar palette (light fill + dark label).
   * Swap FEATURE_BAR_PALETTE to try: "teal" | "slate" | "indigo" | "mint" | "sky"
   */
  const FEATURE_BAR_PALETTES = {
    teal: { fill: "#7eb6b5", text: "#1a3f3e" },
    slate: { fill: "#a8b4c4", text: "#243447" },
    indigo: { fill: "#a8b0e0", text: "#2a2f66" },
    mint: { fill: "#8fc9b0", text: "#1b4332" },
    sky: { fill: "#addaed", text: "#1e3a5f" },
  } as const;
  const FEATURE_BAR_PALETTE: keyof typeof FEATURE_BAR_PALETTES = "sky";
  const FEATURE_BAR_COLOR = FEATURE_BAR_PALETTES[FEATURE_BAR_PALETTE].fill;
  const FEATURE_BAR_TEXT = FEATURE_BAR_PALETTES[FEATURE_BAR_PALETTE].text;

  const isType3 = chartType === "type3";
  const isType4 = chartType === "type4";

  const renderWiBars = (bars: DashboardWiBar[], emptyLabel: string) => {
    if (!bars.length) {
      return <p className="py-6 text-center text-xs text-slate-400">{emptyLabel}</p>;
    }

    const sufficientBars = bars.filter((b) => !b.insufficientData);
    const insufficientBars = bars.filter((b) => b.insufficientData);
    // All uses n > 10 bars only (same population as the main chart).
    const allSource = sufficientBars.length ? sufficientBars : bars;
    let allWeightedSum = 0;
    let allWeight = 0;
    for (const bar of allSource) {
      const weight = bar.totalCount != null && bar.totalCount > 0 ? bar.totalCount : 1;
      allWeightedSum += bar.wellbeingIndex * weight;
      allWeight += weight;
    }
    const allBar: DashboardWiBar = {
      label: "All",
      wellbeingIndex: Number((allWeightedSum / allWeight).toFixed(1)),
      totalCount: allWeight,
    };

    // Column-first (screen + PDF): fill col 1 top→bottom, then col 2, then col 3…
    // Order is all sufficient first, then insufficient — so cols fill with data
    // bars before any insufficient. Export uses 4 cols via exportingDashboard.
    const cols = wiBarColumnCount(
      Math.max(sufficientBars.length + insufficientBars.length, 1),
      exportingDashboard,
    );
    const orderedBars = [...sufficientBars, ...insufficientBars];

    const columns: DashboardWiBar[][] = Array.from({ length: cols }, () => []);
    if (orderedBars.length) {
      const rowsPerCol = Math.ceil(orderedBars.length / cols) || 1;
      let index = 0;
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rowsPerCol && index < orderedBars.length; r++) {
          columns[c].push(orderedBars[index++]);
        }
      }
    }

    const renderBar = (bar: DashboardWiBar, opts?: { all?: boolean }) => {
      const isAll = Boolean(opts?.all);
      const isInsufficient = Boolean(bar.insufficientData) && !isAll;
      const pct = isInsufficient ? 0 : clamp((bar.wellbeingIndex / 10) * 100, 0, 100);
      const fill = wiGaugeBarColor(bar.wellbeingIndex);
      const tip = isInsufficient
        ? `${bar.label} — insufficient data (n=${bar.totalCount ?? 0} ≤ 10)`
        : bar.label;
      return (
        <div
          key={isAll ? "__all__" : `${bar.label}-${isInsufficient ? "insuff" : "ok"}`}
          className={`relative h-7 min-h-[1.75rem] w-full shrink-0 overflow-hidden rounded-md ${
            isAll ? "ring-2 ring-sky-600 shadow-md ring-offset-2 ring-offset-sky-50" : ""
          }`}
          style={{
            background: isAll ? "#e0f2fe" : isInsufficient ? "transparent" : "#e2e8f0",
          }}
          data-export-wi-bar={isAll ? undefined : "true"}
          data-export-wi-all-bar={isAll ? "true" : undefined}
        >
          {!isInsufficient ? (
            <div
              className="absolute inset-y-0 left-0 transition-all"
              style={{
                width: `${pct}%`,
                background: fill,
              }}
            />
          ) : null}
          <span
            className={`absolute left-2.5 top-1/2 z-10 max-w-[48%] -translate-y-1/2 truncate ${
              isInsufficient ? "text-slate-600" : "text-slate-800"
            } ${isAll ? "text-[12px] font-bold" : "text-[11px] font-semibold"}`}
            title={tip}
            data-export-wi-bar-label="true"
          >
            {bar.label}
          </span>
          <span
            className={`absolute right-2 top-1/2 z-10 max-w-[48%] -translate-y-1/2 truncate text-right font-bold tabular-nums ${
              isInsufficient ? "text-[10px] text-slate-500" : "text-[11px] text-slate-800"
            } ${isAll ? "!text-[12px]" : ""}`}
            data-export-wi-bar-value="true"
            title={tip}
          >
            {isInsufficient ? "Insufficient data" : bar.wellbeingIndex.toFixed(1)}
          </span>
        </div>
      );
    };

    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2" data-export-wi-panel="true">
        <div
          className="shrink-0 rounded-md bg-sky-50/80 px-2 pb-5 pt-5"
          data-export-wi-all-wrap="true"
        >
          <div className="flex justify-center" data-export-wi-all-row="true">
            <div
              className="min-w-0"
              style={{
                width: `calc((100% - ${(cols - 1) * 0.5}rem) / ${cols})`,
              }}
            >
              {renderBar(allBar, { all: true })}
            </div>
          </div>
        </div>
        <div
          className="flex min-h-0 flex-1 gap-2 overflow-y-auto"
          data-export-wi-bars="true"
          data-export-wi-cols={String(cols)}
        >
          {orderedBars.length ? (
            columns.map((colBars, colIdx) => (
              <div
                key={`wi-col-${colIdx}`}
                className="flex min-w-0 flex-1 flex-col gap-2"
                data-export-wi-col="true"
              >
                {colBars.map((bar) => renderBar(bar))}
              </div>
            ))
          ) : (
            <p className="w-full py-6 text-center text-xs text-slate-400">{emptyLabel}</p>
          )}
        </div>
      </div>
    );
  };

  /** Rolling 6-month window ending at selected month (same as trend charts). */
  const sixMonthWindow = useMemo(() => {
    if (selectedMonth == null) return [] as Array<{ year: number; month: number }>;
    return monthsEndingAt(year, selectedMonth, 6);
  }, [year, selectedMonth]);

  const inSixMonthWindow = useCallback(
    (rowYear: number, rowMonth: number) =>
      sixMonthWindow.some((slot) => slot.year === rowYear && slot.month === rowMonth),
    [sixMonthWindow],
  );

  /** Effectiveness over rolling 6 months of helpful / not-helpful feedback. */
  const effectiveness = useMemo(() => {
    let helpful = 0;
    let notHelpful = 0;
    for (const row of wellbeingRows) {
      if (!inSixMonthWindow(row.year, row.month)) continue;
      helpful += row.helpful || 0;
      notHelpful += row.notHelpful || 0;
    }
    const total = helpful + notHelpful;
    return {
      helpful,
      notHelpful,
      pct: total > 0 ? Number(((helpful / total) * 100).toFixed(1)) : null,
    };
  }, [wellbeingRows, inSixMonthWindow]);

  /** App star rating count over the same rolling 6 months (Type 4 companion to Effectiveness). */
  const starRatingCount = useMemo(() => {
    let count = 0;
    for (const row of wellbeingRows) {
      if (!inSixMonthWindow(row.year, row.month)) continue;
      const n = row.starRatingCount || 0;
      // Guard: only count when a valid 1–5 average is present (same filter as tables).
      if (row.starRating == null || n <= 0 || row.starRating < 1 || row.starRating > 5) continue;
      count += n;
    }
    return count;
  }, [wellbeingRows, inSixMonthWindow]);

  /** Personalize adoption over rolling 6 months vs filtered MAU active users. */
  const personalize = useMemo(() => {
    let users = 0;
    for (const row of featureRows) {
      if (!inSixMonthWindow(row.year, row.month)) continue;
      const key = String(row.page || "")
        .trim()
        .toLowerCase();
      if (key !== "personalize") continue;
      users += row.usersWithFeature || 0;
    }
    // Prefer Period MAU (selected months + filters); fall back to Lifetime MAU.
    const active = selectedPeriodMau.active > 0 ? selectedPeriodMau.active : mau.active;
    const rawPct = active > 0 ? (users / active) * 100 : null;
    const pct = rawPct == null ? null : Number(Math.min(rawPct, 100).toFixed(1));
    return { users, active, pct };
  }, [featureRows, inSixMonthWindow, selectedPeriodMau.active, mau.active]);

  const latestLabel = selectedMonth ? MONTH_SHORT[selectedMonth - 1] : "—";

  const handleExportDashboard = useCallback(async () => {
    if (!dashboardExportRef.current || exportingDashboard) return;
    // Flush so Type 3 switches to 4 export columns before the first capture.
    flushSync(() => {
      setExportingDashboard(true);
    });

    // Fixed 16:9 capture + page — Type 3 fits all bars inside this size (no page growth).
    // Keep density modest: Type 3 captures 3 pages; 3× @ 1920 was OOM-killing the Chrome tab.
    const exportWidth = 1600;
    const isType3Likely = Boolean(
      dashboardExportRef.current?.querySelector("[data-export-dept-wi], [data-export-location-wi]"),
    );
    const isType4Likely = Boolean(
      dashboardExportRef.current?.querySelector("[data-export-risks-trend]"),
    );
    // Type 4: page 1 = charts + first Highlights; page 2 = second Highlights only.
    const exportHeight = isType4Likely ? 1000 : 900;
    const pixelRatio = isType3Likely || isType4Likely ? 1.25 : 2;
    const pageWmm = 338.67;
    const pageHmm = isType4Likely ? 211.875 : 190.5;

    // Wait for layout after the flushed Type 3 column switch.
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });

    const node = dashboardExportRef.current;
    if (!node) {
      setExportingDashboard(false);
      return;
    }

    const prev = {
      width: node.style.width,
      maxWidth: node.style.maxWidth,
      height: node.style.height,
      minHeight: node.style.minHeight,
      display: node.style.display,
      flexDirection: node.style.flexDirection,
      boxSizing: node.style.boxSizing,
      overflow: node.style.overflow,
      padding: node.style.padding,
    };

    try {
      // Only snapshot each node once (first = pre-export). Re-remembering the same
      // node after PDF tweaks would restore those tweaks and scatter the live UI.
      const restoreChildren: Array<{ el: HTMLElement; cssText: string }> = [];
      const rememberedEls = new WeakSet<HTMLElement>();
      const remember = (el: HTMLElement) => {
        if (rememberedEls.has(el)) return;
        rememberedEls.add(el);
        restoreChildren.push({ el, cssText: el.style.cssText });
      };

      const mainRow = node.querySelector<HTMLElement>("[data-export-main-row]");
      const midCol = node.querySelector<HTMLElement>("[data-export-mid-col]");
      const leftCol = node.querySelector<HTMLElement>("[data-export-left-col]");
      const rightCol = node.querySelector<HTMLElement>("[data-export-right-col]");
      const mauPanel = node.querySelector<HTMLElement>("[data-export-mau]");
      const featuresPanel = node.querySelector<HTMLElement>("[data-export-features]");
      const deptWiPanel = node.querySelector<HTMLElement>("[data-export-dept-wi]");
      const locationWiPanel = node.querySelector<HTMLElement>("[data-export-location-wi]");
      const bottomRow = node.querySelector<HTMLElement>("[data-export-bottom-row]");
      const bottomPanels = Array.from(
        node.querySelectorAll<HTMLElement>("[data-export-bottom-panel]"),
      );
      const highlightsPage1 = node.querySelector<HTMLElement>('[data-export-highlights-page="1"]');
      const highlightsPage2 = node.querySelector<HTMLElement>('[data-export-highlights-page="2"]');
      const isType3Export = Boolean(deptWiPanel || locationWiPanel);

      node.style.width = `${exportWidth}px`;
      node.style.maxWidth = `${exportWidth}px`;
      node.style.height = `${exportHeight}px`;
      node.style.minHeight = `${exportHeight}px`;
      node.style.display = "flex";
      node.style.flexDirection = "column";
      node.style.boxSizing = "border-box";
      node.style.overflow = "hidden";
      node.style.padding = "12px";

      node.querySelectorAll<HTMLElement>("[data-export-hide-header]").forEach((header) => {
        remember(header);
        header.style.display = "none";
      });

      // PDF-only layout:
      // - Left/right columns lock to middle stack height
      // - Highlights grows to fill remaining 16:9 height
      // - Type 3: two pages — Department (4-col), then Location (4-col)
      // - Type 4: mid = Risks/Drivers + two trend panels · right = Features/Personalize/Effectiveness

      if (mainRow) {
        remember(mainRow);
        mainRow.style.minHeight = "0";
        // Stretch columns so mid/right bottoms can align.
        mainRow.style.alignItems = "stretch";
        mainRow.style.display = "grid";
        mainRow.style.gap = "12px";
        if (isType3Export) {
          mainRow.style.flex = "1 1 auto";
          mainRow.style.height = "100%";
          mainRow.style.minHeight = "0";
          // One panel per page (full width); toggled below.
          mainRow.style.gridTemplateColumns = "minmax(0, 1fr)";
        } else {
          mainRow.style.flex = "0 0 auto";
          // PDF widths: Wellbeing/MAU 30% | Risks/Drivers/(Effectiveness|Trend) 40% | Features+bottom 30%
          // Use fr so gap doesn't push past 100% width.
          mainRow.style.gridTemplateColumns = "minmax(0, 30fr) minmax(0, 40fr) minmax(0, 30fr)";
        }
      }
      if (mauPanel) {
        remember(mauPanel);
        mauPanel.style.flex = "1 1 auto";
        mauPanel.style.minHeight = "0";
        mauPanel.style.display = "flex";
        mauPanel.style.flexDirection = "column";
      }
      if (featuresPanel) {
        remember(featuresPanel);
        featuresPanel.style.flex = "1 1 auto";
        featuresPanel.style.minHeight = "0";
        featuresPanel.style.display = "flex";
        featuresPanel.style.flexDirection = "column";
      }
      if (leftCol) {
        remember(leftCol);
        leftCol.style.display = "flex";
        leftCol.style.flexDirection = "column";
        leftCol.style.minHeight = "0";
        leftCol.style.overflow = "hidden";
        leftCol.style.width = "auto";
        leftCol.style.maxWidth = "none";
        leftCol.style.gridColumn = "1 / 2"; // override Tailwind col-span-*
        if (isType3Export) {
          leftCol.style.height = "100%";
          leftCol.style.flex = "1 1 auto";
        }
      }
      if (midCol) {
        remember(midCol);
        midCol.style.display = "flex";
        midCol.style.flexDirection = "column";
        midCol.style.minHeight = "0";
        midCol.style.width = "auto";
        midCol.style.maxWidth = "none";
        midCol.style.gridColumn = "2 / 3";
      }
      if (rightCol) {
        remember(rightCol);
        rightCol.style.display = "flex";
        rightCol.style.flexDirection = "column";
        rightCol.style.minHeight = "0";
        rightCol.style.overflow = "hidden";
        rightCol.style.width = "auto";
        rightCol.style.maxWidth = "none";
        rightCol.style.gridColumn = isType3Export ? "1 / 2" : "3 / 4";
        if (isType3Export) {
          rightCol.style.height = "100%";
          rightCol.style.flex = "1 1 auto";
        }
      }
      [deptWiPanel, locationWiPanel].forEach((panel) => {
        if (!panel) return;
        remember(panel);
        panel.style.flex = "1 1 auto";
        panel.style.height = "100%";
        panel.style.minHeight = "0";
        panel.style.display = "flex";
        panel.style.flexDirection = "column";
        panel.style.overflow = "hidden";
        const body = panel.querySelector<HTMLElement>(":scope > div:last-child");
        if (body) {
          remember(body);
          body.style.flex = "1 1 auto";
          body.style.minHeight = "0";
          body.style.height = "100%";
          body.style.display = "flex";
          body.style.flexDirection = "column";
          body.style.overflow = "hidden";
        }
      });
      if (bottomRow) {
        remember(bottomRow);
        if (isType3Export) {
          // Type 3 PDF: Highlights shown on page 3 only (toggled in page loop).
          bottomRow.style.display = "none";
        } else {
          bottomRow.style.flex = "1 1 auto";
          bottomRow.style.minHeight = "0";
          bottomRow.style.display = "flex";
          bottomRow.style.flexDirection = "column";
          bottomRow.style.alignItems = "stretch";
        }
      }
      bottomPanels.forEach((panel) => {
        remember(panel);
        panel.style.height = "100%";
        panel.style.minHeight = "0";
        panel.style.display = "flex";
        panel.style.flexDirection = "column";
      });
      // Type 4 page 1: keep first Highlights with charts; second Highlights → page 2.
      if (isType4Likely && highlightsPage2) {
        remember(highlightsPage2);
        highlightsPage2.style.display = "none";
      }
      if (highlightsPage1) remember(highlightsPage1);

      const applyType3BarLayout = (scope: HTMLElement) => {
        const lists = Array.from(scope.querySelectorAll<HTMLElement>("[data-export-wi-bars]"));
        const densestPerCol = Math.max(
          ...lists.map((list) => {
            const count = list.querySelectorAll("[data-export-wi-bar]").length;
            const cols = Math.max(
              1,
              Number(list.getAttribute("data-export-wi-cols") || wiBarColumnCount(count, true)),
            );
            return Math.ceil(count / cols);
          }),
          1,
        );
        const allBarReserve = 72; /* pinned All summary bar + padding + divider */
        const availableBarsH = Math.max(
          200,
          exportHeight - 72 /* header */ - 24 /* padding */ - 52 /* panel chrome */ - allBarReserve,
        );
        const gapPx = densestPerCol > 24 ? 2 : densestPerCol > 16 ? 4 : 6;
        const barH = Math.max(
          12,
          Math.floor((availableBarsH - Math.max(0, densestPerCol - 1) * gapPx) / densestPerCol),
        );
        const fontPx = barH >= 24 ? 12 : barH >= 18 ? 11 : barH >= 14 ? 10 : 9;

        scope.querySelectorAll<HTMLElement>("[data-export-wi-panel]").forEach((panel) => {
          remember(panel);
          panel.style.display = "flex";
          panel.style.flexDirection = "column";
          panel.style.flex = "1 1 auto";
          panel.style.height = "100%";
          panel.style.minHeight = "0";
          panel.style.gap = `${gapPx}px`;
          panel.style.overflow = "hidden";
        });
        scope.querySelectorAll<HTMLElement>("[data-export-wi-all-wrap]").forEach((wrap) => {
          remember(wrap);
          wrap.style.flex = "0 0 auto";
          wrap.style.width = "100%";
          wrap.style.padding = "16px 8px";
          wrap.style.background = "rgba(240, 249, 255, 0.85)";
          wrap.style.borderRadius = "6px";
        });
        scope.querySelectorAll<HTMLElement>("[data-export-wi-all-row]").forEach((row) => {
          remember(row);
          row.style.display = "flex";
          row.style.flexDirection = "row";
          row.style.justifyContent = "center";
          row.style.flex = "0 0 auto";
          row.style.width = "100%";
          const allCols = Math.max(
            1,
            Number(
              row
                .closest("[data-export-wi-panel]")
                ?.querySelector("[data-export-wi-bars]")
                ?.getAttribute("data-export-wi-cols") || "2",
            ),
          );
          const child = row.firstElementChild as HTMLElement | null;
          if (child) {
            remember(child);
            child.style.width = `calc((100% - ${(allCols - 1) * gapPx}px) / ${allCols})`;
            child.style.minWidth = "0";
          }
        });
        scope.querySelectorAll<HTMLElement>("[data-export-wi-all-bar]").forEach((bar) => {
          remember(bar);
          const allH = Math.max(barH + 2, 18);
          bar.style.flex = "0 0 auto";
          bar.style.height = `${allH}px`;
          bar.style.minHeight = `${allH}px`;
          bar.style.maxHeight = `${allH}px`;
          bar.style.width = "100%";
          bar.style.boxShadow = "0 0 0 2px #0284c7";
          bar.style.background = "#e0f2fe";
        });
        lists.forEach((list) => {
          remember(list);
          list.style.display = "flex";
          list.style.flexDirection = "row";
          list.style.alignItems = "stretch";
          list.style.flex = "1 1 auto";
          list.style.height = "100%";
          list.style.minHeight = "0";
          list.style.overflow = "hidden";
          list.style.gap = `${gapPx}px`;
        });
        scope.querySelectorAll<HTMLElement>("[data-export-wi-col]").forEach((col) => {
          remember(col);
          col.style.display = "flex";
          col.style.flexDirection = "column";
          col.style.flex = "1 1 0";
          col.style.minWidth = "0";
          col.style.height = "100%";
          col.style.gap = `${gapPx}px`;
          col.style.overflow = "hidden";
          col.style.justifyContent = "stretch";
        });
        scope.querySelectorAll<HTMLElement>("[data-export-wi-bar]").forEach((bar) => {
          remember(bar);
          bar.style.flex = "1 1 0";
          bar.style.height = `${barH}px`;
          bar.style.minHeight = "0";
          bar.style.maxHeight = `${barH}px`;
          bar.style.flexShrink = "1";
          bar.style.width = "100%";
          bar.style.alignSelf = "stretch";
        });
        scope
          .querySelectorAll<HTMLElement>("[data-export-wi-bar-label], [data-export-wi-bar-value]")
          .forEach((label) => {
            remember(label);
            label.style.fontSize = `${fontPx}px`;
            label.style.fontWeight = "700";
            label.style.setProperty("-webkit-font-smoothing", "antialiased");
            label.style.textRendering = "geometricPrecision";
            if (label.getAttribute("data-export-wi-bar-label") === "true") {
              label.style.maxWidth = "58%";
            }
          });
      };

      // Sanitize once — not on every Type 3 page (that was multiplying work + memory).
      sanitizeLiveTreeColorsForExport(node, remember);

      const captureNodeToJpeg = async () => {
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });
        // JPEG + no second canvas copy — Type 3 does 3 pages; PNG@3x was OOM-killing Chrome.
        return toJpeg(node, {
          cacheBust: true,
          pixelRatio,
          quality: 0.82,
          backgroundColor: "#f8fafc",
          canvasWidth: Math.round(exportWidth * pixelRatio),
          canvasHeight: Math.round(exportHeight * pixelRatio),
          width: exportWidth,
          height: exportHeight,
          skipFonts: true,
          style: {
            width: `${exportWidth}px`,
            maxWidth: `${exportWidth}px`,
            height: `${exportHeight}px`,
            transform: "scale(1)",
            transformOrigin: "top left",
          },
          filter: (el) => {
            if (!(el instanceof HTMLElement)) return true;
            return el.getAttribute("data-export-ignore") !== "true";
          },
        });
      };

      const yieldToBrowser = () =>
        new Promise<void>((resolve) => {
          window.setTimeout(() => resolve(), 80);
        });

      try {
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });

        // Lock left/right columns to the middle stack height (Effectiveness bottom).
        if (!isType3Export && midCol && leftCol && rightCol) {
          const midHeight = Math.ceil(midCol.getBoundingClientRect().height);
          if (midHeight > 0) {
            leftCol.style.height = `${midHeight}px`;
            rightCol.style.height = `${midHeight}px`;
          }
        }

        const pdf = new jsPDF({
          orientation: "landscape",
          unit: "mm",
          format: [pageWmm, pageHmm],
          compress: true,
        });

        if (isType3Export) {
          // Page 1: Department · Page 2: Location · Page 3: Highlights
          // (Web DOM is Location | Department; export order stays Department first.)
          const deptCol =
            deptWiPanel?.closest<HTMLElement>("[data-export-left-col], [data-export-right-col]") ??
            null;
          const locationCol =
            locationWiPanel?.closest<HTMLElement>(
              "[data-export-left-col], [data-export-right-col]",
            ) ?? null;
          const chartPages: Array<{ show: HTMLElement | null; hide: HTMLElement | null }> = [
            { show: deptCol, hide: locationCol },
            { show: locationCol, hide: deptCol },
          ].filter((p) => p.show);

          for (let pageIdx = 0; pageIdx < chartPages.length; pageIdx++) {
            const { show, hide } = chartPages[pageIdx];
            if (bottomRow) bottomRow.style.display = "none";
            if (mainRow) {
              mainRow.style.display = "grid";
              mainRow.style.flex = "1 1 auto";
              mainRow.style.height = "100%";
            }
            if (hide) {
              remember(hide);
              hide.style.display = "none";
            }
            if (show) {
              remember(show);
              show.style.display = "flex";
              show.style.flexDirection = "column";
              show.style.height = "100%";
              show.style.flex = "1 1 auto";
              show.style.gridColumn = "1 / 2";
              applyType3BarLayout(show);
            }

            const pageDataUrl = await captureNodeToJpeg();
            if (pageIdx > 0) pdf.addPage([pageWmm, pageHmm], "landscape");
            pdf.addImage(pageDataUrl, "JPEG", 0, 0, pageWmm, pageHmm, undefined, "FAST");

            if (hide) hide.style.display = "flex";
            if (show) show.style.display = "flex";
            await yieldToBrowser();
          }

          // Page 3: Highlights full page
          if (bottomRow) {
            if (mainRow) {
              remember(mainRow);
              mainRow.style.display = "none";
            }
            if (leftCol) leftCol.style.display = "none";
            if (rightCol) rightCol.style.display = "none";
            bottomRow.style.display = "grid";
            bottomRow.style.flex = "1 1 auto";
            bottomRow.style.height = "100%";
            bottomRow.style.minHeight = "0";
            bottomRow.style.alignItems = "stretch";
            bottomPanels.forEach((panel) => {
              panel.style.height = "100%";
              panel.style.minHeight = "0";
              panel.style.display = "flex";
              panel.style.flexDirection = "column";
              panel.style.flex = "1 1 auto";
              panel.style.overflow = "hidden";
            });

            await yieldToBrowser();
            const highlightsPageUrl = await captureNodeToJpeg();
            pdf.addPage([pageWmm, pageHmm], "landscape");
            pdf.addImage(highlightsPageUrl, "JPEG", 0, 0, pageWmm, pageHmm, undefined, "FAST");

            if (mainRow) mainRow.style.display = "grid";
            if (leftCol) leftCol.style.display = "flex";
            if (rightCol) rightCol.style.display = "flex";
            bottomRow.style.display = "none";
          }
        } else if (isType4Likely && highlightsPage2) {
          // Page 1: charts + first Highlights (page-2 panel already hidden above).
          const page1Url = await captureNodeToJpeg();
          pdf.addImage(page1Url, "JPEG", 0, 0, pageWmm, pageHmm, undefined, "FAST");

          // Page 2: second Highlights full page.
          if (mainRow) {
            remember(mainRow);
            mainRow.style.display = "none";
          }
          if (leftCol) {
            remember(leftCol);
            leftCol.style.display = "none";
          }
          if (midCol) {
            remember(midCol);
            midCol.style.display = "none";
          }
          if (rightCol) {
            remember(rightCol);
            rightCol.style.display = "none";
          }
          if (highlightsPage1) {
            remember(highlightsPage1);
            highlightsPage1.style.display = "none";
          }
          if (bottomRow) {
            remember(bottomRow);
            bottomRow.style.display = "flex";
            bottomRow.style.flexDirection = "column";
            bottomRow.style.flex = "1 1 auto";
            bottomRow.style.height = "100%";
            bottomRow.style.minHeight = "0";
            bottomRow.style.alignItems = "stretch";
          }
          highlightsPage2.style.display = "flex";
          highlightsPage2.style.flex = "1 1 auto";
          highlightsPage2.style.height = "100%";
          highlightsPage2.style.minHeight = "0";
          highlightsPage2.style.flexDirection = "column";
          const page2Panel = highlightsPage2.querySelector<HTMLElement>(
            "[data-export-bottom-panel]",
          );
          if (page2Panel) {
            remember(page2Panel);
            page2Panel.style.height = "100%";
            page2Panel.style.minHeight = "0";
            page2Panel.style.display = "flex";
            page2Panel.style.flexDirection = "column";
            page2Panel.style.flex = "1 1 auto";
            page2Panel.style.overflow = "hidden";
          }

          await yieldToBrowser();
          const page2Url = await captureNodeToJpeg();
          pdf.addPage([pageWmm, pageHmm], "landscape");
          pdf.addImage(page2Url, "JPEG", 0, 0, pageWmm, pageHmm, undefined, "FAST");
        } else {
          const pageDataUrl = await captureNodeToJpeg();
          pdf.addImage(pageDataUrl, "JPEG", 0, 0, pageWmm, pageHmm, undefined, "FAST");
        }

        pdf.save(buildWellbeingDashboardExportName(platformName, tenantName));
      } finally {
        // Reverse so later page-loop tweaks cannot stick if anything was snapshotted twice.
        for (let i = restoreChildren.length - 1; i >= 0; i--) {
          const { el, cssText } = restoreChildren[i];
          el.style.cssText = cssText;
        }
      }
    } catch (e) {
      console.error("Wellbeing Dashboard export failed:", e);
      const message = e instanceof Error ? e.message : String(e);
      window.alert(`Wellbeing Dashboard export failed: ${message}`);
    } finally {
      node.style.width = prev.width;
      node.style.maxWidth = prev.maxWidth;
      node.style.height = prev.height;
      node.style.minHeight = prev.minHeight;
      node.style.display = prev.display;
      node.style.flexDirection = prev.flexDirection;
      node.style.boxSizing = prev.boxSizing;
      node.style.overflow = prev.overflow;
      node.style.padding = prev.padding;
      // Drop export column layout after styles are restored so the web UI does not keep PDF flex/heights.
      setExportingDashboard(false);
    }
  }, [exportingDashboard, year, latestLabel, platformName, tenantName]);

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3 md:p-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
          <span className="font-medium">Chart</span>
          <select
            value={chartType}
            onChange={(e) => setChartType(e.target.value as DashboardChartType)}
            className="h-8 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-800 outline-none focus:border-sky-400"
            title="Select dashboard chart layout"
          >
            {CHART_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          loading={exportingDashboard}
          onClick={handleExportDashboard}
          className="!h-8 !px-3 !text-[11px]"
          title="Export dashboard charts as 16:9 landscape PDF"
        >
          Export PDF
        </Button>
      </div>
      <div className="overflow-x-auto">
        <div ref={dashboardExportRef} className="min-w-[1400px] space-y-3 bg-slate-50/80 p-3">
          <div className="relative flex items-center rounded-md border border-sky-300/80 bg-gradient-to-r from-sky-50 to-white px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- plain img captures reliably in PDF export */}
              <img
                src="/logo.png"
                alt="Joye"
                width={36}
                height={36}
                className="h-9 w-9 shrink-0 object-contain"
              />
              <p className="text-sm font-semibold text-slate-800">Joye Insights</p>
            </div>
            {!isType3 ? (
              <p
                className="pointer-events-none absolute left-1/2 top-1/2 max-w-[46%] -translate-x-1/2 -translate-y-1/2 truncate text-center text-xs text-slate-500"
                title={`Departments: ${departmentsLabel} · Locations: ${locationsLabel}`}
              >
                <span className="font-bold text-slate-600">Departments:</span> {departmentsLabel}
                <span className="mx-2 text-slate-300">|</span>
                <span className="font-bold text-slate-600">Locations:</span> {locationsLabel}
              </p>
            ) : null}
            <p className="ml-auto shrink-0 text-xs text-slate-500">
              <span className="font-bold">Period:</span> {monthsTenure}
            </p>
          </div>
          {isType3 ? (
            <div
              className="grid h-[min(36rem,70vh)] min-h-[28rem] gap-3"
              style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)" }}
              data-export-main-row
            >
              <div className="flex min-h-0 min-w-0 flex-col" data-export-left-col>
                <Panel
                  label="By Location"
                  info={CHART_INFO.byLocation}
                  className="h-full min-h-0"
                  exportAttr="location-wi"
                >
                  {renderWiBars(locationWiBars, "No location wellbeing data for selection")}
                </Panel>
              </div>
              <div className="flex min-h-0 min-w-0 flex-col" data-export-right-col>
                <Panel
                  label="By Department"
                  info={CHART_INFO.byDepartment}
                  className="h-full min-h-0"
                  exportAttr="dept-wi"
                >
                  {renderWiBars(departmentWiBars, "No department wellbeing data for selection")}
                </Panel>
              </div>
            </div>
          ) : (
            <div
              className="grid gap-3"
              style={{ gridTemplateColumns: "minmax(0, 30fr) minmax(0, 40fr) minmax(0, 30fr)" }}
              data-export-main-row
            >
              {/* Left: Wellbeing Index + MAU (30%) */}
              <div className="flex min-w-0 flex-col gap-3" data-export-left-col>
                <Panel
                  label="WELLBEING INDEX"
                  info={CHART_INFO.wellbeingIndex}
                  className="!overflow-visible"
                >
                  <div className="relative mb-1 pr-5">
                    <div className="flex items-start justify-center gap-10">
                      <SemiGauge value={latestWellbeing} caption={latestLabel} />
                      <SemiGauge value={periodWellbeingAvg} caption="Period" />
                    </div>
                    <AreaTrend points={sixMonthTrendPoints} valueDomain="wellbeing" />
                    <p className="absolute right-0 top-1/2 -translate-y-1/2 rotate-180 text-[10px] font-medium tracking-wide text-emerald-800 [writing-mode:vertical-rl]">
                      &gt;6 is good. &gt;7 is ideal.
                    </p>
                  </div>
                  <p className="pt-3 text-center text-[10px] font-medium leading-relaxed text-slate-500">
                    Consolidated unit of Wellbeing across Stress, Anxiety, Irritability, Motivation,
                    Relationships, Optimism and Psychological Safety
                  </p>
                </Panel>

                <Panel
                  label="Monthly Active Users (MAU)"
                  info={CHART_INFO.mau}
                  className="flex-1 !overflow-visible"
                  exportAttr="mau"
                >
                  <div className="mb-2 space-y-1 text-[11px] text-slate-700">
                    <div
                      className={`grid gap-x-1 ${showMauActivePctAndEnabled ? "grid-cols-5" : "grid-cols-3"}`}
                    >
                      {(showMauActivePctAndEnabled
                        ? ["Active Users", "Active %", "Repeat Users", "Repeat %", "Enabled"]
                        : ["Active Users", "Repeat Users", "Repeat %"]
                      ).map((label) => (
                        <p
                          key={label}
                          className="text-center text-[9px] font-normal uppercase leading-tight text-slate-600"
                        >
                          {label}
                        </p>
                      ))}
                    </div>
                    <div className={`relative ${chartType === "type1b" ? "" : "pl-3"}`}>
                      {chartType !== "type1b" ? (
                        <p className="absolute left-0 top-1/2 -translate-y-1/2 rotate-180 text-[8px] font-medium tracking-wide text-slate-500 [writing-mode:vertical-rl]">
                          {mauLifetimeLabel}
                        </p>
                      ) : null}
                      <div
                        className={`grid gap-x-1 ${showMauActivePctAndEnabled ? "grid-cols-5" : "grid-cols-3"}`}
                      >
                        <p className="text-center font-bold tabular-nums">
                          {mau.active.toLocaleString()}
                        </p>
                        {showMauActivePctAndEnabled ? (
                          <p className="text-center font-bold tabular-nums">
                            {mau.pct == null ? "—" : `${mau.pct}%`}
                          </p>
                        ) : null}
                        <p className="text-center font-bold tabular-nums">
                          {mau.repeat.toLocaleString()}
                        </p>
                        <p className="text-center font-bold tabular-nums">
                          {mau.repeatPct == null ? "—" : `${mau.repeatPct}%`}
                        </p>
                        {showMauActivePctAndEnabled ? (
                          <p className="text-center font-bold tabular-nums">
                            {mau.registered.toLocaleString()}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    {showMauPeriodRow ? (
                      <div className="relative mt-2.5 border-t border-slate-100 pt-2.5 pl-3">
                        <p className="absolute left-0 top-1/2 -translate-y-1/2 rotate-180 text-[8px] font-medium tracking-wide text-slate-500 [writing-mode:vertical-rl]">
                          Period
                        </p>
                        <div
                          className={`grid gap-x-1 ${showMauActivePctAndEnabled ? "grid-cols-5" : "grid-cols-3"}`}
                        >
                          <p className="text-center font-bold tabular-nums">
                            {selectedPeriodMau.active.toLocaleString()}
                          </p>
                          {showMauActivePctAndEnabled ? (
                            <p className="text-center font-bold tabular-nums">
                              {selectedPeriodMau.pct == null ? "—" : `${selectedPeriodMau.pct}%`}
                            </p>
                          ) : null}
                          <p className="text-center font-bold tabular-nums">
                            {selectedPeriodMau.repeat.toLocaleString()}
                          </p>
                          <p className="text-center font-bold tabular-nums">
                            {selectedPeriodMau.repeatPct == null
                              ? "—"
                              : `${selectedPeriodMau.repeatPct}%`}
                          </p>
                          {showMauActivePctAndEnabled ? (
                            <p className="text-center font-bold tabular-nums">
                              {selectedPeriodMau.registered.toLocaleString()}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                  </div>
                  <AreaTrend points={mauSixMonthTrendPoints} />
                </Panel>
              </div>

              {/* Middle: Risks + Drivers; Type 4 swaps Effectiveness for risk/driver trends */}
              <div className="flex min-h-0 min-w-0 flex-col gap-1.5" data-export-mid-col>
                <Panel
                  label="RISKS"
                  info={CHART_INFO.risks}
                  className="flex-1"
                  headerClassName="!pb-1 !pt-2"
                  contentClassName="!pb-2"
                >
                  <ZoneMeterGroup
                    avgCaption="Average score"
                    avgHint="<5 is good, <4 is ideal"
                    pctCaption="% of Higher Risk users (score >7)"
                    avgMarkers={[
                      { at: avgScoreBarPct(4), color: "#16a34a", label: "4" },
                      { at: avgScoreBarPct(7), color: "#dc2626", label: "7" },
                    ]}
                    avgZones={[
                      { label: "Ideal", color: "#16a34a" },
                      { label: "Cautiously Neutral", color: "#a16207" },
                      { label: "Needs Attention", color: "#dc2626" },
                    ]}
                    items={[
                      {
                        title: "Burnout Risk",
                        avgScore: categoryScores.burnoutRisk.score,
                        avgColor: riskAvgBarColor(categoryScores.burnoutRisk.score),
                        pctAtOrAbove7: categoryScores.burnoutRisk.pctAtOrAbove7,
                        pctColor: riskPctBarColor(categoryScores.burnoutRisk.pctAtOrAbove7),
                        description: "Metric of Workload, Pressure & Low Self-care",
                      },
                      {
                        title: "Stress",
                        avgScore: categoryScores.stress.score,
                        avgColor: riskAvgBarColor(categoryScores.stress.score),
                        pctAtOrAbove7: categoryScores.stress.pctAtOrAbove7,
                        pctColor: riskPctBarColor(categoryScores.stress.pctAtOrAbove7),
                        description: "Metric of Stress, Anxiety & Irritability",
                      },
                    ]}
                    markers={[
                      { at: 33.3, color: "#a16207", label: "33.3%" },
                      { at: 66.6, color: "#dc2626", label: "66.6%" },
                    ]}
                    zones={[
                      { label: "Caution", color: "#a16207" },
                      { label: "Urgent", color: "#f87171" },
                      { label: "Crisis", color: "#dc2626" },
                    ]}
                  />
                </Panel>

                <Panel
                  label="DRIVERS"
                  info={CHART_INFO.drivers}
                  className="flex-1"
                  headerClassName="!pb-1 !pt-2"
                  contentClassName="!pb-2"
                >
                  <ZoneMeterGroup
                    avgCaption="Average score"
                    avgHint=">6 is good. >7 is ideal"
                    pctCaption="% of More Driven users (score >7)"
                    avgMarkers={[
                      { at: avgScoreBarPct(4), color: "#dc2626", label: "4" },
                      { at: avgScoreBarPct(7), color: "#16a34a", label: "7" },
                    ]}
                    avgZones={[
                      { label: "Needs Attention", color: "#dc2626" },
                      { label: "Cautiously Neutral", color: "#a16207" },
                      { label: "Ideal", color: "#16a34a" },
                    ]}
                    items={[
                      {
                        title: "Belonging",
                        avgScore: categoryScores.belonging.score,
                        avgColor: driverAvgBarColor(categoryScores.belonging.score),
                        pctAtOrAbove7: categoryScores.belonging.pctAtOrAbove7,
                        pctColor: driverPctBarColor(categoryScores.belonging.pctAtOrAbove7),
                        description:
                          "Metric of Good Relationships, Psychological Safety & Loneliness (inverse)",
                      },
                      {
                        title: "Energy",
                        avgScore: categoryScores.energy.score,
                        avgColor: driverAvgBarColor(categoryScores.energy.score),
                        pctAtOrAbove7: categoryScores.energy.pctAtOrAbove7,
                        pctColor: driverPctBarColor(categoryScores.energy.pctAtOrAbove7),
                        description: "Metric of Motivation & Positivity",
                      },
                    ]}
                    markers={[
                      { at: 33.3, color: "#a16207", label: "33.3%" },
                      { at: 66.6, color: "#16a34a", label: "66.6%" },
                    ]}
                    zones={[
                      { label: "Concern", color: "#a16207" },
                      { label: "Positive", color: "#65a30d" },
                      { label: "Excellent", color: "#16a34a" },
                    ]}
                  />
                </Panel>

                {isType4 ? (
                  <Panel
                    label="TRENDS"
                    info={CHART_INFO.trends}
                    className="shrink-0 !overflow-visible"
                    titleClassName="text-[14px]"
                    headerClassName="!pb-0.5 !pt-2"
                    exportAttr="risks-trend"
                  >
                    <div className="grid grid-cols-2 gap-3">
                      <div className="min-w-0">
                        <AreaTrend
                          points={riskTrendPoints}
                          valueDomain="wellbeing"
                          stroke={riskTrendColor}
                          fill={riskTrendColor}
                          pointFill={riskTrendColor}
                          showMonthLabels
                          compact
                        />
                        <p className="mt-0.5 text-center text-[11px] font-semibold tracking-wide text-slate-700">
                          Risks
                        </p>
                      </div>
                      <div className="min-w-0">
                        <AreaTrend
                          points={driverTrendPoints}
                          valueDomain="wellbeing"
                          stroke={driverTrendColor}
                          fill={driverTrendColor}
                          pointFill={driverTrendColor}
                          showMonthLabels
                          compact
                        />
                        <p className="mt-0.5 text-center text-[11px] font-semibold tracking-wide text-slate-700">
                          Drivers
                        </p>
                      </div>
                    </div>
                  </Panel>
                ) : (
                  <Panel
                    label="Effectiveness"
                    info={CHART_INFO.effectiveness}
                    className="min-h-[6.75rem] shrink-0"
                    exportAttr="effectiveness"
                  >
                    <div className="flex h-full flex-col justify-center space-y-1.5">
                      {effectiveness.pct == null ? (
                        <div className="flex h-10 items-center justify-center rounded-md bg-slate-100 px-2">
                          <p className="text-center text-[11px] font-medium italic text-slate-500">
                            {INSUFFICIENT_DATA_LABEL}
                          </p>
                        </div>
                      ) : (
                        <>
                          <div className="flex h-3 overflow-hidden rounded-sm bg-slate-100">
                            <div
                              className="h-full transition-all"
                              style={{
                                width: `${effectiveness.pct}%`,
                                background: "#16A34A",
                              }}
                              title={`Helpful: ${effectiveness.helpful.toLocaleString()}`}
                            />
                            <div
                              className="h-full transition-all"
                              style={{
                                width: `${100 - effectiveness.pct}%`,
                                background: "#f87171",
                              }}
                              title={`Not Helpful: ${effectiveness.notHelpful.toLocaleString()}`}
                            />
                          </div>
                          <div className="grid grid-cols-3 items-center gap-1 text-[10px] text-slate-500">
                            <span className="inline-flex items-center gap-1 justify-self-start">
                              <span
                                className="h-2 w-2 rounded-sm"
                                style={{ background: "#16A34A" }}
                              />
                              Helpful{" "}
                              <span className="font-semibold text-slate-700">
                                {effectiveness.helpful.toLocaleString()}
                              </span>
                            </span>
                            <span className="justify-self-center text-[11px] font-semibold text-slate-800">
                              {`${effectiveness.pct}%`}
                            </span>
                            <span className="inline-flex items-center gap-1 justify-self-end">
                              <span
                                className="h-2 w-2 rounded-sm"
                                style={{ background: "#f87171" }}
                              />
                              Not Helpful{" "}
                              <span className="font-semibold text-slate-700">
                                {effectiveness.notHelpful.toLocaleString()}
                              </span>
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  </Panel>
                )}
              </div>

              {/* Right: Top Features; Type 4 stacks Personalize + Effectiveness under Features */}
              <div className="flex min-h-0 min-w-0 flex-col gap-3" data-export-right-col>
                <Panel
                  label="Top Features"
                  info={CHART_INFO.topFeatures}
                  className="flex-1"
                  exportAttr="features"
                >
                  {topFeatures.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-400">
                      No feature usage for selection
                    </p>
                  ) : (
                    <div className="flex h-full flex-col justify-between gap-2">
                      {topFeatures.map((f) => {
                        // True proportional width vs top feature (no min clamp — that made post-#1 bars look identical).
                        const pct =
                          maxFeatureUsers > 0
                            ? clamp((f.users / maxFeatureUsers) * 100, 0, 100)
                            : 0;
                        return (
                          <div
                            key={f.page}
                            className="relative h-7 overflow-hidden rounded-md"
                            style={{ background: "#e2e8f0" }}
                          >
                            <div
                              className="absolute inset-y-0 left-0 transition-all"
                              style={{
                                width: `${pct}%`,
                                background: FEATURE_BAR_COLOR,
                              }}
                            />
                            <span
                              className="absolute left-2.5 top-1/2 z-10 max-w-[55%] -translate-y-1/2 truncate text-[11px] font-semibold"
                              style={{ color: FEATURE_BAR_TEXT }}
                              title={f.label}
                            >
                              {f.label}
                            </span>
                            <span
                              className="absolute right-2 top-1/2 z-10 -translate-y-1/2 text-[11px] font-bold tabular-nums"
                              style={{ color: FEATURE_BAR_TEXT }}
                            >
                              {f.users.toLocaleString()}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Panel>

                <Panel
                  label="Personalize"
                  info={CHART_INFO.personalize}
                  className={isType4 ? "min-h-[5.5rem] shrink-0" : "min-h-[6.75rem] shrink-0"}
                  exportAttr="personalize"
                >
                  <div className="flex h-full flex-col justify-center space-y-1.5">
                    {personalize.pct == null ? (
                      <div className="flex h-7 items-center justify-center rounded-md bg-slate-100 px-2">
                        <p className="text-center text-[11px] font-medium italic text-slate-500">
                          {INSUFFICIENT_DATA_LABEL}
                        </p>
                      </div>
                    ) : (
                      <>
                        <div
                          className="relative h-7 overflow-hidden rounded-md"
                          style={{ background: "#e2e8f0" }}
                        >
                          <div
                            className="absolute inset-y-0 left-0 transition-all"
                            style={{
                              width: `${Math.max(clamp(personalize.pct, 0, 100), 18)}%`,
                              background: FEATURE_BAR_COLOR,
                            }}
                          />
                          <span
                            className="absolute left-2.5 top-1/2 z-10 -translate-y-1/2 whitespace-nowrap text-[10px] font-bold uppercase tracking-wide"
                            style={{ color: FEATURE_BAR_TEXT }}
                          >
                            Personalize
                          </span>
                          <span
                            className="absolute right-2 top-1/2 z-20 -translate-y-1/2 text-[11px] font-bold tabular-nums"
                            style={{ color: FEATURE_BAR_TEXT }}
                          >
                            {`${personalize.pct}% · ${personalize.users.toLocaleString()}`}
                          </span>
                        </div>
                        <p className="text-right text-[10px] text-slate-500">
                          % of users - no. of users
                        </p>
                      </>
                    )}
                  </div>
                </Panel>

                {isType4 ? (
                  <div className="grid min-h-[5.5rem] shrink-0 grid-cols-4 gap-1.5">
                    <Panel
                      label="Effectiveness"
                      info={CHART_INFO.effectiveness}
                      className="col-span-3 min-h-[5.5rem]"
                      exportAttr="effectiveness"
                    >
                      <div className="flex h-full flex-col justify-center space-y-1.5">
                        {effectiveness.pct == null ? (
                          <div className="flex h-8 items-center justify-center rounded-md bg-slate-100 px-2">
                            <p className="text-center text-[11px] font-medium italic text-slate-500">
                              {INSUFFICIENT_DATA_LABEL}
                            </p>
                          </div>
                        ) : (
                          <>
                            <div className="flex h-3 overflow-hidden rounded-sm bg-slate-100">
                              <div
                                className="h-full transition-all"
                                style={{
                                  width: `${effectiveness.pct}%`,
                                  background: "#16A34A",
                                }}
                                title={`Helpful: ${effectiveness.helpful.toLocaleString()}`}
                              />
                              <div
                                className="h-full transition-all"
                                style={{
                                  width: `${100 - effectiveness.pct}%`,
                                  background: "#f87171",
                                }}
                                title={`Not Helpful: ${effectiveness.notHelpful.toLocaleString()}`}
                              />
                            </div>
                            <div className="grid grid-cols-3 items-center gap-1 text-[10px] text-slate-500">
                              <span className="inline-flex items-center gap-1 justify-self-start">
                                <span
                                  className="h-2 w-2 rounded-sm"
                                  style={{ background: "#16A34A" }}
                                />
                                Helpful{" "}
                                <span className="font-semibold text-slate-700">
                                  {effectiveness.helpful.toLocaleString()}
                                </span>
                              </span>
                              <span className="justify-self-center text-[11px] font-semibold text-slate-800">
                                {`${effectiveness.pct}%`}
                              </span>
                              <span className="inline-flex items-center gap-1 justify-self-end">
                                <span
                                  className="h-2 w-2 rounded-sm"
                                  style={{ background: "#f87171" }}
                                />
                                Not Helpful{" "}
                                <span className="font-semibold text-slate-700">
                                  {effectiveness.notHelpful.toLocaleString()}
                                </span>
                              </span>
                            </div>
                          </>
                        )}
                      </div>
                    </Panel>

                    <Panel
                      label="Star Rating"
                      info={CHART_INFO.starRatingCount}
                      className="col-span-1 min-h-[5.5rem]"
                      titleClassName="text-[10px]"
                      headerClassName="!pb-1 !pt-2"
                      contentClassName="!pb-2"
                      exportAttr="star-rating-count"
                    >
                      <div className="flex h-full flex-col items-center justify-center gap-0.5">
                        {starRatingCount > 0 ? (
                          <>
                            <p className="text-center text-lg font-bold tabular-nums leading-none text-slate-800">
                              {starRatingCount.toLocaleString()}
                            </p>
                            <p className="text-center text-[9px] font-medium text-slate-500">
                              ratings
                            </p>
                          </>
                        ) : (
                          <p className="text-center text-[11px] font-medium italic text-slate-500">
                            {INSUFFICIENT_DATA_LABEL}
                          </p>
                        )}
                      </div>
                    </Panel>
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {/* Bottom: Highlights — Type 4 gets a second editable section under the first */}
          <div className="flex w-full flex-col gap-1.5" data-export-bottom-row>
            <EditableHighlightsPanel highlightsPage={isType4 ? 1 : undefined} />
            {isType4 ? <EditableHighlightsPanel label="Highlights" highlightsPage={2} /> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
