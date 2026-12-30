import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { LayoutPreferences, PaperHint, PrintSettings } from '../shared/types';
import { normalizePreferences } from './layout';
import { errorMessage, type Logger } from './logger';

interface Entry extends LayoutPreferences {
  paper: string;
}

/**
 * Remembers paper, margins and scale per printer. Receipts and documents are kept
 * apart, so that saving an invoice as PDF does not change how the next receipt looks.
 */
const keyOf = (hint: PaperHint, destination: string) => `${hint}:${destination}`;

export class PreferencesStore {
  constructor(
    private readonly file: string,
    private readonly logger: Logger,
  ) {}

  async get(
    hint: PaperHint,
    destination: string,
  ): Promise<{ preferredPaper: string | null; preferences: LayoutPreferences | null }> {
    const entry = (await this.read()).get(keyOf(hint, destination));
    if (!entry) return { preferredPaper: null, preferences: null };
    return {
      preferredPaper: typeof entry.paper === 'string' ? entry.paper : null,
      preferences: normalizePreferences(entry),
    };
  }

  async save(hint: PaperHint, settings: PrintSettings): Promise<void> {
    try {
      const entries = await this.read();
      entries.set(keyOf(hint, settings.destination), {
        paper: settings.paper.name,
        ...normalizePreferences(settings),
      });
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeFile(this.file, JSON.stringify(Object.fromEntries(entries), null, 2), 'utf8');
    } catch (error) {
      this.logger.warn(`Could not save the print preferences: ${errorMessage(error)}`);
    }
  }

  private async read(): Promise<Map<string, Entry>> {
    try {
      const data: unknown = JSON.parse(await readFile(this.file, 'utf8'));
      return new Map(data && typeof data === 'object' ? Object.entries(data) : []);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger.warn(`Could not read the print preferences: ${errorMessage(error)}`);
      }
      return new Map();
    }
  }
}
