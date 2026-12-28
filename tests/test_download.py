import http.server
import json
import re
import socketserver
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock
from types import SimpleNamespace

import smartclass as sc


class _RangeHandler(http.server.BaseHTTPRequestHandler):
    payload = b"0123456789abcdef" * 8192  # 128 KiB
    fail_status = 0
    requests = []

    def log_message(self, *args):
        pass

    def do_GET(self):
        type(self).requests.append(dict(self.headers))
        if type(self).fail_status:
            self.send_response(type(self).fail_status)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        total = len(self.payload)
        range_header = self.headers.get("Range")
        if range_header:
            m = re.match(r"bytes=(\d+)-", range_header)
            start = int(m.group(1)) if m else 0
            body = self.payload[start:]
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{total - 1}/{total}")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_response(200)
            self.send_header("Content-Length", str(total))
            self.end_headers()
            self.wfile.write(self.payload)


class DownloadResumeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), _RangeHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        _RangeHandler.fail_status = 0
        _RangeHandler.requests = []
        self.client = sc.SmartClassClient(dns_servers="system")
        self.tmp = tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent)
        self.dir = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_resume_part_and_complete(self):
        dest = self.dir / "video.mp4"
        part = dest.with_name(dest.name + ".part")
        payload = _RangeHandler.payload
        part.write_bytes(payload[:50000])
        events = []
        result = sc.download_file_with_resume(
            self.client,
            self.base + "/video.mp4",
            dest,
            expected_size=len(payload),
            log=lambda _m: None,
            progress=events.append,
        )
        self.assertEqual(result, len(payload))
        self.assertEqual(dest.read_bytes(), payload)
        self.assertFalse(part.exists())
        self.assertEqual(_RangeHandler.requests[0].get("Range"), "bytes=50000-")
        self.assertTrue(events)
        self.assertAlmostEqual(events[-1]["ratio"], 1.0)

    def test_skip_existing_and_force_redownload(self):
        dest = self.dir / "video.mp4"
        payload = _RangeHandler.payload
        dest.write_bytes(payload)
        messages = []
        result = sc.download_file_with_resume(
            self.client,
            self.base + "/video.mp4",
            dest,
            expected_size=len(payload),
            log=messages.append,
        )
        self.assertEqual(result, len(payload))
        self.assertEqual(_RangeHandler.requests, [])
        self.assertTrue(any("[跳过]" in msg for msg in messages))

        dest.write_bytes(b"stale")
        result = sc.download_file_with_resume(
            self.client,
            self.base + "/video.mp4",
            dest,
            expected_size=len(payload),
            log=lambda _m: None,
            force=True,
        )
        self.assertEqual(result, len(payload))
        self.assertEqual(dest.read_bytes(), payload)
        self.assertEqual(len(_RangeHandler.requests), 1)

    def test_http_403_fails_fast_and_keeps_part(self):
        dest = self.dir / "video.mp4"
        part = dest.with_name(dest.name + ".part")
        part.write_bytes(b"partial")
        _RangeHandler.fail_status = 403
        with self.assertRaises(sc.LinkExpiredError) as ctx:
            sc.download_file_with_resume(
                self.client,
                self.base + "/video.mp4",
                dest,
                expected_size=len(_RangeHandler.payload),
                log=lambda _m: None,
            )
        self.assertIn("签名链接已过期", str(ctx.exception))
        self.assertEqual(len(_RangeHandler.requests), 1)
        self.assertEqual(part.read_bytes(), b"partial")

    def test_cmd_download_reuses_valid_merged_output(self):
        new_id = "abcdef1234567890abcdef1234567890"
        title = "Demo Lecture"
        out = self.dir / "out"
        work = out / sc.safe_filename(f"{title}__{new_id[:8]}")
        work.mkdir(parents=True)
        merged = work / (sc.safe_filename(title) + "__Video1-Video1.mp4")
        merged.write_bytes(b"existing merged video")
        t1 = sc.Track(1, "Video1", "Video1.mp4", "https://example.invalid/1", size=10)
        t2 = sc.Track(2, "Video1", "Video1.mp4", "https://example.invalid/2", size=10)
        seg1 = sc.Segment(1, "s1", 10.0, 0, "https://example.invalid/1.json", [t1])
        seg2 = sc.Segment(2, "s2", 10.0, 0, "https://example.invalid/2.json", [t2])
        args = SimpleNamespace(
            ref="1",
            catalog=self.dir / "missing.json",
            track="auto",
            merge=True,
            keep_parts=False,
            reencode=False,
            retries=4,
            force=False,
            quiet=True,
            dry_run=False,
            probe=False,
            list_tracks=False,
            out=out,
        )
        with mock.patch.object(sc, "resolve_new_id", return_value=new_id), \
             mock.patch.object(sc, "get_video_info", return_value={"Title": title, "Duration": 20}), \
             mock.patch.object(sc, "prepare_plan", return_value=([seg1, seg2], [[t1], [t2]], {})), \
             mock.patch.object(sc, "ffprobe_duration", return_value=20.0), \
             mock.patch.object(sc, "download_file_with_resume") as download:
            self.assertEqual(sc.cmd_download(self.client, args), 0)
            download.assert_not_called()

    def test_progress_printer_non_tty_and_quiet(self):
        import io

        stream = io.StringIO()
        printer = sc.ProgressPrinter(stream=stream)
        printer.update({"overall": 0.11, "file_index": 1, "file_total": 2, "downloaded": 1024, "total": 10240, "speed": 512, "eta": 10})
        self.assertIn("[进度]", stream.getvalue())
        quiet = io.StringIO()
        sc.ProgressPrinter(quiet=True, stream=quiet).update({"overall": 0.5})
        self.assertEqual(quiet.getvalue(), "")


if __name__ == "__main__":
    unittest.main()
