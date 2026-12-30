#!/usr/bin/env python3
"""A static file handler built on the Python standard library.

Use it two ways:

* As a reusable handler on your own ``ThreadingHTTPServer``: build a
  :class:`Config` and call :class:`StaticServer`.
* As a small server from the command line::

      python3 static_handler.py ./public --port 8080

It serves files from a single root directory, with MIME types, ETag /
Last-Modified conditional requests, byte range requests (including
resume and single-range media seeking), directory index / listing, and
protection against path traversal and symlinks that escape the root.
"""

from __future__ import annotations

import argparse
import email.utils
import html
import mimetypes
import posixpath
import re
import stat
import sys
import time
import urllib.parse
from dataclasses import dataclass
from datetime import timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Optional, Sequence, Tuple

CHUNK_SIZE = 64 * 1024
RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")

TEXT_TYPES = {
    "application/javascript",
    "application/json",
    "application/xml",
    "image/svg+xml",
}

# A few types `mimetypes` may not know on a minimal system.
EXTRA_TYPES = {
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".json": "application/json",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".wasm": "application/wasm",
}


@dataclass(frozen=True)
class Config:
    """Settings for a static server."""

    root: Path
    index_files: Tuple[str, ...] = ("index.html", "index.htm")
    directory_listing: bool = True
    show_hidden: bool = False
    cache_control: str = "no-cache"


