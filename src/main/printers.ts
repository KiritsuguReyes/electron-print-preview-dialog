// Electron does not report paper sizes, nor (since v36) which printer is the default.
// On Windows both come from System.Drawing.Printing through PowerShell.
import { execFile } from 'node:child_process';
import type { WebContents } from 'electron';
import { PDF_DESTINATION } from '../shared/constants';
import type { Edges, Messages, Paper, Printer } from '../shared/types';
import { clamp } from './layout';
import { errorMessage, type Logger } from './logger';

const QUERY_TIMEOUT_MS = 8_000;
const MICRONS_PER_HUNDREDTH_INCH = 254;
const NO_MARGINS: Edges = { top: 0, right: 0, bottom: 0, left: 0 };

export interface PaperList {
  papers: Paper[];
  defaultPaper: Paper | null;
}

/** Dimensions in hundredths of an inch, as .NET reports them. */
export interface DriverPaper {
  name: string;
  width: number;
  height: number;
}

export interface PrintableArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

const DEFAULT_PRINTER_SCRIPT = `
Add-Type -AssemblyName System.Drawing
ConvertTo-Json -Compress @{ name = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName }`;

const PAPERS_SCRIPT = `
Add-Type -AssemblyName System.Drawing
$printer = New-Object System.Drawing.Printing.PrinterSettings
$printer.PrinterName = $env:PRINT_PREVIEW_PRINTER
if (-not $printer.IsValid) { exit 2 }
$default = $printer.DefaultPageSettings.PaperSize
$papers = foreach ($paper in $printer.PaperSizes) {
  @{ name = $paper.PaperName; width = $paper.Width; height = $paper.Height }
}
ConvertTo-Json -Compress -Depth 4 @{
  default = @{ name = $default.PaperName; width = $default.Width; height = $default.Height }
  papers = @($papers)
}`;

// Asked only for the paper in use: drivers take up to half a second for each one.
const PRINTABLE_AREA_SCRIPT = `
Add-Type -AssemblyName System.Drawing
$printer = New-Object System.Drawing.Printing.PrinterSettings
$printer.PrinterName = $env:PRINT_PREVIEW_PRINTER
if (-not $printer.IsValid) { exit 2 }
$paper = $printer.PaperSizes | Where-Object { $_.PaperName -eq $env:PRINT_PREVIEW_PAPER } | Select-Object -First 1
if (-not $paper) { exit 3 }
$page = $printer.DefaultPageSettings
$page.PaperSize = $paper
$page.Landscape = $false
$area = $page.PrintableArea
ConvertTo-Json -Compress -Depth 4 @{
  paper = @{ name = $paper.PaperName; width = $paper.Width; height = $paper.Height }
  area = @{ x = $area.X; y = $area.Y; width = $area.Width; height = $area.Height }
}`;

function runPowerShell<T>(script: string, env: Record<string, string> = {}): Promise<T> {
  const source = `[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${script}`;
  const encoded = Buffer.from(source, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      {
        timeout: QUERY_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        // The name travels as data: quoting it inside the script would be injectable.
        env: { ...process.env, ...env },
      },
      (error, stdout) => {
        if (error) return reject(new Error(`PowerShell query failed (${error.code ?? 'timeout'})`));
        try {
          resolve(JSON.parse(stdout.replace(/^\uFEFF/, '')) as T);
        } catch (parseError) {
          reject(parseError as Error);
        }
      },
    );
  });
}

export function toHardwareMargins(paper: DriverPaper, area: PrintableArea): Edges {
  if (!(area.width > 0) || !(area.height > 0)) return NO_MARGINS;
  // Some thermal drivers report an area larger than the paper; clamping turns that into 0.
  const toMm = (hundredths: number) =>
    clamp(Math.round((hundredths * MICRONS_PER_HUNDREDTH_INCH) / 10) / 100, 0, 15, 0);
  return {
    top: toMm(area.y),
    right: toMm(paper.width - area.x - area.width),
    bottom: toMm(paper.height - area.y - area.height),
    left: toMm(area.x),
  };
}

