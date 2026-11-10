import gplay from 'google-play-scraper';
import apple from 'app-store-scraper';
import axios from 'axios';
import { parse } from 'node-html-parser';
import { SourceReview, SourceReviewSchema } from './identity';

export type CollectionPage = { reviews: SourceReview[]; pages: number; received: number; skipped: number; hasMore: boolean; nextCursor?: string };
export async function collectReviews(store: string, externalAppId: string, cursor?: string, maxPages = 1): Promise<CollectionPage> {
  if (!['GooglePlay', 'AppleStore', 'ChromeExt'].includes(store) || !externalAppId || externalAppId.length > 500 ||
      !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 3 || (cursor && cursor.length > 20000)) throw new Error('COLLECTION_INPUT');
  if ((store === 'GooglePlay' && !/^[A-Za-z][A-Za-z0-9_.]*$/.test(externalAppId)) ||
      (store === 'AppleStore' && !/^\d{1,20}$/.test(externalAppId))) throw new Error('COLLECTION_INPUT');
  const result: CollectionPage = { reviews: [], pages: 0, received: 0, skipped: 0, hasMore: false };
  let next = cursor;
  for (let page = 0; page < maxPages; page++) {
    let raw: any[];
    if (store === 'GooglePlay') {
      // Installed scraper requests 150 upstream rows. Keep the whole page so its
      // continuation token never skips rows discarded by a smaller `num` value.
      const response = await gplay.reviews({ appId: externalAppId, sort: (gplay.sort as any).NEWEST, num: 150, paginate: true,
        ...(next ? { nextPaginationToken: next } : {}), requestOptions: { timeout: { request: 10000 }, retry: { limit: 0 } } } as any);
      raw = (response?.data || []).slice(0, 150);
      const token = response?.nextPaginationToken;
      if (token && (typeof token !== 'string' || token.length > 20000)) throw new Error('COLLECTION_CURSOR');
      next = token || undefined;
    } else if (store === 'AppleStore') {
      const number = next ? Number(next) : 1;
      if (!Number.isInteger(number) || number < 1 || number > 10) throw new Error('COLLECTION_CURSOR');
      raw = (await apple.reviews({ id: externalAppId, sort: apple.sort.RECENT, page: number, requestOptions: { timeout: 10000 } }) || []).slice(0, 100);
      next = raw.length && number < 10 ? String(number + 1) : undefined;
    } else {
      if (next || !/^(?:[a-zA-Z0-9_-]+\/)?[a-p]{32}$/.test(externalAppId)) throw new Error('COLLECTION_INPUT');
      const response = await axios.get(`https://chrome.google.com/webstore/detail/${externalAppId}/reviews`, { timeout: 10000, maxContentLength: 2000000, maxRedirects: 0 });
      raw = parse(response.data).querySelectorAll('section.T7rvce').slice(0, 100).map(section => {
        const info = section.querySelector('h3')?.childNodes;
        const text = section.querySelector('p')?.rawText;
        return { userName: info?.[0]?.rawText, text, date: info?.[2]?.rawText,
          score: Number(info?.[1]?.['rawAttrs']?.match(/title="([\d.]+)/)?.[1]) };
      });
      next = undefined;
    }
    result.pages++;
    result.received += raw.length;
    for (const entry of raw) {
      const suppliedDate = entry.date ?? entry.updated;
      const date = new Date(store === 'ChromeExt' && !/\b(?:19|20)\d{2}\b/.test(String(suppliedDate)) ? 'invalid' : suppliedDate ?? 'invalid');
      const id = entry.id === undefined || entry.id === null ? undefined : String(entry.id);
      const sourceUrl = store === 'GooglePlay' ? `https://play.google.com/store/apps/details?id=${encodeURIComponent(externalAppId)}${id ? `&reviewId=${encodeURIComponent(id)}` : ''}`
        : store === 'AppleStore' ? `https://apps.apple.com/us/app/id${encodeURIComponent(externalAppId)}?see-all=reviews`
        : `https://chromewebstore.google.com/detail/${externalAppId}?hl=en`;
      let reference = sourceUrl;
      if (store === 'AppleStore' && typeof entry.url === 'string') {
        try { const url = new URL(entry.url); if (url.protocol === 'https:' && ['itunes.apple.com', 'apps.apple.com'].includes(url.hostname)) reference = url.toString(); } catch { /* keep app reference */ }
      }
      const item = SourceReviewSchema.safeParse({ name: entry.userName, comment: entry.text, date, rating: entry.score,
        sourceReviewId: id, sourceUpdatedAt: date, sourceUrl: reference,
        ...(typeof entry.version === 'string' && entry.version ? { appVersion: entry.version } : {}) });
      if (item.success) result.reviews.push(item.data); else result.skipped++;
    }
    result.hasMore = store === 'ChromeExt' ? true : !!next; // DOM scraping cannot establish complete coverage.
    result.nextCursor = next;
    if (!next) break;
  }
  return result;
}
