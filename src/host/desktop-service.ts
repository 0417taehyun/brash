import { createHistoryEvidenceService } from '../adapters/history-evidence.js';
import type { MemoryContextReader } from '../application/memory-service.js';
import { createModelCatalog } from '../adapters/model-catalog.js';
import { createSkillCatalog } from '../adapters/skills.js';
import { createHistoryReader } from '../adapters/cli-history.js';
import { openElsewhere } from '../adapters/open-elsewhere.js';
import { randomUUID } from 'node:crypto';
import { LocalStore } from '../adapters/local-store.js';
import { createDesktopWorkspace } from '../adapters/desktop-workspace.js';
import { discoverProviders } from '../adapters/executables.js';
import { runProvider } from '../adapters/providers/index.js';
import { claudePermissionDefault, closeClaude } from '../adapters/providers/claude.js';
import { DesktopService as ApplicationDesktopService } from '../application/desktop-service.js';
import type { ProviderRunner } from '../application/provider.js';
import type { DesktopDependencies } from '../application/desktop-ports.js';
import type { DesktopState } from '../contracts/desktop.js';

export class DesktopService extends ApplicationDesktopService {
  readonly evidence: ReturnType<typeof createHistoryEvidenceService>;
  constructor(
    storagePath: string,
    emit: (state: DesktopState) => void,
    runner: ProviderRunner = runProvider,
    memory?: MemoryContextReader,
    discover: DesktopDependencies['discoverProviders'] = discoverProviders,
  ) {
    const store = new LocalStore(storagePath);
    const bindings = store
      .load()
      .flatMap((session) =>
        session.nativeSession ? [{ provider: session.provider, id: session.nativeSession.id }] : [],
      );
    const history = createHistoryReader(undefined, bindings);
    super(storagePath, emit, {
      history,
      models: createModelCatalog(),
      skills: createSkillCatalog(),
      store,
      workspace: createDesktopWorkspace(storagePath),
      newId: randomUUID,
      permissionDefault: claudePermissionDefault,
      discoverProviders: discover,
      openElsewhere,
      runner,
      ...(memory ? { memory } : {}),
    });
    this.evidence = createHistoryEvidenceService(history);
  }
  // Claude processes kept for background tasks have no run to cancel; they end with the server.
  override async close() {
    try {
      await super.close();
    } finally {
      await closeClaude();
    }
  }
}
