#!/usr/bin/env python3
"""BUCT 智慧课堂（buct.smartclass.cn）登录、课程列表与录播下载工具。

只依赖 Python 标准库；扫码登录所需的 qrcode 已随项目放在 vendor/ 下。
会话默认保存在 .smartclass/session.json，请勿分享该文件。
"""

from __future__ import annotations

import argparse
import email.utils
import getpass
import http.client
import http.cookiejar
import json
import os
import re
import shutil
import ssl
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
import zlib
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from buct_net import (
    DEFAULT_CAMPUS_DNS,
    DEFAULT_DNS_SERVERS,
    SSO_HOST,
    WEBVPN_HOST,
    WEBVPN_TICKET_PREFIX,
    DnsResolutionError,
    DirectResolver,
    NetworkError,
    SmartClassError,
    WebVpnAuthError,
    WebVpnAuthRequired,
    WebVpnError,
    WebVpnExpired,
    WebVpnManager,
    build_network_opener,
    is_fake_ip,
    is_portal_login_url,
    make_ssl_context,
    parse_dns_servers,
    webvpn_url_for_target,
)


def default_user_data_dir(platform: str, home: Path, environ: dict[str, str]) -> Path:
    if platform == "win32":
        local_app_data = environ.get("LOCALAPPDATA")
        base = Path(local_app_data) if local_app_data else home / "AppData" / "Local"
        return base / "BUCTSmartClass"
    if platform == "darwin":
        return home / "Library" / "Application Support" / "BUCTSmartClass"
    xdg_data_home = environ.get("XDG_DATA_HOME")
    base = Path(xdg_data_home) if xdg_data_home else home / ".local" / "share"
    return base / "BUCTSmartClass"


IS_FROZEN = bool(getattr(sys, "frozen", False))
if IS_FROZEN:
    # PyInstaller onefile 在临时目录解包，用户数据必须写到持久目录。
    BASE_DIR = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
    DATA_DIR = default_user_data_dir(sys.platform, Path.home(), dict(os.environ))
else:
    BASE_DIR = Path(__file__).resolve().parent
    # 源码检出（仓库内存在 sc 启动器）保持仓库内 .smartclass/ 与 downloads/ 契约；
    # wheel 安装形态（site-packages 中无 sc 文件）写到平台用户数据目录，避免写入安装目录。
    if (BASE_DIR / "sc").is_file():
        DATA_DIR = BASE_DIR
    else:
        DATA_DIR = default_user_data_dir(sys.platform, Path.home(), dict(os.environ))
if str(BASE_DIR / "vendor") not in sys.path:
    sys.path.insert(0, str(BASE_DIR / "vendor"))

DEFAULT_BASE_URL = "https://buct.smartclass.cn"
DEFAULT_SESSION = DATA_DIR / ".smartclass" / "session.json"
DEFAULT_CATALOG = DATA_DIR / ".smartclass" / "courses.json"
DEFAULT_QR = DATA_DIR / ".smartclass" / "login_qr.png"
DEFAULT_DOWNLOADS = DATA_DIR / "downloads"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36"
)
# 站点 /config.json 的 domainConfig 解密后得到的 BUCT 实例 csrkKey。
# 该值用于生成普通接口的 csrkToken；失效时可用 --csrf-key 覆盖或重新从 config.json 解密。
DEFAULT_CSRF_KEY = "s0k6e5a1t3i46kgl"
QR_PAYLOAD_TEMPLATE = "https://test1.smartclass.cn:4430/scanLogin?guid={guid}&from=pc"
TRACK_ORDER = ("Video1", "Video2", "Video3", "VGA")
CLI_VERSION = "0.8.0"


class SessionExpired(SmartClassError):
    """会话缺失或已失效，需要重新扫码登录。"""


class ApiError(SmartClassError):
    """服务端返回 Success=false。"""


class DownloadCancelled(SmartClassError):
    """用户取消了下载；已下载的 .part 文件保留用于续传。"""


class LinkExpiredError(SmartClassError):
    """视频签名链接已过期或无权访问，重新运行命令即可刷新。"""


def eprint(*args: Any, **kwargs: Any) -> None:
    print(*args, file=sys.stderr, **kwargs)


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def human_size(n: int | float | None) -> str:
    if n is None:
        return "?"
    value = float(n)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if abs(value) < 1024.0 or unit == "TB":
            if unit == "B":
                return f"{int(value)} {unit}"
            return f"{value:.2f} {unit}"
        value /= 1024.0
    return f"{value:.2f} TB"


def human_duration(seconds: int | float | None) -> str:
    if seconds is None:
        return "??:??"
    total = int(round(float(seconds)))
    hours, rem = divmod(total, 3600)
    minutes, secs = divmod(rem, 60)
    return f"{hours:d}:{minutes:02d}:{secs:02d}" if hours else f"{minutes:d}:{secs:02d}"


def safe_filename(name: str, max_len: int = 120) -> str:
    cleaned = re.sub(r"[<>:\"/\\|?*\x00-\x1f]", "_", name)
    cleaned = re.sub(r"\s+", " ", cleaned).strip().rstrip(". ")
    if not cleaned:
        cleaned = "untitled"
    if cleaned.upper() in {
        "CON", "PRN", "AUX", "NUL",
        *{f"COM{i}" for i in range(1, 10)},
        *{f"LPT{i}" for i in range(1, 10)},
    }:
        cleaned = "_" + cleaned
    return cleaned.encode("utf-8")[:max_len].decode("utf-8", "ignore").rstrip(". ")


def print_json(data: Any) -> None:
    print(json.dumps(data, ensure_ascii=False, indent=2))


def write_private_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, path)


def make_qr_matrix(text: str, border: int = 4) -> list[list[bool]]:
    """用 vendored qrcode 计算矩阵（包含 quiet zone）。"""
    try:
        import qrcode
        from qrcode.constants import ERROR_CORRECT_M
    except ImportError as exc:  # pragma: no cover - 发行包内已附带
        raise SmartClassError("缺少 vendor/qrcode，无法生成二维码图片；可加 --print-url 手动生成。") from exc

    qr = qrcode.QRCode(error_correction=ERROR_CORRECT_M, box_size=1, border=border)
    qr.add_data(text)
    qr.make(fit=True)
    return qr.get_matrix()


def save_qr_png(text: str, path: Path, box_size: int = 14, border: int = 4) -> None:
    """用 vendored qrcode 计算矩阵，再用标准库直接写 PNG（不依赖 Pillow）。"""
    matrix = make_qr_matrix(text, border=border)
    width = len(matrix) * box_size
    height = len(matrix) * box_size
    rows: list[bytes] = []
    for row in matrix:
        pixels = b"".join((b"\x00" * box_size) if cell else (b"\xff" * box_size) for cell in row)
        scanline = b"\x00" + pixels
        rows.extend([scanline] * box_size)
    raw = b"".join(rows)

    def chunk(kind: bytes, payload: bytes) -> bytes:
        return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", zlib.crc32(kind + payload) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"IEND", b"")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png)


def resolve_terminal_qr_mode(mode: str = "auto", stream: Any = None) -> str:
    stream = stream or sys.stdout
    if mode == "auto":
        if not getattr(stream, "isatty", lambda: False)():
            return "none"
        encoding = (getattr(stream, "encoding", "") or "").lower()
        return "block" if "utf" in encoding else "plain"
    return mode if mode in ("block", "plain", "none") else "none"


def render_qr_terminal(
    text: str,
    *,
    mode: str = "auto",
    stream: Any = None,
    border: int = 4,
) -> str:
    """在终端绘制可直接扫码的二维码（block=半高块+ANSI，plain=无颜色字符）。返回实际模式。"""
    stream = stream or sys.stdout
    chosen = resolve_terminal_qr_mode(mode, stream)
    if chosen == "none":
        return chosen
    matrix = make_qr_matrix(text, border=border)
    if chosen == "block":
        rows = list(matrix)
        if len(rows) % 2:
            rows.append([False] * len(rows[0]))
        for y in range(0, len(rows), 2):
            top, bottom = rows[y], rows[y + 1]
            parts = []
            for upper, lower in zip(top, bottom):
                fg = 16 if upper else 255
                bg = 16 if lower else 255
                parts.append(f"\x1b[38;5;{fg}m\x1b[48;5;{bg}m\u2580")
            stream.write("".join(parts) + "\x1b[0m\n")
        stream.flush()
        return chosen
    for row in matrix:
        stream.write("".join("##" if cell else "  " for cell in row) + "\n")
    stream.flush()
    return chosen


def _open_local_file(path: Path) -> bool:
    """跨平台尝试用默认应用打开文件；失败返回 False，不抛异常。"""
    try:
        if sys.platform == "win32":
            os.startfile(str(path))  # type: ignore[attr-defined]
            return True
        if sys.platform == "darwin":
            proc = subprocess.run(["open", str(path)], check=False)
            if proc.returncode == 0:
                return True
        return bool(webbrowser.open(path.resolve().as_uri()))
    except Exception:
        return False


