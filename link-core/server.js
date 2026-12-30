/*
 * Link Core — MCP server + dashboard.
 *
 * One small Node server, no framework. It serves the Link Core dashboard
 * (index.html) and exposes an MCP endpoint at /mcp so an AI bot can plug in:
 *
 *   search_libraries  — search Open Library, the Library of Congress and the
 *                       Internet Archive, and return the web addresses found.
 *   save_link         — store a link in the core (by url, or by query: the best
 *                       search match is saved).
 *   list_links        — everything saved, newest first, optional filter text.
 *   delete_link       — remove a link by its address.
 *
 * Links are stored in a Neon serverless Postgres database (DATABASE_URL).
 * Without that key the search tool still works, and the save/list/delete tools
 * answer with a clear message asking for the key.
 *
 * If CORE_TOKEN is set, every /mcp request must send it as
 * "Authorization: Bearer <token>" (or "x-core-token: <token>").
 */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

let neonCtor = null;
try { neonCtor = require('@neondatabase/serverless').neon; } catch (e) { /* no driver installed yet */ }

// ---------- helpers shared with the dashboard ----------

function safeHttpUrl(u) {
  try {
    const parsed = new URL(String(u).trim());
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') ? parsed.href : null;
  } catch (e) {
    return null;
  }
}

