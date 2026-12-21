import axios from 'axios';

/** The same public Apple review RSS feed used by the former scraper. */
export async function collectAppleReviews(appId: string, page: number): Promise<any[]> {
  if (!/^\d{1,20}$/.test(appId) || !Number.isInteger(page) || page < 1 || page > 10) throw new Error('COLLECTION_INPUT');
  const response = await axios.get(`https://itunes.apple.com/us/rss/customerreviews/page=${page}/id=${appId}/sortby=mostrecent/json`, {
    timeout: 10000, maxContentLength: 2000000, maxBodyLength: 2000000, maxRedirects: 0, responseType: 'json',
  });
  const feed = response.data?.feed;
  if (!feed || typeof feed !== 'object' || Array.isArray(feed)) throw new Error('APPLE_FEED');
  const entries = feed.entry == null ? [] : Array.isArray(feed.entry) ? feed.entry : [feed.entry];
  return entries.slice(0, 100).map((entry: any) => ({
    id: entry?.id?.label, userName: entry?.author?.name?.label, text: entry?.content?.label,
    score: Number(entry?.['im:rating']?.label), updated: entry?.updated?.label,
    version: entry?.['im:version']?.label, url: entry?.link?.attributes?.href,
  }));
}