def csrf_token(key: str, timestamp_ms: int | None = None) -> str:
    t = int(time.time() * 1000) if timestamp_ms is None else int(timestamp_ms)
    out = []
    for exp in range(12, -1, -1):
        place = 10 ** exp
        digit = (t // place) % 10
        out.append(key[digit])
    return "".join(out)


def _request_value(value: Any) -> Any:
    if isinstance(value, bool):
        return "true" if value else "false"
    return value


def http_date_to_epoch(value: str | None) -> float | None:
    if not value:
        return None
    try:
        dt = email.utils.parsedate_to_datetime(value)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except (TypeError, ValueError):
        return None


class SmartClassClient:
    def __init__(
        self,
        base_url: str = DEFAULT_BASE_URL,
        session_path: Path | str = DEFAULT_SESSION,
        csrf_key: str | None = None,
        timeout: float = 30.0,
        verbose: bool = False,
        webvpn: bool = False,
        dns_servers: str | list[str] | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.session_path = Path(session_path)
        self.csrf_key = csrf_key or DEFAULT_CSRF_KEY
        self.timeout = timeout
        self.verbose = verbose
        if isinstance(dns_servers, (list, tuple)):
            servers = [str(item) for item in dns_servers]
        else:
            servers = parse_dns_servers(dns_servers)
        self.dns_resolver = DirectResolver(servers)
        self.webvpn_enabled = bool(webvpn)
        self.webvpn_manager = WebVpnManager(
            self.session_path.parent / "webvpn.json",
            dns_servers=servers,
            timeout=max(timeout, 15.0),
            verbose=verbose,
        )
        self.cookie_host = WEBVPN_HOST if webvpn else (urllib.parse.urlsplit(self.base_url).hostname or "")
        self.cookies = http.cookiejar.CookieJar()
        self.clock_offset = 0.0
        self.saved_user: dict[str, Any] | None = None
        self._ssl = make_ssl_context()
        self._load_session()
        if self.webvpn_enabled:
            self._apply_webvpn_ticket()
        self.opener = build_network_opener(
            self.dns_resolver,
            self._ssl,
            cookies=self.cookies,
            webvpn=self.webvpn_manager if self.webvpn_enabled else None,
        )

    # ---------------- session / HTTP ----------------

    def _load_session(self) -> None:
        if not self.session_path.exists():
            return
        try:
            data = json.loads(self.session_path.read_text("utf-8"))
        except (OSError, ValueError) as exc:
            raise SmartClassError(f"会话文件损坏：{self.session_path}（{exc}）") from exc
        if data.get("base_url", self.base_url).rstrip("/") != self.base_url:
            raise SmartClassError(f"会话属于 {data.get('base_url')}，与当前站点 {self.base_url} 不一致")
        for item in data.get("cookies", []):
            try:
                name = str(item["name"])
                if name.startswith(WEBVPN_TICKET_PREFIX):
                    continue
                cookie = http.cookiejar.Cookie(
                    version=0,
                    name=name,
                    value=str(item["value"]),
                    port=None,
                    port_specified=False,
                    domain=self.cookie_host,
                    domain_specified=True,
                    domain_initial_dot=False,
                    path=str(item.get("path") or "/"),
                    path_specified=True,
                    secure=bool(item.get("secure", False)),
                    expires=item.get("expires"),
                    discard=item.get("expires") is None,
                    comment=None,
                    comment_url=None,
                    rest={},
                    rfc2109=False,
                )
                self.cookies.set_cookie(cookie)
            except (KeyError, TypeError, ValueError):
                continue
        self.saved_user = data.get("user")

    def has_auth_cookie(self) -> bool:
        return any(c.name == "PowerCreatorCMSAuthenticationID" and c.value for c in self.cookies)

    def export_session(self, user: dict[str, Any] | None = None) -> None:
        cookies = []
        for c in self.cookies:
            if c.name.startswith(WEBVPN_TICKET_PREFIX):
                continue
            cookies.append(
                {
                    "name": c.name,
                    "value": c.value,
                    "domain": c.domain,
                    "path": c.path,
                    "secure": bool(c.secure),
                    "expires": c.expires,
                }
            )
        if not any(c["name"] == "PowerCreatorCMSAuthenticationID" and c["value"] for c in cookies):
            raise SessionExpired("登录响应没有下发会话 Cookie")
        data = {
            "base_url": self.base_url,
            "saved_at": now_iso(),
            "user": user or self.saved_user,
            "mode": "webvpn" if self.webvpn_enabled else "direct",
            "cookies": cookies,
        }
        write_private_json(self.session_path, data)
        self.saved_user = data["user"]

    # ---------------- WebVPN helpers ----------------

    def _clear_cookies_named(self, predicate: Any) -> None:
        for cookie in list(self.cookies):
            if predicate(cookie.name):
                try:
                    self.cookies.clear(cookie.domain, cookie.path, cookie.name)
                except KeyError:
                    pass

    def _apply_webvpn_ticket(self) -> None:
        self._clear_cookies_named(lambda name: name.startswith(WEBVPN_TICKET_PREFIX))
        manager = self.webvpn_manager
        if not manager.has_ticket or not manager.ticket_name or not manager.ticket_value:
            return
        cookie = http.cookiejar.Cookie(
            version=0,
            name=manager.ticket_name,
            value=manager.ticket_value,
            port=None,
            port_specified=False,
            domain=WEBVPN_HOST,
            domain_specified=True,
            domain_initial_dot=False,
            path="/",
            path_specified=True,
            secure=True,
            expires=None,
            discard=True,
            comment=None,
            comment_url=None,
            rest={},
            rfc2109=False,
        )
        self.cookies.set_cookie(cookie)

    def _sync_webvpn_ticket(self) -> None:
        if not self.webvpn_enabled:
            return
        for cookie in self.cookies:
            if cookie.name.startswith(WEBVPN_TICKET_PREFIX):
                self.webvpn_manager.rotate_from_cookie(cookie.name, cookie.value)
                break

    def _ensure_webvpn_ticket(self) -> None:
        manager = self.webvpn_manager
        if manager.has_ticket:
            return
        if manager.sso_cookies:
            try:
                if manager.renew_silently():
                    self._apply_webvpn_ticket()
                    return
            except Exception:
                pass
        raise WebVpnAuthRequired(
            "尚未完成 WebVPN 认证。请先运行：python smartclass.py webvpn login"
            "（或在浏览器登录后执行 webvpn login --cookie \"wengine_vpn_ticket...=...\"）"
        )

    def _renew_webvpn(self) -> None:
        manager = self.webvpn_manager
        try:
            renewed = manager.renew_silently()
        except WebVpnError:
            renewed = False
        if not renewed:
            raise WebVpnAuthRequired(
                "WebVPN 会话已过期且无法静默续签。请重新运行：python smartclass.py webvpn login"
            )
        self._apply_webvpn_ticket()

    def _sync_clock(self) -> None:
        # WebVPN 回源站点的 Date 可能严重偏差，透传模式的 CSRF 统一使用本机时间。
        if self.webvpn_enabled:
            self.clock_offset = 0.0
            return
        req = urllib.request.Request(self.base_url + "/UserSpace/CourseList.aspx", headers={"User-Agent": USER_AGENT})
        try:
            with self.opener.open(req, timeout=self.timeout) as resp:
                server = http_date_to_epoch(resp.headers.get("Date"))
            if server is not None:
                # Date 只有秒级精度，偏移限制在 +/-1 秒内以避免无谓抖动。
                diff = server - time.time()
                if abs(diff) > 1.5:
                    self.clock_offset = diff
        except Exception:
            pass

    def _csrf(self) -> str:
        return csrf_token(self.csrf_key, int((time.time() + self.clock_offset) * 1000))

    def _build_url(self, url: str, params: dict[str, Any] | None = None, add_csrf: bool = False) -> str:
        absolute = urllib.parse.urljoin(self.base_url + "/", url)
        pairs = list(urllib.parse.urlsplit(absolute).query.split("&")) if urllib.parse.urlsplit(absolute).query else []
        encoded_params = urllib.parse.urlencode(
            [(k, _request_value(v)) for k, v in (params or {}).items() if v is not None],
            doseq=True,
        )
        query = "&".join([p for p in pairs if p] + ([encoded_params] if encoded_params else []))
        if add_csrf:
            query += ("&" if query else "") + "csrkToken=" + urllib.parse.quote(self._csrf())
        parts = urllib.parse.urlsplit(absolute)
        return urllib.parse.urlunsplit((parts.scheme, parts.netloc, parts.path, query, parts.fragment))

    def open_stream(
        self,
        url: str,
        params: dict[str, Any] | None = None,
        *,
        add_csrf: bool = False,
        headers: dict[str, str] | None = None,
        method: str | None = None,
        timeout: float | None = None,
        use_session: bool = True,
    ) -> Any:
        final_url = self._build_url(url, params, add_csrf=add_csrf) if use_session or add_csrf else url
        if not urllib.parse.urlsplit(final_url).scheme:
            final_url = self._build_url(final_url, params, add_csrf=add_csrf)
        hdrs = {"User-Agent": USER_AGENT, "Accept": "application/json, text/javascript, */*; q=0.01"}
        if headers:
            hdrs.update(headers)
        for attempt in range(2):
            if self.webvpn_enabled:
                self._ensure_webvpn_ticket()
                request_url = self.webvpn_manager.wrap_url(final_url)
            else:
                request_url = final_url
            req = urllib.request.Request(request_url, headers=hdrs, method=method)
            if self.verbose:
                route = " [WebVPN]" if self.webvpn_enabled else ""
                eprint(f"[http{route}] {method or 'GET'} {final_url.split('?')[0]}")
            try:
                resp = self.opener.open(req, timeout=timeout or self.timeout)
                self._sync_webvpn_ticket()
                return resp
            except WebVpnExpired as exc:
                if self.webvpn_enabled and attempt == 0:
                    self._renew_webvpn()
                    continue
                raise WebVpnAuthRequired(
                    "WebVPN 会话已失效，请重新运行：python smartclass.py webvpn login"
                ) from exc
            except urllib.error.HTTPError:
                self._sync_webvpn_ticket()
                raise
            except DnsResolutionError:
                raise
            except urllib.error.URLError as exc:
                if isinstance(exc.reason, DnsResolutionError):
                    raise exc.reason
                if self.webvpn_enabled and isinstance(exc.reason, WebVpnExpired) and attempt == 0:
                    self._renew_webvpn()
                    continue
                raise NetworkError(f"网络错误：{final_url.split('?')[0]}：{exc.reason}") from exc
            except (TimeoutError, OSError, http.client.HTTPException) as exc:
                raise NetworkError(f"网络错误：{final_url.split('?')[0]}：{exc}") from exc
        raise NetworkError(f"网络请求失败：{final_url.split('?')[0]}")

    def open_bytes(
        self,
        url: str,
        params: dict[str, Any] | None = None,
        *,
        add_csrf: bool = False,
        headers: dict[str, str] | None = None,
        method: str | None = None,
        timeout: float | None = None,
        use_session: bool = True,
    ) -> tuple[bytes, Any]:
        try:
            with self.open_stream(
                url,
                params,
                add_csrf=add_csrf,
                headers=headers,
                method=method,
                timeout=timeout,
                use_session=use_session,
            ) as resp:
                data = resp.read()
                return data, resp
        except urllib.error.HTTPError as exc:
            body = exc.read(1000)
            raise SmartClassError(f"HTTP {exc.code}：{str(url).split('?')[0]} {body[:200]!r}") from exc

    def get_json(
        self,
        path: str,
        params: dict[str, Any] | None = None,
        *,
        add_csrf: bool = True,
        method: str = "GET",
        referer: str | None = None,
        timeout: float | None = None,
        retry_csrf: bool = True,
    ) -> Any:
        headers: dict[str, str] = {"X-Requested-With": "XMLHttpRequest"}
        if referer:
            headers["Referer"] = referer
        data, resp = self.open_bytes(
            path,
            params,
            add_csrf=add_csrf,
            headers=headers,
            method=method,
            timeout=timeout,
            use_session=True,
        )
        content_type = (resp.headers.get("Content-Type") or "").lower()
        text = data.decode("utf-8-sig", "replace").strip()
        if "text/html" in content_type or text.lower().startswith("<!doctype html") or text.lower().startswith("<html"):
            raise SessionExpired("站点要求登录，会话已失效。请重新运行：python smartclass.py login")
        try:
            payload = json.loads(text)
        except ValueError as exc:
            raise SmartClassError(f"接口返回了非 JSON 内容（{path}）：{text[:160]!r}") from exc
        if isinstance(payload, dict) and payload.get("Success") is False:
            message = str(payload.get("Message") or "未知错误")
            if retry_csrf and "验证" in message and add_csrf:
                self._sync_clock()
                return self.get_json(path, params, add_csrf=True, method=method, referer=referer, timeout=timeout, retry_csrf=False)
            raise ApiError(message)
        return payload

    # ---------------- login ----------------

    def create_guid(self) -> dict[str, Any]:
        payload = self.get_json(
            "/Scan/ScanLogin/CreateGuid",
            {"hber": f"{time.time():.6f}"},
            add_csrf=False,
            referer=self.base_url + "/Login.aspx",
        )
        value = payload.get("Value") if isinstance(payload, dict) else None
        if not isinstance(value, dict) or not value.get("guid"):
            raise SmartClassError(f"CreateGuid 返回异常：{payload!r}")
        return value

    def poll_login(self, guid: str) -> dict[str, Any]:
        payload = self.get_json(
            "/Scan/ScanLogin/GetStatus",
            {"guid": guid, "hber": f"{time.time():.6f}"},
            add_csrf=False,
            referer=self.base_url + "/Login.aspx",
        )
        value = payload.get("Value") if isinstance(payload, dict) else None
        if not isinstance(value, dict):
            raise SmartClassError(f"GetStatus 返回异常：{payload!r}")
        return value

    def whoami(self, raise_on_expired: bool = True) -> dict[str, Any] | None:
        if not self.has_auth_cookie():
            if raise_on_expired:
                raise SessionExpired("尚未登录。请运行：python smartclass.py login")
            return None
        try:
            payload = self.get_json("/Webapi/V1/User/GetCurrentUser", add_csrf=True, referer=self.base_url + "/Default.aspx")
        except SessionExpired:
            if raise_on_expired:
                raise
            return None
        value = payload.get("Value") if isinstance(payload, dict) else None
        if value is None:
            if raise_on_expired:
                raise SessionExpired("会话无效或已过期。请重新运行：python smartclass.py login")
            return None
        if isinstance(value, dict):
            self.saved_user = value
        return value


def cmd_login(client: SmartClassClient, args: argparse.Namespace) -> int:
    if not args.force:
        existing = client.whoami(raise_on_expired=False)
        if existing:
            print(f"当前会话仍有效：{display_user(existing)}（{client.session_path}）\n传入 --force 可强制重新扫码。")
            return 0
    if args.cookie:
        cookie_text = args.cookie.strip()
        if cookie_text.lower().startswith("cookie:"):
            cookie_text = cookie_text[7:].strip()
        for part in cookie_text.split(";"):
            if "=" not in part:
                continue
            name, value = part.split("=", 1)
            name, value = name.strip(), value.strip()
            if not name or not value:
                continue
            host = client.cookie_host
            client.cookies.set_cookie(
                http.cookiejar.Cookie(
                    0, name, value, None, False, host, True, False, "/", True, True,
                    None, False, None, None, {}, False,
                )
            )
        info = client.whoami()
        assert info is not None
        client.export_session(info)
        print(f"Cookie 导入成功：{display_user(info)}；会话已保存到 {client.session_path}")
        return 0

    qr_client = client
    if client.webvpn_enabled:
        qr_client = SmartClassClient(
            base_url=client.base_url,
            session_path=client.session_path,
            csrf_key=client.csrf_key,
            timeout=client.timeout,
            verbose=client.verbose,
            webvpn=False,
            dns_servers=client.dns_resolver.servers,
        )

    qr_path: Path = args.qr_file
    deadline = time.monotonic() + args.login_timeout
    last_state: str | None = None
    qr_created_at = 0.0
    guid = ""
    ttl = 90
    while time.monotonic() < deadline:
        # 已扫码等待确认时不要刷新并替换 GUID，否则用户刚扫的码会失效。
        should_refresh = (not guid) or (
            last_state != "WaitingConfirm"
            and time.monotonic() - qr_created_at >= min(max(ttl - 8, 15), args.refresh)
        )
        if should_refresh:
            value = qr_client.create_guid()
            guid = str(value["guid"])
            ttl = int(value.get("ttlSeconds") or 90)
            qr_created_at = time.monotonic()
            payload_url = QR_PAYLOAD_TEMPLATE.format(guid=guid)
            save_qr_png(payload_url, qr_path, box_size=args.qr_box)
            qr_meta = {
                "guid": guid,
                "url": payload_url,
                "created_at": now_iso(),
                "ttl_seconds": ttl,
                "qr_file": str(qr_path.resolve()),
            }
            write_private_json(qr_path.with_suffix(".json"), qr_meta)
            if not args.quiet:
                print(f"[二维码] 已生成：{qr_path.resolve()}（{ttl} 秒内有效）", flush=True)
                if args.print_url:
                    print(f"[二维码内容] {payload_url}", flush=True)
                if getattr(args, "open_qr", False):
                    if _open_local_file(qr_path):
                        print("[二维码] 已尝试用系统默认图片查看器打开 PNG。", flush=True)
                    else:
                        print("[二维码] 当前环境无法自动打开图片，请手动打开上面的 PNG 路径。", flush=True)
                terminal_mode = resolve_terminal_qr_mode(getattr(args, "qr_render", "auto"), sys.stdout)
                if terminal_mode != "none":
                    print("[二维码] 请用手机智慧课堂扫描下方二维码（也可扫描保存的 PNG）：", flush=True)
                    render_qr_terminal(payload_url, mode=terminal_mode)
                    print("", flush=True)
                print("[等待] 请用手机端扫码并在手机确认，登录成功后会自动保存会话……", flush=True)
            last_state = None
        try:
            status = qr_client.poll_login(guid)
        except SmartClassError as exc:
            if args.verbose:
                eprint(f"[poll] {exc}")
            time.sleep(1.5)
            continue
        state = str(status.get("status") or "")
        if state != last_state and not args.quiet:
            readable = {
                "WaitingScan": "等待扫码",
                "WaitingConfirm": "已扫码，等待手机端确认",
                "Success": "登录成功",
                "Expired": "二维码已过期，自动刷新",
            }.get(state, state)
            print(f"[状态] {readable}", flush=True)
            last_state = state
        if state == "WaitingConfirm":
            time.sleep(1.2)
            continue
        if state == "Success":
            user_min = {k: status.get(k) for k in ("name", "userType", "imageFileUri", "redirectUrl")}
            qr_client.saved_user = user_min
            # 关键：在进程退出前立即落盘，不依赖后续用户信息接口。
            qr_client.export_session(user_min)
            if client.webvpn_enabled:
                client._load_session()
            try:
                info = client.whoami(raise_on_expired=False)
                if info:
                    client.export_session(info)
            except SmartClassError as exc:
                if args.verbose:
                    eprint(f"[whoami] {exc}")
            print(f"登录成功：{display_user(client.saved_user or user_min)}")
            print(f"会话已保存：{client.session_path.resolve()}")
            return 0
        if state == "Expired":
            guid = ""
            continue
        time.sleep(1.8)
    raise SmartClassError("等待扫码超时；请重新运行 login。")


def display_user(user: dict[str, Any] | None) -> str:
    if not user:
        return "未知用户"
    name = user.get("Name") or user.get("RealName") or user.get("UserName") or user.get("name") or "已登录用户"
    uid = user.get("UserID") or user.get("ID") or user.get("id")
    utype = user.get("UserType") if user.get("UserType") is not None else user.get("userType")
    parts = [str(name)]
    if uid is not None:
        parts.append(f"UserID={uid}")
    if utype is not None:
        parts.append(f"UserType={utype}")
    return "，".join(parts)


def cmd_whoami(client: SmartClassClient, args: argparse.Namespace) -> int:
    info = client.whoami()
    print(f"已登录：{display_user(info)}")
    if args.json:
        print_json(info)
    return 0


def cmd_webvpn(client: SmartClassClient, args: argparse.Namespace) -> int:
    """管理 WebVPN 透传认证（SSO 换票 / ticket 导入 / 状态 / 退出）。"""
    action = args.webvpn_command
    manager = client.webvpn_manager
    if action == "login":
        if args.cookie:
            print("[WebVPN] 正在验证导入的 ticket...")
            manager.import_ticket(args.cookie)
            print("[WebVPN] 认证成功，ticket 已保存（不会打印凭据）。")
            print("提示：在命令前加 --webvpn 启用透传，例如：python smartclass.py --webvpn whoami")
            return 0
        username = (args.username or input("学号: ")).strip()
        if not username:
            raise WebVpnAuthError("需要输入学号")
        password = args.password or getpass.getpass("统一身份认证密码（不回显）: ")
        if not password:
            raise WebVpnAuthError("需要输入统一身份认证密码")
        print("[WebVPN] 正在登录统一身份认证并换取 ticket（密码只用于本次登录，不保存）...")

        def sms_callback(masked_phone: str, _user_id: str) -> str:
            print(f"[WebVPN] 验证码已发送到 {masked_phone}，请查看手机短信。")
            return getpass.getpass("请输入短信验证码（不回显）: ").strip()

        manager.login(username, password, sms_callback=sms_callback)
        print("[WebVPN] 认证成功，ticket 已保存（不会显示凭据值）。")
        print("提示：在命令前加 --webvpn 启用透传，例如：python smartclass.py --webvpn whoami")
        print("如果已有智慧课堂登录会话，通常可直接复用；过期再执行 --webvpn login 扫码。")
        return 0
    if action == "status":
        state, detail = manager.validate_saved()
        print(f"WebVPN 状态：{state} — {detail}")
        if manager.has_ticket:
            print(f"凭据文件：{manager.store_path}（ticket 值已隐藏）")
        if state == "missing":
            print("登录命令：python smartclass.py webvpn login")
        elif state in ("expired", "offline"):
            print("重新认证：python smartclass.py webvpn login")
        return 0 if state == "valid" else 1
    if action == "logout":
        manager.clear()
        for cookie in list(client.cookies):
            if cookie.name.startswith(WEBVPN_TICKET_PREFIX):
                try:
                    client.cookies.clear(cookie.domain, cookie.path, cookie.name)
                except KeyError:
                    pass
        print("已清除 WebVPN ticket（智慧课堂自己的登录会话仍保留，除非另行删除 session 文件）。")
        return 0
    if action == "url":
        print(webvpn_url_for_target(args.url))
        return 0
    raise SmartClassError(f"未知 webvpn 子命令：{action}")


def _read_json_list(path: Path) -> list[dict[str, Any]]:
    try:
        if path.exists():
            data = json.loads(path.read_text("utf-8"))
            if isinstance(data, list):
                return [item for item in data if isinstance(item, dict)]
    except (OSError, ValueError):
        pass
    return []


def _favorite_snapshot(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "NewID": str(item.get("NewID") or ""),
        "Title": str(item.get("Title") or "未命名录播"),
        "Teachers": str(item.get("Teachers") or ""),
        "CourseName": str(item.get("CourseName") or ""),
        "StartTime": str(item.get("StartTime") or ""),
        "StopTime": str(item.get("StopTime") or ""),
        "Duration": int(item.get("Duration") or 0),
        "TeachingBuildingName": str(item.get("TeachingBuildingName") or ""),
        "ClassRoomName": str(item.get("ClassRoomName") or ""),
        "VideoViewTimes": int(item.get("VideoViewTimes") or 0),
        "AddedAt": now_iso(),
    }


def _read_catalog_items(path: Path) -> list[dict[str, Any]]:
    try:
        if path.exists():
            data = json.loads(path.read_text("utf-8"))
            if isinstance(data, list):
                return [item for item in data if isinstance(item, dict)]
            if isinstance(data, dict) and isinstance(data.get("items"), list):
                return [item for item in data["items"] if isinstance(item, dict)]
    except (OSError, ValueError):
        pass
    return []


def _find_catalog_item(args: argparse.Namespace, ref: str) -> dict[str, Any] | None:
    items = _read_catalog_items(args.catalog)
    if ref.isdigit():
        idx = int(ref)
        if 1 <= idx <= len(items):
            return items[idx - 1]
        return None
    normalized = ref.strip().lower()
    for item in items:
        if str(item.get("NewID") or "").lower() == normalized:
            return item
    return None


def cmd_favorites(client: SmartClassClient, args: argparse.Namespace) -> int:
    path = args.catalog.parent / "favorites.json"
    favorites = _read_json_list(path)
    action = args.favorites_command
    if action == "list":
        if args.json:
            print_json(favorites)
            return 0
        if not favorites:
            print("还没有收藏。先运行 courses，再用 favorites add <序号|NewID> 添加。")
            return 0
        print(f"[收藏] 共 {len(favorites)} 条（{path}）")
        for i, item in enumerate(favorites, 1):
            duration = human_duration(item.get("Duration"))
            print(f"[{i:>3}] {item.get('Teachers') or '-'} · {item.get('StartTime') or '时间未知'} · {duration} · {item.get('Title')}")
            print(f"      NewID={item.get('NewID')}")
        return 0
    if action == "add":
        ref = args.ref
        item = _find_catalog_item(args, ref)
        if item is None:
            try:
                new_id = resolve_new_id(ref, args.catalog)
            except SmartClassError as exc:
                if ref.isdigit():
                    raise SmartClassError(f"课程列表缓存中没有序号 {ref}，请先重新运行 courses。") from exc
                raise
            if not re.fullmatch(r"[0-9a-fA-F-]{16,64}", new_id):
                raise SmartClassError("favorites add 需要课程列表序号、NewID 或播放页 URL。")
            info = get_video_info(client, new_id)
            teachers = "、".join(str(t.get("Name") or "") for t in (info.get("TeacherList") or []) if t.get("Name"))
            item = {
                "NewID": new_id,
                "Title": info.get("Title"),
                "Teachers": teachers,
                "CourseName": info.get("CourseName") or "",
                "StartTime": info.get("StartTime"),
                "StopTime": info.get("StopTime"),
                "Duration": info.get("Duration"),
                "TeachingBuildingName": info.get("TeachingBuildingName") or "",
                "ClassRoomName": info.get("ClassRoomName") or "",
            }
        new_id = str(item.get("NewID") or "")
        if not new_id:
            raise SmartClassError("无法确定要收藏的录播 NewID。")
        existing = next((fav for fav in favorites if str(fav.get("NewID")) == new_id), None)
        if existing:
            print(f"[收藏] 已在收藏中：{existing.get('Title')}")
            return 0
        snapshot = _favorite_snapshot(item)
        favorites.insert(0, snapshot)
        write_private_json(path, favorites)
        print(f"[收藏] 已添加：{snapshot['Title']}（NewID={new_id}）")
        return 0
    if action == "remove":
        if not favorites:
            raise SmartClassError("收藏列表为空")
        ref = args.ref.strip()
        if ref.isdigit():
            idx = int(ref)
            if not (1 <= idx <= len(favorites)):
                raise SmartClassError(f"收藏序号超出范围（1..{len(favorites)}）")
            removed = favorites.pop(idx - 1)
        else:
            match = next((fav for fav in favorites if str(fav.get("NewID") or "").lower() == ref.lower()), None)
            if match is None:
                raise SmartClassError("收藏中没有匹配的 NewID；请先运行 favorites list 查看序号。")
            favorites.remove(match)
            removed = match
        write_private_json(path, favorites)
        print(f"[收藏] 已移除：{removed.get('Title')}（不会删除任何已下载文件）")
        return 0
    if action == "clear":
        if not args.yes:
            raise SmartClassError("清空收藏需要显式加 --yes（不会删除下载文件）。")
        write_private_json(path, [])
        print("[收藏] 已清空（不会删除任何已下载文件）。")
        return 0
    raise SmartClassError(f"未知 favorites 子命令：{action}")


def _history_path(args: argparse.Namespace) -> Path:
    return args.catalog.parent / "history.json"


def _record_download_history(args: argparse.Namespace, record: dict[str, Any]) -> None:
    path = _history_path(args)
    items = _read_json_list(path)
    items.insert(0, record)
    try:
        write_private_json(path, items[:100])
    except OSError:
        pass


def cmd_history(client: SmartClassClient, args: argparse.Namespace) -> int:
    path = _history_path(args)
    items = _read_json_list(path)
    if getattr(args, "clear", False):
        if not getattr(args, "yes", False):
            raise SmartClassError("清空下载历史需要显式加 --yes（不会删除任何已下载文件）。")
        write_private_json(path, [])
        print("[历史] 已清空下载历史（不会删除任何已下载文件）。")
        return 0
    if args.limit and args.limit > 0:
        items = items[: args.limit]
    if args.json:
        print_json(items)
        return 0
    if not items:
        print("还没有下载历史。完成一次 download 后会自动记录到这里。")
        return 0
    print(f"[历史] 最近 {len(items)} 条下载记录（{path}）")
    for i, item in enumerate(items, 1):
        finished = str(item.get("finished_at") or "")[:19].replace("T", " ")
        size_text = human_size(item.get("size") or 0)
        duration_text = human_duration(item.get("duration")) if item.get("duration") else "-"
        print(f"[{i:>3}] {finished} · {duration_text} · {size_text} · 轨道 {item.get('track') or '-'} · {item.get('title') or '未命名'}")
        for output in item.get("outputs") or []:
            print(f"      {output}")
    return 0


def _proxy_env_summary() -> dict[str, str]:
    result: dict[str, str] = {}
    for key in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
        value = os.environ.get(key)
        if not value:
            continue
        try:
            parsed = urllib.parse.urlsplit(value)
            host = parsed.hostname or "?"
            if parsed.username or parsed.password:
                host = f"<credentials>@{host}"
            if parsed.port:
                host += f":{parsed.port}"
            result[key] = f"{parsed.scheme or 'http'}://{host}"
        except Exception:
            result[key] = "<set>"
    return result


def _system_resolve_v4(host: str) -> list[str]:
    import socket

    infos = socket.getaddrinfo(host, None, socket.AF_INET, socket.SOCK_STREAM)
    return list(dict.fromkeys(info[4][0] for info in infos))


def _probe_url(url: str, resolver: DirectResolver, timeout: float = 12.0) -> dict[str, Any]:
    started = time.monotonic()
    opener = build_network_opener(
        resolver,
        make_ssl_context(),
        follow_redirects=False,
    )
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    try:
        with opener.open(req, timeout=timeout) as resp:
            return {
                "ok": True,
                "status": resp.status,
                "location": resp.headers.get("Location") or "",
                "elapsed_ms": int((time.monotonic() - started) * 1000),
            }
    except urllib.error.HTTPError as exc:
        status = exc.code
        return {
            "ok": status < 500,
            "status": status,
            "location": exc.headers.get("Location") or "",
            "elapsed_ms": int((time.monotonic() - started) * 1000),
        }
    except Exception as exc:
        return {
            "ok": False,
            "error": str(exc),
            "elapsed_ms": int((time.monotonic() - started) * 1000),
        }


def _find_media_tool(name: str) -> str | None:
    env_key = "BUCT_FFMPEG_PATH" if name == "ffmpeg" else "BUCT_FFPROBE_PATH"
    env_val = os.environ.get(env_key, "").strip()
    candidates: list[str] = []
    if env_val:
        candidates.append(env_val)
    which = shutil.which(name)
    if which:
        candidates.append(which)
    if sys.platform == "darwin":
        candidates.extend([
            f"/opt/homebrew/bin/{name}",
            f"/usr/local/bin/{name}",
            str(BASE_DIR / "desktop" / "build" / "macos-arm64" / name),
            f"/Applications/BUCT SmartClass.app/Contents/Resources/media-tools/{name}",
        ])
    for candidate in dict.fromkeys(candidates):
        path = Path(candidate)
        if path.is_file() and os.access(path, os.X_OK):
            return str(path)
    return None


def _tool_info(name: str) -> dict[str, Any]:
    path = _find_media_tool(name)
    if not path:
        return {"available": False, "path": None, "version": None}
    try:
        proc = subprocess.run([path, "-version"], capture_output=True, text=True, timeout=8)
        if proc.returncode != 0:
            return {"available": False, "path": path, "version": None}
        lines = (proc.stdout or proc.stderr or "").splitlines()
        version = lines[0][:150] if lines else None
    except Exception:
        return {"available": False, "path": path, "version": None}
    return {"available": True, "path": path, "version": version}


def _disk_info(path: Path) -> dict[str, Any]:
    probe = path
    while not probe.exists() and probe.parent != probe:
        probe = probe.parent
    try:
        usage = shutil.disk_usage(probe)
        return {"path": str(probe), "free_bytes": usage.free, "total_bytes": usage.total}
    except OSError:
        return {"path": str(probe), "free_bytes": None, "total_bytes": None}


def cmd_doctor(client: SmartClassClient, args: argparse.Namespace) -> int:
    """诊断 DNS、代理、直连、WebVPN、会话与下载依赖。"""
    base_host = urllib.parse.urlsplit(client.base_url).hostname or ""
    hosts: dict[str, Any] = {}
    for host in dict.fromkeys([base_host, WEBVPN_HOST, SSO_HOST]):
        item: dict[str, Any] = {"direct_ip": None, "direct_source": None, "direct_error": None, "system_ips": [], "system_fake": []}
        try:
            item["direct_ip"] = client.dns_resolver.resolve(host)
            item["direct_source"] = client.dns_resolver.last_source
        except DnsResolutionError as exc:
            item["direct_error"] = str(exc)
        try:
            system_ips = _system_resolve_v4(host)
            item["system_ips"] = system_ips
            item["system_fake"] = [ip for ip in system_ips if is_fake_ip(ip)]
        except OSError as exc:
            item["system_ips_error"] = str(exc)
        hosts[host] = item

    direct_probe = _probe_url(client.base_url + "/UserSpace/CourseList.aspx", client.dns_resolver)
    portal_probe = _probe_url(f"https://{WEBVPN_HOST}/", client.dns_resolver)
    webvpn_state, webvpn_detail = client.webvpn_manager.validate_saved()

    session_info: dict[str, Any] = {"logged_in": False, "user": None, "message": None}
    try:
        user = client.whoami(raise_on_expired=False)
        if user:
            session_info.update({"logged_in": True, "user": display_user(user)})
        else:
            session_info["message"] = "尚未登录或会话已过期"
    except SmartClassError as exc:
        session_info["message"] = str(exc)

    tools = {"ffmpeg": _tool_info("ffmpeg"), "ffprobe": _tool_info("ffprobe")}
    disk = _disk_info(Path(args.out))
    proxy_env = _proxy_env_summary()
    direct_ready = bool(direct_probe.get("ok"))
    webvpn_ready = webvpn_state == "valid"
    vpn_cmd = "python smartclass.py webvpn login" if os.name == "nt" else "./sc webvpn login"
    advice: list[str] = []
    if any(hosts[h].get("system_fake") for h in hosts) and any(hosts[h].get("direct_ip") for h in hosts):
        advice.append("检测到系统 DNS 返回 Clash 伪 IP（198.18.x）；已由直连 DNS 绕过，无需关闭代理。")
    if not direct_ready and not webvpn_ready:
        advice.append(f"直连不可用：校外环境请运行 `{vpn_cmd}`，并在命令前加 `--webvpn`。")
    if direct_ready and webvpn_ready:
        advice.append("直连与 WebVPN 均可用；日常用直连，校外/受限时使用 --webvpn。")
    if webvpn_state in ("missing", "expired"):
        advice.append(f"如需校外访问：运行 `{vpn_cmd}` 完成一次认证，再使用 `--webvpn`。")
    if not session_info["logged_in"]:
        advice.append("当前智慧课堂会话不可用：运行 `login`（WebVPN 模式下用 `--webvpn login`）扫码。")
    if not tools["ffmpeg"]["available"] or not tools["ffprobe"]["available"]:
        advice.append("未找到 ffmpeg/ffprobe：仍可下载单段，但多段合并/时长校验需要它们。")
    if disk.get("free_bytes") is not None and disk["free_bytes"] < 2 * 1024 ** 3:
        advice.append("下载目录可用空间不足 2GB，请用 --out 指向空间充足的磁盘。")

    report = {
        "version": CLI_VERSION,
        "ok": direct_ready or webvpn_ready,
        "webvpn_enabled": client.webvpn_enabled,
        "base_url": client.base_url,
        "dns_servers": client.dns_resolver.servers,
        "hosts": hosts,
        "direct_https": direct_probe,
        "webvpn_portal": portal_probe,
        "webvpn": {"state": webvpn_state, "detail": webvpn_detail, "configured": client.webvpn_manager.has_ticket, "sso_session_saved": bool(client.webvpn_manager.sso_cookies)},
        "session": session_info,
        "proxy_env": proxy_env,
        "tools": tools,
        "disk": disk,
        "advice": advice,
    }
    if args.json:
        print_json(report)
        return 0 if report["ok"] else 1
    print(f"BUCT 智慧课堂 · 诊断报告（CLI {CLI_VERSION}）")
    print("\n[网络与 DNS]")
    print("  直连 DNS 服务器：" + ", ".join(client.dns_resolver.servers or ["system"]))
    for host, item in hosts.items():
        if item["direct_ip"]:
            mark = "✓"
            line = f"  {mark} {host} → {item['direct_ip']} ({item['direct_source']})"
        else:
            mark = "✗"
            line = f"  {mark} {host} → 直连解析失败：{item['direct_error']}"
        print(line)
        if item.get("system_ips"):
            fake_note = "（含伪 IP：被忽略）" if item.get("system_fake") else ""
            print(f"      系统解析：{', '.join(item['system_ips'])}{fake_note}")
    if direct_probe.get("ok"):
        print(f"  ✓ 直连 HTTPS：HTTP {direct_probe.get('status')}（{direct_probe.get('elapsed_ms')}ms）")
    else:
        print(f"  ✗ 直连 HTTPS：{direct_probe.get('error')}")
    if portal_probe.get("ok"):
        print(f"  ✓ WebVPN 门户：HTTP {portal_probe.get('status')}（{portal_probe.get('elapsed_ms')}ms）")
    else:
        print(f"  ✗ WebVPN 门户：{portal_probe.get('error')}")
    print("\n[WebVPN]")
    print(f"  状态：{webvpn_state} — {webvpn_detail}")
    print(f"  当前使用模式：{'WebVPN 透传' if client.webvpn_enabled else '直连'}；SSO 会话留存：{'是' if client.webvpn_manager.sso_cookies else '否'}")
    print("\n[登录会话]")
    print("  " + (f"✓ 已登录：{session_info['user']}" if session_info["logged_in"] else f"✗ {session_info['message']}"))
    print("\n[代理环境]")
    if proxy_env:
        for key, value in proxy_env.items():
            print(f"  {key}={value}（主动直连时已忽略）")
    else:
        print("  未发现 HTTP(S)_PROXY 环境变量")
    print("\n[下载工具与磁盘]")
    for name, info in tools.items():
        if info["available"]:
            print(f"  ✓ {name}: {info['path']}")
            if info.get("version"):
                print(f"      {info['version']}")
        else:
            print(f"  ✗ {name}: 未找到")
    if disk.get("free_bytes") is not None:
        print(f"  下载目录所在磁盘可用：{human_size(disk['free_bytes'])}（{disk['path']}）")
    if advice:
        print("\n[建议]")
        for line in advice:
            print(f"  • {line}")
    return 0 if report["ok"] else 1


def query_videos(
    client: SmartClassClient,
    *,
    public: bool = False,
    scope: str = "my",
    page_size: int = 50,
    sort: str = "StartTime",
    order: int = 1,
    include_public: bool | None = None,
    max_pages: int = 100,
) -> list[dict[str, Any]]:
    if public or scope == "public":
        endpoint = "/Webapi/V1/Video/GetPublicVideos"
    elif scope == "visible":
        endpoint = "/Webapi/V1/Video/GetLoginVisibleVideos"
    else:
        # 学生/教师账号的“录播课堂”默认走 GetMyVideoList（页面 JS 的 my-video 分支）。
        endpoint = "/Webapi/V1/Video/GetMyVideoList"
    items: list[dict[str, Any]] = []
    seen: set[str] = set()
    total = None
    for page in range(1, max_pages + 1):
        params: dict[str, Any] = {
            "PageSize": page_size,
            "PageNumber": page,
            "Sort": sort,
            "Order": order,
        }
        if include_public is not None:
            params["IncludePublic"] = "true" if include_public else "false"
        payload = client.get_json(endpoint, params, add_csrf=True, referer=client.base_url + "/UserSpace/CourseList.aspx")
        value = payload.get("Value") if isinstance(payload, dict) else None
        if not isinstance(value, dict):
            raise SmartClassError(f"课程列表返回异常：{str(payload)[:200]}")
        total = int(value.get("TotalCount") or 0)
        rows = value.get("Data") or []
        new_count = 0
        for row in rows:
            key = str(row.get("NewID") or row.get("VideoID") or "")
            if key and key in seen:
                continue
            if key:
                seen.add(key)
            items.append(row)
            new_count += 1
        if len(items) >= total or not rows or new_count == 0:
            break
    return items


def cmd_courses(client: SmartClassClient, args: argparse.Namespace) -> int:
    is_public = bool(args.public or args.scope == "public")
    if is_public:
        print("[列表] 读取公开录播（无需登录）...")
    else:
        if not client.has_auth_cookie():
            raise SessionExpired("尚未登录。先运行 python smartclass.py login；只想看公开课可加 --public。")
        info = client.whoami(raise_on_expired=False)
        print(f"[列表] 读取当前账号可见的录播：{display_user(info)}")
    items = query_videos(
        client,
        public=args.public,
        scope=args.scope,
        page_size=args.page_size,
        sort=args.sort,
        order=args.order,
        include_public=None if args.include_public is None else True,
    )
    keyword = (args.search or "").strip().lower()
    if keyword:
        fields = ("Title", "Teachers", "CourseName", "Tags", "TeachingBuildingName", "ClassRoomName", "Summary")
        items = [v for v in items if any(keyword in str(v.get(f) or "").lower() for f in fields)]
    total = len(items)
    if args.limit and args.limit > 0:
        items = items[: args.limit]
    catalog = {
        "base_url": client.base_url,
        "saved_at": now_iso(),
        "mode": "public" if args.public or args.scope == "public" else args.scope,
        "count": total,
        "items": items,
    }
    write_private_json(args.catalog, catalog)
    if args.json:
        print_json(items)
    else:
        if not items:
            print("没有匹配的录播。")
        for i, v in enumerate(items, 1):
            title = str(v.get("Title") or "(无标题)")
            teacher = str(v.get("Teachers") or v.get("CourseName") or "")
            duration = human_duration(v.get("Duration"))
            start = str(v.get("StartTime") or "")
            nid = str(v.get("NewID") or "")
            print(f"[{i:>3}] {start}  {duration:>8}  {title}")
            print(f"      {teacher}  |  NewID={nid}")
    print(f"共 {total} 条，已保存到 {args.catalog}")
    return 0


def resolve_new_id(ref: str, catalog_path: Path) -> str:
    value = ref.strip()
    if re.fullmatch(r"\d+", value):
        if not catalog_path.exists():
            raise SmartClassError(f"找不到缓存的课程列表 {catalog_path}；请先运行 courses。")
        data = json.loads(catalog_path.read_text("utf-8"))
        items = data if isinstance(data, list) else (data.get("items") or [] if isinstance(data, dict) else [])
        idx = int(value)
        if idx < 1 or idx > len(items):
            raise SmartClassError(f"序号 {idx} 超出课程列表范围（1..{len(items)}）")
        return str(items[idx - 1]["NewID"])
    if "://" in value or "/" in value or "?" in value:
        parsed = urllib.parse.urlsplit(value)
        query = urllib.parse.parse_qs(parsed.query)
        for key in ("NewID", "NewId", "newid", "id", "VideoID"):
            if query.get(key):
                candidate = query[key][0]
                if re.fullmatch(r"[0-9a-fA-F-]{16,64}", candidate):
                    return candidate
        match = re.search(r"/video/play/([0-9a-fA-F-]{16,64})", parsed.path)
        if match:
            return match.group(1)
        raise SmartClassError("无法从链接中识别 NewID；请直接粘贴播放页 URL 或 NewID。")
    if re.fullmatch(r"[0-9a-fA-F-]{16,64}", value):
        return value
    raise SmartClassError("目标应为课程列表序号、NewID 或录播播放页 URL。")


@dataclass
class Track:
    segment_index: int
    name: str
    src: str
    url: str
    width: int = 0
    height: int = 0
    start_time: int = 0
    size: int | None = None
    content_type: str = ""


@dataclass
class Segment:
    index: int
    seg_id: str
    duration: float | None
    resource_mode: int | None
    index_url: str
    tracks: list[Track]
    info_title: str = ""


def parse_index_json(text: str) -> dict[str, Any]:
    stripped = text.strip().lstrip("\ufeff").rstrip("; \r\n\t")
    if stripped.startswith("var "):
        eq = stripped.find("=")
        if eq >= 0:
            stripped = stripped[eq + 1 :].lstrip()
    return json.loads(stripped)


def deduplicate_resource_mode_segments(segments: list[Segment]) -> list[Segment]:
    """剔除同讲次的重复 ResourceMode 备份分段（如二教 C/D 同时存在 ResourceMode=1 多机位高清与 ResourceMode=0 单画面备份）。"""
    if len(segments) < 2:
        return segments
    groups: dict[int, list[Segment]] = {}
    for seg in segments:
        rm = seg.resource_mode
        if rm is None or isinstance(rm, bool):
            return segments
        try:
            key = int(rm)
        except (TypeError, ValueError):
            return segments
        groups.setdefault(key, []).append(seg)
    if len(groups) < 2:
        return segments

    entries = []
    for mode, seg_list in groups.items():
        if not all(s.duration is not None and s.duration > 0 for s in seg_list):
            return segments
        total_dur = sum(float(s.duration) for s in seg_list if s.duration is not None)
        max_tracks = max((len(s.tracks) for s in seg_list), default=0)
        total_tracks = sum(len(s.tracks) for s in seg_list)
        has_vga = any(any(t.name == "VGA" for t in s.tracks) for s in seg_list)
        entries.append((mode, seg_list, total_dur, max_tracks, total_tracks, has_vga))

    max_dur = max(e[2] for e in entries)
    min_dur = min(e[2] for e in entries)
    if max_dur - min_dur > max(60.0, max_dur * 0.15):
        return segments

    entries.sort(
        key=lambda e: (
            1 if e[4] > 0 else 0,
            1 if e[5] else 0,
            e[3],
            1 if e[0] == 1 else 0,
            e[4],
        ),
        reverse=True,
    )
    winner = entries[0][1]
    reindexed: list[Segment] = []
    for idx, seg in enumerate(winner, start=1):
        tracks = [
            Track(
                segment_index=idx,
                name=t.name,
                src=t.src,
                url=t.url,
                width=t.width,
                height=t.height,
                start_time=t.start_time,
                size=t.size,
                content_type=t.content_type,
            )
            for t in seg.tracks
        ]
        reindexed.append(
            Segment(
                index=idx,
                seg_id=seg.seg_id,
                duration=seg.duration,
                resource_mode=seg.resource_mode,
                index_url=seg.index_url,
                tracks=tracks,
                info_title=seg.info_title,
            )
        )
    return reindexed


def discover_segments(client: SmartClassClient, info: dict[str, Any]) -> tuple[list[Segment], dict[str, Any]]:
    raw_segments = info.get("VideoSegmentInfo") or []
    segments: list[Segment] = []
    manifests: dict[str, Any] = {}
    for pos, seg in enumerate(raw_segments, 1):
        index_url = seg.get("IndexJsonFileUri") or ""
        if not index_url:
            continue
        data, _ = client.open_bytes(index_url, headers={"Referer": client.base_url + "/"}, use_session=False)
        idx_info = parse_index_json(data.decode("utf-8-sig", "replace"))
        manifests[f"seg{pos:02d}"] = idx_info
        parsed = urllib.parse.urlsplit(index_url)
        base = urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path.rsplit("/", 1)[0], "", ""))
        tracks: list[Track] = []
        names = list(TRACK_ORDER) + [k for k in idx_info if k not in TRACK_ORDER and isinstance(idx_info.get(k), dict)]
        for name in names:
            obj = idx_info.get(name)
            if not isinstance(obj, dict):
                continue
            src = str(obj.get("Src") or "").strip()
            if not src:
                continue
            width = int(obj.get("Width") or 0)
            height = int(obj.get("Height") or 0)
            src_quoted = urllib.parse.quote(src.lstrip("/"), safe="/._-~")
            url = f"{base}/{src_quoted}"
            if parsed.query:
                url += "?" + parsed.query
            tracks.append(
                Track(
                    segment_index=pos,
                    name=name,
                    src=src,
                    url=url,
                    width=width,
                    height=height,
                    start_time=int(obj.get("StartTime") or 0),
                )
            )
        segments.append(
            Segment(
                index=pos,
                seg_id=str(seg.get("ID") or ""),
                duration=float(seg["Duration"]) if seg.get("Duration") is not None else None,
                resource_mode=seg.get("ResourceMode"),
                index_url=index_url,
                tracks=tracks,
                info_title=str(idx_info.get("Title") or ""),
            )
        )
    return deduplicate_resource_mode_segments(segments), manifests