function shortUrl(u) {
  return String(u).replace(/^https?:\/\//, '').replace(/^www\./, '');
}

const OL_FIELDS = 'key,title,author_name,first_publish_year,cover_i,edition_count';

const SOURCES = {
  openlibrary: {
    label: 'Open Library',
    search: async function (q) {
      const url = 'https://openlibrary.org/search.json?q=' + encodeURIComponent(q) +
        '&fields=' + encodeURIComponent(OL_FIELDS) + '&limit=15';
      const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
      if (!res.ok) throw new Error('Open Library answered ' + res.status);
      const data = await res.json();
      const docs = Array.isArray(data.docs) ? data.docs : [];
      return docs.map(function (d) {
        if (!d.key) return null;
        return {
          url: 'https://openlibrary.org' + d.key,
          title: d.title || 'Untitled',
          author: Array.isArray(d.author_name) ? d.author_name.slice(0, 3).join(', ') : '',
          year: d.first_publish_year || '',
          cover: d.cover_i ? 'https://covers.openlibrary.org/b/id/' + d.cover_i + '-M.jpg' : '',
          source: 'openlibrary'
        };
      }).filter(Boolean);
    }
  },
  loc: {
    label: 'Library of Congress',
    search: async function (q) {
      const url = 'https://www.loc.gov/search/?q=' + encodeURIComponent(q) + '&fo=json&c=15';
      const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
      if (!res.ok) throw new Error('The Library of Congress answered ' + res.status);
      const data = await res.json();
      const docs = Array.isArray(data.results) ? data.results : [];
      return docs.map(function (d) {
        const u = safeHttpUrl(d.id || d.url || '');
        if (!u || u.indexOf('loc.gov') === -1) return null;
        let cover = '';
        if (Array.isArray(d.image_url) && d.image_url.length) {
          cover = String(d.image_url[d.image_url.length - 1]);
          if (!/^https?:/i.test(cover)) cover = 'https:' + cover;
        }
        return {
          url: u,
          title: d.title || 'Untitled',
          author: Array.isArray(d.creator) ? d.creator.slice(0, 3).join(', ')
            : (typeof d.creator === 'string' ? d.creator : ''),
          year: d.date || '',
          cover: cover,
          source: 'loc'
        };
      }).filter(Boolean);
    }
  },
  archive: {
    label: 'Internet Archive',
    search: async function (q) {
      const url = 'https://archive.org/advancedsearch.php?q=' + encodeURIComponent(q) +
        '&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=creator&fl%5B%5D=year&rows=15&page=1&output=json';
      const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
      if (!res.ok) throw new Error('The Internet Archive answered ' + res.status);
      const data = await res.json();
      const docs = data && data.response && Array.isArray(data.response.docs) ? data.response.docs : [];
      return docs.map(function (d) {
        if (!d.identifier) return null;
        return {
          url: 'https://archive.org/details/' + d.identifier,
          title: d.title || d.identifier,
          author: Array.isArray(d.creator) ? d.creator.slice(0, 3).join(', ')
            : (typeof d.creator === 'string' ? d.creator : ''),
          year: d.year || '',
          cover: 'https://archive.org/services/img/' + d.identifier,
          source: 'archive'
        };
      }).filter(Boolean);
    }
  }
};

// ---------- AI Search engine (vendored from the AI Search repository) ----------

async function doWebSearch(q, count) {
  const engine = await import('./src/search.mjs');
  return engine.searchWeb(q, count);
}

async function searchLibraries(q, source) {
  if (source === 'web') {
    const web = await doWebSearch(q, 15);
    return web.map(function (r) {
      return { url: r.url, title: r.title, author: '', year: '', cover: '', snippet: r.snippet || '', source: 'web' };
    });
  }
  const wanted = (!source || source === 'all') ? Object.keys(SOURCES) : [SOURCES[source] ? source : 'all'];
  const settled = await Promise.allSettled(wanted.map(function (k) { return SOURCES[k].search(q); }));
  let found = [];
  settled.forEach(function (s) {
    if (s.status === 'fulfilled') found = found.concat(s.value);
  });
  const seen = new Set();
  return found.filter(function (r) {
    if (seen.has(r.url)) return false;
    seen.add(r.url);
    return true;
  });
}

// ---------- database (Neon serverless Postgres) ----------

let db = null;
let tableReady = null;

function getDb() {
  if (db !== null) return db;
  if (process.env.DATABASE_URL && neonCtor) db = neonCtor(process.env.DATABASE_URL);
  else db = false;
  return db;
}

async function ensureTable(d) {
  if (!tableReady) {
    tableReady = d`CREATE TABLE IF NOT EXISTS links (
      id text PRIMARY KEY,
      url text UNIQUE NOT NULL,
      title text,
      author text,
      year text,
      cover text,
      tags jsonb DEFAULT '[]',
      note text,
      source text,
      added_at timestamptz DEFAULT now()
    )`.then(function () { return true; }).catch(function (err) {
      tableReady = null;
      throw err;
    });
  }
  await tableReady;
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// ---------- MCP ----------

const SERVER_INFO = { name: 'Link Core', version: '1.0.0' };

const TOOLS = [
  {
    name: 'search_libraries',
    description: 'Search Open Library, the Library of Congress and the Internet Archive (all three at once by default) and get the web addresses of what they hold. Call save_link afterwards to keep an address.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A title, author, subject or any topic' },
        source: { type: 'string', enum: ['all', 'openlibrary', 'loc', 'archive'], description: 'Which library to search. Default: all.' }
      },
      required: ['query']
    }
  },
  {
    name: 'save_link',
    description: 'Save a link into the user\'s link core so it can be looked up later. Give a url, or give a query to search the libraries and save the best match. A pasted or known address needs no search.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The http(s) address to save' },
        title: { type: 'string', description: 'A short title for the link' },
        author: { type: 'string', description: 'Author or source' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Tags for later lookup' },
        note: { type: 'string', description: 'Why it matters or what to use it for' },
        query: { type: 'string', description: 'Instead of url: search the libraries and save the best match' },
        source: { type: 'string', enum: ['all', 'openlibrary', 'loc', 'archive'], description: 'Which library a query search uses. Default: all.' }
      }
    }
  },
  {
    name: 'list_links',
    description: 'List the links saved in the core, newest first, with their addresses.',
    inputSchema: {
      type: 'object',
      properties: {
        filter: { type: 'string', description: 'Only links whose title, source, note, address or tags match this text' }
      }
    }
  },
  {
    name: 'delete_link',
    description: 'Delete a link from the core by its address.',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'The saved address to remove' } },
      required: ['url']
    }
  },
  {
    name: 'web_search',
    description: 'Search the whole web with the built-in AI Search engine (DuckDuckGo-based, no key needed). Returns titles, snippets and addresses. Call read_page to read a page, or save_link to keep an address in the core.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to search for' },
        count: { type: 'integer', description: 'How many results, 1-20. Default 8.' }
      },
      required: ['query']
    }
  },
  {
    name: 'read_page',
    description: 'Read a web page down to its readable text — no navigation, ads or scripts — given its address. Use it after web_search, or on any link in the core.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The http(s) address to read' },
        maxChars: { type: 'integer', description: 'Maximum characters of text to return (200-20000). Default 6000.' }
      },
      required: ['url']
    }
  }
];

