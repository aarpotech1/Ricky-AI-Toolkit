# Link Core

A data core of links, by AARPOTECH. Search Open Library, the Library of
Congress, the Internet Archive and the whole web (a vendored AI Search engine,
DuckDuckGo-based, keyless), and keep the addresses you find — permanently, in a
Neon Postgres database.

It is also an **MCP server** (`/mcp`), so an AI bot can plug in and use it:

| Tool | What it does |
| --- | --- |
| `search_libraries` | Search all three libraries at once (or one), get addresses |
| `save_link` | Store a link (by url, or by query — saves the best match) |
| `list_links` | Everything saved, newest first, optional filter |
| `delete_link` | Remove a saved link by address |
| `web_search` | Search the whole web; titles, snippets, addresses |
| `read_page` | Read any web page down to clean readable text |

Also installed under `/apigen/`: **apigen**, the OpenAPI 3.x → typed client
generator (TypeScript, Python, Go) — full browser UI at `/apigen/`.

## Layout

```
index.html        dashboard: search / library / add link, localStorage side of the core
server.js         Node stdlib-only server: dashboard, /search, /apigen/, and the MCP endpoint
src/              the AI Search engine (search.mjs, extract.mjs, html.mjs)
apigen/           the apigen code generator, served statically at /apigen/
Dockerfile        container build; the server listens on 0.0.0.0:$PORT
```

## Run

```sh
docker build -t link-core . && docker run -p 8080:8080 link-core
# or, with Node 22:
node server.js
```

Environment:

- `DATABASE_URL` — Neon Postgres connection string. Without it, searching and
  reading work, and save/list/delete answer that no database is connected.
- `CORE_TOKEN` (optional) — when set, `/mcp` requires
  `Authorization: Bearer <token>` (or `x-core-token: <token>`).
- `PORT` — default 8080.

Connect a bot by adding `http://<host>:8080/mcp` as an MCP server (or a custom
connector) in its settings.

The working copy of this program lives in the FreeMilk "Link Core" project;
this folder is a copy kept in the toolbox.
