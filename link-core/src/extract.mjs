import { decodeEntities } from './html.mjs';

const UA = 'Mozilla/5.0 (compatible; AISearch/1.0)';

export async function extractPage(targetUrl, maxChars = 8000) {
  let u;
  try {
    u = new URL(targetUrl);
  } catch {
    throw new Error('Invalid URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Only http and https URLs are supported');
  }

  const res = await fetch(u.toString(), {
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,text/plain;q=0.9,*/*;q=0.5',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new Error(`Page returned ${res.status}`);
  }

  const type = res.headers.get('content-type') || '';
  if (!/text\/html|text\/plain|application\/xhtml|application\/xml|application\/json/i.test(type)) {
    throw new Error(`Unsupported content type: ${type.split(';')[0] || 'unknown'}`);
  }

  let body = await res.text();
  if (body.length > 1500000) body = body.slice(0, 1500000);

  if (!/html|xml/i.test(type)) {
    const text = body.replace(/\s+/g, ' ').trim().slice(0, maxChars);
    return {
      url: res.url || u.toString(),
      title: '',
      text,
      truncated: body.trim().length > maxChars,
    };
  }

  const titleMatch = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() : '';

  let content = body;
  const mainMatch = content.match(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1>/i);
  if (mainMatch && mainMatch[2].length > 500) {
    content = mainMatch[2];
  } else {
    const bodyMatch = content.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    if (bodyMatch) content = bodyMatch[1];
  }

  content = content
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|canvas|template|iframe|nav|footer|header|aside|form)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|main|h[1-6]|li|tr|ul|ol|blockquote|pre|table)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  let text = decodeEntities(content)
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');

  const truncated = text.length > maxChars;
  if (truncated) text = text.slice(0, maxChars).trimEnd() + '…';

  return {
    url: res.url || u.toString(),
    title,
    text,
    truncated,
  };
}