def probe_track(client: SmartClassClient, track: Track) -> None:
    """HEAD 探测文件大小；失败不阻断解析。"""
    for attempt in range(2):
        try:
            with client.open_stream(
                track.url,
                headers={"User-Agent": USER_AGENT, "Referer": client.base_url + "/"},
                method="HEAD",
                timeout=client.timeout,
                use_session=True,
            ) as resp:
                length = resp.headers.get("Content-Length")
                if length and length.isdigit():
                    track.size = int(length)
                track.content_type = resp.headers.get("Content-Type") or ""
            if track.size is not None:
                return
        except Exception:
            if attempt == 0:
                time.sleep(0.4)


def get_video_info(client: SmartClassClient, new_id: str) -> dict[str, Any]:
    payload = client.get_json(
        "/Video/GetVideoInfoDtoByID",
        {"NewId": new_id, "isGetLink": "true", "isloadstudent": "true"},
        add_csrf=True,
        referer=client.base_url + f"/PlayPages/Video.aspx?NewID={new_id}",
    )
    value = payload.get("Value") if isinstance(payload, dict) else None
    if not isinstance(value, dict):
        message = payload.get("Message") if isinstance(payload, dict) else None
        raise SmartClassError(f"未获取到录播信息：{message or str(payload)[:200]}")
    if value.get("HasVideoPassword"):
        raise SmartClassError("该录播启用了播放密码，当前工具未包含密码/答题流程。")
    return value