class PathError(Exception):
    """A request path that cannot be mapped to a file under the root."""

    def __init__(self, status: HTTPStatus, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


class RangeNotSatisfiable(Exception):
    """The requested byte range does not overlap the file."""


# --------------------------------------------------------------------------
# Path handling
# --------------------------------------------------------------------------

def resolve_request_path(root: Path, raw_path: str, show_hidden: bool) -> Path:
    """Map a request path to a real path inside ``root``.

    Raises :class:`PathError` for malformed paths, hidden paths (when
    ``show_hidden`` is off), and anything that would resolve outside the
    root, including through symlinks.
    """
    if raw_path.startswith("http://") or raw_path.startswith("https://"):
        # Absolute-form request target (as sent to proxies).
        raw_path = urllib.parse.urlsplit(raw_path).path or "/"
    else:
        raw_path = raw_path.split("?", 1)[0].split("#", 1)[0]
    try:
        decoded = urllib.parse.unquote(raw_path, errors="strict")
    except UnicodeDecodeError as exc:
        raise PathError(HTTPStatus.BAD_REQUEST, "Malformed path") from exc
    if "\x00" in decoded:
        raise PathError(HTTPStatus.BAD_REQUEST, "Malformed path")

    # Treat backslashes as separators too, so they cannot smuggle a path.
    decoded = decoded.replace("\\", "/")
    normalized = posixpath.normpath("/" + decoded)
    segments = [part for part in normalized.split("/") if part and part != "."]
    if not show_hidden and any(part.startswith(".") for part in segments):
        raise PathError(HTTPStatus.NOT_FOUND, "Not found")

    root_resolved = root.resolve()
    candidate = root_resolved.joinpath(*segments)
    try:
        resolved = candidate.resolve(strict=False)
    except OSError as exc:
        raise PathError(HTTPStatus.NOT_FOUND, "Not found") from exc

    if resolved != root_resolved and root_resolved not in resolved.parents:
        # A symlink that leads outside the served directory.
        raise PathError(HTTPStatus.NOT_FOUND, "Not found")
    return resolved


# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------

def guess_content_type(path: Path) -> str:
    """Guess a Content-Type, with a charset for textual types."""
    suffix = path.suffix.lower()
    content_type = EXTRA_TYPES.get(suffix)
    if content_type is None:
        content_type, _ = mimetypes.guess_type(path.name)
    if content_type is None:
        content_type = "application/octet-stream"
    if content_type.startswith("text/") or content_type in TEXT_TYPES:
        content_type += "; charset=utf-8"
    return content_type


def make_etag(st: os.stat_result) -> str:
    """A strong-looking ETag from the file's size and modification time."""
    return f'"{st.st_mtime_ns:x}-{st.st_size:x}"'


def etag_matches(header_value: str, etag: str) -> bool:
    """Whether an If-None-Match / If-Range value matches ``etag``."""
    for candidate in header_value.split(","):
        candidate = candidate.strip()
        if candidate == "*":
            return True
        if candidate.startswith("W/"):
            candidate = candidate[2:]
        if candidate == etag:
            return True
    return False


def parse_http_date(value: str) -> Optional[float]:
    """Parse an HTTP date into a POSIX timestamp, or None if invalid."""
    try:
        parsed = email.utils.parsedate_to_datetime(value)
    except (TypeError, ValueError, IndexError):
        return None
    if parsed is None:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.timestamp()


def parse_range(header_value: str, size: int) -> Optional[Tuple[int, int]]:
    """Parse a single byte range against a file of ``size`` bytes.

    Returns ``(start, end)`` inclusive, None when the header should be
    ignored (malformed or multiple ranges), or raises
    :class:`RangeNotSatisfiable` for a range outside the file.
    """
    match = RANGE_RE.match(header_value.strip())
    if not match:
        return None
    first, last = match.groups()
    if not first and not last:
        return None

    if not first:
        # Suffix range: the final N bytes.
        suffix = int(last)
        if suffix == 0 or size == 0:
            raise RangeNotSatisfiable
        start = max(size - suffix, 0)
        end = size - 1
    else:
        start = int(first)
        end = int(last) if last else size - 1
        if start > end or start >= size:
            raise RangeNotSatisfiable
        end = min(end, size - 1)
    return start, end


def human_size(size: int) -> str:
    """Format a byte count for the directory listing."""
    if size < 1024:
        return f"{size} B"
    value = float(size)
    for unit in ("kB", "MB", "GB", "TB"):
        value /= 1024.0
        if value < 1024 or unit == "TB":
            return f"{value:.1f} {unit}"
    return f"{size} B"


ListingEntry = Tuple[str, bool, int, float]  # name, is_dir, size, mtime


def render_listing(url_path: str, entries: Sequence[ListingEntry]) -> str:
    """Render a directory listing as a self-contained HTML page."""
    title = html.escape(url_path)
    rows = []
    if url_path != "/":
        rows.append(
            '<li class="entry"><a class="name" href="../">../</a></li>'
        )
    for name, is_dir, size, mtime in entries:
        href = urllib.parse.quote(name, safe="") + ("/" if is_dir else "")
        display = html.escape(name + ("/" if is_dir else ""))
        size_text = "&mdash;" if is_dir else html.escape(human_size(size))
        date_text = html.escape(time.strftime("%Y-%m-%d %H:%M", time.localtime(mtime)))
        rows.append(
            f'<li class="entry"><a class="name" href="{href}">{display}</a>'
            f'<span class="size">{size_text}</span>'
            f'<span class="date">{date_text}</span></li>'
        )
    body = "\n".join(rows) or '<li class="entry empty">(empty)</li>'
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Index of {title}</title>
<style>
  body {{ font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
         margin: 2rem auto; max-width: 56rem; padding: 0 1rem; color: #222; }}
  h1 {{ font-size: 1.1rem; font-weight: 600; margin-bottom: 1rem; }}
  ul {{ list-style: none; margin: 0; padding: 0; }}
  .entry {{ display: grid; grid-template-columns: 1fr auto auto; gap: 1rem;
            padding: .35rem .5rem; border-radius: 4px; }}
  .entry:hover {{ background: #f2f2f2; }}
  .entry.empty {{ color: #777; }}
  a {{ color: #0b57d0; text-decoration: none; }}
  a:hover {{ text-decoration: underline; }}
  .size, .date {{ color: #666; white-space: nowrap; font-size: .9em; }}
  @media (max-width: 30rem) {{ .date {{ display: none; }} .entry {{ grid-template-columns: 1fr auto; }} }}
</style>
</head>
<body>
<h1>Index of {title}</h1>
<ul>
{body}
</ul>
</body>
</html>
"""


# --------------------------------------------------------------------------
# Request handler
# --------------------------------------------------------------------------

class StaticHandler(BaseHTTPRequestHandler):
    """Serves files from ``server.config.root``."""

    protocol_version = "HTTP/1.1"
    server_version = "StaticHandler/1.0"

    @property
    def config(self) -> Config:
        return self.server.config  # type: ignore[attr-defined]

    # -- HTTP methods ------------------------------------------------------

    def do_GET(self) -> None:
        self._serve(send_body=True)

    def do_HEAD(self) -> None:
        self._serve(send_body=False)

    def do_POST(self) -> None:
        self._method_not_allowed()

    def do_PUT(self) -> None:
        self._method_not_allowed()

    def do_DELETE(self) -> None:
        self._method_not_allowed()

    def do_PATCH(self) -> None:
        self._method_not_allowed()

    def _method_not_allowed(self) -> None:
        # Don't read any request body; close the connection afterwards.
        self.close_connection = True
        self._send_error(
            HTTPStatus.METHOD_NOT_ALLOWED,
            "Method not allowed",
            extra_headers=[("Allow", "GET, HEAD")],
            send_body=True,
        )

    # -- Serving -----------------------------------------------------------

    def _serve(self, send_body: bool) -> None:
        config = self.config
        try:
            target = resolve_request_path(config.root, self.path, config.show_hidden)
        except PathError as exc:
            self._send_error(exc.status, exc.message, send_body=send_body)
            return

        if target.is_dir():
            if not self._raw_path().endswith("/"):
                query = self.path.split("?", 1)[1] if "?" in self.path else ""
                location = self._raw_path() + "/" + (("?" + query) if query else "")
                self._redirect(location)
                return
            for name in config.index_files:
                index = target / name
                if index.is_file() and self._inside_root(index):
                    target = index
                    break
            else:
                if not config.directory_listing:
                    self._send_error(HTTPStatus.NOT_FOUND, "Not found", send_body=send_body)
                    return
                self._serve_listing(target, send_body)
                return

        self._serve_file(target, send_body)

    def _raw_path(self) -> str:
        return self.path.split("?", 1)[0].split("#", 1)[0]

    def _inside_root(self, path: Path) -> bool:
        """Whether ``path`` (after resolving symlinks) stays under the root."""
        root = self.config.root.resolve()
        try:
            resolved = path.resolve(strict=True)
        except OSError:
            return False
        return resolved == root or root in resolved.parents

    def _serve_file(self, path: Path, send_body: bool) -> None:
        try:
            st = path.stat()
        except OSError:
            self._send_error(HTTPStatus.NOT_FOUND, "Not found", send_body=send_body)
            return
        if not stat.S_ISREG(st.st_mode):
            self._send_error(HTTPStatus.NOT_FOUND, "Not found", send_body=send_body)
            return

        size = st.st_size
        etag = make_etag(st)
        last_modified = email.utils.formatdate(st.st_mtime, usegmt=True)
        content_type = guess_content_type(path)

        common_headers = [
            ("ETag", etag),
            ("Last-Modified", last_modified),
            ("Cache-Control", self.config.cache_control),
        ]

        # Conditional GET: If-None-Match wins over If-Modified-Since.
        if self._is_not_modified(etag, st.st_mtime):
            self.send_response(HTTPStatus.NOT_MODIFIED)
            for name, value in common_headers:
                self.send_header(name, value)
            self.end_headers()
            return

        byte_range: Optional[Tuple[int, int]] = None
        range_header = self.headers.get("Range")
        if range_header and self._if_range_ok(etag, st.st_mtime):
            try:
                byte_range = parse_range(range_header, size)
            except RangeNotSatisfiable:
                self._send_error(
                    HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
                    "Requested range not satisfiable",
                    extra_headers=[("Content-Range", f"bytes */{size}")],
                    send_body=send_body,
                )
                return

        try:
            handle = path.open("rb")
        except OSError:
            self._send_error(HTTPStatus.NOT_FOUND, "Not found", send_body=send_body)
            return

        with handle:
            if byte_range is not None:
                start, end = byte_range
                self.send_response(HTTPStatus.PARTIAL_CONTENT)
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                length = end - start + 1
            else:
                start = 0
                length = size
                self.send_response(HTTPStatus.OK)

            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(length))
            self.send_header("Accept-Ranges", "bytes")
            for name, value in common_headers:
                self.send_header(name, value)
            self.end_headers()

            if send_body and length > 0:
                handle.seek(start)
                self._copy_body(handle, length)

    def _serve_listing(self, directory: Path, send_body: bool) -> None:
        try:
            children = list(directory.iterdir())
        except OSError:
            self._send_error(HTTPStatus.NOT_FOUND, "Not found", send_body=send_body)
            return

        entries = []
        for child in children:
            if not self.config.show_hidden and child.name.startswith("."):
                continue
            try:
                st = child.stat()
            except OSError:
                continue
            if stat.S_ISDIR(st.st_mode):
                entries.append((child.name, True, 0, st.st_mtime))
            elif stat.S_ISREG(st.st_mode):
                entries.append((child.name, False, st.st_size, st.st_mtime))
        entries.sort(key=lambda item: (not item[1], item[0].lower()))

        url_path = urllib.parse.unquote(self._raw_path()) or "/"
        page = render_listing(url_path, entries).encode("utf-8")

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(page)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if send_body:
            self._write_body(page)

    # -- Conditional / range helpers ---------------------------------------

    def _is_not_modified(self, etag: str, mtime: float) -> bool:
        if_none_match = self.headers.get("If-None-Match")
        if if_none_match is not None:
            return etag_matches(if_none_match, etag)
        if_modified_since = self.headers.get("If-Modified-Since")
        if if_modified_since:
            since = parse_http_date(if_modified_since)
            if since is not None:
                return int(mtime) <= since
        return False

    def _if_range_ok(self, etag: str, mtime: float) -> bool:
        """Check an If-Range precondition; absent or matching means yes."""
        if_range = self.headers.get("If-Range")
        if not if_range:
            return True
        if_range = if_range.strip()
        if if_range.startswith('"') or if_range.startswith("W/"):
            return etag_matches(if_range, etag)
        since = parse_http_date(if_range)
        if since is None:
            return False
        return int(mtime) <= since

    # -- Response helpers --------------------------------------------------

    def _redirect(self, location: str) -> None:
        body = (
            "<!DOCTYPE html><meta charset=\"utf-8\">"
            f"<p>Moved to <a href=\"{html.escape(location)}\">"
            f"{html.escape(location)}</a>.</p>"
        ).encode("utf-8")
        self.send_response(HTTPStatus.MOVED_PERMANENTLY)
        self.send_header("Location", location)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self._write_body(body)

    def _send_error(
        self,
        status: HTTPStatus,
        message: str,
        extra_headers: Optional[Sequence[Tuple[str, str]]] = None,
        send_body: bool = True,
    ) -> None:
        # Never leak a traceback or the filesystem layout.
        text = f"{int(status)} {status.phrase}: {message}" if message else f"{int(status)} {status.phrase}"
        body = (text + "\n").encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in extra_headers or ():
            self.send_header(name, value)
        if status == HTTPStatus.BAD_REQUEST:
            self.close_connection = True
        self.end_headers()
        if send_body and self.command != "HEAD":
            self._write_body(body)

    def _copy_body(self, handle, length: int) -> None:
        remaining = length
        while remaining > 0:
            chunk = handle.read(min(CHUNK_SIZE, remaining))
            if not chunk:
                break
            if not self._write_body(chunk):
                return
            remaining -= len(chunk)

    def _write_body(self, data: bytes) -> bool:
        try:
            self.wfile.write(data)
            return True
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
            return False

    def log_message(self, format: str, *args) -> None:
        try:
            sys.stderr.write(
                "%s - %s\n" % (self.address_string(), format % args)
            )
        except OSError:
            pass

    def log_error(self, format: str, *args) -> None:
        self.log_message(format, *args)


# --------------------------------------------------------------------------
# Server
# --------------------------------------------------------------------------

class StaticServer(ThreadingHTTPServer):
    """A threaded HTTP server whose handler serves files under ``config.root``."""

    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address: Tuple[str, int], config: Config) -> None:
        self.config = config
        super().__init__(address, StaticHandler)


def make_server(
    root: Path,
    host: str = "127.0.0.1",
    port: int = 8000,
    **config_options,
) -> StaticServer:
    """Create a :class:`StaticServer` serving ``root`` on ``host:port``.

    Extra keyword arguments are passed to :class:`Config`.
    """
    root = Path(root)
    if not root.is_dir():
        raise NotADirectoryError(f"Not a directory: {root}")
    return StaticServer((host, port), Config(root=root.resolve(), **config_options))


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Serve a directory over HTTP with the Python standard library."
    )
    parser.add_argument("directory", nargs="?", default=".", help="directory to serve (default: .)")
    parser.add_argument("-b", "--host", default="127.0.0.1", help="address to bind (default: 127.0.0.1)")
    parser.add_argument("-p", "--port", type=int, default=8000, help="port to bind (default: 8000)")
    parser.add_argument(
        "--cache-control",
        default="no-cache",
        help="Cache-Control header for files (default: no-cache)",
    )
    parser.add_argument("--no-listing", action="store_true", help="don't generate listings for directories without an index file")
    parser.add_argument("--show-hidden", action="store_true", help="serve dotfiles and hidden directories")
    args = parser.parse_args(argv)

    try:
        server = make_server(
            Path(args.directory),
            host=args.host,
            port=args.port,
            directory_listing=not args.no_listing,
            show_hidden=args.show_hidden,
            cache_control=args.cache_control,
        )
    except (NotADirectoryError, OSError) as exc:
        parser.error(str(exc))

    host, port = server.server_address[:2]
    print(f"Serving {server.config.root} at http://{host}:{port}/ (Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
