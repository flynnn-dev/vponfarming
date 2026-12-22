/// <reference types="vite/client" />
import type { VpfBridge } from '@shared/ipc';

declare global {
  interface Window {
    vpf: VpfBridge;
  }
}

export {};
