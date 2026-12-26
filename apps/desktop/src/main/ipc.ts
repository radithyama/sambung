import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { inputSchemas, type Input, type Method, type Outputs } from '../common/api.js';
import { invokeChannel } from '../common/channels.js';
import { isAppUrl } from './protocol.js';

export type Handlers = {
  [M in Method]: (input: Input<M>) => Outputs[M] | Promise<Outputs[M]>;
};

function isTrusted(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  return frame !== null && frame.parent === null && isAppUrl(frame.url);
}

/** Every call has to come from the app's own page and match its schema. */
export function registerHandlers(handlers: Handlers): void {
  for (const method of Object.keys(handlers) as Method[]) {
    const handler = handlers[method] as (input: unknown) => unknown;
    ipcMain.handle(invokeChannel(method), (event, input: unknown) => {
      if (!isTrusted(event)) throw new Error('Not allowed');
      const parsed = inputSchemas[method].safeParse(input);
      if (!parsed.success) throw new Error(`Invalid input for ${method}`);
      return handler(parsed.data);
    });
  }
}
