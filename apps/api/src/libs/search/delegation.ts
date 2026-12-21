import { AsyncLocalStorage } from 'node:async_hooks';
export const delegatedSearch = new AsyncLocalStorage<string>();
export function isDelegated(uid:string) {
  return process.env.MCP_SEMANTIC_ENABLED==='true' && !!uid && delegatedSearch.getStore()===uid;
}
