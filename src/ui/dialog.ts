import { DIALOG_BRIDGE_KEY, PDF_DESTINATION } from '../shared/constants';
import type {
  DialogBridge,
  LayoutPreferences,
  MarginMode,
  Messages,
  Paper,
  PaperHint,
  PaperOptions,
  PrintSettings,
} from '../shared/types';

const RENDER_DEBOUNCE_MS = 250;
const PAGE_RANGE = /^\d+(-\d+)?(,\s*\d+(-\d+)?)*$/;

const api = (window as unknown as Record<string, DialogBridge>)[DIALOG_BRIDGE_KEY]!;

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const select = (id: string) => get<HTMLSelectElement>(id);
const input = (id: string) => get<HTMLInputElement>(id);

const viewer = get<HTMLIFrameElement>('viewer');
const loading = get('loading');
const previewError = get('previewError');
const sheetCount = get('sheetCount');
const destination = select('destination');
const pages = select('pages');
const pageRange = input('pageRange');
const pageRangeError = get('pageRangeError');
const copies = input('copies');
const color = select('color');
const paperSelect = select('paper');
const pagesPerSheet = select('pagesPerSheet');
const margins = select('margins');
const customMargins = get('customMargins');
const marginInputs = {
  top: input('marginTop'),
  right: input('marginRight'),
  bottom: input('marginBottom'),
  left: input('marginLeft'),
};
const scale = select('scale');
const scaleValue = input('scaleValue');
const actionError = get('actionError');
const confirm = get<HTMLButtonElement>('confirm');

let messages: Messages;
let paperHint: PaperHint = 'document';
let papers: Paper[] = [];
let pageCount = 0;
let renderId = 0;
let renderTimer = 0;

const isPdf = () => destination.value === PDF_DESTINATION;

function addOption(target: HTMLSelectElement, value: string, text: string): void {
  target.add(new Option(text, value));
}

function readSettings(): PrintSettings {
  return {
    destination: destination.value,
    pages: pages.value === 'custom' ? pageRange.value.trim() : 'all',
    copies: Number(copies.value) || 1,
    color: color.value === 'color',
    paper: papers[Number(paperSelect.value)]!,
    pagesPerSheet: isPdf() ? 1 : Number(pagesPerSheet.value),
    marginMode: margins.value as MarginMode,
    customMarginsMm: {
      top: Number(marginInputs.top.value),
      right: Number(marginInputs.right.value),
      bottom: Number(marginInputs.bottom.value),
      left: Number(marginInputs.left.value),
    },
    scale: scale.value === 'custom' ? Number(scaleValue.value) || 100 : 100,
    customScale: scale.value === 'custom',
  };
}

function updateSheetCount(): void {
  if (!pageCount) {
    sheetCount.textContent = '';
    return;
  }
  const pdf = isPdf();
  const perSheet = Number(pagesPerSheet.value);
  const count = pdf ? pageCount : Math.ceil(pageCount / perSheet) * (Number(copies.value) || 1);
  const unit = pdf
    ? count === 1 ? messages.pageOne : messages.pageMany
    : count === 1 ? messages.sheetOne : messages.sheetMany;
  sheetCount.textContent = `${count} ${unit}`;
}

function updateVisibility(): void {
  const pdf = isPdf();
  document.querySelectorAll<HTMLElement>('[data-printer-only]').forEach((field) => {
    field.hidden = pdf;
  });
  confirm.textContent = pdf ? messages.save : messages.print;
  pageRange.hidden = pages.value !== 'custom';
  customMargins.hidden = margins.value !== 'custom';
  scaleValue.hidden = scale.value !== 'custom';
}

function showPreviewError(detail?: string): void {
  loading.hidden = true;
  previewError.textContent = detail ? `${messages.previewError} ${detail}` : messages.previewError;
  previewError.hidden = false;
}

function choosePaper({ defaultPaper, preferredPaper }: PaperOptions): number {
  const find = (test: (paper: Paper) => boolean) => papers.findIndex(test);
  const isThermal = (paper: Paper) => paper.widthMicrons >= 45_000 && paper.widthMicrons <= 90_000;
  const candidates = [find((paper) => paper.name === preferredPaper)];

  if (paperHint === 'receipt') {
    candidates.push(
      find((paper) => paper.widthMicrons >= 70_000 && paper.widthMicrons <= 83_000),
      find(isThermal),
    );
  }
  if (defaultPaper) {
    candidates.push(
      find((paper) => paper.name === defaultPaper.name && paper.widthMicrons === defaultPaper.widthMicrons),
    );
  }
  return candidates.find((index) => index >= 0) ?? 0;
}

