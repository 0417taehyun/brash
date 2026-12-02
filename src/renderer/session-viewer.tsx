import type { DesktopBridge, Session } from '../contracts/desktop.js';
import { HistoricalWorkspace } from './historical-workspace.js';
export function ArtifactViewer({ session, bridge }: { session: Session; bridge: DesktopBridge }) {
  return (
    <HistoricalWorkspace
      source={{ kind: 'session', id: session.id }}
      bridge={bridge}
      view="artifacts"
    />
  );
}