def choose_tracks(segments: list[Segment], mode: str) -> tuple[list[list[Track]], list[str]]:
    mode_l = mode.strip().lower()
    if mode_l == "all":
        chosen = [list(seg.tracks) for seg in segments]
        return chosen, ["all"]
    if mode_l in {"auto", "primary"}:
        prefs = ["Video1", "Video2", "Video3", "VGA"]
    elif mode_l in {"screen", "slides", "vga"}:
        prefs = ["VGA", "Video1", "Video2", "Video3"]
    else:
        prefs = [p.strip() for p in mode.split(",") if p.strip()]
        valid = set(TRACK_ORDER)
        bad = [p for p in prefs if p not in valid]
        if bad:
            raise SmartClassError(f"未知轨道 {bad}；可选 auto、all、VGA、Video1、Video2、Video3 或逗号组合。")
    chosen: list[list[Track]] = []
    labels: list[str] = []
    for seg in segments:
        picked = None
        for pref in prefs:
            picked = next((t for t in seg.tracks if t.name == pref), None)
            if picked:
                break
        if picked is None and seg.tracks:
            picked = seg.tracks[0]
        if picked is None:
            raise SmartClassError(f"第 {seg.index} 段没有可下载的视频轨道。")
        chosen.append([picked])
        labels.append(picked.name)
    return chosen, labels


