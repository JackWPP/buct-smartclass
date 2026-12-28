#!/usr/bin/env python3
"""BUCT 智慧课堂（buct.smartclass.cn）登录、课程列表与录播下载工具。

只依赖 Python 标准库；扫码登录所需的 qrcode 已随项目放在 vendor/ 下。
会话默认保存在 .smartclass/session.json，请勿分享该文件。
"""

from __future__ import annotations

import argparse
import email.utils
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
import zlib
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


IS_FROZEN = bool(getattr(sys, "frozen", False))
if IS_FROZEN:
    # PyInstaller onefile 在临时目录解包，用户数据必须写到持久目录。
    BASE_DIR = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
    DATA_DIR = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "BUCTSmartClass"
else:
    BASE_DIR = Path(__file__).resolve().parent
    DATA_DIR = BASE_DIR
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


class SmartClassError(RuntimeError):
    """可向用户直接展示的业务错误。"""


class SessionExpired(SmartClassError):
    """会话缺失或已失效，需要重新扫码登录。"""


class ApiError(SmartClassError):
    """服务端返回 Success=false。"""


class DownloadCancelled(SmartClassError):
    """用户取消了下载；已下载的 .part 文件保留用于续传。"""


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
    return cleaned[:max_len].rstrip(". ")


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


def save_qr_png(text: str, path: Path, box_size: int = 14, border: int = 4) -> None:
    """用 vendored qrcode 计算矩阵，再用标准库直接写 PNG（不依赖 Pillow）。"""
    try:
        import qrcode
        from qrcode.constants import ERROR_CORRECT_M
    except ImportError as exc:  # pragma: no cover - 发行包内已附带
        raise SmartClassError("缺少 vendor/qrcode，无法生成二维码图片；可加 --print-url 手动生成。") from exc

    qr = qrcode.QRCode(error_correction=ERROR_CORRECT_M, box_size=1, border=border)
    qr.add_data(text)
    qr.make(fit=True)
    matrix = qr.get_matrix()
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
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.session_path = Path(session_path)
        self.csrf_key = csrf_key or DEFAULT_CSRF_KEY
        self.timeout = timeout
        self.verbose = verbose
        self.cookies = http.cookiejar.CookieJar()
        self.clock_offset = 0.0
        self.saved_user: dict[str, Any] | None = None
        self._ssl = ssl.create_default_context()
        # 校园站点/代理经常使用私有 CA；与浏览器访问保持一致，不做证书链校验。
        self._ssl.check_hostname = False
        self._ssl.verify_mode = ssl.CERT_NONE
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPSHandler(context=self._ssl),
            urllib.request.HTTPCookieProcessor(self.cookies),
        )
        self._load_session()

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
                cookie = http.cookiejar.Cookie(
                    version=0,
                    name=str(item["name"]),
                    value=str(item["value"]),
                    port=None,
                    port_specified=False,
                    domain=str(item.get("domain") or urllib.parse.urlsplit(self.base_url).hostname),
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
            "cookies": cookies,
        }
        write_private_json(self.session_path, data)
        self.saved_user = data["user"]

    def _sync_clock(self) -> None:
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
        final_url = self._build_url(url, params, add_csrf=add_csrf) if use_session or add_csrf else url
        hdrs = {"User-Agent": USER_AGENT, "Accept": "application/json, text/javascript, */*; q=0.01"}
        if headers:
            hdrs.update(headers)
        req = urllib.request.Request(final_url, headers=hdrs, method=method)
        opener = self.opener if use_session else urllib.request.build_opener(urllib.request.HTTPSHandler(context=self._ssl))
        if self.verbose:
            eprint(f"[http] {method or 'GET'} {final_url}")
        try:
            with opener.open(req, timeout=timeout or self.timeout) as resp:
                data = resp.read()
                return data, resp
        except urllib.error.HTTPError as exc:
            body = exc.read(1000)
            raise SmartClassError(f"HTTP {exc.code}：{final_url.split('?')[0]} {body[:200]!r}") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise SmartClassError(f"网络错误：{final_url.split('?')[0]}：{exc}") from exc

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
            host = urllib.parse.urlsplit(client.base_url).hostname or ""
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
            value = client.create_guid()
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
                print("[等待] 请用手机端扫码并在手机确认，登录成功后会自动保存会话……", flush=True)
            last_state = None
        try:
            status = client.poll_login(guid)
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
            client.saved_user = user_min
            # 关键：在进程退出前立即落盘，不依赖后续用户信息接口。
            client.export_session(user_min)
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
    if args.public:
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
        items = data.get("items") or []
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
    return segments, manifests


