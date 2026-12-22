import { EventEmitter } from 'node:events';
import type { IpcEventName, IpcEvents } from '@shared/ipc';

type Listener<E extends IpcEventName> = (payload: IpcEvents[E]) => void;

/** Small typed event bus used to push state changes from services to the UI. */
export class EventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(50);
  }

  emit<E extends IpcEventName>(event: E, payload: IpcEvents[E]): void {
    this.emitter.emit(event, payload);
  }

  on<E extends IpcEventName>(event: E, listener: Listener<E>): () => void {
    this.emitter.on(event, listener as (...args: unknown[]) => void);
    return () => this.emitter.off(event, listener as (...args: unknown[]) => void);
  }

  /** Subscribe to every event (used by the Electron bridge). */
  onAny(listener: (event: IpcEventName, payload: unknown) => void, events: readonly IpcEventName[]): () => void {
    const offs = events.map((e) => this.on(e, ((p: unknown) => listener(e, p)) as Listener<typeof e>));
    return () => offs.forEach((off) => off());
  }
}