function textResult(text, isError) {
  const out = { content: [{ type: 'text', text: text }] };
  if (isError) out.isError = true;
  return out;
}

function dbMissing() {
  return 'The link core has no database connected yet, so nothing can be stored. ' +
    'Ask the owner to set the LINKCORE DATABASE_URL key (a Neon Postgres connection string) and publish again.';
}

async function toolSearch(args) {
  const q = String(args.query || '').trim();
  if (!q) return textResult('Give a query: a title, author, subject or topic to look for.', true);
  try {
    const found = await searchLibraries(q, args.source);
    if (!found.length) return textResult('Nothing found for “' + q + '”. Try another spelling or a broader term.');
    const lines = found.map(function (r, i) {
      return (i + 1) + '. ' + r.title +
        (r.author || r.year ? ' — ' + [r.author, r.year].filter(Boolean).join(', ') : '') +
        '\n   ' + r.url + '  (' + SOURCES[r.source].label + ')';
    });
    return textResult(lines.join('\n') + '\n\nCall save_link with a url to keep it in the core.');
  } catch (err) {
    return textResult('Search failed: ' + (err && err.message ? err.message : 'network error'), true);
  }
}

async function toolSave(args) {
  const d = getDb();
  if (!d) return textResult(dbMissing(), true);
  try {
    await ensureTable(d);
    let picked = null;
    if (args.url) {
      const u = safeHttpUrl(args.url);
      if (!u) return textResult('“' + args.url + '” is not a valid http or https address.', true);
      picked = { url: u, title: '', author: '', year: '', cover: '', source: 'direct' };
    } else if (args.query) {
      const found = await searchLibraries(String(args.query), args.source);
      if (!found.length) return textResult('Nothing found for “' + args.query + '”, so nothing was saved.');
      picked = found[0];
    } else {
      return textResult('Give a url to save, or a query to search and save the best match.', true);
    }

    const exists = await d`SELECT id FROM links WHERE url = ${picked.url}`;
    if (exists.length) return textResult('Already in the core: ' + picked.url);

    const tags = Array.isArray(args.tags) ? args.tags.map(String).slice(0, 12) : [];
    const note = typeof args.note === 'string' ? args.note.slice(0, 2000) : '';
    const author = (typeof args.author === 'string' && args.author.trim()) ? args.author.trim() : (picked.author || '');
    const title = (typeof args.title === 'string' && args.title.trim()) ? args.title.trim() : (picked.title || shortUrl(picked.url));

    await d`INSERT INTO links (id, url, title, author, year, cover, tags, note, source)
             VALUES (${uid()}, ${picked.url}, ${title}, ${author}, ${String(picked.year || '')},
               ${picked.cover || ''}, ${JSON.stringify(tags)}::jsonb, ${note}, ${picked.source})`;

    return textResult('Saved: ' + title + '\n   ' + picked.url +
      (author || picked.year ? '\n   ' + [author, picked.year].filter(Boolean).join(' · ') : ''));
  } catch (err) {
    return textResult('Could not save: ' + (err && err.message ? err.message : 'database error'), true);
  }
}

async function toolList(args) {
  const d = getDb();
  if (!d) return textResult(dbMissing(), true);
  try {
    await ensureTable(d);
    const f = args && typeof args.filter === 'string' ? args.filter.trim() : '';
    const rows = f
      ? await d`SELECT url, title, author, year, source, note, tags FROM links
                 WHERE title ILIKE ${'%' + f + '%'} OR author ILIKE ${'%' + f + '%'} OR url ILIKE ${'%' + f + '%'}
                    OR note ILIKE ${'%' + f + '%'} OR tags::text ILIKE ${'%' + f + '%'}
                 ORDER BY added_at DESC LIMIT 100`
      : await d`SELECT url, title, author, year, source, note, tags FROM links ORDER BY added_at DESC LIMIT 100`;
    if (!rows.length) return textResult(f ? 'Nothing in the core matches “' + f + '”.' : 'The core is empty.');
    const lines = rows.map(function (r, i) {
      return (i + 1) + '. ' + (r.title || shortUrl(r.url)) +
        (r.author || r.year ? ' — ' + [r.author, r.year].filter(Boolean).join(', ') : '') +
        '\n   ' + r.url +
        ((r.tags && r.tags.length) ? '\n   tags: ' + r.tags.join(', ') : '') +
        (r.note ? '\n   note: ' + r.note : '');
    });
    return textResult(rows.length + ' link' + (rows.length === 1 ? '' : 's') + ' in the core:\n\n' + lines.join('\n'));
  } catch (err) {
    return textResult('Could not list: ' + (err && err.message ? err.message : 'database error'), true);
  }
}

