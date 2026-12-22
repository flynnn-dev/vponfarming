import { contextBridge, ipcRenderer } from 'electron';
import {
  EVENT_CHANNEL_PREFIX,
  INVOKE_CHANNEL_PREFIX,
  IPC_CHANNELS,
  IPC_EVENTS,
  type IpcChannel,
  type IpcEventName,
  type IpcEvents,
  type IpcRequest,
  type IpcResponse,
  type IpcResult,
  type VpfBridge,
} from '@shared/ipc';

const allowedChannels = new Set<string>(IPC_CHANNELS);
const allowedEvents = new Set<string>(IPC_EVENTS);

const bridge: VpfBridge = {
  invoke<C extends IpcChannel>(channel: C, payload?: IpcRequest<C>): Promise<IpcResult<IpcResponse<C>>> {
    if (!allowedChannels.has(channel)) {
      return Promise.resolve({
        ok: false,
        error: { code: 'FORBIDDEN', message: `Blocked IPC channel: ${String(channel)}` },
      });
    }
    return ipcRenderer.invoke(`${INVOKE_CHANNEL_PREFIX}${channel}`, payload);
  },

  on<E extends IpcEventName>(event: E, listener: (payload: IpcEvents[E]) => void): () => void {
    if (!allowedEvents.has(event)) {
      throw new Error(`Blocked IPC event: ${String(event)}`);
    }
    const ipcName = `${EVENT_CHANNEL_PREFIX}${event}`;
    const wrapped = (_evt: Electron.IpcRendererEvent, data: IpcEvents[E]) => listener(data);
    ipcRenderer.on(ipcName, wrapped);
    return () => ipcRenderer.removeListener(ipcName, wrapped);
  },

  platform: process.platform,
};

contextBridge.exposeInMainWorld('vpf', bridge);
