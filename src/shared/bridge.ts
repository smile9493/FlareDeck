import type { ActionMap } from './actions';

export type InvokeFn = <K extends keyof ActionMap>(
  action: K,
  input?: ActionMap[K]['input'],
) => Promise<ActionMap[K]['output']>;

export interface FlareDeckBridge {
  invoke: InvokeFn;
  platform: string;
  version: string;
}
