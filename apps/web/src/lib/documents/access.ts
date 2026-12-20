import 'server-only';
export function documentsUIEnabled(uid: string) {
  return process.env.DOCUMENTS_UI_ENABLED === 'true' && !!uid &&
    (process.env.AI_OWNER_UIDS || '').split(',').map(s => s.trim()).includes(uid);
}
export function documentPermissions() {
  return { upload: process.env.DOCUMENT_UPLOADS_ENABLED === 'true', search: process.env.AI_DOCUMENT_SEARCH_ENABLED === 'true',
    recovery: process.env.DOCUMENT_RECOVERY_ENABLED === 'true' };
}
