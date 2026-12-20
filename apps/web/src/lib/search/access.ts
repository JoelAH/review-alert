import 'server-only';

export function semanticSearchEnabled(uid: string) {
  return process.env.AI_SEMANTIC_SEARCH_ENABLED === 'true' && !!uid &&
    (process.env.AI_OWNER_UIDS || '').split(',').map(value => value.trim()).includes(uid);
}