def prepare_plan(
    client: SmartClassClient,
    info: dict[str, Any],
    *,
    track_mode: str = "auto",
    probe: bool = False,
) -> tuple[list[Segment], list[list[Track]], dict[str, Any]]:
    segments, manifests = discover_segments(client, info)
    if not segments:
        down_file = info.get("DownFileUrl")
        if down_file:
            raise SmartClassError("该录播只提供单文件 DownFileUrl，请把该字段对应的页面提交为样本以适配。")
        raise SmartClassError("该录播没有可解析的本地视频分段（可能是云端点播或尚未转码完成）。")
    chosen, labels = choose_tracks(segments, track_mode)
    if probe:
        for group in chosen:
            for track in group:
                probe_track(client, track)
    raw_duration = info.get("Duration")
    seg_duration = sum(float(s.duration) for s in segments if s.duration is not None and s.duration > 0)
    effective_duration = (
        seg_duration
        if seg_duration > 0 and (not raw_duration or float(raw_duration) > seg_duration * 1.25)
        else raw_duration
    )
    plan = {
        "new_id": info.get("NewID"),
        "video_id": info.get("VideoID"),
        "title": info.get("Title"),
        "duration": effective_duration,
        "track_mode": track_mode,
        "selected_track_names": labels,
        "segments": [
            {
                "index": seg.index,
                "segment_id": seg.seg_id,
                "duration": seg.duration,
                "resource_mode": seg.resource_mode,
                "tracks": [
                    {
                        "name": t.name,
                        "src": t.src,
                        "width": t.width,
                        "height": t.height,
                        "start_time": t.start_time,
                        "size": t.size,
                        "url": t.url.split("?")[0],
                    }
                    for t in seg.tracks
                ],
            }
            for seg in segments
        ],
        "manifests": manifests,
    }
    return segments, chosen, plan


