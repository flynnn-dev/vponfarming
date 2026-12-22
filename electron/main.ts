import { app, BrowserWindow, protocol } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createBackend, type BackendContainer } from '@backend/container';
import { MEDIA_PROTOCOL } from '@backend/services/content/contentService';
import { registerIpcHandlers } from './ipc/registerHandlers';

// Register our read-only media preview protocol before app readiness.
protocol.registerSchemesAsPrivileged([
  {
    scheme: MEDIA_PROTOCOL,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
};

const isSmoke = process.argv.includes('--smoke') || process.env.VPF_SMOKE === '1';

// Single instance lock (disabled only during isolated smoke tests with custom data dir).
if (!process.env.VPF_TEST_DATA_DIR) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  }
}

let mainWindow: BrowserWindow | null = null;
let backend: BackendContainer | null = null;
let ipcCleanup: { dispose(): void } | null = null;
let quitting = false;

function resolveMigrationsDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'migrations');
  }
  return path.resolve(app.getAppPath(), 'backend', 'database', 'migrations');
}

function resolveDefaultDataDir(): string {
  if (process.env.VPF_TEST_DATA_DIR) return path.resolve(process.env.VPF_TEST_DATA_DIR);
  if (app.isPackaged) return app.getPath('userData');
  // In development, keep runtime data in the project's storage/ folder so the user can inspect it easily.
  return path.resolve(app.getAppPath(), 'storage', 'runtime');
}

function resolveConfigDir(): string {
  if (process.env.VPF_TEST_DATA_DIR) return path.resolve(process.env.VPF_TEST_DATA_DIR);
  return app.getPath('userData');
}

function registerMediaProtocol(container: BackendContainer): void {
  protocol.handle(MEDIA_PROTOCOL, async (request) => {
    try {
      const u = new URL(request.url);
      if (u.hostname !== 'local') return new Response('Forbidden', { status: 403 });
      const file = container.content.resolvePreviewFile(u.pathname);
      if (!file) return new Response('Not Found', { status: 404 });

      const stat = await fs.promises.stat(file);
      const mime = MIME_BY_EXT[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      const range = request.headers.get('range');

      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
        if (!m) return new Response('Invalid Range', { status: 416 });
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= stat.size) {
          return new Response('Range Not Satisfiable', {
            status: 416,
            headers: { 'Content-Range': `bytes */${stat.size}` },
          });
        }
        const stream = fs.createReadStream(file, { start, end });
        return new Response(Readable.toWeb(stream) as ReadableStream, {
          status: 206,
          headers: {
            'Content-Type': mime,
            'Content-Length': String(end - start + 1),
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Accept-Ranges': 'bytes',
          },
        });
      }

      const stream = fs.createReadStream(file);
      return new Response(Readable.toWeb(stream) as ReadableStream, {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Content-Length': String(stat.size),
          'Accept-Ranges': 'bytes',
        },
      });
    } catch {
      return new Response('Internal Error', { status: 500 });
    }
  });
}

async function createMainWindow(): Promise<BrowserWindow> {
  const preloadPath = path.join(__dirname, 'preload.js');
  const devUrl = process.env.VITE_DEV_SERVER_URL;

  const win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    show: !isSmoke,
    title: 'Virtual Phone Farm',
    backgroundColor: '#0e1117',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  // Security: never allow pop-ups or arbitrary external navigation inside the app window.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (devUrl && targetUrl.startsWith(devUrl)) return;
    if (targetUrl.startsWith('file://')) return;
    event.preventDefault();
  });

  win.once('ready-to-show', () => {
    if (!isSmoke) win.show();
  });

  win.on('closed', () => {
    mainWindow = null;
  });

  if (devUrl) {
    await win.loadURL(devUrl);
  } else {
    const indexHtml = path.join(__dirname, '..', 'dist', 'index.html');
    await win.loadFile(indexHtml);
  }

  return win;
}