def probe_track(client: SmartClassClient, track: Track) -> None:
    """HEAD 探测文件大小；失败不阻断解析。"""
    for attempt in range(2):
        try:
            req = urllib.request.Request(
                track.url,
                method="HEAD",
                headers={"User-Agent": USER_AGENT, "Referer": client.base_url + "/"},
            )
            opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=client._ssl))
            with opener.open(req, timeout=client.timeout) as resp:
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
    plan = {
        "new_id": info.get("NewID"),
        "video_id": info.get("VideoID"),
        "title": info.get("Title"),
        "duration": info.get("Duration"),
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
    ffmpeg = shutil.which("ffmpeg")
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
    ffprobe = shutil.which("ffprobe")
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
) -> int:
    """下载单个文件，支持 Range 续传、重试、进度回调和协作式取消。

    progress 回调接收 dict：downloaded/total/speed/eta/ratio/filename。
    cancel_check 返回 True 时抛出 DownloadCancelled，并保留 .part 供下次续传。
    """
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    last_error: Exception | None = None
    download_opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=client._ssl))
    for attempt in range(1, retries + 1):
        if cancel_check and cancel_check():
            raise DownloadCancelled("已取消下载；分段保留，可稍后续传。")
        offset = part.stat().st_size if part.exists() else 0
        if expected_size is not None and offset == expected_size and offset > 0:
            os.replace(part, dest)
            log(f"[完成] {dest.name}（{human_size(offset)}，已有完整缓存）")
            if progress:
                progress({"filename": dest.name, "downloaded": offset, "total": offset, "speed": 0.0, "eta": 0.0, "ratio": 1.0})
            return offset
        headers = {"User-Agent": USER_AGENT, "Referer": client.base_url + "/"}
        if offset > 0:
            headers["Range"] = f"bytes={offset}-"
        req = urllib.request.Request(url, headers=headers)
        try:
            with download_opener.open(req, timeout=client.timeout) as resp:
                status = resp.status
                if offset > 0 and status == 200:
                    # 服务端未接受 Range，只能从头开始。
                    offset = 0
                    part.unlink(missing_ok=True)
                total = expected_size
                content_range = resp.headers.get("Content-Range") or ""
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
                        if now - last_report >= 5.0 or (total and ratio >= next_mark):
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
            last_error = SmartClassError(f"下载 {dest.name} 失败：HTTP {exc.code}")
        except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException, SmartClassError) as exc:
            last_error = exc
        if attempt < retries:
            wait = min(2 ** (attempt - 1), 10)
            log(f"[重试] {dest.name} 第 {attempt} 次失败：{last_error}；{wait}s 后继续")
            time.sleep(wait)
    raise SmartClassError(f"下载失败（已重试 {retries} 次）：{last_error}")


