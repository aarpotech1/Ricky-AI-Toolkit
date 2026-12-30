"""Tests for static_handler. Run with: python3 -m unittest test_static_handler -v"""

import http.client
import tempfile
import threading
import unittest
from pathlib import Path

import static_handler as sh


class HelperTests(unittest.TestCase):
    def test_parse_range(self):
        self.assertEqual(sh.parse_range("bytes=0-4", 10), (0, 4))
        self.assertEqual(sh.parse_range("bytes=5-", 10), (5, 9))
        self.assertEqual(sh.parse_range("bytes=-3", 10), (7, 9))
        self.assertEqual(sh.parse_range("bytes=0-999", 10), (0, 9))
        self.assertIsNone(sh.parse_range("bytes=0-1,3-4", 10))
        self.assertIsNone(sh.parse_range("items=0-1", 10))
        with self.assertRaises(sh.RangeNotSatisfiable):
            sh.parse_range("bytes=10-", 10)
        with self.assertRaises(sh.RangeNotSatisfiable):
            sh.parse_range("bytes=-0", 10)

    def test_guess_content_type(self):
        self.assertEqual(sh.guess_content_type(Path("a.js")), "text/javascript; charset=utf-8")
        self.assertEqual(sh.guess_content_type(Path("a.svg")), "image/svg+xml; charset=utf-8")
        self.assertEqual(sh.guess_content_type(Path("a.bin")), "application/octet-stream")

    def test_etag_matches(self):
        self.assertTrue(sh.etag_matches('"abc"', '"abc"'))
        self.assertTrue(sh.etag_matches('W/"abc"', '"abc"'))
        self.assertTrue(sh.etag_matches("*", '"abc"'))
        self.assertFalse(sh.etag_matches('"xyz"', '"abc"'))


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name)
        (root / "index.html").write_text("<h1>home</h1>")
        (root / "a.txt").write_text("hello world")
        (root / ".hidden").write_text("secret")
        (root / "sub").mkdir()
        (root / "sub" / "b.txt").write_text("b")
        (root / "sub" / "index.html").write_text("b")
        (root / "listing").mkdir()
        (root / "listing" / "c.txt").write_text("c")
        (root / "secret.txt").write_text("outside")

        cls.outside = tempfile.TemporaryDirectory()
        outside_file = Path(cls.outside.name) / "oops.txt"
        outside_file.write_text("outside the root")
        try:
            (root / "link.txt").symlink_to(outside_file)
            cls.has_symlink = True
        except (OSError, NotImplementedError):
            cls.has_symlink = False

        cls.server = sh.make_server(root, host="127.0.0.1", port=0)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.tmp.cleanup()
        cls.outside.cleanup()

    def request(self, method, path, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.request(method, path, headers=headers or {})
            response = conn.getresponse()
            body = response.read()
            return response, body
        finally:
            conn.close()

    def test_get_file(self):
        response, body = self.request("GET", "/a.txt")
        self.assertEqual(response.status, 200)
        self.assertEqual(body, b"hello world")
        self.assertEqual(response.getheader("Content-Type"), "text/plain; charset=utf-8")
        self.assertEqual(response.getheader("Content-Length"), "11")
        self.assertIsNotNone(response.getheader("ETag"))
        self.assertEqual(response.getheader("Accept-Ranges"), "bytes")

    def test_head(self):
        response, body = self.request("HEAD", "/a.txt")
        self.assertEqual(response.status, 200)
        self.assertEqual(body, b"")
        self.assertEqual(response.getheader("Content-Length"), "11")

    def test_conditional_304(self):
        response, _ = self.request("GET", "/a.txt")
        etag = response.getheader("ETag")
        response, body = self.request("GET", "/a.txt", {"If-None-Match": etag})
        self.assertEqual(response.status, 304)
        self.assertEqual(body, b"")

    def test_if_modified_since_304(self):
        response, _ = self.request("GET", "/a.txt")
        modified = response.getheader("Last-Modified")
        response, _ = self.request("GET", "/a.txt", {"If-Modified-Since": modified})
        self.assertEqual(response.status, 304)

    def test_range(self):
        response, body = self.request("GET", "/a.txt", {"Range": "bytes=0-4"})
        self.assertEqual(response.status, 206)
        self.assertEqual(body, b"hello")
        self.assertEqual(response.getheader("Content-Range"), "bytes 0-4/11")
        self.assertEqual(response.getheader("Content-Length"), "5")

    def test_range_suffix(self):
        response, body = self.request("GET", "/a.txt", {"Range": "bytes=-5"})
        self.assertEqual(response.status, 206)
        self.assertEqual(body, b"world")
        self.assertEqual(response.getheader("Content-Range"), "bytes 6-10/11")

    def test_range_unsatisfiable(self):
        response, _ = self.request("GET", "/a.txt", {"Range": "bytes=100-200"})
        self.assertEqual(response.status, 416)
        self.assertEqual(response.getheader("Content-Range"), "bytes */11")

    def test_if_range_mismatch_sends_full_file(self):
        response, body = self.request(
            "GET", "/a.txt", {"Range": "bytes=0-4", "If-Range": '"stale"'}
        )
        self.assertEqual(response.status, 200)
        self.assertEqual(body, b"hello world")

    def test_index(self):
        response, body = self.request("GET", "/")
        self.assertEqual(response.status, 200)
        self.assertEqual(body, b"<h1>home</h1>")

    def test_directory_redirect(self):
        response, _ = self.request("GET", "/sub")
        self.assertEqual(response.status, 301)
        self.assertEqual(response.getheader("Location"), "/sub/")

    def test_directory_index(self):
        response, body = self.request("GET", "/sub/")
        self.assertEqual(response.status, 200)
        self.assertEqual(body, b"b")

    def test_directory_listing(self):
        response, body = self.request("GET", "/listing/")
        self.assertEqual(response.status, 200)
        self.assertIn(b"c.txt", body)
        self.assertNotIn(b"index.html", body)

    def test_missing_404(self):
        response, _ = self.request("GET", "/nope.txt")
        self.assertEqual(response.status, 404)

    def test_traversal_blocked(self):
        # ".." is clamped at the root, so this is the root's own secret.txt.
        response, body = self.request("GET", "/../secret.txt")
        self.assertEqual(response.status, 200)
        self.assertEqual(body, b"outside")
        # Encoded traversal stays inside the root too.
        response, _ = self.request("GET", "/%2e%2e/%2e%2e/etc/passwd")
        self.assertEqual(response.status, 404)

    def test_hidden_file(self):
        response, _ = self.request("GET", "/.hidden")
        self.assertEqual(response.status, 404)

    def test_method_not_allowed(self):
        response, _ = self.request("POST", "/a.txt")
        self.assertEqual(response.status, 405)
        self.assertEqual(response.getheader("Allow"), "GET, HEAD")

    def test_symlink_outside_root(self):
        if not self.has_symlink:
            self.skipTest("symlinks not supported on this platform")
        response, _ = self.request("GET", "/link.txt")
        self.assertEqual(response.status, 404)


if __name__ == "__main__":
    unittest.main()
