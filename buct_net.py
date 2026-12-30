#!/usr/bin/env python3
"""BUCT 智慧课堂的网络基础设施：直连 DNS、WebVPN 透传与统一身份认证。

只依赖 Python 标准库。该模块被 smartclass.py 导入，不直接执行。
设计目标：
- 在 Clash/system proxy 改写 DNS 时，直接向校园 DNS（默认 202.4.130.101）
  查询 A 记录，并拒绝 198.18.0.0/15 等伪 IP；
- 固定解析结果到 HTTPS 连接，同时保留 TLS SNI / Host；
- 支持北京化工大学 wengine WebVPN 的 target URL 编码与 SSO 登录换票。
"""
from __future__ import annotations

import base64
import getpass
import hashlib
import html
import http.client
import http.cookiejar
import ipaddress
import json
import os
import random
import re
import secrets
import socket
import ssl
import struct
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable


# ---------------------------------------------------------------------------
# Shared errors (re-exported by smartclass.py)
# ---------------------------------------------------------------------------
class SmartClassError(RuntimeError):
    """可向用户直接展示的业务错误。"""


class NetworkError(SmartClassError):
    """网络层错误（DNS、连接、重定向等）。"""


class DnsResolutionError(NetworkError):
    """域名解析失败或只拿到了代理伪 IP。"""


class WebVpnError(SmartClassError):
    """WebVPN 认证/会话相关错误。"""


class WebVpnAuthRequired(WebVpnError):
    """需要用户执行 `webvpn login`。"""


class WebVpnExpired(WebVpnError):
    """已有 WebVPN ticket 过期（或无 ticket）。"""


class WebVpnAuthError(WebVpnError):
    """统一身份认证失败（账号密码/短信验证码等）。"""


# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36"
)
DEFAULT_CAMPUS_DNS = "202.4.130.101"
DEFAULT_DNS_SERVERS = ("202.4.130.101", "223.5.5.5", "119.29.29.29")
FAKE_IP_NETWORKS = (ipaddress.ip_network("198.18.0.0/15"),)

WEBVPN_HOST = "w.buct.edu.cn"
SSO_HOST = "sidportal.buct.edu.cn"
WEBVPN_SERVICE = "https://w.buct.edu.cn/login?cas_login=true"
WEBVPN_KEY = b"wrdvpnisthebest!"
WEBVPN_TICKET_PREFIX = "wengine_vpn_ticket"


# ---------------------------------------------------------------------------
# Minimal AES-128 (ECB / CFB128), pure Python stdlib
# ---------------------------------------------------------------------------
_SBOX = bytes.fromhex(
    "637c777bf26b6fc53001672bfed7ab76"
    "ca82c97dfa5947f0add4a2af9ca472c0"
    "b7fd9326363ff7cc34a5e5f171d83115"
    "04c723c31896059a071280e2eb27b275"
    "09832c1a1b6e5aa0523bd6b329e32f84"
    "53d100ed20fcb15b6acbbe394a4c58cf"
    "d0efaafb434d338545f9027f503c9fa8"
    "51a3408f929d38f5bcb6da2110fff3d2"
    "cd0c13ec5f974417c4a77e3d645d1973"
    "60814fdc222a908846eeb814de5e0bdb"
    "e0323a0a4906245cc2d3ac629195e479"
    "e7c8376d8dd54ea96c56f4ea657aae08"
    "ba78252e1ca6b4c6e8dd741f4bbd8b8a"
    "703eb5664803f60e613557b986c11d9e"
    "e1f8981169d98e949b1e87e9ce5528df"
    "8ca1890dbfe6426841992d0fb054bb16"
)
_RCON = (0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1B, 0x36)


def _xtime(value: int) -> int:
    value <<= 1
    if value & 0x100:
        value = (value ^ 0x11B) & 0xFF
    return value


