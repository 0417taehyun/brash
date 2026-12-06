import { parseHandoffSource, parseHandoffBrief } from '../contracts/handoff.js';
import { ArtifactPreviews } from '../adapters/artifact-preview.js';
import { buildOf, connectHost, hostPaths, liveLockPid } from '../adapters/host-client.js';
import type { HostConnection } from '../adapters/host-client.js';
import { parseMemorySave } from '../contracts/memory.js';
import { parseHistoryCursor, parseHistoryTimelineCursor } from '../contracts/history.js';
import { hostProtocol, parseStatus, sameMajor } from '../contracts/host.js';
import type { HostMethod } from '../contracts/host.js';
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isRecord,
  parseAnswer,
  parseArtifactContent,
  parseSend,
  requireProvider,
  requireString,
} from '../contracts/desktop.js';
import type { DesktopState } from '../contracts/desktop.js';
import { contained } from '../adapters/workspace.js';
protocol.registerSchemesAsPrivileged([
  { scheme: 'brash-app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  {
    scheme: 'brash-preview',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);
app.setName('Brash');
if (process.env.BRASH_DATA_DIR) app.setPath('userData', resolve(process.env.BRASH_DATA_DIR));
const root = dirname(fileURLToPath(import.meta.url));
const mainUrl = 'brash-app://desktop/index.html';
let window: BrowserWindow | null = null;
// The background server holds runs and state; this app joins it and may leave at any time.
let host: HostConnection | null = null;
let state: DesktopState | null = null;
let quitting = false;
const previews = new ArtifactPreviews();
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};
const appCsp =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; frame-src brash-preview:; object-src 'none'; base-uri 'none'; form-action 'none'";
const previewCsp =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; frame-src 'self'; sandbox allow-scripts; object-src 'none'; base-uri 'none'; form-action 'none'";
function checkSender(event: IpcMainInvokeEvent) {
  if (
    !window ||
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame ||
    event.senderFrame.url !== mainUrl
  )
    throw new Error('Unauthorized IPC sender');
}
function verified(event: IpcMainInvokeEvent) {
  checkSender(event);
  if (!host) throw new Error('백그라운드 서버에 연결하는 중입니다. 잠시 후 다시 시도하세요.');
  return host;
}
const call = (event: IpcMainInvokeEvent, method: HostMethod, ...args: unknown[]) =>
  verified(event).call(method, ...args);
// The latest state the server pushed, for checks that need a conversation's folder at once.
function selectedSession(value: unknown) {
  const id = requireString(value, 'sessionId', 100);
  const selected = state?.sessions.find((item) => item.id === id);
  if (!selected) throw new Error('Unknown session');
  return selected;
}
function english(value: unknown): boolean {
  if (value !== undefined && value !== 'ko' && value !== 'en')
    throw new Error('Invalid display locale');
  return value === 'en';
}
function registerIpc() {
  ipcMain.handle('brash:prepareHandoff', (event, source: unknown, target: unknown) =>
    call(event, 'prepareHandoff', parseHandoffSource(source), requireProvider(target)),
  );
  ipcMain.handle('brash:confirmHandoff', (event, id: unknown, brief: unknown) =>
    call(event, 'confirmHandoff', requireString(id, 'handoffId', 100), parseHandoffBrief(brief)),
  );
  ipcMain.handle('brash:historyInspect', (event, provider: unknown, id: unknown) =>
    call(
      event,
      'historyInspect',
      requireProvider(provider),
      requireString(id, 'history session', 120),
    ),
  );
  ipcMain.handle('brash:appInspect', (event, id: unknown) =>
    call(event, 'appInspect', requireString(id, 'sessionId', 100)),
  );
  ipcMain.handle('brash:historyDocument', async (event, id: unknown) => {
    const document: unknown = await call(
      event,
      'historyDocument',
      requireString(id, 'documentId', 200),
    );
    if (!isRecord(document)) throw new Error('Invalid document location');
    return previews.open(
      requireString(document.path, 'document path', 4096),
      undefined,
      requireString(document.root, 'document root', 4096),
    );
  });
  ipcMain.handle('brash:memoryList', (event, id: unknown) =>
    call(event, 'memoryList', id === null ? null : requireString(id, 'sessionId', 100)),
  );
  ipcMain.handle('brash:memorySave', (event, value: unknown) =>
    call(event, 'memorySave', parseMemorySave(value)),
  );
  ipcMain.handle('brash:memoryDelete', async (event, id: unknown, sessionId: unknown) => {
    await call(
      event,
      'memoryDelete',
      requireString(id, 'memoryId', 120),
      sessionId === null ? null : requireString(sessionId, 'sessionId', 100),
    );
  });
  ipcMain.handle('brash:refreshArtifacts', (event, id: unknown) =>
    call(event, 'refreshArtifacts', requireString(id, 'sessionId', 100)),
  );
  ipcMain.handle('brash:previewIssues', (event, address: unknown) => {
    checkSender(event);
    return previews.issues(requireString(address, 'preview address', 2000));
  });
  ipcMain.handle('brash:refreshHtml', (event, address: unknown) => {
    checkSender(event);
    return previews.reload(requireString(address, 'preview address', 2000));
  });
  ipcMain.handle('brash:openHtml', async (event, id: unknown, locale: unknown) => {
    checkSender(event);
    if (id !== null) selectedSession(id);
    const selected = await dialog.showOpenDialog({
      title: english(locale) ? 'Open interactive HTML' : '인터랙티브 HTML 열기',
      properties: ['openFile'],
      filters: [{ name: 'HTML', extensions: ['html', 'htm'] }],
    });
    const path = selected.filePaths[0];
    return selected.canceled || !path ? null : previews.open(path);
  });
  ipcMain.handle('brash:composerOptions', (event, provider: unknown, sessionId: unknown) =>
    call(
      event,
      'composerOptions',
      requireProvider(provider),
      sessionId === null ? null : requireString(sessionId, 'sessionId', 100),
    ),
  );

  ipcMain.handle('brash:resumeHistory', (event, provider: unknown, id: unknown) =>
    call(
      event,
      'resumeHistory',
      requireProvider(provider),
      requireString(id, 'history session', 120),
    ),
  );
  ipcMain.handle('brash:snapshot', (event) => call(event, 'snapshot'));
  ipcMain.handle('brash:historyList', (event, provider: unknown, cursor: unknown) =>
    call(event, 'historyList', requireProvider(provider), parseHistoryCursor(cursor)),
  );
  ipcMain.handle('brash:historyRead', (event, provider: unknown, id: unknown, cursor: unknown) =>
    call(
      event,
      'historyRead',
      requireProvider(provider),
      requireString(id, 'history session', 120),
      parseHistoryCursor(cursor),
    ),
  );
  ipcMain.handle('brash:openProject', async (event, value: unknown, locale: unknown) => {
    const api = verified(event);
    const provider = requireProvider(value);
    const selected = await dialog.showOpenDialog({
      title: english(locale) ? 'Choose a project' : '작업할 프로젝트 선택',
      properties: ['openDirectory'],
    });
    const path = selected.filePaths[0];
    return selected.canceled || !path ? null : api.call('openProject', provider, path);
  });
  ipcMain.handle('brash:newConversation', (event, provider: unknown, source: unknown) =>
    call(event, 'newConversation', requireProvider(provider), parseHandoffSource(source)),
  );
  ipcMain.handle('brash:sessionTimeline', (event, id: unknown, cursor: unknown) =>
    call(
      event,
      'sessionTimeline',
      requireString(id, 'sessionId', 100),
      parseHistoryTimelineCursor(cursor),
    ),
  );
  ipcMain.handle('brash:send', async (event, value: unknown) => {
    await call(event, 'send', parseSend(value));
  });
  ipcMain.handle('brash:attach', async (event, value: unknown, locale: unknown) => {
    const api = verified(event);
    const id = requireString(value, 'sessionId', 100);
    const selected = await dialog.showOpenDialog({
      title: english(locale)
        ? 'Attach files (images up to 20 MB, others 50 MB)'
        : '첨부 파일 (이미지 20 MB, 그 외 50 MB 이하)',
      properties: ['openFile', 'multiSelections'],
    });
    return selected.canceled ? [] : api.call('attach', id, selected.filePaths);
  });
  ipcMain.handle('brash:cancel', async (event, value: unknown) => {
    await call(event, 'cancel', requireString(value, 'runId', 100));
  });
  ipcMain.handle('brash:respond', async (event, id: unknown, value: unknown) => {
    await call(event, 'respond', requireString(id, 'runId', 100), parseAnswer(value));
  });
  ipcMain.handle('brash:review', async (event, value: unknown) => {
    await call(event, 'review', requireString(value, 'sessionId', 100));
  });
  ipcMain.handle('brash:artifact', async (event, id: unknown, path: unknown) => {
    const api = verified(event);
    const selected = selectedSession(id);
    const name = requireString(path, 'artifact path', 1000);
    const content = parseArtifactContent(await api.call('artifact', selected.id, name));
    return content.kind === 'html'
      ? previews.open(resolve(selected.workspacePath, name), content, selected.workspacePath)
      : content;
  });
}
const delay = (ms: number) => new Promise((done) => setTimeout(done, ms));
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));
function deliver(next: DesktopState) {
  state = next;
  if (window && !window.isDestroyed()) window.webContents.send('brash:state', next);
}
/** Joins the running server, starting one in Node mode of this same executable when none answers. */
async function reach(dataDir: string): Promise<HostConnection> {
  const paths = hostPaths(dataDir);
  const deadline = Date.now() + 15000;
  let started = false;
  let cause: string | null = null;
  for (;;) {
    try {
      return await connectHost(dataDir, { onState: deliver });
    } catch (error) {
      // A server that failed to start leaves its cause; stop waiting as soon as it is there.
      try {
        if (started) cause ??= readFileSync(paths.error, 'utf8');
      } catch {
        // No cause yet: the server may still be starting.
      }
      if (cause !== null || Date.now() > deadline)
        throw new Error(
          `백그라운드 서버를 시작하지 못했습니다.\n원인: ${cause ?? `15초 안에 응답이 없습니다 (${reason(error)})`}`,
          { cause: error },
        );
      // No live server holds the lock: its socket is left over, and the new server removes it.
      if (!started && liveLockPid(paths.lock) === null) {
        rmSync(paths.error, { force: true });
        // Detached in its own group and released, so quitting or crashing this app leaves it running.
        spawn(process.execPath, [join(root, 'host.mjs'), dataDir], {
          detached: true,
          stdio: 'ignore',
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        })
          .on('error', (failure) => {
            cause = failure.message;
          })
          .unref();
        started = true;
      }
      await delay(200);
    }
  }
}
/** An older or newer server ends before this app starts its own; its busy work decides when. */
async function replace(link: HostConnection) {
  let busy = link.busy;
  if (busy.runs + busy.tasks) {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      message: `이전 버전 서버에서 작업 ${busy.runs + busy.tasks}개가 돌고 있습니다.`,
      detail: '끝날 때까지 이 작업은 보거나 승인할 수 없습니다.',
      buttons: ['끝나면 바꾸기', '지금 멈추고 바꾸기'],
      defaultId: 0,
      cancelId: 0,
    });
    try {
      while (response === 0 && busy.runs + busy.tasks) {
        await delay(10000);
        busy = parseStatus(await link.call('status')).busy;
      }
    } catch {
      return; // The old server ended by itself; the next attempt starts a new one.
    }
  }
  try {
    await link.call('shutdownAll');
  } catch (error) {
    await dialog.showMessageBox({
      type: 'error',
      message: '이전 버전 서버의 작업 멈춤을 확인하지 못했습니다.',
      detail: reason(error),
    });
  }
  await link.closed;
}
/** Connects until it works or the user quits; false when the user quit. */
async function attach(): Promise<boolean> {
  for (;;) {
    try {
      const build = buildOf(join(root, 'host.mjs'));
      const link = await reach(app.getPath('userData'));
      if (!sameMajor(link.protocol, hostProtocol)) {
        await replace(link);
        continue;
      }
      host = link;
      if (link.state) deliver(link.state);
      void link.closed.then(() => {
        if (host === link) host = null;
        if (!quitting) void attach();
      });
      // A rebuilt or updated app: the server keeps its runs on the old code, then hands over and this app joins the new one.
      if (link.build !== build) void link.call('retire').catch(() => {});
      return true;
    } catch (error) {
      if (quitting) return false;
      const { response } = await dialog.showMessageBox({
        type: 'error',
        message: '백그라운드 서버에 연결하지 못했습니다.',
        detail: reason(error),
        buttons: ['다시 시도', '끄기'],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 1) {
        app.quit();
        return false;
      }
    }
  }
}
async function stopAllAndQuit() {
  const link = host;
  if (!link) {
    dialog.showErrorBox('모든 작업 멈추고 끄기', '백그라운드 서버에 연결되어 있지 않습니다.');
    return;
  }
  quitting = true;
  try {
    await link.call('shutdownAll');
  } catch (error) {
    await dialog.showMessageBox({
      type: 'error',
      message: '모든 작업의 멈춤을 확인하지 못했습니다.',
      detail: reason(error),
    });
  }
  app.quit();
}
function setMenu() {
  // Roles keep the standard Edit and Window commands (copy, paste, minimise) working.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { label: '모든 작업 멈추고 끄기', click: () => void stopAllAndQuit() },
          { role: 'quit' },
        ],
      },
      { role: 'fileMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ]),
  );
}
async function createWindow() {
  window = new BrowserWindow({
    width: 1380,
    height: 940,
    minWidth: 720,
    minHeight: 560,
    title: 'Brash',
    webPreferences: {
      preload: join(root, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.on('closed', () => {
    window = null;
  });
  await window.loadURL(mainUrl);
}
async function boot() {
  await app.whenReady();
  if (process.platform !== 'darwin') throw new Error('현재 실제 CLI 시연은 macOS에서 지원합니다.');
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url);
    callback({
      cancel: !['brash-app:', 'brash-preview:', 'data:', 'devtools:'].includes(url.protocol),
    });
  });
  protocol.handle('brash-app', async (request) => {
    const url = new URL(request.url);
    const path = resolve(root, 'renderer', `.${decodeURIComponent(url.pathname)}`);
    if (url.host !== 'desktop' || !contained(join(root, 'renderer'), path))
      return new Response('Forbidden', { status: 403 });
    try {
      const bytes = await readFile(path);
      return new Response(new Uint8Array(bytes), {
        headers: {
          'Content-Type': types[extname(path)] ?? 'application/octet-stream',
          'Content-Security-Policy': appCsp,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
  protocol.handle('brash-preview', async (request) => {
    try {
      const resource = await previews.resource(request.url);
      return new Response(new Uint8Array(resource.data), {
        headers: {
          'Content-Type': resource.mime,
          'Content-Security-Policy': previewCsp,
          'X-Content-Type-Options': 'nosniff',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store',
        },
      });
    } catch {
      return new Response(
        'Preview resource unavailable. Reopen the document and check its local assets.',
        {
          status: 404,
          headers: { 'Content-Type': 'text/plain', 'Content-Security-Policy': previewCsp },
        },
      );
    }
  });
  setMenu();
  registerIpc();
  if (!(await attach())) return;
  await createWindow();
}
// Quitting, closing the window or a crash only ends this app's connection; runs keep going.
app.on('before-quit', () => {
  quitting = true;
  host?.close();
});
app.on('window-all-closed', () => app.quit());
process.on('SIGINT', () => app.quit());
process.on('SIGTERM', () => app.quit());
const primaryInstance = app.requestSingleInstanceLock();
app.on('second-instance', () => {
  window?.show();
  window?.focus();
});
if (!primaryInstance) app.quit();
else
  void boot().catch((error: unknown) => {
    dialog.showErrorBox('Brash 시작 실패', error instanceof Error ? error.message : String(error));
    app.exit(1);
  });