def cmd_download(client: SmartClassClient, args: argparse.Namespace) -> int:
    new_id = resolve_new_id(args.ref, args.catalog)
    print(f"[解析] NewID={new_id}")
    info = get_video_info(client, new_id)
    title = str(info.get("Title") or f"lecture_{new_id}")
    print(f"[录播] {title}（{human_duration(info.get('Duration'))}）")
    segments, chosen, plan = prepare_plan(client, info, track_mode=args.track, probe=bool(args.probe))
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
    print(f"[计划] 输出目录：{work_dir.resolve()}")
    for seg, picks in zip(segments, chosen):
        for t in picks:
            print(f"       第 {seg.index} 段 · {t.name} · {t.width}x{t.height} · {human_size(t.size)}")
    print(f"[计划] 共 {sum(len(g) for g in chosen)} 个文件，预计 {human_size(total_expected)}")
    if args.dry_run:
        print("[演练] --dry-run：未开始下载。")
        return 0

    all_picked = [(seg, t) for seg, picks in zip(segments, chosen) for t in picks]
    single_output = len(all_picked) == 1
    final_single = work_dir / (safe_filename(title) + ".mp4")
    downloaded: list[tuple[Segment, Track, Path]] = []
    for seg, track in all_picked:
        if single_output:
            dest = final_single
        else:
            dest = work_dir / "parts" / f"seg{seg.index:02d}_{track.name}.mp4"
        size = download_file_with_resume(client, track.url, dest, expected_size=track.size, retries=args.retries)
        downloaded.append((seg, track, dest))
        if size <= 0:
            raise SmartClassError(f"文件为空：{dest}")

    if single_output:
        print(f"[产物] {final_single.resolve()}")
        return 0
    if args.track.lower() == "all" or not args.merge:
        print(f"[产物] {len(downloaded)} 个轨道文件已保存到 {work_dir.resolve() / 'parts'}")
        return 0

    # 每段选了一个轨道且允许合并：无损拼成一个可连续播放的 MP4。
    track_seq = "-".join(t.name for _, t, _ in downloaded)
    merged = work_dir / (safe_filename(title) + f"__{track_seq}.mp4")
    try:
        ffmpeg_concat([p for _, _, p in downloaded], merged, work_dir, reencode=args.reencode)
    except SmartClassError as exc:
        print(f"[警告] {exc}；分段位于 {work_dir.resolve() / 'parts'}")
        return 2
    duration = ffprobe_duration(merged)
    expected_duration = sum((seg.duration or 0) for seg in segments)
    if duration is not None:
        print(f"[校验] 合并后时长 {human_duration(duration)}，分段总时长 {human_duration(expected_duration)}，大小 {human_size(merged.stat().st_size)}")
        if expected_duration > 0 and abs(duration - expected_duration) > max(10.0, expected_duration * 0.03):
            print("[警告] 合并后时长偏差超过 3%，分段文件保留，请人工检查。")
            return 2
    else:
        print(f"[产物] {merged.resolve()}（{human_size(merged.stat().st_size)}；ffprobe 不可用，未校验时长）")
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
    print(f"[产物] {merged.resolve()}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="BUCT 智慧课堂（buct.smartclass.cn）课程列表、扫码登录与录播下载。",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="站点根地址")
    parser.add_argument("--session", type=Path, default=DEFAULT_SESSION, help="会话文件路径")
    parser.add_argument("--catalog", type=Path, default=DEFAULT_CATALOG, help="课程列表缓存")
    parser.add_argument("--csrf-key", default=None, help="覆盖站点 csrkKey（一般不用）")
    parser.add_argument("--timeout", type=float, default=30.0, help="HTTP 超时秒数")
    parser.add_argument("--verbose", action="store_true", help="打印请求 URL（不打印 Cookie）")
    sub = parser.add_subparsers(dest="command", required=True)

    p_login = sub.add_parser("login", help="扫码登录并保存会话")
    p_login.add_argument("--force", action="store_true", help="已有有效会话也强制重新登录")
    p_login.add_argument("--timeout", dest="login_timeout", type=float, default=240.0, help="等待扫码的总秒数")
    p_login.add_argument("--refresh", type=float, default=80.0, help="二维码自动刷新间隔秒数")
    p_login.add_argument("--qr-file", type=Path, default=DEFAULT_QR, help="二维码 PNG 保存路径")
    p_login.add_argument("--qr-box", type=int, default=14, help="二维码像素块大小")
    p_login.add_argument("--print-url", action="store_true", help="在终端打印二维码内容 URL")
    p_login.add_argument("--quiet", action="store_true", help="不打印过程提示")
    p_login.add_argument("--cookie", help="不扫码，直接导入 Cookie 请求头（如 'PowerCreatorCMSAuthenticationID=...'）")
    p_login.set_defaults(func=cmd_login)
    p_who = sub.add_parser("whoami", help="显示当前登录用户")
    p_who.add_argument("--json", action="store_true")
    p_who.set_defaults(func=cmd_whoami)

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
    p_download.add_argument("--probe", action="store_true", help="下载前额外 HEAD 探测文件大小")
    p_download.add_argument("--dry-run", action="store_true", help="只输出解析计划与体积")
    p_download.add_argument("--list-tracks", action="store_true", help="只列出当前轨道选择")
    p_download.set_defaults(func=cmd_download)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    client = SmartClassClient(
        base_url=args.base_url,
        session_path=args.session,
        csrf_key=args.csrf_key,
        timeout=args.timeout,
        verbose=args.verbose,
    )
    try:
        if args.command in {"whoami", "courses", "inspect", "download"}:
            client._sync_clock()
        return int(args.func(client, args) or 0)
    except KeyboardInterrupt:
        print("\n已中断；下载中的 .part 文件会保留，重新运行同一命令即可续传。", file=sys.stderr)
        return 130
    except SmartClassError as exc:
        print(f"错误：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
