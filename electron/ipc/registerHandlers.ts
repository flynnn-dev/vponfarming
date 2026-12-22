import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import {
  EVENT_CHANNEL_PREFIX,
  INVOKE_CHANNEL_PREFIX,
  IPC_CHANNELS,
  IPC_EVENTS,
  type IpcChannel,
} from '@shared/ipc';
import { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS } from '@shared/constants';
import type { BackendContainer } from '@backend/container';
import { createIpcRouter, type HostAdapter } from './router';

export function registerIpcHandlers(
  backend: BackendContainer,
  getWindow: () => BrowserWindow | null,
): { dispose(): void } {
  const host: HostAdapter = {
    async pickFile(kind, multi) {
      const win = getWindow();
      const baseProps: Electron.OpenDialogOptions['properties'] = [];
      let filters: Electron.FileFilter[] | undefined;
      let title = 'Select File';

      if (kind === 'sdkDir' || kind === 'dir') {
        baseProps.push('openDirectory');
        title = kind === 'sdkDir' ? 'Select Android SDK Directory' : 'Select Folder';
      } else {
        baseProps.push('openFile');
        if (multi) baseProps.push('multiSelections');
        if (kind === 'apk') {
          title = 'Select Android APK';
          filters = [{ name: 'Android Packages', extensions: ['apk'] }];
        } else if (kind === 'media') {
          title = 'Import Media Files';
          filters = [
            {
              name: 'Media Files',
              extensions: [...VIDEO_EXTENSIONS, ...IMAGE_EXTENSIONS].map((e) => e.replace(/^\./, '')),
            },
            { name: 'Videos', extensions: VIDEO_EXTENSIONS.map((e) => e.replace(/^\./, '')) },
            { name: 'Images', extensions: IMAGE_EXTENSIONS.map((e) => e.replace(/^\./, '')) },
          ];
        } else if (kind === 'backup') {
          title = 'Select Backup File';
          filters = [{ name: 'SQLite Database', extensions: ['db'] }];
        } else if (kind === 'executable') {
          title = 'Select Executable';
          filters = process.platform === 'win32' ? [{ name: 'Executables', extensions: ['exe', 'bat', 'cmd'] }] : undefined;
        }
      }

      const opts: Electron.OpenDialogOptions = { title, properties: baseProps, ...(filters ? { filters } : {}) };
      const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      return res.canceled ? [] : res.filePaths;
    },

    async revealDataDir() {
      await shell.openPath(backend.paths.dataDir);
    },

    scheduleRestart() {
      // Allow the IPC response to flush back to the renderer before relaunching.
      setTimeout(() => {
        app.relaunch();
        app.quit();
      }, 600);
    },
  };

  const router = createIpcRouter(backend, host);

  for (const channel of IPC_CHANNELS) {
    ipcMain.handle(`${INVOKE_CHANNEL_PREFIX}${channel}`, (event, payload) => {
      // Reject calls from unexpected frames / origins.
      const win = getWindow();
      if (win && event.sender !== win.webContents) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'Unauthorized IPC sender' } };
      }
      return router.dispatch(channel as IpcChannel, payload);
    });
  }

  const offEvents = backend.bus.onAny((eventName, payload) => {
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    win.webContents.send(`${EVENT_CHANNEL_PREFIX}${eventName}`, payload);
  }, IPC_EVENTS);

  return {
    dispose() {
      offEvents();
      for (const channel of IPC_CHANNELS) {
        ipcMain.removeHandler(`${INVOKE_CHANNEL_PREFIX}${channel}`);
      }
    },
  };
}
