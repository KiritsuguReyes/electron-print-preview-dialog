import { BrowserWindow, app, type NativeImage } from 'electron';
import path from 'node:path';

const DIST = path.join(__dirname, '..');

export function createDialogWindow(
  parent: BrowserWindow,
  title: string,
  icon?: string | NativeImage,
): BrowserWindow {
  const bounds = parent.getBounds();
  const width = Math.max(980, Math.round(bounds.width * 0.92));
  const height = Math.max(680, Math.round(bounds.height * 0.92));

  const window = new BrowserWindow({
    parent,
    modal: true,
    width,
    height,
    x: Math.round(bounds.x + (bounds.width - width) / 2),
    y: Math.round(bounds.y + (bounds.height - height) / 2),
    show: false,
    minimizable: false,
    backgroundColor: '#202124',
    title,
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(DIST, 'preload', 'dialog.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Chromium's PDF viewer counts as a plugin.
      plugins: true,
    },
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'Escape') {
      event.preventDefault();
      window.close();
    } else if (input.key === 'F12' && !app.isPackaged) {
      event.preventDefault();
      window.webContents.openDevTools({ mode: 'detach' });
    }
  });

  window.once('ready-to-show', () => window.show());
  return window;
}

export function loadDialog(window: BrowserWindow): Promise<void> {
  return window.loadFile(path.join(DIST, 'ui', 'index.html'));
}