function applyPreferences(preferences: LayoutPreferences | null): void {
  margins.value = preferences?.marginMode ?? 'default';
  for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
    marginInputs[edge].value = String(preferences?.customMarginsMm[edge] ?? 0);
  }
  scale.value = preferences?.customScale ? 'custom' : 'default';
  scaleValue.value = String(preferences?.scale ?? 100);
}

/** Returns false when the user already picked another destination. */
async function loadPapers(): Promise<boolean> {
  const requested = destination.value;
  const options = await api.getPapers(requested);
  if (requested !== destination.value) return false;

  papers = options.papers;
  paperSelect.replaceChildren();
  papers.forEach((paper, index) => {
    const mm = (microns: number) => Math.round(microns / 100) / 10;
    const size = paper.continuous ? '' : ` (${mm(paper.widthMicrons)} × ${mm(paper.heightMicrons)} mm)`;
    addOption(paperSelect, String(index), paper.name + size);
  });
  paperSelect.value = String(choosePaper(options));
  applyPreferences(options.preferences);
  updateVisibility();
  return true;
}

async function render(): Promise<void> {
  const id = ++renderId;
  pageCount = 0;
  confirm.disabled = true;
  actionError.hidden = true;
  updateSheetCount();

  const invalidRange = pages.value === 'custom' && !PAGE_RANGE.test(pageRange.value.trim());
  pageRangeError.hidden = !invalidRange || !pageRange.value.trim();
  if (invalidRange) {
    loading.hidden = true;
    return;
  }

  previewError.hidden = true;
  loading.hidden = false;
  const result = await api.render(readSettings());
  if (id !== renderId) return; // A newer render replaced this one.
  if ('error' in result) {
    showPreviewError(result.error);
    return;
  }

  viewer.onload = () => {
    if (id !== renderId) return;
    loading.hidden = true;
    pageCount = result.pages;
    confirm.disabled = false;
    updateSheetCount();
  };
  viewer.src = `${result.url}#toolbar=0&navpanes=0`;
}

function scheduleRender(): void {
  // The current preview no longer matches the settings, so it cannot be confirmed.
  confirm.disabled = true;
  clearTimeout(renderTimer);
  renderTimer = window.setTimeout(render, RENDER_DEBOUNCE_MS);
}

async function confirmAction(): Promise<void> {
  confirm.disabled = true;
  actionError.hidden = true;
  const result = await (isPdf() ? api.savePdf(readSettings()) : api.print(readSettings()));
  if (result.ok) return; // The main process closes this window.
  confirm.disabled = false;
  if (!result.canceled) {
    actionError.textContent = result.error ? `${messages.actionError} ${result.error}` : messages.actionError;
    actionError.hidden = false;
  }
}

async function start(): Promise<void> {
  const init = await api.init();
  messages = init.messages;
  paperHint = init.paper;
  document.documentElement.lang = init.locale;
  document.title = messages.windowTitle;
  viewer.title = messages.windowTitle;
  pageRange.placeholder = messages.pagesPlaceholder;
  document.querySelectorAll<HTMLElement>('[data-text]').forEach((element) => {
    element.textContent = messages[element.dataset.text as keyof Messages];
  });

  init.printers.forEach((printer) => addOption(destination, printer.name, printer.displayName));
  addOption(destination, PDF_DESTINATION, messages.saveAsPdf);
  const preferred = init.printers.find((printer) => printer.isDefault) ?? init.printers[0];
  destination.value = preferred?.name ?? PDF_DESTINATION;
  updateVisibility();

  destination.addEventListener('change', async () => {
    renderId += 1; // Discards a render of the previous destination.
    clearTimeout(renderTimer);
    confirm.disabled = true;
    loading.hidden = false;
    updateVisibility();
    if (await loadPapers()) await render();
  });
  for (const element of [pages, paperSelect, margins, scale]) {
    element.addEventListener('change', () => {
      updateVisibility();
      scheduleRender();
    });
  }
  for (const element of [pageRange, scaleValue, ...Object.values(marginInputs)]) {
    element.addEventListener('input', scheduleRender);
  }
  copies.addEventListener('input', updateSheetCount);
  pagesPerSheet.addEventListener('change', updateSheetCount);
  confirm.addEventListener('click', () => void confirmAction());
  get('cancel').addEventListener('click', () => void api.cancel());

  if (await loadPapers()) await render();
}

void start();