def _expand_key_128(key: bytes) -> list[list[int]]:
    if len(key) != 16:
        raise ValueError("AES-128 key must be 16 bytes")
    words: list[list[int]] = [list(key[i : i + 4]) for i in range(0, 16, 4)]
    for i in range(4, 44):
        temp = words[i - 1][:]
        if i % 4 == 0:
            temp = temp[1:] + temp[:1]
            temp = [_SBOX[b] for b in temp]
            temp[0] ^= _RCON[i // 4]
        words.append([words[i - 4][j] ^ temp[j] for j in range(4)])
    return words


def _aes128_encrypt_block(key: bytes, block: bytes) -> bytes:
    if len(block) != 16:
        raise ValueError("AES block must be 16 bytes")
    words = _expand_key_128(key)
    state = list(block)
    for i in range(16):
        state[i] ^= words[i // 4][i % 4]
    for round_no in range(1, 11):
        state = [_SBOX[b] for b in state]
        shifted = [0] * 16
        for row in range(4):
            for col in range(4):
                shifted[row + 4 * col] = state[row + 4 * ((col + row) % 4)]
        state = shifted
        if round_no != 10:
            for col in range(4):
                a0, a1, a2, a3 = state[4 * col : 4 * col + 4]
                total = a0 ^ a1 ^ a2 ^ a3
                state[4 * col + 0] = a0 ^ total ^ _xtime(a0 ^ a1)
                state[4 * col + 1] = a1 ^ total ^ _xtime(a1 ^ a2)
                state[4 * col + 2] = a2 ^ total ^ _xtime(a2 ^ a3)
                state[4 * col + 3] = a3 ^ total ^ _xtime(a3 ^ a0)
        for i in range(16):
            state[i] ^= words[round_no * 4 + i // 4][i % 4]
    return bytes(state)


def aes128_ecb_encrypt_pkcs7(key: bytes, data: bytes) -> bytes:
    pad = 16 - (len(data) % 16)
    padded = data + bytes([pad]) * pad
    out = bytearray()
    for offset in range(0, len(padded), 16):
        out.extend(_aes128_encrypt_block(key, padded[offset : offset + 16]))
    return bytes(out)


def _aes128_cfb_encrypt(key: bytes, iv: bytes, data: bytes) -> bytes:
    out = bytearray()
    previous = iv
    for offset in range(0, len(data), 16):
        chunk = data[offset : offset + 16]
        keystream = _aes128_encrypt_block(key, previous)
        encrypted = bytes(a ^ b for a, b in zip(chunk, keystream))
        out.extend(encrypted)
        if len(chunk) == 16:
            previous = encrypted
    return bytes(out)


def encrypt_sso_password(croypto_base64: str, password: str) -> str:
    """加密统一身份认证密码：AES-128-ECB + PKCS#7 + Base64。"""
    key = base64.b64decode(croypto_base64)
    if len(key) != 16:
        raise WebVpnAuthError("统一身份认证加密参数无效（croypto 不是 16 字节密钥）")
    encrypted = aes128_ecb_encrypt_pkcs7(key, password.encode("utf-8"))
    return base64.b64encode(encrypted).decode("ascii")


# ---------------------------------------------------------------------------
# wengine WebVPN URL encoding
# ---------------------------------------------------------------------------
def webvpn_token_for_host(host: str) -> str:
    """wengine token = hex(key) + hex(AES-128-CFB(key, iv=key, targetHost))。"""
    target = host.strip().lower().encode("utf-8")
    if not target:
        raise ValueError("WebVPN target host is required")
    encrypted = _aes128_cfb_encrypt(WEBVPN_KEY, WEBVPN_KEY, target)
    return (WEBVPN_KEY + encrypted).hex()


_SIDPORTAL_TOKEN: str | None = None


def sidportal_token() -> str:
    global _SIDPORTAL_TOKEN
    if _SIDPORTAL_TOKEN is None:
        _SIDPORTAL_TOKEN = webvpn_token_for_host(SSO_HOST)
    return _SIDPORTAL_TOKEN


def webvpn_url_for_target(target_url: str) -> str:
    """把目标 URL 改写为 https://w.buct.edu.cn/<proto>-<port>/<token>/<path>?..."""
    parsed = urllib.parse.urlsplit(target_url)
    if not parsed.hostname:
        raise WebVpnError("WebVPN 目标 URL 缺少主机名")
    if parsed.hostname.lower() == WEBVPN_HOST:
        return target_url
    scheme = (parsed.scheme or "https").lower()
    if scheme not in ("http", "https"):
        raise WebVpnError(f"WebVPN 不支持的目标协议：{scheme}")
    try:
        port = parsed.port
    except ValueError as exc:
        raise WebVpnError("WebVPN 目标 URL 端口无效") from exc
    if port and not ((scheme == "http" and port == 80) or (scheme == "https" and port == 443)):
        protocol = f"{scheme}-{port}"
    else:
        protocol = scheme
    path = parsed.path or "/"
    if not path.startswith("/"):
        path = "/" + path
    token = webvpn_token_for_host(parsed.hostname)
    url = f"https://{WEBVPN_HOST}/{protocol}/{token}{path}"
    if parsed.query:
        url += "?" + parsed.query
    return url


def is_portal_login_url(url: str) -> bool:
    """判断 Location 是否把请求带到了网页版 VPN / 统一认证登录页。"""
    try:
        parsed = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    host = (parsed.hostname or "").lower()
    path = parsed.path
    if host in ("", WEBVPN_HOST):
        if path == "/login" or path.startswith("/login/") or path.startswith("/login?"):
            return True
    if host == SSO_HOST and (path == "/login" or path.startswith("/login/")):
        return True
    wrapped = f"/https/{sidportal_token()}/login"
    return host == WEBVPN_HOST and (path == wrapped or path.startswith(wrapped + "/"))


# ---------------------------------------------------------------------------
# Direct DNS resolver (campus DNS 202.4.130.101 + public fallbacks)
# ---------------------------------------------------------------------------
def parse_dns_servers(spec: str | None = None) -> list[str]:
    if spec is None:
        spec = os.environ.get("BUCT_DNS_SERVERS") or os.environ.get("BUCT_DNS_SERVER")
    if spec is None:
        return list(DEFAULT_DNS_SERVERS)
    cleaned = str(spec).strip()
    if cleaned.lower() in ("", "system", "off", "none", "0"):
        return []
    return [item for item in re.split(r"[\s,;]+", cleaned) if item]


def is_fake_ip(value: str) -> bool:
    try:
        ip = ipaddress.ip_address(value)
    except ValueError:
        return True
    if ip.version != 4:
        return True
    if ip.is_loopback or ip.is_unspecified or ip.is_multicast:
        return True
    return any(ip in net for net in FAKE_IP_NETWORKS)


def _dns_skip_name(data: bytes, offset: int) -> int:
    while offset < len(data):
        length = data[offset]
        if length == 0:
            return offset + 1
        if length & 0xC0 == 0xC0:
            return offset + 2
        offset += 1 + length
    raise DnsResolutionError("DNS 响应格式无效（name 越界）")


def _dns_read_name(data: bytes, offset: int) -> tuple[str, int]:
    labels: list[str] = []
    jumped = False
    next_offset = offset
    seen: set[int] = set()
    while offset < len(data):
        if offset in seen:
            raise DnsResolutionError("DNS 响应格式无效（指针循环）")
        seen.add(offset)
        length = data[offset]
        if length & 0xC0 == 0xC0:
            if offset + 1 >= len(data):
                raise DnsResolutionError("DNS 响应格式无效（截断指针）")
            pointer = ((length & 0x3F) << 8) | data[offset + 1]
            if not jumped:
                next_offset = offset + 2
            jumped = True
            offset = pointer
            continue
        if length == 0:
            offset += 1
            if not jumped:
                next_offset = offset
            break
        offset += 1
        labels.append(data[offset : offset + length].decode("ascii", "replace"))
        offset += length
    return ".".join(labels), next_offset


def _parse_dns_response(data: bytes, query_id: int) -> tuple[list[str], int]:
    if len(data) < 12:
        raise DnsResolutionError("DNS 响应过短")
    resp_id, flags, qdcount, ancount, _nscount, _arcount = struct.unpack("!HHHHHH", data[:12])
    if resp_id != query_id:
        raise DnsResolutionError("DNS 事务 ID 不匹配")
    rcode = flags & 0x000F
    if rcode != 0:
        raise DnsResolutionError(f"DNS 服务器返回错误码 {rcode}")
    offset = 12
    for _ in range(qdcount):
        _, offset = _dns_read_name(data, offset)
        offset += 4
    ips: list[str] = []
    min_ttl: int | None = None
    for _ in range(ancount):
        _, offset = _dns_read_name(data, offset)
        if offset + 10 > len(data):
            break
        rtype, rclass, ttl, rdlen = struct.unpack("!HHIH", data[offset : offset + 10])
        offset += 10
        rdata = data[offset : offset + rdlen]
        offset += rdlen
        if rtype == 1 and rclass == 1 and rdlen == 4:
            ips.append(socket.inet_ntoa(rdata))
            min_ttl = ttl if min_ttl is None else min(min_ttl, ttl)
    return ips, (min_ttl if min_ttl is not None else 60)


def _build_dns_query(host: str, query_id: int) -> bytes:
    qname = b"".join(
        bytes([len(part)]) + part.encode("idna") for part in host.strip(".").split(".") if part
    ) + b"\x00"
    header = struct.pack("!HHHHHH", query_id, 0x0100, 1, 0, 0, 0)
    return header + qname + struct.pack("!HH", 1, 1)


def direct_dns_query(host: str, server: str, timeout: float = 2.5) -> tuple[list[str], int]:
    """直接向指定 DNS 服务器发送 UDP 查询；TC 截断时回退 TCP。"""
    query_id = secrets.randbelow(0x10000)
    query = _build_dns_query(host, query_id)
    packet: bytes
    try:
        family = socket.AF_INET6 if ":" in server else socket.AF_INET
        with socket.socket(family, socket.SOCK_DGRAM) as sock:
            sock.settimeout(timeout)
            sock.sendto(query, (server, 53))
            packet, _ = sock.recvfrom(4096)
    except (OSError, TimeoutError) as exc:
        raise DnsResolutionError(f"向 {server} 查询 {host} 超时/失败：{exc}") from exc
    flags = struct.unpack("!H", packet[2:4])[0] if len(packet) >= 4 else 0
    if flags & 0x0200:  # TC: truncated
        try:
            with socket.create_connection((server, 53), timeout=timeout) as sock:
                sock.sendall(struct.pack("!H", len(query)) + query)
                length_raw = sock.recv(2)
                if len(length_raw) != 2:
                    raise DnsResolutionError(f"DNS TCP 响应缺少长度（{server}）")
                length = struct.unpack("!H", length_raw)[0]
                chunks = bytearray()
                while len(chunks) < length:
                    chunk = sock.recv(length - len(chunks))
                    if not chunk:
                        break
                    chunks.extend(chunk)
                packet = bytes(chunks)
        except OSError as exc:
            raise DnsResolutionError(f"向 {server} 的 DNS TCP 查询失败：{exc}") from exc
    return _parse_dns_response(packet, query_id)


class DirectResolver:
    """绕过系统代理 DNS 的解析器，带缓存与伪 IP 过滤。"""

    def __init__(self, servers: list[str] | None = None, timeout: float = 2.5):
        self.servers = list(DEFAULT_DNS_SERVERS if servers is None else servers)
        self.timeout = timeout
        self.cache: dict[str, tuple[list[str], float]] = {}
        self.last_source: str = ""

    def clear_cache(self) -> None:
        self.cache.clear()

    def _system_resolve(self, host: str) -> list[str]:
        infos = socket.getaddrinfo(host, None, socket.AF_INET, socket.SOCK_STREAM)
        return list(dict.fromkeys(info[4][0] for info in infos))

    def resolve(self, host: str) -> str:
        host = host.strip().strip("[]").lower().rstrip(".")
        if not host:
            raise DnsResolutionError("DNS 查询主机名为空")
        try:
            ipaddress.ip_address(host)
            return host
        except ValueError:
            pass
        cached = self.cache.get(host)
        now = time.monotonic()
        if cached and cached[1] > now:
            self.last_source = "cache"
            return cached[0][0]
        errors: list[str] = []
        for server in self.servers:
            try:
                ips, ttl = direct_dns_query(host, server, self.timeout)
                valid = [ip for ip in ips if not is_fake_ip(ip)]
                if not valid:
                    errors.append(f"{server}: 返回伪 IP/无 A 记录 {ips or '[]'}")
                    continue
                self.cache[host] = (valid, now + max(30, min(int(ttl), 1800)))
                self.last_source = f"dns:{server}"
                return valid[0]
            except DnsResolutionError as exc:
                errors.append(f"{server}: {exc}")
        try:
            system_ips = self._system_resolve(host)
            valid = [ip for ip in system_ips if not is_fake_ip(ip)]
            if valid:
                self.cache[host] = (valid, now + 30)
                self.last_source = "system"
                return valid[0]
            if system_ips:
                errors.append(f"system: 返回伪 IP {system_ips}")
        except OSError as exc:
            errors.append(f"system: {exc}")
        detail = "；".join(errors[-4:]) if errors else "没有可用的 DNS 服务器"
        raise DnsResolutionError(
            f"无法直接解析 {host}。已尝试 {detail}。"
            "如果正在使用 Clash/代理 DNS，可用 --dns-server 202.4.130.101 或检查 --no-direct-dns。"
        )


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    """HTTPS 连接到预解析 IP，同时保留原 Host / SNI。"""

    def __init__(self, host: str, *, pinned_ip: str, **kwargs: Any) -> None:
        self._pinned_ip = pinned_ip
        super().__init__(host, **kwargs)

    def connect(self) -> None:
        sock = socket.create_connection((self._pinned_ip, self.port), self.timeout, self.source_address)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


class DirectHTTPSHandler(urllib.request.HTTPSHandler):
    def __init__(self, resolver: DirectResolver, debuglevel: int = 0, context: ssl.SSLContext | None = None):
        self.resolver = resolver
        super().__init__(debuglevel=debuglevel, context=context)

    def https_open(self, req: urllib.request.Request) -> Any:
        host = urllib.parse.urlsplit(req.full_url).hostname or ""
        ip = self.resolver.resolve(host)
        pinned_ip = ip
        return self.do_open(
            lambda host_port, **kwargs: _PinnedHTTPSConnection(host_port, pinned_ip=pinned_ip, **kwargs),
            req,
            context=self._context,
        )


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> Any:
        return None


class WebVpnRedirectHandler(urllib.request.HTTPRedirectHandler):
    """在 WebVPN 代理路径下修复目标站点的绝对路径/跨主机重定向。"""

    def __init__(self, manager: "WebVpnManager") -> None:
        super().__init__()
        self.manager = manager

    def rewrite_location(self, current_url: str, raw: str) -> str:
        raw = (raw or "").strip()
        if not raw:
            return raw
        if raw.startswith("//"):
            raw = "https:" + raw
        parsed = urllib.parse.urlsplit(raw)
        if parsed.scheme in ("http", "https"):
            host = (parsed.hostname or "").lower()
            if host == WEBVPN_HOST:
                if is_portal_login_url(raw):
                    raise WebVpnExpired("WebVPN 会话已失效或需要重新认证")
                return raw
            if host == SSO_HOST:
                raise WebVpnExpired("WebVPN 会话已失效，需要重新认证")
            if host.endswith(".smartclass.cn") or host == "smartclass.cn":
                return webvpn_url_for_target(raw)
            raise NetworkError(f"站点跳转到了不受信任的地址：{host}")
        current = urllib.parse.urlsplit(current_url)
        if (current.hostname or "").lower() != WEBVPN_HOST:
            return raw
        if raw.startswith("?"):
            return urllib.parse.urljoin(current_url, raw)
        if raw.startswith("/"):
            if raw.startswith("/https/") or raw.startswith("/https-"):
                full = f"https://{WEBVPN_HOST}{raw}"
                if is_portal_login_url(full):
                    raise WebVpnExpired("WebVPN 会话已失效，需要重新认证")
                return full
            match = re.match(r"^(/https(?:-\d+)?/[0-9a-f]+)", current.path)
            if match:
                full = f"https://{WEBVPN_HOST}{match.group(1)}{raw}"
            else:
                full = f"https://{WEBVPN_HOST}{raw}"
            if is_portal_login_url(full):
                raise WebVpnExpired("WebVPN 会话已失效，需要重新认证")
            return full
        return urllib.parse.urljoin(current_url, raw)

    def _redirect(self, req: urllib.request.Request, fp: Any, code: int, msg: str, headers: Any) -> Any:
        raw = headers.get("location") or headers.get("uri")
        if raw:
            rewritten = self.rewrite_location(req.full_url, raw)
            if rewritten != raw:
                if headers.get("location"):
                    headers.replace_header("location", rewritten)
                else:
                    headers["location"] = rewritten
        return super().http_error_302(req, fp, code, msg, headers)

    http_error_302 = _redirect
    http_error_301 = _redirect
    http_error_303 = _redirect
    http_error_307 = _redirect
    http_error_308 = _redirect


def make_ssl_context() -> ssl.SSLContext:
    context = ssl.create_default_context()
    # 学校站点与点播节点的私有证书链与浏览器访问保持一致。
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    return context


def build_network_opener(
    resolver: DirectResolver,
    ssl_context: ssl.SSLContext,
    *,
    cookies: http.cookiejar.CookieJar | None = None,
    webvpn: "WebVpnManager | None" = None,
    follow_redirects: bool = True,
) -> urllib.request.OpenerDirector:
    handlers: list[Any] = [
        urllib.request.ProxyHandler({}),  # 显式绕过 Clash/env 代理，避免伪 IP / 代理环路
        DirectHTTPSHandler(resolver, context=ssl_context),
    ]
    if cookies is not None:
        handlers.append(urllib.request.HTTPCookieProcessor(cookies))
    if webvpn is not None:
        handlers.append(WebVpnRedirectHandler(webvpn))
    elif not follow_redirects:
        handlers.append(_NoRedirectHandler())
    return urllib.request.build_opener(*handlers)


# ---------------------------------------------------------------------------
# WebVPN session store + SSO authentication
# ---------------------------------------------------------------------------
class _SsoBrowser:
    """带跨主机 Cookie 的统一身份认证浏览器（不跟随重定向，便于收集 ticket）。"""

    def __init__(
        self,
        resolver: DirectResolver,
        timeout: float = 25.0,
        cookies: list[dict[str, Any]] | None = None,
        verbose: bool = False,
    ) -> None:
        self.resolver = resolver
        self.timeout = timeout
        self.verbose = verbose
        self.ssl = make_ssl_context()
        self.jar = http.cookiejar.CookieJar()
        if cookies:
            for item in cookies:
                try:
                    cookie = http.cookiejar.Cookie(
                        version=0,
                        name=str(item["name"]),
                        value=str(item["value"]),
                        port=None,
                        port_specified=False,
                        domain=str(item.get("domain") or SSO_HOST),
                        domain_specified=True,
                        domain_initial_dot=str(item.get("domain") or "").startswith("."),
                        path=str(item.get("path") or "/"),
                        path_specified=True,
                        secure=bool(item.get("secure", True)),
                        expires=item.get("expires"),
                        discard=item.get("expires") is None,
                        comment=None,
                        comment_url=None,
                        rest={},
                        rfc2109=False,
                    )
                    self.jar.set_cookie(cookie)
                except (KeyError, TypeError, ValueError):
                    continue
        self.opener = build_network_opener(
            resolver, self.ssl, cookies=self.jar, follow_redirects=False
        )

    @staticmethod
    def _require_host(url: str) -> None:
        host = (urllib.parse.urlsplit(url).hostname or "").lower()
        if host not in (SSO_HOST, WEBVPN_HOST):
            raise WebVpnAuthError(f"统一身份认证跳转到了不受信任的地址：{host}")

    def raw(
        self,
        url: str,
        *,
        method: str = "GET",
        form: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, Any, bytes, list[tuple[str, str]]]:
        self._require_host(url)
        hdrs = {"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"}
        if headers:
            hdrs.update(headers)
        data: bytes | None = None
        if form is not None:
            data = urllib.parse.urlencode(form).encode("utf-8")
            hdrs.setdefault("Content-Type", "application/x-www-form-urlencoded")
        elif json_body is not None:
            data = json.dumps(json_body, ensure_ascii=False).encode("utf-8")
            hdrs.setdefault("Content-Type", "application/json")
        req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
        if self.verbose:
            print(f"[webvpn-http] {method} {url.split('?')[0]}", file=sys.stderr, flush=True)
        try:
            with self.opener.open(req, timeout=self.timeout) as resp:
                status = resp.status
                resp_headers = resp.headers
                body = resp.read()
        except urllib.error.HTTPError as exc:
            status = exc.code
            resp_headers = exc.headers
            body = exc.read()
            try:
                self.jar.extract_cookies(exc, req)
            except Exception:
                pass
        except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException) as exc:
            raise NetworkError(f"连接统一身份认证失败：{exc}") from exc
        tickets: list[tuple[str, str]] = []
        for raw_cookie in resp_headers.get_all("Set-Cookie") or []:
            first = raw_cookie.split(";", 1)[0].strip()
            if "=" not in first:
                continue
            name, value = first.split("=", 1)
            if name.strip().startswith(WEBVPN_TICKET_PREFIX) and value.strip():
                tickets.append((name.strip(), value.strip()))
        return status, resp_headers, body, tickets

    def follow(
        self,
        start_url: str,
        *,
        method: str = "GET",
        form: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
        max_hops: int = 10,
    ) -> tuple[str, int, Any, bytes, list[tuple[str, str]]]:
        url = start_url
        current_method = method
        current_form = form
        tickets: list[tuple[str, str]] = []
        for _ in range(max_hops):
            status, resp_headers, body, found = self.raw(
                url, method=current_method, form=current_form, headers=headers
            )
            tickets.extend(found)
            if 300 <= status < 400:
                location = resp_headers.get("Location") or resp_headers.get("location")
                if location:
                    url = urllib.parse.urljoin(url, location)
                    self._require_host(url)
                    current_method = "GET"
                    current_form = None
                    continue
            return url, status, resp_headers, body, tickets
        raise WebVpnAuthError("统一身份认证跳转次数过多")

    def post_json(self, url: str, payload: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        key = "".join(secrets.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789") for _ in range(32))
        encoded = base64.b64encode(key.encode("ascii")).decode("ascii")
        half = len(encoded) // 2
        value = encoded[:half] + encoded + encoded[half:]
        headers = {
            "Accept": "application/json, text/plain, */*",
            "Content-Type": "application/json",
            "Referer": f"https://{SSO_HOST}/login",
            "sid-language": "zh_CN",
            "Csrf-Key": key,
            "Csrf-Value": hashlib.md5(value.encode("ascii")).hexdigest(),
        }
        status, _headers, body, _tickets = self.raw(url, method="POST", json_body=payload, headers=headers)
        try:
            data = json.loads(body.decode("utf-8", "replace"))
        except ValueError:
            data = {}
        return status, data if isinstance(data, dict) else {}


def _cookie_dump(jar: http.cookiejar.CookieJar) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for cookie in jar:
        low_domain = cookie.domain.lower()
        if cookie.name.startswith(WEBVPN_TICKET_PREFIX):
            continue
        if "sidportal.buct.edu.cn" in low_domain or "buct.edu.cn" in low_domain and "w.buct.edu.cn" not in low_domain:
            result.append(
                {
                    "name": cookie.name,
                    "value": cookie.value,
                    "domain": cookie.domain,
                    "path": cookie.path,
                    "secure": bool(cookie.secure),
                    "expires": cookie.expires,
                }
            )
    return result


def _html_field(html_text: str, field_id: str) -> str | None:
    match = re.search(
        r'id=["\']' + re.escape(field_id) + r'["\'][^>]*>([^<]*)<',
        html_text,
        re.IGNORECASE,
    )
    return html.unescape(match.group(1)).strip() if match else None


class WebVpnManager:
    """管理 wengine ticket、SSO 登录、静默续签和 ticket 持久化。"""

    def __init__(
        self,
        store_path: Path | str,
        *,
        dns_servers: list[str] | None = None,
        timeout: float = 25.0,
        verbose: bool = False,
    ) -> None:
        self.store_path = Path(store_path)
        self.timeout = timeout
        self.verbose = verbose
        self.resolver = DirectResolver(dns_servers)
        self.ssl = make_ssl_context()
        self.ticket_name: str | None = None
        self.ticket_value: str | None = None
        self.sso_cookies: list[dict[str, Any]] = []
        self.last_validated_at: str | None = None
        self._load()

    def _load(self) -> None:
        try:
            if not self.store_path.exists():
                return
            data = json.loads(self.store_path.read_text("utf-8"))
            name = str(data.get("ticket_name") or "")
            value = str(data.get("ticket_value") or "")
            if name.startswith(WEBVPN_TICKET_PREFIX) and value:
                self.ticket_name = name
                self.ticket_value = value
            sso = data.get("sso_cookies") or []
            if isinstance(sso, list):
                self.sso_cookies = [item for item in sso if isinstance(item, dict) and item.get("name") and item.get("value")]
            self.last_validated_at = data.get("last_validated_at")
        except (OSError, ValueError):
            pass

    def _save(self) -> None:
        if not self.ticket_name or not self.ticket_value:
            return
        data = {
            "version": 1,
            "portal_host": WEBVPN_HOST,
            "ticket_name": self.ticket_name,
            "ticket_value": self.ticket_value,
            "sso_cookies": self.sso_cookies,
            "last_validated_at": self.last_validated_at or time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "saved_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        }
        self.store_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.store_path.with_name(self.store_path.name + ".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        os.replace(tmp, self.store_path)

    def clear(self) -> None:
        self.ticket_name = None
        self.ticket_value = None
        self.sso_cookies = []
        self.last_validated_at = None
        try:
            self.store_path.unlink(missing_ok=True)
        except OSError:
            pass

    @property
    def has_ticket(self) -> bool:
        return bool(self.ticket_name and self.ticket_value)

    def cookie_header(self) -> str:
        if not self.has_ticket:
            return ""
        return f"{self.ticket_name}={self.ticket_value}"

    def cookie_dict(self) -> dict[str, str]:
        return {self.ticket_name: self.ticket_value} if self.has_ticket and self.ticket_name and self.ticket_value else {}

    def adopt_ticket(self, name: str, value: str, *, keep_sso: bool = True) -> None:
        if not name.startswith(WEBVPN_TICKET_PREFIX) or not value.strip():
            raise WebVpnAuthError("无效的 WebVPN ticket")
        self.ticket_name = name.strip()
        self.ticket_value = value.strip()
        if not keep_sso:
            self.sso_cookies = []
        self.last_validated_at = time.strftime("%Y-%m-%dT%H:%M:%S%z")
        self._save()

    def wrap_url(self, url: str) -> str:
        parsed = urllib.parse.urlsplit(url)
        if (parsed.hostname or "").lower() == WEBVPN_HOST:
            return url
        return webvpn_url_for_target(url)

    def _probe_opener(self) -> urllib.request.OpenerDirector:
        return build_network_opener(
            self.resolver, self.ssl, follow_redirects=False
        )

    def validate_ticket(self, name: str, value: str) -> tuple[bool, str | None, str | None]:
        """返回 (是否有效, 门户轮换后的 ticket_name, 轮换后的 ticket_value)。

        不跟随 302：匿名/过期 ticket 会跳回 /login 或 sidportal 登录页；
        有效 ticket 应拿到目标页面或目标站点的 302。
        """
        url = webvpn_url_for_target("https://buct.smartclass.cn/UserSpace/CourseList.aspx")
        req = urllib.request.Request(
            url,
            headers={"User-Agent": USER_AGENT, "Cookie": f"{name}={value}", "Accept": "text/html,*/*"},
        )
        opener = self._probe_opener()
        status = 0
        headers: Any = None
        body = b""
        try:
            with opener.open(req, timeout=min(self.timeout, 15)) as resp:
                status = resp.status
                headers = resp.headers
                body = resp.read(200000)
        except urllib.error.HTTPError as exc:
            status = exc.code
            headers = exc.headers
            try:
                body = exc.read(200000)
            except Exception:
                body = b""
        except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException):
            return False, None, None
        rotated_name = rotated_value = None
        for raw_cookie in (headers.get_all("Set-Cookie") or []) if headers else []:
            first = raw_cookie.split(";", 1)[0].strip()
            if "=" not in first:
                continue
            cname, cvalue = first.split("=", 1)
            if cname.strip().startswith(WEBVPN_TICKET_PREFIX) and cvalue.strip():
                rotated_name, rotated_value = cname.strip(), cvalue.strip()
        if 300 <= status < 400 and headers:
            location = headers.get("Location") or headers.get("location") or ""
            resolved = urllib.parse.urljoin(url, location)
            if is_portal_login_url(resolved):
                return False, None, None
            if location:
                return True, rotated_name, rotated_value
            return False, None, None
        if 200 <= status < 300:
            text = body.decode("utf-8", "replace")
            lowered = text.lower()
            if "统一身份认证平台" in text or "cas_login" in lowered and "录播课堂" not in text:
                return False, None, None
            # 目标页面可能因站点会话过期而显示登录页，但 WebVPN 本身仍然有效。
            if "录播课堂" in text or "smartclass" in lowered or "PowerCreator" in text or "login.aspx" in lowered:
                return True, rotated_name, rotated_value
            return False, None, None
        return False, None, None

    def validate_saved(self) -> tuple[str, str]:
        """返回 (state, detail)，state ∈ valid / expired / missing / offline。"""
        if not self.has_ticket:
            if self.sso_cookies:
                try:
                    if self.renew_silently():
                        return "valid", "WebVPN ticket 已通过 SSO 会话静默续签"
                except (WebVpnError, NetworkError):
                    pass
            return "missing", "尚未保存 WebVPN ticket"
        assert self.ticket_name and self.ticket_value
        ok, rname, rvalue = self.validate_ticket(self.ticket_name, self.ticket_value)
        if ok:
            if rname and rvalue and (rname != self.ticket_name or rvalue != self.ticket_value):
                self.adopt_ticket(rname, rvalue)
            else:
                self.last_validated_at = time.strftime("%Y-%m-%dT%H:%M:%S%z")
                self._save()
            return "valid", "WebVPN ticket 有效"
        # 尝试静默续签
        try:
            if self.renew_silently():
                return "valid", "WebVPN ticket 已通过 SSO 会话静默续签"
        except (WebVpnAuthError, WebVpnError, NetworkError) as exc:
            return "expired", f"WebVPN ticket 已失效：{exc}"
        except Exception:
            return "offline", "无法验证 WebVPN ticket（网络不可用）"
        return "expired", "WebVPN ticket 已失效，请重新执行 webvpn login"

    def import_ticket(self, cookie_text: str) -> None:
        raw = cookie_text.strip()
        if raw.lower().startswith("cookie:"):
            raw = raw[7:].strip()
        found: tuple[str, str] | None = None
        for part in raw.split(";"):
            if "=" not in part:
                continue
            name, value = part.split("=", 1)
            name, value = name.strip(), value.strip()
            if name.startswith(WEBVPN_TICKET_PREFIX) and value:
                found = (name, value)
                break
        if not found:
            raise WebVpnAuthError("Cookie 中没有找到 wengine_vpn_ticket* 条目")
        ok, rname, rvalue = self.validate_ticket(*found)
        if not ok:
            raise WebVpnAuthError("导入的 WebVPN ticket 无效或已过期，请先在浏览器/统一认证中登录")
        self.adopt_ticket(rname or found[0], rvalue or found[1], keep_sso=False)

    def login(
        self,
        username: str,
        password: str,
        *,
        sms_callback: Callable[[str, str], str] | None = None,
    ) -> tuple[str, str]:
        user_id = username.strip()
        if not user_id or not password:
            raise WebVpnAuthError("需要提供学号和密码")
        browser = _SsoBrowser(self.resolver, self.timeout, verbose=self.verbose)
        login_url = f"https://{SSO_HOST}/login?" + urllib.parse.urlencode({"service": WEBVPN_SERVICE})
        final_url, status, headers, body_bytes, tickets = browser.follow(
            login_url, headers={"Referer": f"https://{SSO_HOST}/login"}
        )
        session = self._session_from_candidates(browser, tickets, [])
        if session:
            return session
        body = body_bytes.decode("utf-8", "replace")
        if status != 200:
            raise WebVpnAuthError(f"统一身份认证页面加载失败（HTTP {status}）")
        croypto = _html_field(body, "login-croypto")
        flow_key = _html_field(body, "login-page-flowkey")
        if not croypto or not flow_key:
            raise WebVpnAuthError("统一身份认证页面结构已变化，请稍后重试或使用 --cookie 导入 ticket")
        encrypted = encrypt_sso_password(croypto, password)
        form = {
            "type": "UsernamePassword",
            "_eventId": "submit",
            "geolocation": "",
            "execution": flow_key,
            "croypto": croypto,
            "username": user_id,
            "password": encrypted,
        }
        final_url, status, headers, body_bytes, tickets = browser.follow(
            login_url,
            method="POST",
            form=form,
            headers={
                "Referer": login_url,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            },
        )
        session = self._session_from_candidates(browser, tickets, [])
        if session:
            return session
        if tickets:
            raise WebVpnAuthError("统一身份认证完成，但网页版 VPN 没有生效，请重试或使用浏览器登录后导入 ticket")
        body = body_bytes.decode("utf-8", "replace")
        login_type = _html_field(body, "current-login-type") or ""
        second = _html_field(body, "sso-second") or ""
        if login_type.lower() == "smslogin" or second.lower() == "true":
            phone = _html_field(body, "phone-number") or ""
            sms_user_id = _html_field(body, "second-auth-user-id") or user_id
            execution = _html_field(body, "login-page-flowkey") or ""
            if not phone or not execution:
                raise WebVpnAuthError("短信二次认证页面结构已变化，请稍后再试")
            masked = phone if len(phone) <= 7 else f"{phone[:3]}****{phone[-4:]}"
            send_status, send_data = browser.post_json(
                f"https://{SSO_HOST}/api/protected/sms/publicNoToken/sendSmsCode",
                {"phone": phone, "businessNo": "0008"},
            )
            send_code = send_data.get("code")
            if send_status != 200 or (send_code is not None and str(send_code) != "200"):
                message = str(send_data.get("message") or "")
                if str(send_code) != "412":  # 412: 验证码仍在有效期，可直接输入
                    raise WebVpnAuthError(message or f"短信验证码发送失败（HTTP {send_status}）")
                if not message:
                    message = "验证码仍在有效期内，请直接输入已收到的验证码"
                if self.verbose:
                    print(f"[webvpn] {message}", file=sys.stderr, flush=True)
            prompt = masked
            if sms_callback is None:
                sms_code = getpass.getpass(f"请输入发送到 {prompt} 的短信验证码（不回显）：").strip()
            else:
                sms_code = sms_callback(prompt, sms_user_id).strip()
            if not sms_code:
                raise WebVpnAuthError("未输入短信验证码")
            check_status, check_data = browser.post_json(
                f"https://{SSO_HOST}/api/protected/sms/checkToken",
                {"phone": phone, "token": sms_code, "delete": False, "trustDevice": False},
            )
            check_code = check_data.get("code")
            if check_status != 200 or (check_code is not None and str(check_code) != "200"):
                raise WebVpnAuthError("短信验证码不正确或已过期")
            sms_form = {
                "username": sms_user_id,
                "password": sms_code,
                "type": "smsLogin",
                "_eventId": "submit",
                "geolocation": "",
                "execution": execution,
            }
            final_url, status, headers, body_bytes, tickets = browser.follow(
                login_url,
                method="POST",
                form=sms_form,
                headers={"Referer": login_url},
            )
            session = self._session_from_candidates(browser, tickets, [])
            if session:
                return session
            raise WebVpnAuthError("短信验证完成，但网页版 VPN 没有生效，请重试或使用浏览器登录后导入 ticket")
        code = _html_field(body, "login-error-code") or _html_field(body, "login-error-msg")
        if code:
            if "1030028" in code or "密码" in code or "用户名" in code:
                raise WebVpnAuthError("学号或密码不正确")
            raise WebVpnAuthError(f"统一身份认证失败（{code}）")
        if status == 401:
            raise WebVpnAuthError("学号或密码不正确")
        raise WebVpnAuthError(f"统一身份认证没有返回 ticket（HTTP {status}）")

    def _session_from_candidates(
        self,
        browser: _SsoBrowser,
        tickets: list[tuple[str, str]],
        previous_tickets: list[tuple[str, str]],
    ) -> tuple[str, str] | None:
        seen: set[tuple[str, str]] = set()
        for name, value in reversed(tickets):
            if (name, value) in seen:
                continue
            seen.add((name, value))
            ok, rname, rvalue = self.validate_ticket(name, value)
            if ok:
                final_name = rname or name
                final_value = rvalue or value
                self.sso_cookies = _cookie_dump(browser.jar)
                self.adopt_ticket(final_name, final_value, keep_sso=True)
                return final_name, final_value
        return None

    def renew_silently(self) -> bool:
        if not self.sso_cookies:
            return False
        browser = _SsoBrowser(self.resolver, self.timeout, cookies=self.sso_cookies, verbose=self.verbose)
        login_url = f"https://{SSO_HOST}/login?" + urllib.parse.urlencode({"service": WEBVPN_SERVICE})
        _url, _status, _headers, _body, tickets = browser.follow(login_url)
        session = self._session_from_candidates(browser, tickets, [])
        if session:
            return True
        return False

    def rotate_from_cookie(self, name: str, value: str) -> None:
        if name.startswith(WEBVPN_TICKET_PREFIX) and value:
            if name != self.ticket_name or value != self.ticket_value:
                self.ticket_name = name
                self.ticket_value = value
                self._save()
        elif name.startswith(WEBVPN_TICKET_PREFIX) and not value and self.ticket_name == name:
            self.clear()


__all__ = [
    "SmartClassError",
    "NetworkError",
    "DnsResolutionError",
    "WebVpnError",
    "WebVpnAuthRequired",
    "WebVpnExpired",
    "WebVpnAuthError",
    "DEFAULT_CAMPUS_DNS",
    "DEFAULT_DNS_SERVERS",
    "WEBVPN_HOST",
    "SSO_HOST",
    "WEBVPN_TICKET_PREFIX",
    "aes128_ecb_encrypt_pkcs7",
    "encrypt_sso_password",
    "webvpn_token_for_host",
    "webvpn_url_for_target",
    "is_portal_login_url",
    "parse_dns_servers",
    "is_fake_ip",
    "direct_dns_query",
    "DirectResolver",
    "DirectHTTPSHandler",
    "WebVpnRedirectHandler",
    "make_ssl_context",
    "build_network_opener",
    "WebVpnManager",
]