async function toolDelete(args) {
  const d = getDb();
  if (!d) return textResult(dbMissing(), true);
  const u = safeHttpUrl(args.url || '');
  if (!u) return textResult('Give the saved address (url) to delete.', true);
  try {
    await ensureTable(d);
    const out = await d`DELETE FROM links WHERE url = ${u}`;
    if (!out.length) return textResult('No saved link at ' + u + '.');
    return textResult('Deleted: ' + u);
  } catch (err) {
    return textResult('Could not delete: ' + (err && err.message ? err.message : 'database error'), true);
  }
}

async function toolWebSearch(args) {
  const q = String(args.query || '').trim();
  if (!q) return textResult('Give a query to search the web.', true);
  let count = Number(args.count) || 8;
  if (count < 1) count = 1;
  if (count > 20) count = 20;
  try {
    const found = await doWebSearch(q, count);
    if (!found.length) return textResult('No web results for “' + q + '”. Try different wording.');
    const lines = found.map(function (r, i) {
      return (i + 1) + '. ' + r.title + '\n   ' + r.url + (r.snippet ? '\n   ' + r.snippet : '');
    });
    return textResult(lines.join('\n') + '\n\nCall read_page to read a page, or save_link with its url to keep it in the core.');
  } catch (err) {
    return textResult('Web search failed: ' + (err && err.message ? err.message : 'network error'), true);
  }
}

async function toolReadPage(args) {
  const u = safeHttpUrl(args.url || '');
  if (!u) return textResult('Give a valid http or https address to read.', true);
  let maxChars = Number(args.maxChars) || 6000;
  if (maxChars < 200) maxChars = 200;
  if (maxChars > 20000) maxChars = 20000;
  try {
    const { extractPage } = await import('./src/extract.mjs');
    const page = await extractPage(u, maxChars);
    return textResult((page.title ? page.title + '\n\n' : '') + page.text +
      (page.truncated ? '\n\n[Text truncated at ' + maxChars + ' characters — call again with a higher maxChars for more.]' : ''));
  } catch (err) {
    return textResult('Could not read that page: ' + (err && err.message ? err.message : 'network error'), true);
  }
}

const TOOL_IMPL = {
  search_libraries: toolSearch,
  save_link: toolSave,
  list_links: toolList,
  delete_link: toolDelete,
  web_search: toolWebSearch,
  read_page: toolReadPage
};

async function callTool(name, args) {
  const fn = TOOL_IMPL[name];
  if (!fn) return textResult('Unknown tool: ' + name, true);
  return fn(args || {});
}

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id: id, result: result };
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id, error: { code: code, message: message } };
}

async function handleRpc(msg) {
  if (!msg || typeof msg !== 'object' || !msg.method) {
    return { error: rpcError(null, -32600, 'Invalid request'), notification: false };
  }
  const id = msg.id === undefined ? null : msg.id;
  const isNotification = msg.id === undefined;

  if (msg.method === 'initialize') {
    const p = msg.params || {};
    return {
      notification: false,
      result: rpcResult(id, {
        protocolVersion: p.protocolVersion || '2025-06-18',
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO
      })
    };
  }
  if (typeof msg.method === 'string' && msg.method.indexOf('notifications/') === 0) {
    return { notification: true };
  }
  if (msg.method === 'tools/list') {
    return { notification: false, result: rpcResult(id, { tools: TOOLS }) };
  }
  if (msg.method === 'tools/call') {
    const p = msg.params || {};
    const out = await callTool(p.name, p.arguments);
    return { notification: false, result: rpcResult(id, out) };
  }
  if (msg.method === 'ping') {
    return { notification: false, result: rpcResult(id, {}) };
  }
  return { notification: isNotification, error: rpcError(id, -32601, 'Method not found: ' + msg.method) };
}

