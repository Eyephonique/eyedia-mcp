import { AsyncLocalStorage } from "node:async_hooks";
export interface AccessContext { owner?: string; requestId?: string; sessionId?: string; isTest?: boolean; }
export const pageSpeedContext = new AsyncLocalStorage<AccessContext>();
