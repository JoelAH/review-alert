// Browser-safe HTTP contracts only. No backend imports, credentials, or SDKs.
export type SemanticSearchRequest = {
  query: string; appIds: string[];
  filters?: { rating?: number; appVersion?: string };
};
export type SemanticReview = {
  reviewId: string; appId: string; text: string; rating: number; date: string;
  category?: string; appVersion?: string;
  source: { store?: string; reviewId?: string; url?: string };
};
export type SemanticSearchResponse = { reviews: SemanticReview[]; mode: 'semantic'; complete: false };
const idPattern = /^[a-f\d]{24}$/i;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const keysOnly = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every(key => keys.includes(key));

export function parseSearchRequest(value: unknown): SemanticSearchRequest | null {
  if (!record(value) || !keysOnly(value, ['query', 'appIds', 'filters']) ||
      typeof value.query !== 'string' || !value.query.trim() || value.query.trim().length > 1000 ||
      !Array.isArray(value.appIds) || value.appIds.length < 1 || value.appIds.length > 50 ||
      !value.appIds.every(id => typeof id === 'string' && idPattern.test(id))) return null;
  const appIds = (value.appIds as string[]).map(id => id.toLowerCase());
  if (new Set(appIds).size !== appIds.length) return null;
  let filters: SemanticSearchRequest['filters'];
  if (value.filters !== undefined) {
    const f = value.filters;
    if (!record(f) || !keysOnly(f, ['rating', 'appVersion']) ||
        (f.rating !== undefined && (typeof f.rating !== 'number' || !Number.isInteger(f.rating) || f.rating < 1 || f.rating > 5)) ||
        (f.appVersion !== undefined && (typeof f.appVersion !== 'string' || !f.appVersion.trim() || f.appVersion.trim().length > 100))) return null;
    filters = { ...(f.rating !== undefined ? { rating: f.rating as number } : {}),
      ...(f.appVersion !== undefined ? { appVersion: (f.appVersion as string).trim() } : {}) };
  }
  return { query: value.query.trim(), appIds, ...(filters ? { filters } : {}) };
}

function sourceReference(value: unknown): SemanticReview['source'] {
  if (!record(value)) return {};
  const hosts: Record<string, string[]> = { GooglePlay: ['play.google.com'], AppleStore: ['apps.apple.com', 'itunes.apple.com'],
    ChromeExt: ['chromewebstore.google.com', 'chrome.google.com'] };
  const store = typeof value.store === 'string' && Object.hasOwn(hosts, value.store) ? value.store : undefined;
  let url: string | undefined;
  try {
    const candidate = new URL(String(value.url));
    if (store && candidate.protocol === 'https:' && !candidate.username && !candidate.password &&
        !candidate.port && hosts[store].includes(candidate.hostname)) url = candidate.toString();
  } catch { /* Keep original identifiers even when no usable source URL exists. */ }
  return { ...(store ? { store } : {}), ...(typeof value.reviewId === 'string' && value.reviewId.length <= 500 ? { reviewId: value.reviewId } : {}),
    ...(url ? { url } : {}) };
}

// Return an explicit field allowlist instead of relaying arbitrary upstream data.
// Similarity scores and internal cache/usage details are not needed by the UI.
export function parseSearchResponse(value: unknown, appIds: string[]): SemanticSearchResponse | null {
  if (!record(value) || value.mode !== 'semantic' || value.complete !== false ||
      !Array.isArray(value.reviews) || value.reviews.length > 6) return null;
  const reviews: SemanticReview[] = [], seen = new Set<string>();
  for (const row of value.reviews) {
    if (!record(row) || typeof row.reviewId !== 'string' || !idPattern.test(row.reviewId) || seen.has(row.reviewId.toLowerCase()) ||
        typeof row.appId !== 'string' || !appIds.includes(row.appId.toLowerCase()) ||
        typeof row.text !== 'string' || row.text.length > 20000 ||
        typeof row.rating !== 'number' || !Number.isInteger(row.rating) || row.rating < 1 || row.rating > 5 ||
        typeof row.date !== 'string' || !Number.isFinite(Date.parse(row.date))) return null;
    seen.add(row.reviewId.toLowerCase());
    reviews.push({ reviewId: row.reviewId.toLowerCase(), appId: row.appId.toLowerCase(), text: row.text,
      rating: row.rating, date: new Date(row.date).toISOString(),
      ...(typeof row.category === 'string' && row.category.length <= 100 ? { category: row.category } : {}),
      ...(typeof row.appVersion === 'string' && row.appVersion.length <= 100 ? { appVersion: row.appVersion } : {}),
      source: sourceReference(row.source) });
  }
  return { reviews, mode: 'semantic', complete: false };
}

export function searchErrorMessage(status: number) {
  switch (status) {
    case 400: case 413: return 'Check your question and filters, then try again.';
    case 401: return 'Your session has expired. Sign in again to search.';
    case 403: return 'Search is not available for the selected app or account.';
    case 429: return 'Your search allowance or rate limit has been reached. Try again later.';
    default: return 'Semantic search is unavailable right now. Try again later.';
  }
}