export function toPaper({ name, width, height }: DriverPaper): Paper | null {
  if (!name || !(width > 0) || !(height > 0)) return null;
  return {
    name,
    widthMicrons: Math.round(width * MICRONS_PER_HUNDREDTH_INCH),
    heightMicrons: Math.round(height * MICRONS_PER_HUNDREDTH_INCH),
  };
}

export class PrinterCatalog {
  private readonly papersByPrinter = new Map<string, PaperList>();
  private readonly marginsByPaper = new Map<string, Edges>();

  constructor(
    private readonly messages: Messages,
    private readonly logger: Logger,
  ) {}

  async list(contents: WebContents): Promise<Printer[]> {
    const [printers, defaultName] = await Promise.all([
      contents.getPrintersAsync(),
      this.findDefaultName(),
    ]);
    return printers.map((printer) => ({
      name: printer.name,
      displayName: printer.displayName || printer.name,
      isDefault: defaultName
        ? printer.name === defaultName
        : (printer as { isDefault?: boolean }).isDefault === true,
    }));
  }

  async papers(destination: string): Promise<PaperList> {
    if (destination === PDF_DESTINATION || process.platform !== 'win32') return this.fallback();
    const known = this.papersByPrinter.get(destination);
    if (known) return known;

    try {
      const result = await runPowerShell<{ default: DriverPaper; papers: DriverPaper[] }>(
        PAPERS_SCRIPT,
        { PRINT_PREVIEW_PRINTER: destination },
      );
      const papers = result.papers.map(toPaper).filter((paper) => paper !== null);
      if (papers.length > 0) {
        const list = { papers, defaultPaper: toPaper(result.default) };
        this.papersByPrinter.set(destination, list);
        return list;
      }
      this.logger.warn(`Printer "${destination}" reported no paper sizes, using the built-in list`);
    } catch (error) {
      this.logger.warn(`Could not read the paper sizes of "${destination}": ${errorMessage(error)}`);
    }
    return this.fallback();
  }

  /** The strip along each edge that the print head cannot reach. */
  async hardwareMargins(destination: string, paper: Paper): Promise<Edges> {
    // The built-in papers are not the driver's, so it has nothing to say about them.
    const papers = this.papersByPrinter.get(destination)?.papers;
    if (!papers?.some(({ name }) => name === paper.name)) return NO_MARGINS;
    const key = JSON.stringify([destination, paper.name]);
    const known = this.marginsByPaper.get(key);
    if (known) return known;
    try {
      const result = await runPowerShell<{ paper: DriverPaper; area: PrintableArea }>(
        PRINTABLE_AREA_SCRIPT,
        { PRINT_PREVIEW_PRINTER: destination, PRINT_PREVIEW_PAPER: paper.name },
      );
      const margins = toHardwareMargins(result.paper, result.area);
      this.marginsByPaper.set(key, margins);
      return margins;
    } catch (error) {
      this.logger.warn(`Could not read the printable area of "${destination}": ${errorMessage(error)}`);
      return NO_MARGINS;
    }
  }

  private async findDefaultName(): Promise<string | null> {
    if (process.platform !== 'win32') return null;
    try {
      return (await runPowerShell<{ name: string | null }>(DEFAULT_PRINTER_SCRIPT)).name;
    } catch (error) {
      this.logger.warn(`Could not read the default printer: ${errorMessage(error)}`);
      return null;
    }
  }

  private fallback(): PaperList {
    const sheet = (name: string, widthMicrons: number, heightMicrons: number): Paper => ({
      name,
      widthMicrons,
      heightMicrons,
    });
    const { paperLetter, paperLegal, paperRoll80, paperRoll58 } = this.messages;
    return {
      defaultPaper: null,
      papers: [
        sheet(paperLetter, 215_900, 279_400),
        sheet('A4', 210_000, 297_000),
        sheet(paperLegal, 215_900, 355_600),
        { ...sheet(paperRoll80, 80_000, 0), continuous: true },
        { ...sheet(paperRoll58, 58_000, 0), continuous: true },
      ],
    };
  }
}
