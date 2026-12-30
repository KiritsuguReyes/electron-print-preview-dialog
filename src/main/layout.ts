// Pure layout maths shared by the preview and the print job.
import type { Edges, LayoutPreferences, PrintSettings } from '../shared/types';

export const MICRONS_PER_INCH = 25_400;
export const MM_PER_INCH = 25.4;
export const CSS_PX_PER_INCH = 96;

const DEFAULT_MARGIN_MM = 10;
const MINIMUM_MARGIN_MM = 6.35;
const ROLL_MAX_WIDTH_MICRONS = 83_000;
/**
 * Generic thermal drivers claim they can print the full width of the roll, but the
 * print head stops about 1 mm short of the right edge and clips the last character.
 */
const ROLL_RIGHT_SAFETY_MM = 1;

export type PartialEdges = { [K in keyof Edges]: number | null };

export const mmToPx = (mm: number): number => (mm / MM_PER_INCH) * CSS_PX_PER_INCH;

export function clamp(value: unknown, min: number, max: number, fallback: number): number {
  if (value === null || value === '' || typeof value === 'boolean') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(Math.max(number, min), max) : fallback;
}

function mapEdges(map: (edge: keyof Edges) => number): Edges {
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    top: round(map('top')),
    right: round(map('right')),
    bottom: round(map('bottom')),
    left: round(map('left')),
  };
}

export function isRoll(paper: { widthMicrons: number; continuous?: boolean }): boolean {
  return !!paper.continuous || paper.widthMicrons <= ROLL_MAX_WIDTH_MICRONS;
}

/**
 * Every mode except `custom` is raised to what the printer can physically reach, so
 * the preview shows the same inset as the paper.
 */
export function resolveMargins(
  preferences: Pick<LayoutPreferences, 'marginMode' | 'customMarginsMm'>,
  hardware: Edges,
  document: PartialEdges,
  roll: boolean,
): Edges {
  const { marginMode, customMarginsMm } = preferences;
  if (marginMode === 'custom') return mapEdges((edge) => clamp(customMarginsMm[edge], 0, 100, 0));

  return mapEdges((edge) => {
    let base: number;
    if (marginMode === 'none') base = 0;
    else if (marginMode === 'minimum') base = MINIMUM_MARGIN_MM;
    else base = document[edge] ?? DEFAULT_MARGIN_MM;
    const safety = roll && edge === 'right' ? ROLL_RIGHT_SAFETY_MM : 0;
    return Math.max(base, hardware[edge], safety);
  });
}

export interface PageRange {
  from: number;
  to: number;
}

/** Turns `1-3,5` into the text `printToPDF` takes and the 0-based ranges `print` takes. */
export function parsePageRange(pages: string): { text?: string; ranges?: PageRange[] } {
  const text = pages.replace(/\s+/g, '');
  if (!/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(text)) return {};
  const ranges = text.split(',').map((part) => {
    const [from = 1, to = from] = part.split('-').map(Number);
    return { from: from - 1, to: to - 1 };
  });
  if (ranges.some(({ from, to }) => from < 0 || to < from)) return {};
  return { text, ranges };
}

/** Counts leaf page objects; the page tree nodes are `/Type /Pages`. */
export function countPdfPages(pdf: Buffer): number {
  return Math.max(pdf.toString('latin1').match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0, 1);
}

const MARGIN_MODES = new Set(['default', 'none', 'minimum', 'custom']);

/** Used on anything read from disk or sent by the dialog. */
export function normalizePreferences(value: unknown): LayoutPreferences {
  const input = (value && typeof value === 'object' ? value : {}) as Partial<LayoutPreferences>;
  const custom: Partial<Edges> = input.customMarginsMm ?? {};
  return {
    marginMode: MARGIN_MODES.has(input.marginMode as string) ? input.marginMode! : 'default',
    customMarginsMm: {
      top: clamp(custom.top, 0, 100, 0),
      right: clamp(custom.right, 0, 100, 0),
      bottom: clamp(custom.bottom, 0, 100, 0),
      left: clamp(custom.left, 0, 100, 0),
    },
    scale: clamp(input.scale, 10, 200, 100),
    customScale: input.customScale === true,
  };
}

export function normalizeSettings(value: PrintSettings): PrintSettings {
  const paper = value.paper;
  return {
    ...normalizePreferences(value),
    destination: String(value.destination),
    pages: String(value.pages ?? 'all'),
    copies: Math.round(clamp(value.copies, 1, 999, 1)),
    color: value.color !== false,
    pagesPerSheet: [1, 2, 4, 6, 9, 16].includes(value.pagesPerSheet) ? value.pagesPerSheet : 1,
    paper: {
      name: String(paper?.name ?? ''),
      widthMicrons: Math.round(clamp(paper?.widthMicrons, 10_000, 5_000_000, 215_900)),
      heightMicrons: Math.round(clamp(paper?.heightMicrons, 0, 20_000_000, 279_400)),
      continuous: paper?.continuous === true,
    },
  };
}