def cmd_inspect(client: SmartClassClient, args: argparse.Namespace) -> int:
    new_id = resolve_new_id(args.ref, args.catalog)
    print(f"[解析] NewID={new_id}")
    info = get_video_info(client, new_id)
    segments, chosen, plan = prepare_plan(client, info, track_mode=args.track, probe=True)
    if args.json:
        print_json(plan)
        return 0
    print(f"标题：{info.get('Title')}")
    print(f"时间：{info.get('StartTime')} ~ {info.get('StopTime')}  总时长：{human_duration(info.get('Duration'))}")
    print(f"教师：{', '.join(str(t.get('Name') or '') for t in (info.get('TeacherList') or [])) or '-'}")
    print(f"地点：{info.get('TeachingBuildingName') or ''} {info.get('ClassRoomName') or ''}")
    print(f"公开：{info.get('IsPublic')}  云端点播：{info.get('CloudVod')}  分段数：{len(segments)}")
    for seg, picks in zip(segments, chosen):
        print(f"\n第 {seg.index} 段  ID={seg.seg_id}  时长={human_duration(seg.duration)}  ResourceMode={seg.resource_mode}")
        pick_names = {t.name for t in picks}
        for t in seg.tracks:
            mark = "*" if t.name in pick_names else " "
            size = f"  {human_size(t.size)}" if t.size is not None else ""
            print(f"  {mark} {t.name:<7} {t.width}x{t.height}  offset={t.start_time}s  {t.src}{size}")
    print("\n*=当前 --track 选择；实际下载会用带时效签名的完整 URL。")
    return 0


def _escape_concat_path(path: str) -> str:
    return path.replace("'", "'\\''")


