import { parseHistoryEvidence } from '../contracts/history-evidence.js';
import { parseHandoffDraft } from '../contracts/handoff.js';
import { parseMemoryEntry, parseMemoryList } from '../contracts/memory.js';
import { parseComposerOptions } from '../contracts/composer.js';
import {
  parseHistoryPage,
  parseHistoryTimeline,
  parseHistoryTranscript,
} from '../contracts/history.js';
import { contextBridge, ipcRenderer } from 'electron';
import {
  isAttachment,
  isArtifact,
  parseArtifactContent,
  parseState,
  requireString,
} from '../contracts/desktop.js';
import type { DesktopBridge } from '../contracts/desktop.js';
const bridge: DesktopBridge = {
  prepareHandoff: async (source, target) =>
    parseHandoffDraft(await ipcRenderer.invoke('brash:prepareHandoff', source, target)),
  confirmHandoff: async (id, brief) =>
    requireString(await ipcRenderer.invoke('brash:confirmHandoff', id, brief), 'sessionId', 100),
  historyInspect: async (provider, id) =>
    parseHistoryEvidence(await ipcRenderer.invoke('brash:historyInspect', provider, id)),
  appInspect: async (id) => parseHistoryEvidence(await ipcRenderer.invoke('brash:appInspect', id)),
  historyDocument: async (id) =>
    parseArtifactContent(await ipcRenderer.invoke('brash:historyDocument', id)),
  memoryList: async (id) => parseMemoryList(await ipcRenderer.invoke('brash:memoryList', id)),
  memorySave: async (input) =>
    parseMemoryEntry(await ipcRenderer.invoke('brash:memorySave', input)),
  memoryDelete: async (id, sessionId) => {
    await ipcRenderer.invoke('brash:memoryDelete', id, sessionId);
  },
  refreshArtifacts: async (id) => {
    const result: unknown = await ipcRenderer.invoke('brash:refreshArtifacts', id);
    if (!Array.isArray(result) || !result.every(isArtifact))
      throw new Error('Invalid artifacts response');
    return result;
  },
  previewIssues: async (url) => {
    const value: unknown = await ipcRenderer.invoke('brash:previewIssues', url);
    if (
      !Array.isArray(value) ||
      value.length > 8 ||
      !value.every((item) => typeof item === 'string')
    )
      throw new Error('Invalid preview issue response');
    return value;
  },
  refreshHtml: async (url) =>
    parseArtifactContent(await ipcRenderer.invoke('brash:refreshHtml', url)),
  openHtml: async (id, locale) => {
    const result: unknown = await ipcRenderer.invoke('brash:openHtml', id, locale);
    return result === null ? null : parseArtifactContent(result);
  },
  composerOptions: async (provider, sessionId) =>
    parseComposerOptions(await ipcRenderer.invoke('brash:composerOptions', provider, sessionId)),
  resumeHistory: async (provider, id) =>
    requireString(await ipcRenderer.invoke('brash:resumeHistory', provider, id), 'sessionId', 100),
  historyList: async (provider, cursor) =>
    parseHistoryPage(await ipcRenderer.invoke('brash:historyList', provider, cursor)),
  historyRead: async (provider, id, cursor) =>
    parseHistoryTranscript(await ipcRenderer.invoke('brash:historyRead', provider, id, cursor)),
  sessionTimeline: async (id, cursor) =>
    parseHistoryTimeline(await ipcRenderer.invoke('brash:sessionTimeline', id, cursor)),
  snapshot: async () => parseState(await ipcRenderer.invoke('brash:snapshot')),
  openProject: async (provider, locale) => {
    const result: unknown = await ipcRenderer.invoke('brash:openProject', provider, locale);
    return result === null ? null : requireString(result, 'sessionId', 100);
  },
  newConversation: async (provider, source) =>
    requireString(
      await ipcRenderer.invoke('brash:newConversation', provider, source),
      'sessionId',
      100,
    ),
  send: async (input) => {
    await ipcRenderer.invoke('brash:send', input);
  },
  attach: async (id, locale) => {
    const result: unknown = await ipcRenderer.invoke('brash:attach', id, locale);
    if (!Array.isArray(result) || !result.every(isAttachment))
      throw new Error('Invalid attachment response');
    return result;
  },
  cancel: async (id) => {
    await ipcRenderer.invoke('brash:cancel', id);
  },
  respond: async (id, answer) => {
    await ipcRenderer.invoke('brash:respond', id, answer);
  },
  review: async (id) => {
    await ipcRenderer.invoke('brash:review', id);
  },
  artifact: async (id, path) =>
    parseArtifactContent(await ipcRenderer.invoke('brash:artifact', id, path)),
  onState: (listener) => {
    const receive = (_event: unknown, value: unknown) => listener(parseState(value));
    ipcRenderer.on('brash:state', receive);
    return () => {
      ipcRenderer.removeListener('brash:state', receive);
    };
  },
};
contextBridge.exposeInMainWorld('brash', bridge);
