import { decodeEntities, stripTags } from './html.mjs';

const UA = 'Mozilla/5.0 (compatible; AISearch/1.0)';

function resolveHref(href) {
  if (href.startsWith('//')) href = 'https:' + href;
  try {
    const u = new URL(href);
    if (/(^|\.)duckduckgo\.com$/.test(u.hostname) && u.pathname.startsWith('/l/')) {
      const target = u.searchParams.get('uddg');
      if (target) return decodeURIComponent(target);
    }
    return u.toString();
  } catch {
    return href;
  }
}

export async function searchWeb(query, count = 8) {
  const url = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query) + '&kl=wt-wt';
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new Error(`Search provider returned ${res.status}`);
  }
  const html = await res.text();

  const anchors = [];
  const linkRe = /<a\b[^>]*class="[^"]*result__a[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = linkRe.exec(html))) {
    const tag = m[0].slice(0, m[0].indexOf('>') + 1);
    const hm = tag.match(/href="([^"]*)"/);
    if (!hm) continue;
    anchors.push({
      start: m.index,
      end: linkRe.lastIndex,
      url: resolveHref(decodeEntities(hm[1])),
      title: stripTags(m[1]),
    });
  }

  const snippets = [];
  const snippetRe = /<a\b[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
  while ((m = snippetRe.exec(html))) {
    snippets.push({ start: m.index, text: stripTags(m[1]) });
  }

  const results = [];
  for (let i = 0; i < anchors.length && results.length < count; i++) {
    const a = anchors[i];
    if (!a.title || !/^https?:\/\//i.test(a.url)) continue;
    const nextStart = i + 1 < anchors.length ? anchors[i + 1].start : html.length;
    const snip = snippets.find((s) => s.start > a.end && s.start < nextStart);
    results.push({
      title: a.title,
      url: a.url,
      snippet: snip ? snip.text : '',
    });
  }
  return results;
}