def ffmpeg_concat(
    parts: list[Path],
    output: Path,
    work_dir: Path,
    *,
    reencode: bool = False,
    log: Any = print,
) -> None:
    ffmpeg = _find_media_tool("ffmpeg")
    if not ffmpeg:
        raise SmartClassError("找不到 ffmpeg，无法合并；分段文件已保留。")
    list_path = work_dir / ".concat.txt"
    lines = []
    for part in parts:
        rel = os.path.relpath(part, work_dir).replace("\\", "/")
        lines.append(f"file '{_escape_concat_path(rel)}'")
    list_path.write_text("\n".join(lines) + "\n", "utf-8")
    tmp_out = output.with_name(output.stem + ".merging" + output.suffix)
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(list_path)]
    if reencode:
        cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "160k"]
    else:
        cmd += ["-c", "copy"]
    cmd += ["-movflags", "+faststart", str(tmp_out)]
    log(f"[合并] {len(parts)} 个分段 -> {output.name}（{'重新编码' if reencode else '无损封装'}）")
    proc = subprocess.run(
        cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if proc.returncode != 0 or not tmp_out.exists() or tmp_out.stat().st_size == 0:
        try:
            tmp_out.unlink()
        except OSError:
            pass
        detail = (proc.stderr or "").strip().splitlines()
        hint = f"：{detail[-1][:240]}" if detail else ""
        raise SmartClassError(f"ffmpeg 合并失败{hint}；未删除任何分段文件，可尝试加 --reencode。")
    os.replace(tmp_out, output)
    try:
        list_path.unlink()
    except OSError:
        pass


def ffprobe_duration(path: Path) -> float | None:
    ffprobe = _find_media_tool("ffprobe")
    if not ffprobe:
        return None
    try:
        proc = subprocess.run(
            [ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
            capture_output=True,
            text=True,
            timeout=60,
        )
        if proc.returncode == 0:
            return float(proc.stdout.strip())
    except (ValueError, OSError, subprocess.SubprocessError):
        pass
    return None


def download_file_with_resume(
    client: SmartClassClient,
    url: str,
    dest: Path,
    *,
    expected_size: int | None = None,
    retries: int = 4,
    progress: Any = None,
    cancel_check: Any = None,
    log: Any = print,
    force: bool = False,
) -> int:
    """下载单个文件，支持 Range 续传、重试、进度回调和协作式取消。

    progress 回调接收 dict：downloaded/total/speed/eta/ratio/filename。
    cancel_check 返回 True 时抛出 DownloadCancelled，并保留 .part 供下次续传。
    """
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    if dest.exists() and not force:
        existing = dest.stat().st_size
        if existing > 0 and (expected_size is None or existing == expected_size):
            part.unlink(missing_ok=True)
            log(f"[跳过] {dest.name}（已存在 {human_size(existing)}，大小匹配；--force 可重新下载）")
            if progress:
                progress(
                    {
                        "filename": dest.name,
                        "downloaded": existing,
                        "total": existing,
                        "speed": 0.0,
                        "eta": 0.0,
                        "ratio": 1.0,
                    }
                )
            return existing
    if force:
        # --force 明确要求重新下载：清理本项目生成的同名目标与断点，从头开始。
        dest.unlink(missing_ok=True)
        part.unlink(missing_ok=True)
    last_error: Exception | None = None
    for attempt in range(1, max(1, retries) + 1):
        if cancel_check and cancel_check():
            raise DownloadCancelled("已取消下载；分段保留，可稍后续传。")
        offset = part.stat().st_size if part.exists() else 0
        if expected_size is not None and offset > expected_size:
            log(f"[修复] {dest.name}.part 大于预期（{human_size(offset)} > {human_size(expected_size)}），已重置")
            part.unlink(missing_ok=True)
            offset = 0
        if expected_size is not None and offset == expected_size and offset > 0:
            os.replace(part, dest)
            log(f"[完成] {dest.name}（{human_size(offset)}，已有完整缓存）")
            if progress:
                progress({"filename": dest.name, "downloaded": offset, "total": offset, "speed": 0.0, "eta": 0.0, "ratio": 1.0})
            return offset
        headers = {"User-Agent": USER_AGENT, "Referer": client.base_url + "/"}
        if offset > 0:
            headers["Range"] = f"bytes={offset}-"
        try:
            with client.open_stream(
                url,
                headers=headers,
                method="GET",
                timeout=client.timeout,
                use_session=True,
            ) as resp:
                status = resp.status
                if offset > 0 and status == 200:
                    # 服务端未接受 Range，只能从头开始。
                    offset = 0
                    part.unlink(missing_ok=True)
                total = expected_size
                content_range = resp.headers.get("Content-Range") or ""
                if offset > 0 and status == 206:
                    range_match = re.match(r"bytes\s+(\d+)-(\d+)/(\d+|\*)", content_range)
                    if range_match and int(range_match.group(1)) != offset:
                        raise SmartClassError(
                            f"续传区间不匹配（期望从 {offset} 开始，服务器返回 {range_match.group(1)}），已重置 .part"
                        )
                m = re.search(r"/(\d+)$", content_range)
                if m:
                    total = int(m.group(1))
                elif resp.headers.get("Content-Length", "").isdigit():
                    length = int(resp.headers["Content-Length"])
                    total = offset + length
                if expected_size is not None and total is not None and total != expected_size:
                    raise SmartClassError(f"远端文件大小 {total} 与预期 {expected_size} 不一致")
                mode = "ab" if offset > 0 and status == 206 else "wb"
                if mode == "wb":
                    offset = 0
                log(
                    f"[下载] {dest.name}（{human_size(total)}，"
                    f"{'续传 ' + human_size(offset) if offset else '从头开始'}）"
                )
                done = offset
                started = time.monotonic()
                last_report = started
                next_mark = 0.05
                with part.open(mode) as fh:
                    while True:
                        if cancel_check and cancel_check():
                            raise DownloadCancelled("已取消下载；分段保留，可稍后续传。")
                        chunk = resp.read(1024 * 1024)
                        if not chunk:
                            break
                        fh.write(chunk)
                        done += len(chunk)
                        now = time.monotonic()
                        ratio = (done / total) if total else 0.0
                        if progress:
                            elapsed = max(now - started, 0.001)
                            speed = (done - offset) / elapsed
                            eta = ((total - done) / speed) if total and speed > 0 else None
                            progress(
                                {
                                    "filename": dest.name,
                                    "downloaded": done,
                                    "total": total,
                                    "speed": speed,
                                    "eta": eta,
                                    "ratio": min(1.0, ratio),
                                }
                            )
                        if progress is None and (now - last_report >= 5.0 or (total and ratio >= next_mark)):
                            elapsed = max(now - started, 0.001)
                            speed = (done - offset) / elapsed
                            eta = ((total - done) / speed) if total and speed > 0 else None
                            pct = f"{ratio * 100:5.1f}%" if total else human_size(done)
                            eta_text = f" ETA {human_duration(eta)}" if eta is not None else ""
                            log(
                                f"       {pct}  {human_size(done)} / {human_size(total)}  "
                                f"{human_size(speed)}/s{eta_text}"
                            )
                            last_report = now
                            while total and ratio >= next_mark:
                                next_mark += 0.05
                actual = part.stat().st_size if part.exists() else 0
                if total is not None and actual != total:
                    raise SmartClassError(f"下载不完整：{actual}/{total} 字节，保留 .part 以便续传")
                if actual == 0:
                    raise SmartClassError("下载结果为空")
                os.replace(part, dest)
                log(f"[完成] {dest.name}（{human_size(actual)}）")
                return actual
        except DownloadCancelled:
            raise
        except urllib.error.HTTPError as exc:
            if exc.code == 416 and part.exists() and expected_size is not None and part.stat().st_size == expected_size:
                os.replace(part, dest)
                log(f"[完成] {dest.name}（{human_size(expected_size)}）")
                return expected_size
            if exc.code == 416 and part.exists():
                part.unlink(missing_ok=True)
                last_error = SmartClassError(f"续传位置已失效，已重置 {dest.name}.part，将重试")
                if attempt < max(1, retries):
                    log(f"[重试] {last_error}")
                    continue
            if exc.code in (401, 403):
                raise LinkExpiredError(
                    f"下载 {dest.name} 失败（HTTP {exc.code}）：签名链接已过期或无权访问。"
                    "已下载的 .part 会保留；请重新运行同一条下载命令刷新链接并续传。"
                ) from exc
            if exc.code == 404:
                raise SmartClassError(
                    f"下载 {dest.name} 失败（HTTP 404）：资源不存在或已被移除。"
                ) from exc
            last_error = SmartClassError(f"下载 {dest.name} 失败：HTTP {exc.code}")
        except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException, SmartClassError) as exc:
            if isinstance(exc, SmartClassError) and "续传区间不匹配" in str(exc):
                part.unlink(missing_ok=True)
            last_error = exc
        if attempt < max(1, retries):
            wait = min(2 ** (attempt - 1), 10)
            log(f"[重试] {dest.name} 第 {attempt} 次失败：{last_error}；{wait}s 后继续")
            time.sleep(wait)
    raise SmartClassError(f"下载失败（已重试 {retries} 次）：{last_error}")


class ProgressPrinter:
    """终端下载进度：TTY 单行刷新；重定向/日志每 ~10% 输出一行；--quiet 静默。"""

    def __init__(self, quiet: bool = False, stream: Any = None) -> None:
        self.stream = stream or sys.stdout
        self.enabled = not quiet
        self.interactive = bool(self.enabled and hasattr(self.stream, "isatty") and self.stream.isatty())
        self.last_draw = 0.0
        self.last_len = 0
        self.next_mark = 0.0

    def clear_line(self) -> None:
        if self.interactive and self.last_len:
            self.stream.write("\r" + " " * self.last_len + "\r")
            self.stream.flush()
            self.last_len = 0

    def log(self, message: str) -> None:
        self.clear_line()
        self.stream.write(str(message) + "\n")
        self.stream.flush()

    def update(self, data: dict[str, Any]) -> None:
        if not self.enabled:
            return
        now = time.monotonic()
        overall = max(0.0, min(1.0, float(data.get("overall") or 0.0)))
        speed = float(data.get("speed") or 0.0)
        eta = data.get("eta")
        idx = int(data.get("file_index") or 1)
        total_files = int(data.get("file_total") or 1)
        if self.interactive:
            if now - self.last_draw < 0.12 and overall < 1.0:
                return
            width = 22
            filled = int(round(width * overall))
            bar = "#" * filled + "-" * (width - filled)
            eta_text = human_duration(eta) if eta is not None else "--:--"
            speed_text = f"{human_size(speed)}/s" if speed > 0 else "--"
            line = (
                f"\r下载 {idx}/{total_files} [{bar}] {overall * 100:5.1f}%  "
                f"{human_size(data.get('downloaded'))}/{human_size(data.get('total'))}  "
                f"{speed_text}  剩余 {eta_text}"
            )
            if len(line) < self.last_len:
                line += " " * (self.last_len - len(line))
            self.stream.write(line)
            self.stream.flush()
            self.last_len = len(line)
            self.last_draw = now
            return
        if overall + 1e-9 < self.next_mark and now - self.last_draw < 8.0:
            return
        speed_text = f"{human_size(speed)}/s" if speed > 0 else "--"
        eta_text = human_duration(eta) if eta is not None else "--:--"
        self.stream.write(
            f"[进度] 文件 {idx}/{total_files} · {overall * 100:5.1f}% · "
            f"{human_size(data.get('downloaded'))}/{human_size(data.get('total'))} · "
            f"{speed_text} · ETA {eta_text}\n"
        )
        self.stream.flush()
        self.last_draw = now
        self.next_mark = (int(overall * 10) + 1) / 10.0


def cmd_download(client: SmartClassClient, args: argparse.Namespace) -> int:
    started_at = time.monotonic()
    new_id = resolve_new_id(args.ref, args.catalog)
    print(f"[解析] NewID={new_id}")
    info = get_video_info(client, new_id)
    title = str(info.get("Title") or f"lecture_{new_id}")
    print(f"[录播] {title}（{human_duration(info.get('Duration'))}）")
    segments, chosen, plan = prepare_plan(client, info, track_mode=args.track, probe=True)
    if args.list_tracks:
        for seg, picks in zip(segments, chosen):
            print(f"第 {seg.index} 段：{', '.join(t.name for t in picks)}")
        return 0
    if args.track.lower() == "all" and args.merge:
        print("[提示] --track all 会下载所有轨道，已自动关闭合并。")
        args.merge = False

    out_root: Path = args.out
    short_id = new_id[:8]
    work_name = safe_filename(f"{title}__{short_id}")
    work_dir = out_root / work_name
    work_dir.mkdir(parents=True, exist_ok=True)
    plan["selected_tracks"] = [
        [{"name": t.name, "src": t.src, "url": t.url.split("?")[0], "size": t.size} for t in picks]
        for picks in chosen
    ]
    plan["resolved_at"] = now_iso()
    try:
        write_private_json(work_dir / "video.json", plan)
    except OSError:
        pass

    for group in chosen:
        for track in group:
            if track.size is None:
                probe_track(client, track)
    total_expected = sum((t.size or 0) for group in chosen for t in group)
    all_picked = [(seg, t) for seg, picks in zip(segments, chosen) for t in picks]
    single_output = len(all_picked) == 1
    final_single = work_dir / (safe_filename(title) + ".mp4")
    merge_planned = (not single_output) and args.track.lower() != "all" and bool(args.merge)
    merged_preview: Path | None = None
    if merge_planned:
        track_seq_preview = "-".join(group[0].name for group in chosen if group)
        merged_preview = work_dir / (safe_filename(f"{title}__{track_seq_preview}", 240) + ".mp4")
        if args.force:
            merged_preview.unlink(missing_ok=True)
        elif merged_preview.exists() and merged_preview.stat().st_size > 0:
            existing_duration = ffprobe_duration(merged_preview)
            expected_duration = sum((seg.duration or 0) for seg in segments)
            duration_ok = (
                existing_duration is None
                or expected_duration <= 0
                or abs(existing_duration - expected_duration) <= max(10.0, expected_duration * 0.03)
            )
            if duration_ok:
                print(f"[跳过] 已存在合并成片：{merged_preview.resolve()}（{human_size(merged_preview.stat().st_size)}；--force 重新处理）")
                print(f"[产物] {merged_preview.resolve()}")
                return 0
            print("[警告] 已存在的成片时长校验异常，将忽略旧成片并重新处理分段。")
    jobs: list[tuple[Segment, Track, Path]] = []
    skipped_existing = 0
    needed_bytes = 0
    for seg, track in all_picked:
        dest = final_single if single_output else work_dir / "parts" / f"seg{seg.index:02d}_{track.name}.mp4"
        jobs.append((seg, track, dest))
        if not args.force and dest.exists():
            existing_size = dest.stat().st_size
            if existing_size > 0 and (track.size is None or existing_size == track.size):
                skipped_existing += 1
                continue
        part = dest.with_name(dest.name + ".part")
        part_size = part.stat().st_size if part.exists() else 0
        if track.size is not None:
            if part_size > track.size:
                part_size = 0
            needed_bytes += max(0, track.size - part_size)
    print(f"[计划] 输出目录：{work_dir.resolve()}")
    for seg, picks in zip(segments, chosen):
        for t in picks:
            print(f"       第 {seg.index} 段 · {t.name} · {t.width}x{t.height} · {human_size(t.size)}")
    print(f"[计划] 共 {len(jobs)} 个文件，原始总大小 {human_size(total_expected)}，本次约需下载 {human_size(needed_bytes)}")
    if skipped_existing:
        print(f"[计划] 发现 {skipped_existing} 个已完成文件，将直接复用（--force 可强制重新下载）")
    disk = _disk_info(work_dir)
    free_bytes = disk.get("free_bytes")
    if free_bytes is not None:
        print(f"[计划] 保存位置可用空间：{human_size(free_bytes)}")
        if needed_bytes > 0 and free_bytes < needed_bytes + 64 * 1024 * 1024:
            raise SmartClassError(
                f"磁盘空间不足：本次约需 {human_size(needed_bytes)}，可用 {human_size(free_bytes)}。"
                "请用 --out 指向空间充足的磁盘，或清理该目录后重试。"
            )
    if args.dry_run:
        print("[演练] --dry-run：未开始下载。")
        return 0

    printer = ProgressPrinter(quiet=args.quiet)
    downloaded: list[tuple[Segment, Track, Path]] = []
    completed_bytes = 0
    total_files = len(jobs)
    for idx, (seg, track, dest) in enumerate(jobs, 1):
        base_bytes = completed_bytes

        def on_progress(
            p: dict[str, Any],
            *,
            file_index: int = idx,
            base: int = base_bytes,
        ) -> None:
            current_done = int(p.get("downloaded") or 0)
            overall_done = base + current_done
            if total_expected > 0:
                overall = min(1.0, overall_done / total_expected)
            else:
                overall = ((file_index - 1) + float(p.get("ratio") or 0.0)) / max(1, total_files)
            speed = float(p.get("speed") or 0.0)
            remaining = max(0, total_expected - overall_done) if total_expected else 0
            eta = (remaining / speed) if total_expected and speed > 0 else p.get("eta")
            printer.update(
                {
                    "overall": overall,
                    "file_index": file_index,
                    "file_total": total_files,
                    "filename": dest.name,
                    "downloaded": overall_done if total_expected else current_done,
                    "total": total_expected if total_expected else p.get("total"),
                    "speed": speed,
                    "eta": eta,
                }
            )

        size = download_file_with_resume(
            client,
            track.url,
            dest,
            expected_size=track.size,
            retries=args.retries,
            progress=on_progress,
            log=printer.log,
            force=args.force,
        )
        completed_bytes += size
        downloaded.append((seg, track, dest))
        if size <= 0:
            raise SmartClassError(f"文件为空：{dest}")

    elapsed = time.monotonic() - started_at
    if single_output:
        single_size = final_single.stat().st_size
        printer.log(f"[产物] {final_single.resolve()}")
        printer.log(f"[摘要] 1 个文件 · {human_size(single_size)} · 耗时 {human_duration(elapsed)}")
        _record_download_history(
            args,
            {
                "title": title,
                "new_id": new_id,
                "track": args.track,
                "outputs": [str(final_single.resolve())],
                "work_dir": str(work_dir.resolve()),
                "size": single_size,
                "duration": float(info.get("Duration") or 0) or None,
                "finished_at": now_iso(),
            },
        )
        return 0
    if args.track.lower() == "all" or not args.merge:
        total_size = sum(p.stat().st_size for _, _, p in downloaded if p.exists())
        printer.log(f"[产物] {len(downloaded)} 个轨道文件已保存到 {work_dir.resolve() / 'parts'}")
        printer.log(f"[摘要] {len(downloaded)} 个文件 · {human_size(total_size)} · 耗时 {human_duration(elapsed)}")
        _record_download_history(
            args,
            {
                "title": title,
                "new_id": new_id,
                "track": args.track,
                "outputs": [str(p.resolve()) for _, _, p in downloaded],
                "work_dir": str(work_dir.resolve()),
                "size": total_size,
                "duration": float(info.get("Duration") or 0) or None,
                "finished_at": now_iso(),
            },
        )
        return 0

    # 每段选了一个轨道且允许合并：无损拼成一个可连续播放的 MP4。
    track_seq = "-".join(t.name for _, t, _ in downloaded)
    merged = work_dir / (safe_filename(f"{title}__{track_seq}", 240) + ".mp4")
    try:
        ffmpeg_concat([p for _, _, p in downloaded], merged, work_dir, reencode=args.reencode, log=printer.log)
    except SmartClassError as exc:
        printer.log(f"[警告] {exc}；分段位于 {work_dir.resolve() / 'parts'}")
        return 2
    duration = ffprobe_duration(merged)
    expected_duration = sum((seg.duration or 0) for seg in segments)
    if duration is not None:
        printer.log(f"[校验] 合并后时长 {human_duration(duration)}，分段总时长 {human_duration(expected_duration)}，大小 {human_size(merged.stat().st_size)}")
        if expected_duration > 0 and abs(duration - expected_duration) > max(10.0, expected_duration * 0.03):
            printer.log("[警告] 合并后时长偏差超过 3%，分段文件保留，请人工检查。")
            return 2
    else:
        printer.log(f"[产物] {merged.resolve()}（{human_size(merged.stat().st_size)}；ffprobe 不可用，未校验时长）")
    if not args.keep_parts:
        for _, _, path in downloaded:
            try:
                path.unlink()
            except OSError:
                pass
        parts_dir = work_dir / "parts"
        try:
            parts_dir.rmdir()
        except OSError:
            pass
    elapsed = time.monotonic() - started_at
    printer.log(f"[产物] {merged.resolve()}")
    printer.log(f"[摘要] 合并完成 · {human_size(merged.stat().st_size)} · 耗时 {human_duration(elapsed)}")
    _record_download_history(
        args,
        {
            "title": title,
            "new_id": new_id,
            "track": args.track,
            "outputs": [str(merged.resolve())],
            "work_dir": str(work_dir.resolve()),
            "size": merged.stat().st_size,
            "duration": duration if duration is not None else float(expected_duration or 0) or None,
            "finished_at": now_iso(),
        },
    )
    return 0


def default_desktop_study_data_dir() -> Path | None:
    home = Path.home()
    candidates: list[Path] = []
    if sys.platform == "win32":
        app_data = Path(os.environ.get("APPDATA", home / "AppData" / "Roaming"))
        candidates.extend([
            app_data / "buct-smartclass-desktop" / "data",
            app_data / "BUCT SmartClass" / "data",
        ])
    elif sys.platform == "darwin":
        candidates.extend([
            home / "Library" / "Application Support" / "BUCT SmartClass" / "data",
            home / "Library" / "Application Support" / "buct-smartclass-desktop" / "data",
        ])
    else:
        config_home = Path(os.environ.get("XDG_CONFIG_HOME", home / ".config"))
        candidates.extend([
            config_home / "buct-smartclass-desktop" / "data",
            config_home / "BUCT SmartClass" / "data",
        ])
    candidates.extend([BASE_DIR / "userdata" / "data", BASE_DIR / "release" / "win-unpacked" / "userdata" / "data"])
    release = BASE_DIR / "release"
    if release.is_dir():
        candidates.extend(sorted(release.glob("BUCT-SmartClass-*-win-x64/userdata/data"), reverse=True))
    existing = [candidate for candidate in candidates if candidate.is_dir()]
    for candidate in existing:
        if (candidate / "content.db").is_file() or (candidate / "summaries.json").is_file():
            return candidate
    return existing[0] if existing else None


def study_node_runtime() -> str | None:
    if sys.platform == "darwin":
        electron_binary = Path("Electron.app") / "Contents" / "MacOS" / "Electron"
    else:
        electron_binary = Path("electron.exe" if sys.platform == "win32" else "electron")
    candidates = [
        os.environ.get("BUCT_SMARTCLASS_NODE"),
        shutil.which("node"),
        str(BASE_DIR / "desktop" / "node_modules" / "electron" / "dist" / electron_binary),
    ]
    env = dict(os.environ)
    env["ELECTRON_RUN_AS_NODE"] = "1"
    for candidate in dict.fromkeys(item for item in candidates if item):
        try:
            probe = subprocess.run(
                [candidate, "--no-warnings", "--eval", "require('node:sqlite')"],
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=15,
                check=False,
            )
            if probe.returncode == 0:
                return candidate
        except (OSError, subprocess.TimeoutExpired):
            continue
    return None


def cmd_study(_client: Any, args: argparse.Namespace) -> int:
    forwarded = list(args.study_args)
    if forwarded and forwarded[0] == "--":
        forwarded.pop(0)
    runtime = study_node_runtime()
    script = BASE_DIR / "scripts" / "study-cli.mjs"
    if not runtime or not script.is_file():
        eprint(json.dumps({
            "schemaVersion": 1,
            "error": {
                "code": "NODE_RUNTIME_NOT_FOUND",
                "message": "找不到支持 node:sqlite 的 Node.js；请安装桌面依赖或用 BUCT_SMARTCLASS_NODE 指定运行时，也可直接运行 scripts/study-cli.mjs。",
            },
        }, ensure_ascii=False))
        return 1
    has_data_dir = any(item == "--data-dir" or item.startswith("--data-dir=") for item in forwarded)
    is_help_or_empty = not forwarded or any(item in ("help", "--help", "-h") for item in forwarded)
    if not is_help_or_empty and not has_data_dir and not os.environ.get("BUCT_APP_DATA_DIR"):
        data_dir = default_desktop_study_data_dir()
        if data_dir:
            forwarded.extend(["--data-dir", str(data_dir)])
    env = dict(os.environ)
    env["ELECTRON_RUN_AS_NODE"] = "1"
    try:
        completed = subprocess.run(
            [runtime, "--no-warnings", str(script), *forwarded],
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=False,
        )
        if completed.stdout:
            if hasattr(sys.stdout, "buffer"):
                sys.stdout.buffer.write(completed.stdout)
            else:
                sys.stdout.write(completed.stdout.decode("utf-8", errors="replace"))
        if completed.stderr:
            if hasattr(sys.stderr, "buffer"):
                sys.stderr.buffer.write(completed.stderr)
            else:
                sys.stderr.write(completed.stderr.decode("utf-8", errors="replace"))
        sys.stdout.flush()
        sys.stderr.flush()
        return completed.returncode
    except OSError as exc:
        eprint(json.dumps({
            "schemaVersion": 1,
            "error": {"code": "STUDY_CLI_START_FAILED", "message": f"无法启动学习数据 CLI：{exc}"},
        }, ensure_ascii=False))
        return 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="BUCT 智慧课堂（buct.smartclass.cn）课程列表、扫码登录与录播下载。",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument("--version", action="version", version=f"BUCT SmartClass CLI {CLI_VERSION}")
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="站点根地址")
    parser.add_argument("--session", type=Path, default=DEFAULT_SESSION, help="会话文件路径")
    parser.add_argument("--catalog", type=Path, default=DEFAULT_CATALOG, help="课程列表缓存")
    parser.add_argument("--csrf-key", default=None, help="覆盖站点 csrkKey（一般不用）")
    parser.add_argument("--timeout", type=float, default=30.0, help="HTTP 超时秒数")
    parser.add_argument("--verbose", action="store_true", help="打印请求 URL（不打印 Cookie）")
    parser.add_argument("--webvpn", action="store_true", help="通过 BUCT 网页版 VPN 透传（先执行 webvpn login）")
    parser.add_argument(
        "--dns-server",
        "--dns-servers",
        dest="dns_server",
        default=None,
        help="直连 DNS，逗号分隔；默认取 BUCT_DNS_SERVERS 或 202.4.130.101,223.5.5.5,119.29.29.29；传 system 使用系统 DNS",
    )
    parser.add_argument("--no-direct-dns", action="store_true", help="禁用直连 DNS 覆盖，使用系统 DNS")
    sub = parser.add_subparsers(dest="command", required=True)

    p_login = sub.add_parser("login", help="扫码登录并保存会话")
    p_login.add_argument("--force", action="store_true", help="已有有效会话也强制重新登录")
    p_login.add_argument("--timeout", dest="login_timeout", type=float, default=240.0, help="等待扫码的总秒数")
    p_login.add_argument("--refresh", type=float, default=80.0, help="二维码自动刷新间隔秒数")
    p_login.add_argument("--qr-file", type=Path, default=DEFAULT_QR, help="二维码 PNG 保存路径")
    p_login.add_argument("--qr-box", type=int, default=14, help="二维码像素块大小")
    p_login.add_argument(
        "--qr-render",
        choices=["auto", "block", "plain", "none"],
        default="auto",
        help="终端二维码：auto=交互终端用 UTF-8 半高块/否则字符；none 只保存 PNG",
    )
    p_login.add_argument("--open-qr", action="store_true", help="同时用系统默认图片查看器打开 PNG（跨平台可选）")
    p_login.add_argument("--print-url", action="store_true", help="在终端打印二维码内容 URL")
    p_login.add_argument("--quiet", action="store_true", help="不打印过程提示")
    p_login.add_argument("--cookie", help="不扫码，直接导入 Cookie 请求头（如 'PowerCreatorCMSAuthenticationID=...'）")
    p_login.set_defaults(func=cmd_login)
    p_who = sub.add_parser("whoami", help="显示当前登录用户")
    p_who.add_argument("--json", action="store_true")
    p_who.set_defaults(func=cmd_whoami)

    p_vpn = sub.add_parser("webvpn", help="管理 WebVPN 透传认证（SSO 登录 / 状态 / 退出 / URL 编码）")
    vpn_sub = p_vpn.add_subparsers(dest="webvpn_command", required=True)
    vpn_login = vpn_sub.add_parser("login", help="统一身份认证（学号密码 + 可选短信 2FA）换取 WebVPN ticket")
    vpn_login.add_argument("--username", "-u", default=None, help="学号（省略时交互输入）")
    vpn_login.add_argument("--password", default=None, help="统一身份认证密码（可选；不推荐写在命令行/历史里）")
    vpn_login.add_argument("--cookie", default=None, help="已有浏览器 Cookie 中的 wengine_vpn_ticket* 条目")
    vpn_login.set_defaults(func=cmd_webvpn)
    vpn_status = vpn_sub.add_parser("status", help="校验 WebVPN ticket 是否有效")
    vpn_status.set_defaults(func=cmd_webvpn)
    vpn_logout = vpn_sub.add_parser("logout", help="清除保存的 WebVPN ticket")
    vpn_logout.set_defaults(func=cmd_webvpn)
    vpn_url = vpn_sub.add_parser("url", help="查看目标 URL 的 WebVPN 编码")
    vpn_url.add_argument("url", help="目标 HTTPS URL")
    vpn_url.set_defaults(func=cmd_webvpn)

    p_doctor = sub.add_parser("doctor", help="诊断 DNS、代理、直连、WebVPN、会话、FFmpeg 与磁盘")
    p_doctor.add_argument("--json", action="store_true", help="以 JSON 输出诊断结果")
    p_doctor.add_argument("--out", type=Path, default=DEFAULT_DOWNLOADS, help="用于检查可用空间的下载目录")
    p_doctor.set_defaults(func=cmd_doctor)

    p_fav = sub.add_parser("favorites", help="本地课程收藏（list / add / remove / clear）")
    fav_sub = p_fav.add_subparsers(dest="favorites_command", required=True)
    fav_list = fav_sub.add_parser("list", help="列出收藏")
    fav_list.add_argument("--json", action="store_true", help="输出 JSON")
    fav_list.set_defaults(func=cmd_favorites)
    fav_add = fav_sub.add_parser("add", help="收藏课程（支持 courses 序号、NewID、播放页 URL）")
    fav_add.add_argument("ref", help="课程列表序号、NewID 或播放页 URL")
    fav_add.set_defaults(func=cmd_favorites)
    fav_remove = fav_sub.add_parser("remove", help="取消收藏（收藏列表序号或 NewID）")
    fav_remove.add_argument("ref", help="favorites list 的序号或 NewID")
    fav_remove.set_defaults(func=cmd_favorites)
    fav_clear = fav_sub.add_parser("clear", help="清空收藏文件（不删除已下载视频）")
    fav_clear.add_argument("--yes", action="store_true", help="确认清空收藏列表")
    fav_clear.set_defaults(func=cmd_favorites)

    p_history = sub.add_parser("history", help="查看/清空下载历史（不删除视频文件）")
    p_history.add_argument("--json", action="store_true", help="输出 JSON")
    p_history.add_argument("--limit", "-n", type=int, default=0, help="最多显示 N 条（0=全部）")
    p_history.add_argument("--clear", action="store_true", help="清空下载历史（需要 --yes）")
    p_history.add_argument("--yes", action="store_true", help="确认清空历史记录")
    p_history.set_defaults(func=cmd_history)

    p_courses = sub.add_parser("courses", help="拉取课程/录播列表并缓存")
    p_courses.add_argument("--public", action="store_true", help="读取公开录播（不要求登录）")
    p_courses.add_argument(
        "--scope",
        default="my",
        choices=["my", "visible", "public"],
        help="my=登录账号的录播列表；visible=仅登录可见课程；public=公开课",
    )
    p_courses.add_argument("--search", "-s", default="", help="按标题、教师、课程名等关键词过滤")
    p_courses.add_argument("--limit", "-n", type=int, default=0, help="最多显示/保存多少条（0=全部）")
    p_courses.add_argument("--page-size", type=int, default=50, help="接口分页大小")
    p_courses.add_argument("--sort", default="StartTime", choices=["StartTime", "VideoViewTimes"], help="排序字段")
    p_courses.add_argument("--order", type=int, default=1, choices=[0, 1], help="1=降序，0=升序")
    p_courses.add_argument("--include-public", action="store_true", default=None, help="附带公开课程")
    p_courses.add_argument("--json", action="store_true", help="以 JSON 输出")
    p_courses.set_defaults(func=cmd_courses)

    p_inspect = sub.add_parser("inspect", help="解析录播的分段、轨道、大小（不下载）")
    p_inspect.add_argument("ref", help="课程列表序号、NewID 或播放页 URL")
    p_inspect.add_argument("--track", default="auto", help="auto、all、VGA、Video1 等")
    p_inspect.add_argument("--json", action="store_true")
    p_inspect.set_defaults(func=cmd_inspect)

    p_download = sub.add_parser("download", help="下载录播（断点续传，多段时自动合并）")
    p_download.add_argument("ref", help="课程列表序号、NewID 或播放页 URL")
    p_download.add_argument("--out", "-o", type=Path, default=DEFAULT_DOWNLOADS, help="输出根目录")
    p_download.add_argument("--track", "-t", default="auto", help="auto=主画面 Video1；VGA=课件录屏优先，无 VGA 的段回退 Video1；all=全部轨道")
    p_download.add_argument("--no-merge", dest="merge", action="store_false", default=True, help="保留各分段，不做合并")
    p_download.add_argument("--keep-parts", action="store_true", help="合并成功后仍保留分段原文件")
    p_download.add_argument("--reencode", action="store_true", help="合并时用 ffmpeg 重新编码（兼容流参数不一致）")
    p_download.add_argument("--retries", type=int, default=4, help="单文件网络重试次数")
    p_download.add_argument("--force", action="store_true", help="忽略已存在文件与断点，强制重新下载")
    p_download.add_argument("--quiet", "--no-progress", dest="quiet", action="store_true", help="不显示实时进度条（仍输出计划与结果）")
    p_download.add_argument("--probe", action="store_true", help="保留参数：现在默认总会探测已选轨道大小")
    p_download.add_argument("--dry-run", action="store_true", help="只输出解析计划与体积")
    p_download.add_argument("--list-tracks", action="store_true", help="只列出当前轨道选择")
    p_download.set_defaults(func=cmd_download)

    p_study = sub.add_parser("study", help="读取桌面端已生成的转写、总结、笔记并导出学习资料")
    p_study.add_argument("study_args", nargs=argparse.REMAINDER, help="list / show / export 及参数，原样交给 scripts/study-cli.mjs")
    p_study.set_defaults(func=cmd_study)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "study":
        try:
            return int(args.func(None, args) or 0)
        except KeyboardInterrupt:
            return 130
    dns_spec: Any = "system" if getattr(args, "no_direct_dns", False) else args.dns_server
    try:
        client = SmartClassClient(
            base_url=args.base_url,
            session_path=args.session,
            csrf_key=args.csrf_key,
            timeout=args.timeout,
            verbose=args.verbose,
            webvpn=getattr(args, "webvpn", False),
            dns_servers=dns_spec,
        )
        needs_clock_sync = args.command in {"whoami", "courses", "inspect", "download"} or (
            args.command == "favorites"
            and getattr(args, "favorites_command", None) == "add"
            and _find_catalog_item(args, args.ref) is None
        )
        if needs_clock_sync:
            client._sync_clock()
        return int(args.func(client, args) or 0)
    except KeyboardInterrupt:
        print("\n已中断；下载中的 .part 文件会保留，重新运行同一命令即可续传。", file=sys.stderr)
        return 130
    except SmartClassError as exc:
        if isinstance(exc, DnsResolutionError):
            print(f"错误：[DNS/网络] {exc}", file=sys.stderr)
        elif isinstance(exc, WebVpnError):
            print(f"错误：[WebVPN] {exc}", file=sys.stderr)
        elif isinstance(exc, LinkExpiredError):
            print(f"错误：[下载] {exc}", file=sys.stderr)
        elif isinstance(exc, NetworkError):
            print(f"错误：[网络] {exc}", file=sys.stderr)
        else:
            print(f"错误：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
