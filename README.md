# Ricky AI Toolkit

A bare-chassis workbench for ML & AI development. Nine self-contained tools run in the browser with zero dependencies and no build step — open `index.html` (or the preview) and everything works offline, on-device.

## Tools

| Tool | What it does |
| --- | --- |
| Token & Cost Estimator | Estimate prompt tokens, per-call and total API spend across models (editable prices) |
| Dataset Inspector | Profile CSV/JSONL: column types, missing cells, duplicates, stats, value distributions |
| Dataset Splitter | Seeded train/val/test splits, optional stratification, CSV/JSONL export |
| Format Converter | CSV ⇄ JSONL / pretty JSON |
| Prompt Lab | `{{variable}}` templates, live fill, token estimate, saved templates (localStorage) |
| Vector Search Lab | Cosine / dot / Euclidean nearest-neighbour ranking over pasted embeddings |
| Metrics & Confusion Matrix | Accuracy, macro P/R/F1, per-class report, confusion matrix; MSE/RMSE/MAE/R² for regression |
| Synthetic Data Generator | Seeded Gaussian blobs or linear regression datasets, scatter preview, CSV/JSONL export |
| Gradient Descent Playground | Watch full-batch linear regression train, live fit and loss curve |

## Chassis layout

```
index.html          shell (sidebar nav + tool mount point)
css/app.css         shared design tokens and components
js/app.js           registry + hash router
js/lib/util.js      DOM builder, CSV/JSONL parsing, seeded RNG, downloads
js/tools/<id>.js    one module per tool
server/static_handler.py  stdlib-only Python static file server (see below)
```

Nothing is locked down: each tool is an independent ES module that default-exports
`{ id, name, blurb, icon, mount(root) }`. To add a tool, create `js/tools/<id>.js`
and add one import + one entry to the `tools` array in `js/app.js` — the sidebar,
routing and hash deep-links (`#/<id>`) pick it up automatically. Shared helpers in
`js/lib/util.js` cover everything the tools need; there is no framework to satisfy.

## Serving it locally

`server/static_handler.py` is a zero-dependency Python (standard library only) static
file handler, for serving this toolkit — or any folder — on the machine or LAN:

```sh
python3 server/static_handler.py . --port 8080          # http://127.0.0.1:8080/
python3 server/static_handler.py . -b 0.0.0.0 --port 80 # reachable from the LAN
```

It handles GET/HEAD, MIME types, `ETag`/`Last-Modified` 304s, single byte ranges
(`Range`, `If-Range`, 206/416), directory index (`index.html`) or an HTML listing,
trailing-slash redirects, and blocks path traversal and symlinks that escape the root.
Dotfiles are hidden unless `--show-hidden` is passed; `--no-listing` turns off listings,
`--cache-control` sets the header for files. It can also be embedded: `make_server(root,
host="127.0.0.1", port=8000)` returns a `ThreadingHTTPServer` you can `serve_forever()`.

Tests: `python3 -m unittest discover -s server -v`.

## Notes

- Token counts are heuristic (≈ chars / 4), intended for budgeting, not billing.
- Model prices in the estimator are placeholders — edit them in the UI.
- Saved prompt templates live in `localStorage` under `ricky-toolkit-prompt-templates`.