async function runSmokeCheck(win: BrowserWindow, container: BackendContainer): Promise<void> {
  const consoleErrors: string[] = [];
  win.webContents.on('console-message', (_e, level, msg) => {
    if (level >= 3) consoleErrors.push(msg);
  });

  // Give React a moment to mount and complete initial IPC fetches.
  await new Promise((r) => setTimeout(r, 1500));

  const probe = await win.webContents.executeJavaScript(`
    (async () => {
      const hasBridge = typeof window.vpf === 'object' && typeof window.vpf.invoke === 'function';
      const hasNodeLeak = typeof window.require !== 'undefined' || typeof window.process !== 'undefined';
      const summary = hasBridge ? await window.vpf.invoke('dashboard.summary') : null;
      const metrics = hasBridge ? await window.vpf.invoke('monitoring.snapshot') : null;
      const routes = [
        ['#/', 'Overview Dashboard'],
        ['#/devices', 'All Devices'],
        ['#/groups', 'Device Groups'],
        ['#/emulators', 'Emulator Manager'],
        ['#/resources', 'Resource Monitor'],
        ['#/apps', 'Application Manager'],
        ['#/content', 'Content Workspace'],
        ['#/logs', 'Activity Logs'],
        ['#/settings', 'Settings'],
      ];
      const visited = [];
      for (const [hash, heading] of routes) {
        window.location.hash = hash;
        await new Promise((r) => setTimeout(r, 150));
        const text = document.getElementById('root')?.innerText ?? '';
        visited.push({ hash, ok: text.includes(heading) });
      }
      window.location.hash = '#/';
      await new Promise((r) => setTimeout(r, 100));
      const rootHtml = document.getElementById('root')?.innerHTML ?? '';
      return {
        hasBridge,
        hasNodeLeak,
        title: document.title,
        renderedChars: rootHtml.length,
        hasSidebar: rootHtml.includes('Overview') && rootHtml.includes('All Devices') && rootHtml.includes('Settings'),
        allPagesOk: visited.every((v) => v.ok),
        visited,
        summaryOk: Boolean(summary && summary.ok),
        totalDevices: summary && summary.ok ? summary.data.total : -1,
        metricsOk: Boolean(metrics && metrics.ok),
        ramTotalMb: metrics && metrics.ok ? metrics.data.sample.ramTotalMb : 0,
      };
    })()
  `);

  const report = {
    ok:
      probe.hasBridge &&
      !probe.hasNodeLeak &&
      probe.renderedChars > 200 &&
      probe.hasSidebar &&
      probe.allPagesOk &&
      probe.summaryOk &&
      probe.totalDevices === 50 &&
      probe.metricsOk &&
      probe.ramTotalMb > 0 &&
      consoleErrors.length === 0,
    probe,
    consoleErrors,
    dbPath: container.paths.dbPath,
  };

  if (process.env.VPF_SMOKE_OUT) {
    fs.writeFileSync(process.env.VPF_SMOKE_OUT, JSON.stringify(report, null, 2), 'utf8');
  } else {
    console.log(JSON.stringify(report, null, 2));
  }

  await shutdown();
  app.exit(report.ok ? 0 : 1);
}

async function shutdown(): Promise<void> {
  if (quitting) return;
  quitting = true;
  ipcCleanup?.dispose();
  ipcCleanup = null;
  if (backend) {
    await backend.shutdown();
    backend = null;
  }
}

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', (event) => {
  if (!quitting && backend) {
    event.preventDefault();
    void shutdown().finally(() => app.quit());
  }
});

app.whenReady().then(async () => {
  backend = createBackend({
    configDir: resolveConfigDir(),
    defaultDataDir: resolveDefaultDataDir(),
    migrationsDir: resolveMigrationsDir(),
    appVersion: app.getVersion(),
    isPackaged: app.isPackaged,
  });

  registerMediaProtocol(backend);
  ipcCleanup = registerIpcHandlers(backend, () => mainWindow);

  // Start backend services in background while window opens, but ensure first sample/SDK check finishes quickly.
  const backendReady = backend.start().catch((err) => {
    backend?.activity.error('app.startup', `Startup initialization error: ${err instanceof Error ? err.message : String(err)}`);
  });

  mainWindow = await createMainWindow();
  await backendReady;

  if (isSmoke && mainWindow && backend) {
    await runSmokeCheck(mainWindow, backend);
  }
}).catch((err) => {
  console.error('Fatal startup error:', err);
  app.exit(1);
});
