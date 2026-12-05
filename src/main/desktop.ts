import { parseHandoffSource, parseHandoffBrief } from '../contracts/handoff.js';
import { ArtifactPreviews } from '../adapters/artifact-preview.js';
import { MemoryService } from '../application/memory-service.js';
import { MemoryStore } from '../adapters/memory-store.js';
import { parseMemorySave } from '../contracts/memory.js';
import { parseHistoryCursor, parseHistoryTimelineCursor } from '../contracts/history.js';
import { app, BrowserWindow, dialog, ipcMain, protocol, session } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { readFile } from 'node:fs/promises';
import { dirname, join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { DesktopService } from './desktop-service.js';
import { parseAnswer, parseSend, requireProvider, requireString } from '../contracts/desktop.js';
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
let service: DesktopService | null = null;
let closing = false;
const previews = new ArtifactPreviews();
let memory: MemoryService;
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
function verified(event: IpcMainInvokeEvent) {
  if (
    !window ||
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame ||
    event.senderFrame.url !== mainUrl
  )
    throw new Error('Unauthorized IPC sender');
  if (!service) throw new Error('App not ready');
  return service;
}
function selectedSession(api: DesktopService, value: unknown) {
  const id = requireString(value, 'sessionId', 100);
  const selected = api.snapshot().sessions.find((item) => item.id === id);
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
    verified(event).prepareHandoff(parseHandoffSource(source), requireProvider(target)),
  );
  ipcMain.handle('brash:confirmHandoff', (event, id: unknown, brief: unknown) =>
    verified(event).confirmHandoff(requireString(id, 'handoffId', 100), parseHandoffBrief(brief)),
  );
  ipcMain.handle('brash:historyInspect', (event, provider: unknown, id: unknown) =>
    verified(event).evidence.inspect(
      requireProvider(provider),
      requireString(id, 'history session', 120),
    ),
  );
  ipcMain.handle('brash:appInspect', (event, id: unknown) => {
    const api = verified(event);
    return api.evidence.inspectApp(selectedSession(api, id));
  });
  ipcMain.handle('brash:historyDocument', (event, id: unknown) => {
    const document = verified(event).evidence.document(requireString(id, 'documentId', 200));
    return previews.open(document.path, undefined, document.root);
  });
  ipcMain.handle('brash:memoryList', (event, id: unknown) => {
    const api = verified(event);
    return memory.list(id === null ? null : selectedSession(api, id).workspacePath);
  });
  ipcMain.handle('brash:memorySave', (event, value: unknown) => {
    const api = verified(event);
    const input = parseMemorySave(value);
    const selected = input.sessionId === null ? null : selectedSession(api, input.sessionId);
    return memory.save(
      input,
      selected?.workspacePath ?? null,
      selected?.runs.map((run) => run.id) ?? [],
    );
  });
  ipcMain.handle('brash:memoryDelete', (event, id: unknown, sessionId: unknown) => {
    const api = verified(event);
    memory.delete(
      requireString(id, 'memoryId', 120),
      sessionId === null ? null : selectedSession(api, sessionId).workspacePath,
    );
  });
  ipcMain.handle('brash:refreshArtifacts', (event, id: unknown) =>
    verified(event).refreshArtifacts(requireString(id, 'sessionId', 100)),
  );
  ipcMain.handle('brash:previewIssues', (event, address: unknown) => {
    verified(event);
    return previews.issues(requireString(address, 'preview address', 2000));
  });
  ipcMain.handle('brash:refreshHtml', (event, address: unknown) => {
    verified(event);
    return previews.reload(requireString(address, 'preview address', 2000));
  });
  ipcMain.handle('brash:openHtml', async (event, id: unknown, locale: unknown) => {
    const api = verified(event);
    if (id !== null) selectedSession(api, id);
    const selected = await dialog.showOpenDialog({
      title: english(locale) ? 'Open interactive HTML' : '인터랙티브 HTML 열기',
      properties: ['openFile'],
      filters: [{ name: 'HTML', extensions: ['html', 'htm'] }],
    });
    const path = selected.filePaths[0];
    return selected.canceled || !path ? null : previews.open(path);
  });
  ipcMain.handle('brash:composerOptions', (event, provider: unknown, sessionId: unknown) =>
    verified(event).composerOptions(
      requireProvider(provider),
      sessionId === null ? null : requireString(sessionId, 'sessionId', 100),
    ),
  );

  ipcMain.handle('brash:resumeHistory', (event, provider: unknown, id: unknown) =>
    verified(event).resumeHistory(
      requireProvider(provider),
      requireString(id, 'history session', 120),
    ),
  );
  ipcMain.handle('brash:snapshot', (event) => verified(event).snapshot());
  ipcMain.handle('brash:historyList', (event, provider: unknown, cursor: unknown) =>
    verified(event).historyList(requireProvider(provider), parseHistoryCursor(cursor)),
  );
  ipcMain.handle('brash:historyRead', (event, provider: unknown, id: unknown, cursor: unknown) =>
    verified(event).historyRead(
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
    return selected.canceled || !path ? null : api.create(provider, path);
  });
  ipcMain.handle('brash:newConversation', (event, provider: unknown, source: unknown) =>
    verified(event).newConversation(requireProvider(provider), parseHandoffSource(source)),
  );
  ipcMain.handle('brash:sessionTimeline', (event, id: unknown, cursor: unknown) => {
    const api = verified(event);
    return api.timeline(selectedSession(api, id).id, parseHistoryTimelineCursor(cursor));
  });
  ipcMain.handle('brash:send', async (event, value: unknown) => {
    const api = verified(event);
    const input = parseSend(value);
    await api.assertNotOpenElsewhere(input.sessionId);
    api.send(input);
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
    return selected.canceled ? [] : api.attach(id, selected.filePaths);
  });
  ipcMain.handle('brash:cancel', (event, value: unknown) =>
    verified(event).cancel(requireString(value, 'runId', 100)),
  );
  ipcMain.handle('brash:respond', (event, id: unknown, value: unknown) =>
    verified(event).respond(requireString(id, 'runId', 100), parseAnswer(value)),
  );
  ipcMain.handle('brash:review', (event, value: unknown) =>
    verified(event).review(requireString(value, 'sessionId', 100)),
  );
  ipcMain.handle('brash:artifact', async (event, id: unknown, path: unknown) => {
    const api = verified(event);
    const selected = selectedSession(api, id);
    const name = requireString(path, 'artifact path', 1000);
    const content = await api.artifact(selected.id, name);
    return content.kind === 'html'
      ? previews.open(resolve(selected.workspacePath, name), content, selected.workspacePath)
      : content;
  });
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
  const storage = join(app.getPath('userData'), 'local');
  memory = new MemoryService({
    store: new MemoryStore(storage),
    newId: randomUUID,
    now: () => new Date().toISOString(),
  });
  service = new DesktopService(
    storage,
    (state) => {
      if (window && !window.isDestroyed()) window.webContents.send('brash:state', state);
    },
    undefined,
    memory,
  );
  await service.initialize();
  registerIpc();
  await createWindow();
}
app.on('before-quit', (event) => {
  if (closing) return;
  event.preventDefault();
  closing = true;
  void (service?.close() ?? Promise.resolve()).then(
    () => app.quit(),
    (error: unknown) => {
      dialog.showErrorBox('Brash 종료 오류', String(error));
      app.exit(1);
    },
  );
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
