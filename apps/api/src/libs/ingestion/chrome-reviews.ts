import axios from 'axios';
import { parse } from 'node-html-parser';

const origin = 'https://chromewebstore.google.com';
type Reason = 'CHROME_INVALID_ID' | 'CHROME_REDIRECT' | 'CHROME_HTTP' | 'CHROME_TIMEOUT' |
  'CHROME_NETWORK' | 'CHROME_RESPONSE_LIMIT' | 'CHROME_LAYOUT' | 'CHROME_INVALID_ROWS';

export class ChromeCollectionError extends Error {
  constructor(readonly reason: Reason, readonly httpStatus?: number, readonly received?: number) {
    super('COLLECTION_FAILED');
  }
}

// Google redirects ID-only listings to their current slug. Never pass a raw
// Location to the HTTP client or follow a redirect to another extension.
function canonicalPath(location: string | undefined, id: string, status: number) {
  const target = location && URL.canParse(location, origin) ? new URL(location, origin) : undefined;
  const parts = target?.pathname.split('/');
  if (!target || target.origin !== origin || target.username || target.password ||
      !parts || parts.length !== 5 || parts[1] !== 'detail' || !parts[2] ||
      parts[3] !== id || parts[4] !== 'reviews') throw new ChromeCollectionError('CHROME_REDIRECT', status);
  return target.pathname;
}

export async function chromeRows(externalAppId: string) {
  if (!/^(?:[a-zA-Z0-9_-]+\/)?[a-p]{32}$/.test(externalAppId)) throw new ChromeCollectionError('CHROME_INVALID_ID');
  const id = externalAppId.slice(-32);
  let path = '/detail/' + externalAppId + '/reviews';
  const signal = AbortSignal.timeout(10000);
  for (let hop = 0; hop < 2; hop++) {
    const response = await axios.get<string>(origin + path + '?hl=en', {
      timeout: 10000, signal, maxContentLength: 2000000, maxRedirects: 0,
      responseType: 'text', validateStatus: () => true,
    }).catch((error: unknown) => {
      const code = (error as { code?: string })?.code;
      throw new ChromeCollectionError(signal.aborted || code === 'ECONNABORTED' || code === 'ETIMEDOUT'
        ? 'CHROME_TIMEOUT' : code === 'ERR_BAD_RESPONSE' ? 'CHROME_RESPONSE_LIMIT' : 'CHROME_NETWORK');
    });
    const { status, data } = response;
    if ([301, 302, 303, 307, 308].includes(status)) {
      if (hop) throw new ChromeCollectionError('CHROME_REDIRECT', status);
      path = canonicalPath(response.headers?.location, id, status);
      continue;
    }
    if (status !== 200) throw new ChromeCollectionError('CHROME_HTTP', status);
    const root = parse(data);
    const sections = root.querySelectorAll('section.T7rvce').slice(0, 100);
    if (!sections.length && !root.querySelectorAll('main h2, main h3, main p, main span')
      .some(el => /^No reviews(?: yet)?\.?$/i.test(el.text.trim()))) {
      throw new ChromeCollectionError('CHROME_LAYOUT', status);
    }
    return sections.map(section => {
      const header = section.querySelector('h3');
      const spans = header?.querySelectorAll('span');
      const rating = header?.querySelector('[role="img"]');
      const label = rating?.getAttribute('aria-label') || rating?.getAttribute('title');
      return { userName: spans?.[0]?.rawText, text: section.querySelector('p')?.rawText,
        date: spans?.at(-1)?.rawText, score: Number(label?.match(/^([1-5]) out of 5/)?.[1]) };
    });
  }
  throw new ChromeCollectionError('CHROME_REDIRECT');
}
