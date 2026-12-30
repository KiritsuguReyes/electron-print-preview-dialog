/** Which kind of paper the dialog should preselect the first time. */
export type PaperHint = 'document' | 'receipt';

export interface PrintPreviewRequest {
  /** Complete HTML document to preview. Its scripts run, so only pass HTML you trust. */
  html: string;
  /** Used as the suggested PDF file name. */
  title?: string;
  /** `receipt` preselects a thermal roll, `document` the printer's own default. Default: `document`. */
  paper?: PaperHint;
}

export interface PrintPreviewResult {
  /**
   * - `printed`: the job was handed to the printer driver.
   * - `saved`: the user saved a PDF.
   * - `canceled`: the user closed the dialog.
   * - `error`: the document could not be previewed, see `error`.
   */
  status: 'printed' | 'saved' | 'canceled' | 'error';
  printer?: string;
  filePath?: string;
  error?: string;
}

export interface Printer {
  name: string;
  displayName: string;
  isDefault: boolean;
}

/** The API injected by the preload script on `window.electronPrintPreview`. */
export interface PrintPreviewBridge {
  open(request: PrintPreviewRequest): Promise<PrintPreviewResult>;
  getPrinters(): Promise<Printer[]>;
}

export interface Edges {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Paper {
  name: string;
  widthMicrons: number;
  /** 0 when the paper is a continuous roll. */
  heightMicrons: number;
  /** Height is computed from the content. */
  continuous?: boolean;
}

export type MarginMode = 'default' | 'none' | 'minimum' | 'custom';

/** Choices remembered for each printer. */
export interface LayoutPreferences {
  marginMode: MarginMode;
  customMarginsMm: Edges;
  scale: number;
  customScale: boolean;
}

export interface PrintSettings extends LayoutPreferences {
  /** Printer name, or `PDF_DESTINATION`. */
  destination: string;
  /** `all` or a 1-based range such as `1-3,5`. */
  pages: string;
  copies: number;
  color: boolean;
  paper: Paper;
  pagesPerSheet: number;
}

export interface DialogInit {
  printers: Printer[];
  paper: PaperHint;
  locale: string;
  messages: Messages;
}

export interface PaperOptions {
  papers: Paper[];
  defaultPaper: Paper | null;
  preferredPaper: string | null;
  preferences: LayoutPreferences | null;
}

export type RenderResult = { url: string; pages: number } | { error: string };
export type ActionResult = { ok: true } | { ok: false; canceled?: boolean; error?: string };

/** The API available only inside the dialog window. */
export interface DialogBridge {
  init(): Promise<DialogInit>;
  getPapers(destination: string): Promise<PaperOptions>;
  render(settings: PrintSettings): Promise<RenderResult>;
  print(settings: PrintSettings): Promise<ActionResult>;
  savePdf(settings: PrintSettings): Promise<ActionResult>;
  cancel(): Promise<void>;
}

export interface Messages {
  windowTitle: string;
  heading: string;
  loading: string;
  destination: string;
  saveAsPdf: string;
  pages: string;
  pagesAll: string;
  pagesCustom: string;
  pagesPlaceholder: string;
  pagesInvalid: string;
  copies: string;
  color: string;
  colorColor: string;
  colorGrayscale: string;
  moreSettings: string;
  paperSize: string;
  pagesPerSheet: string;
  margins: string;
  marginsDefault: string;
  marginsNone: string;
  marginsMinimum: string;
  marginsCustom: string;
  marginTop: string;
  marginBottom: string;
  marginLeft: string;
  marginRight: string;
  millimeters: string;
  scale: string;
  scaleDefault: string;
  scaleCustom: string;
  print: string;
  save: string;
  cancel: string;
  pageOne: string;
  pageMany: string;
  sheetOne: string;
  sheetMany: string;
  previewError: string;
  actionError: string;
  paperLetter: string;
  paperLegal: string;
  paperRoll80: string;
  paperRoll58: string;
}
