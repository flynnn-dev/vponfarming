import type { IpcChannel, IpcErrorCode, IpcEventName, IpcEvents, IpcRequest, IpcResponse } from '@shared/ipc';

export class ApiError extends Error {
  readonly code: IpcErrorCode;
  readonly details?: unknown;

  constructor(code: IpcErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.details = details;
  }
}

function getBridge() {
  if (!window.vpf) {
    throw new ApiError('INTERNAL', 'Desktop IPC bridge is unavailable. Launch the application via Electron.');
  }
  return window.vpf;
}

export async function invoke<C extends IpcChannel>(
  channel: C,
  ...args: IpcRequest<C> extends void ? [] : [payload?: IpcRequest<C>]
): Promise<IpcResponse<C>> {
  const res = await getBridge().invoke(channel, args[0] as IpcRequest<C>);
  if (!res.ok) {
    throw new ApiError(res.error.code, res.error.message, res.error.details);
  }
  return res.data;
}

export function subscribe<E extends IpcEventName>(
  event: E,
  listener: (payload: IpcEvents[E]) => void,
): () => void {
  if (!window.vpf) return () => undefined;
  return window.vpf.on(event, listener);
}
