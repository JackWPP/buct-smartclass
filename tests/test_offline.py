import json
import io
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import smartclass as sc


class HelpersTest(unittest.TestCase):
    def test_csrf_token_maps_each_digit(self):
        key = "0123456789abcdefghj"
        self.assertEqual(sc.csrf_token(key, 1798451612012), "1798451612012")

    def test_safe_filename_windows_reserved_and_invalid(self):
        self.assertEqual(sc.safe_filename('a<b>c:d"e/f\\g|h?i*j'), "a_b_c_d_e_f_g_h_i_j")
        self.assertEqual(sc.safe_filename("CON"), "_CON")
        self.assertEqual(sc.safe_filename("name... "), "name")
        self.assertEqual(sc.safe_filename("   "), "untitled")

    def test_safe_filename_utf8_byte_limits(self):
        chinese = sc.safe_filename("中" * 200)
        self.assertEqual(chinese, "中" * 40)
        self.assertLessEqual(len(chinese.encode("utf-8")), 120)

        emoji = sc.safe_filename("😀" * 10, 10)
        self.assertEqual(emoji, "😀" * 2)
        self.assertLessEqual(len(emoji.encode("utf-8")), 10)

        track_seq = "Video1-Video2-Video3-VGA"
        merged_name = sc.safe_filename(f"{'中' * 200}__{track_seq}", 240) + ".mp4"
        self.assertLessEqual(len(merged_name.encode("utf-8")), 244)
        self.assertTrue(merged_name.endswith(".mp4"))

    def test_default_user_data_dir(self):
        home = Path("/home/alice")
        self.assertEqual(
            sc.default_user_data_dir("win32", home, {"LOCALAPPDATA": "/var/appdata"}),
            Path("/var/appdata/BUCTSmartClass"),
        )
        self.assertEqual(
            sc.default_user_data_dir("win32", home, {}),
            home / "AppData" / "Local" / "BUCTSmartClass",
        )
        self.assertEqual(
            sc.default_user_data_dir("darwin", home, {}),
            home / "Library" / "Application Support" / "BUCTSmartClass",
        )
        self.assertEqual(
            sc.default_user_data_dir("linux", home, {"XDG_DATA_HOME": "/var/xdg"}),
            Path("/var/xdg/BUCTSmartClass"),
        )
        self.assertEqual(
            sc.default_user_data_dir("linux", home, {}),
            home / ".local" / "share" / "BUCTSmartClass",
        )

    def test_parse_index_json_with_var_prefix(self):
        raw = '\ufeffvar Info={"Video1":{"Src":"Video1.mp4","StartTime":0,"Width":1920,"Height":1080}};'
        parsed = sc.parse_index_json(raw)
        self.assertEqual(parsed["Video1"]["Src"], "Video1.mp4")
        self.assertEqual(parsed["Video1"]["Width"], 1920)

    def test_human_size_and_duration(self):
        self.assertEqual(sc.human_size(1024 * 1024), "1.00 MB")
        self.assertEqual(sc.human_duration(201), "3:21")
        self.assertEqual(sc.human_duration(5399), "1:29:59")

    def test_resolve_new_id_variants(self):
        nid = "a8d7215106d140a3a25b80ce25ae929d"
        path = ROOT / "tests" / "_tmp_courses.json"
        try:
            path.write_text(json.dumps({"items": [{"NewID": "x" * 32}, {"NewID": nid}]}), "utf-8")
            self.assertEqual(sc.resolve_new_id("2", path), nid)
        finally:
            path.unlink(missing_ok=True)
        self.assertEqual(sc.resolve_new_id(nid, Path("missing.json")), nid)
        self.assertEqual(
            sc.resolve_new_id("https://buct.smartclass.cn/PlayPages/Video.aspx?NewID=" + nid, Path("missing.json")),
            nid,
        )
        with self.assertRaises(sc.SmartClassError):
            sc.resolve_new_id("3", Path("missing.json"))

    def test_choose_tracks_auto_vga_fallback_and_all(self):
        def seg(i, names):
            tracks = [sc.Track(i, n, n + ".mp4", "https://example.invalid/" + n) for n in names]
            return sc.Segment(i, str(i), 10.0, 1, "https://example.invalid/Index.json", tracks)

        segments = [seg(1, ["Video1", "Video2", "VGA"]), seg(2, ["Video1"])]
        picks, labels = sc.choose_tracks(segments, "auto")
        self.assertEqual(labels, ["Video1", "Video1"])
        self.assertEqual([[t.name for t in g] for g in picks], [["Video1"], ["Video1"]])
        picks, labels = sc.choose_tracks(segments, "vga")
        self.assertEqual(labels, ["VGA", "Video1"])
        picks, labels = sc.choose_tracks(segments, "all")
        self.assertEqual(labels, ["all"])
        self.assertEqual([len(g) for g in picks], [3, 1])
        with self.assertRaises(sc.SmartClassError):
            sc.choose_tracks(segments, "NotATrack")

    def test_webvpn_csrf_uses_local_clock(self):
        client = sc.SmartClassClient(webvpn=True)
        client.clock_offset = 123456.0
        with mock.patch.object(client.opener, "open", side_effect=AssertionError("unexpected network call")):
            client._sync_clock()
        self.assertEqual(client.clock_offset, 0.0)

    def test_qr_png_writer(self):
        out = ROOT / "tests" / "_tmp_qr.png"
        try:
            sc.save_qr_png("https://example.invalid/scan?guid=abc", out, box_size=4, border=4)
            data = out.read_bytes()
            self.assertTrue(data.startswith(b"\x89PNG\r\n\x1a\n"))
            width, height = int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
            self.assertEqual(width, height)
            self.assertGreater(width, 100)
            self.assertEqual(data[-8:-4], b"IEND")
        finally:
            out.unlink(missing_ok=True)

    def test_terminal_qr_block_and_plain(self):
        text = "https://example.invalid/scan?guid=0123456789abcdef"
        block = io.StringIO()
        self.assertEqual(sc.render_qr_terminal(text, mode="block", stream=block), "block")
        self.assertIn("\x1b[", block.getvalue())
        self.assertIn("\u2580", block.getvalue())
        plain = io.StringIO()
        self.assertEqual(sc.render_qr_terminal(text, mode="plain", stream=plain), "plain")
        self.assertIn("##", plain.getvalue())
        self.assertNotIn("\x1b[", plain.getvalue())
        self.assertEqual(sc.render_qr_terminal(text, mode="none", stream=plain), "none")

    def test_display_user(self):
        self.assertEqual(sc.display_user({"Name": "测试用户", "ID": 10001, "UserType": 2}), "测试用户，UserID=10001，UserType=2")
        self.assertEqual(sc.display_user(None), "未知用户")

    def test_corrupt_session_exits_1_without_traceback(self):
        import subprocess
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            bad_session = Path(tmp) / "session.json"
            bad_session.write_text("{corrupt", encoding="utf-8")
            proc = subprocess.run(
                [sys.executable, str(ROOT / "smartclass.py"), "--session", str(bad_session), "whoami"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=False,
            )
            self.assertEqual(proc.returncode, 1)
            self.assertNotIn("Traceback", proc.stderr)
            self.assertIn("会话文件损坏", proc.stderr)

    def test_find_catalog_item_supports_dict_and_list(self):
        import argparse
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            p_dict = Path(tmp) / "dict.json"
            p_dict.write_text(json.dumps({"items": [{"NewID": "a" * 32, "Title": "One"}]}), encoding="utf-8")
            found = sc._find_catalog_item(argparse.Namespace(catalog=p_dict), "1")
            self.assertIsNotNone(found)
            self.assertEqual(found["Title"], "One")

            p_list = Path(tmp) / "list.json"
            p_list.write_text(json.dumps([{"NewID": "b" * 32, "Title": "Two"}]), encoding="utf-8")
            found2 = sc._find_catalog_item(argparse.Namespace(catalog=p_list), "1")
            self.assertIsNotNone(found2)
            self.assertEqual(found2["Title"], "Two")

    def test_courses_scope_public_works_without_auth_cookie(self):
        import argparse
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            client = sc.SmartClassClient(session_path=Path(tmp) / "missing.json")
            args = argparse.Namespace(
                public=False,
                scope="public",
                search="",
                limit=5,
                page_size=10,
                sort="StartTime",
                order=1,
                include_public=None,
                json=True,
                catalog=Path(tmp) / "courses.json",
            )
            with mock.patch.object(sc, "query_videos", return_value=[{"NewID": "1" * 32, "Title": "Pub"}]) as qv:
                with mock.patch("sys.stdout", new_callable=io.StringIO):
                    code = sc.cmd_courses(client, args)
            self.assertEqual(code, 0)
            qv.assert_called_once()

    def test_local_commands_skip_sync_clock(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            session_file = Path(tmp) / "session.json"
            catalog_file = Path(tmp) / "courses.json"
            with mock.patch.object(sc.SmartClassClient, "_sync_clock", side_effect=AssertionError("should not sync clock")):
                with mock.patch("sys.stdout", new_callable=io.StringIO):
                    self.assertEqual(
                        sc.main(["--session", str(session_file), "--catalog", str(catalog_file), "favorites", "list", "--json"]),
                        0,
                    )
                    self.assertEqual(
                        sc.main(["--session", str(session_file), "--catalog", str(catalog_file), "history", "--json"]),
                        0,
                    )

    def test_deduplicate_resource_mode_segments(self):
        def mk_seg(idx, seg_id, dur, rm, names):
            tracks = [sc.Track(segment_index=idx, name=n, src=f"{n}.mp4", url=f"https://x/{n}.mp4") for n in names]
            return sc.Segment(index=idx, seg_id=seg_id, duration=dur, resource_mode=rm, index_url="https://x/Index.json", tracks=tracks)

        # Building 2 C/D duplicate rm=1 multi-view + rm=0 single-view backup -> keep rm=1 only
        dup = [
            mk_seg(1, "39010720", 2698.0, 1, ["Video1", "Video2", "VGA"]),
            mk_seg(2, "39010734", 2699.0, 0, ["Video1"]),
        ]
        res = sc.deduplicate_resource_mode_segments(dup)
        self.assertEqual(len(res), 1)
        self.assertEqual(res[0].resource_mode, 1)
        self.assertEqual(res[0].seg_id, "39010720")

        # Genuine same-mode continuation is preserved
        cont = [
            mk_seg(1, "a", 1350.0, 1, ["Video1", "VGA"]),
            mk_seg(2, "b", 1348.0, 1, ["Video1", "VGA"]),
        ]
        self.assertEqual(len(sc.deduplicate_resource_mode_segments(cont)), 2)

        # Different durations across mixed modes are preserved
        mixed = [
            mk_seg(1, "a", 600.0, 1, ["Video1", "VGA"]),
            mk_seg(2, "b", 2100.0, 0, ["Video1"]),
        ]
        self.assertEqual(len(sc.deduplicate_resource_mode_segments(mixed)), 2)

    def test_default_desktop_study_data_dir_prefers_artifacts(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            fake_home = Path(tmp) / "home"
            fake_base = Path(tmp) / "repo"
            app_support = fake_home / "Library" / "Application Support"
            empty_dir = app_support / "BUCT SmartClass" / "data"
            rich_dir = app_support / "buct-smartclass-desktop" / "data"
            empty_dir.mkdir(parents=True)
            rich_dir.mkdir(parents=True)

            with (
                mock.patch.object(sys, "platform", "darwin"),
                mock.patch.object(Path, "home", return_value=fake_home),
                mock.patch.object(sc, "BASE_DIR", fake_base),
            ):
                # Without artifacts, falls back to first existing directory
                self.assertEqual(sc.default_desktop_study_data_dir(), empty_dir)

                # Prefers directory containing content.db
                (rich_dir / "content.db").write_bytes(b"")
                self.assertEqual(sc.default_desktop_study_data_dir(), rich_dir)

                # Also prefers directory containing summaries.json
                (rich_dir / "content.db").unlink()
                (rich_dir / "summaries.json").write_text("{}", encoding="utf-8")
                self.assertEqual(sc.default_desktop_study_data_dir(), rich_dir)


if __name__ == "__main__":
    unittest.main()
