import type { DesktopBridge } from '../contracts/desktop.js';

declare global {
  interface Window {
    brash?: DesktopBridge;
  }
}