// ---------- HTTP server ----------

const indexHtml = fs.readFileSync(path.join(__dirname, 'index.html'));

function authorized(req) {
  const t = process.env.CORE_TOKEN;
  if (!t) return true;
  const h = req.headers['authorization'] || req.headers['x-core-token'] || '';
  return h === ('Bearer ' + t) || h === t;
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization, x-core-token, mcp-session-id, mcp-protocol-version, last-event-id');
  res.setHeader('Access-Control-Expose-Headers', 'mcp-session-id');
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let size = 0;
    req.on('data', function (c) {
      size += c.length;
      if (size > 1e6) { reject(new Error('Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}

const server = http.createServer(async function (req, res) {
  const urlPath = (req.url || '/').split('?')[0];
  cors(res);

  try {
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    // Build marker — tells which server.js revision is deployed
    if (req.method === 'GET' && urlPath === '/version') {
      sendJson(res, 200, { service: 'link-core', dbQueries: 'tagged-template', build: 6 });
      return;
    }

    // Dashboard
    if (req.method === 'GET' && (urlPath === '/' || urlPath === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': indexHtml.length });
      res.end(req.method === 'HEAD' ? undefined : indexHtml);
      return;
    }

    // Plain search, handy for testing and for simple bots
    if (req.method === 'GET' && urlPath === '/search') {
      const q = new URL(req.url, 'http://x').searchParams.get('q') || '';
      if (!q) { sendJson(res, 400, { error: 'Give ?q=' }); return; }
      const source = new URL(req.url, 'http://x').searchParams.get('source') || 'all';
      sendJson(res, 200, { results: await searchLibraries(q, source) });
      return;
    }

    // MCP endpoint
    if (urlPath === '/mcp') {
      if (!authorized(req)) { sendJson(res, 401, rpcError(null, -32001, 'Unauthorized — send the access token.')); return; }
      if (req.method === 'GET') { res.writeHead(405, { Allow: 'POST, OPTIONS' }); res.end(); return; }
      if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST, OPTIONS' }); res.end(); return; }

      const raw = await readBody(req);
      let msgs;
      try { msgs = JSON.parse(raw); } catch (e) { sendJson(res, 400, rpcError(null, -32700, 'Parse error')); return; }
      const batch = Array.isArray(msgs) ? msgs : [msgs];

      const results = [];
      let anyNotification = false;
      for (const m of batch) {
        const r = await handleRpc(m);
        if (r.notification) { anyNotification = true; continue; }
        if (r.error) results.push(r.error);
        else results.push(r.result);
      }

      if (!results.length) { res.writeHead(202); res.end(); return; }
      sendJson(res, 200, Array.isArray(msgs) ? results : results[0]);
      return;
    }

    // apigen — the API code generator, installed under /apigen/
    if (req.method === 'GET' && urlPath === '/apigen') {
      res.writeHead(301, { Location: '/apigen/' });
      res.end();
      return;
    }
    if (req.method === 'GET' && urlPath.indexOf('/apigen/') === 0) {
      let rel = urlPath.slice('/apigen/'.length);
      if (!rel || rel.charAt(rel.length - 1) === '/') rel += 'index.html';
      if (rel.split('/').indexOf('..') !== -1) { res.writeHead(403); res.end(); return; }
      const types = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.mjs': 'text/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.yaml': 'text/plain; charset=utf-8',
        '.yml': 'text/plain; charset=utf-8',
        '.json': 'application/json'
      };
      try {
        const data = fs.readFileSync(path.join(__dirname, 'apigen', rel));
        res.writeHead(200, {
          'Content-Type': types[path.extname(rel).toLowerCase()] || 'application/octet-stream',
          'Content-Length': data.length
        });
        res.end(data);
      } catch (e) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  } catch (err) {
    sendJson(res, 500, rpcError(null, -32603, 'Internal error: ' + (err && err.message ? err.message : 'unknown')));
  }
});

const PORT = process.env.PORT || 8080;
server.listen(Number(PORT), '0.0.0.0', function () {
  console.log('Link Core listening on ' + PORT);
});
