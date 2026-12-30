import tempfile
import unittest
from pathlib import Path
from unittest import mock

import buct_net as net


class AesAndWebVpnUrlTest(unittest.TestCase):
    def test_aes_zero_vector(self):
        self.assertEqual(
            net._aes128_encrypt_block(bytes(16), bytes(16)).hex(),
            "66e94bd4ef8a2c3b884cfa59ca342b2e",
        )

    def test_wengine_token_vectors(self):
        self.assertEqual(
            net.webvpn_token_for_host("portal.neu.edu.cn"),
            "77726476706e69737468656265737421e0f85388263c265e7b1dc7a99c406d369a",
        )
        self.assertEqual(
            net.webvpn_token_for_host("gmis.buct.edu.cn"),
            "77726476706e69737468656265737421f7fa488f69327d536a468ca88d1b203b",
        )
        self.assertEqual(
            net.sidportal_token(),
            "77726476706e69737468656265737421e3fe458c28227c5172468bb99b416d304cb31fd449",
        )

    def test_target_url_rewrite_with_port_and_query(self):
        url = net.webvpn_url_for_target("https://2qbuct4.smartclass.cn:8010/vod/a.mp4?x=1")
        self.assertIn("/https-8010/", url)
        self.assertTrue(url.endswith("/vod/a.mp4?x=1"))
        self.assertTrue(url.startswith("https://w.buct.edu.cn/"))

    def test_encrypt_sso_password_pkcs7(self):
        import base64

        croypto = base64.b64encode(bytes(16)).decode()
        encrypted = net.encrypt_sso_password(croypto, "secret")
        raw = base64.b64decode(encrypted)
        self.assertEqual(len(raw), 16)
        self.assertNotIn(b"secret", raw)
        with self.assertRaises(net.WebVpnAuthError):
            net.encrypt_sso_password(base64.b64encode(b"short").decode(), "x")


class ResolverAndRedirectTest(unittest.TestCase):
    def test_parse_dns_servers(self):
        self.assertEqual(net.parse_dns_servers("202.4.130.101, 223.5.5.5"), ["202.4.130.101", "223.5.5.5"])
        self.assertEqual(net.parse_dns_servers("system"), [])
        self.assertTrue(net.is_fake_ip("198.18.0.5"))
        self.assertTrue(net.is_fake_ip("198.19.255.1"))
        self.assertFalse(net.is_fake_ip("115.28.139.59"))

    def test_direct_resolver_skips_fake_ip_and_uses_next_server(self):
        resolver = net.DirectResolver(["fake", "good"])

        def fake_query(host, server, timeout=2.5):
            if server == "fake":
                return ["198.18.0.5"], 60
            return ["115.28.139.59"], 60

        with mock.patch.object(net, "direct_dns_query", side_effect=fake_query):
            self.assertEqual(resolver.resolve("buct.smartclass.cn"), "115.28.139.59")
        self.assertEqual(resolver.last_source, "dns:good")

    def test_redirect_rewrite_and_portal_detection(self):
        with tempfile.TemporaryDirectory() as tmp:
            vpn = net.WebVpnManager(Path(tmp) / "webvpn.json", dns_servers=[])
            handler = net.WebVpnRedirectHandler(vpn)
            token = net.webvpn_token_for_host("buct.smartclass.cn")
            current = f"https://w.buct.edu.cn/https/{token}/UserSpace/CourseList.aspx"
            self.assertEqual(
                handler.rewrite_location(current, "/PlayPages/Video.aspx?NewID=x"),
                f"https://w.buct.edu.cn/https/{token}/PlayPages/Video.aspx?NewID=x",
            )
            self.assertEqual(
                handler.rewrite_location(current, "https://buct.smartclass.cn/Login.aspx"),
                net.webvpn_url_for_target("https://buct.smartclass.cn/Login.aspx"),
            )
            with self.assertRaises(net.WebVpnExpired):
                handler.rewrite_location(current, "https://w.buct.edu.cn/login")
            with self.assertRaises(net.WebVpnExpired):
                handler.rewrite_location(current, f"/https/{net.sidportal_token()}/login?service=x")
            with self.assertRaises(net.NetworkError):
                handler.rewrite_location(current, "https://evil.example.com/x")

    def test_webvpn_cookie_import_rejects_other_cookie(self):
        with tempfile.TemporaryDirectory() as tmp:
            vpn = net.WebVpnManager(Path(tmp) / "webvpn.json", dns_servers=[])
            with self.assertRaises(net.WebVpnAuthError):
                vpn.import_ticket("foo=bar; another=1")

    def test_verbose_sso_browser_logs_to_stderr_not_stdout(self):
        import io

        class DummyResp:
            status = 200
            headers = mock.Mock(get_all=lambda _k: [])
            def read(self):
                return b"ok"
            def __enter__(self):
                return self
            def __exit__(self, *a):
                return False

        resolver = net.DirectResolver([])
        browser = net._SsoBrowser(resolver, verbose=True)
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(browser.opener, "open", return_value=DummyResp()):
            with mock.patch("sys.stdout", out), mock.patch("sys.stderr", err):
                browser.raw(f"https://{net.SSO_HOST}/login?secret=1")
        self.assertEqual(out.getvalue(), "")
        self.assertIn("[webvpn-http]", err.getvalue())
        self.assertNotIn("secret=1", err.getvalue())


if __name__ == "__main__":
    unittest.main()
