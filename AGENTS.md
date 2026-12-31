# AGENTS.md

AI coding agent operational guide for **BUCT SmartClass (`buct-smartclass`, v0.7.0)**.
License: **MIT + NO CLAUDE (`MITNC-1.0`)** — see [LICENSE](LICENSE) and [docs/license.md](docs/license.md). This is a source-available license with a specific restriction, not an OSI-approved open-source license; never describe it as OSI open-source in formal legal text.

## 1. Repository Map

| Path | Responsibility |
| --- | --- |
| `desktop/main.js`, `desktop/preload.js` | Electron 45 main process, IPC gateway, single-instance lock, `safeStorage` boundary, `contextBridge` API |
| `desktop/src/` | Node core (`core.js`, `webvpn.js`), SQLite repo (`content-repository*.js`), chunked media & `/stream-audio/` virtual MP4 (`media-cache-service.js`, `mp4-audio-extractor.js`, `media-server.js`), multi-view & frame extraction (`multi-view-stream.js`, `visual-evidence-collector.js`), ASR (`transcription-service.js`, `sensevoice-*`, `tinyasr-*`), PI Agent & Vault (`pi-agent-runtime.js`, `weekly-synthesis-service.js`, `knowledge-vault.js`, `pipeline-service.js`, `study-export.js`, `study-cli.js`) |
| `desktop/course-library/` | Default **暖纸墨韵** React/JSX UI source (`src/*.jsx`, `build.mjs`) compiled into `desktop/renderer/course-library/app.js` |
| `desktop/renderer/` | Packaged renderer static assets (`course-library/` default UI + legacy renderer) |
| `cli/` | Agent-native Node CLI (`buct-sc`, Node >= 22.5) and stdio MCP Server (`cli/src/mcp-server.js`, 9 tools + 3 resources) |
| `smartclass.py`, `buct_net.py`, `sc.cmd`, `sc` | Zero-dependency Python 3.10+ CLI (vendored `vendor/qrcode/`), direct DNS, WebVPN, download/merge, `sc study` |
| `skills/buct-smartclass/` | Portable Agent Skill (`SKILL.md`, `references/`, PowerShell helpers) |
| `scripts/` | CI/release preflight, syntax checks, Windows/macOS packaging & verification, brand/UI/promo capture & render scripts |
| `tests/`, `desktop/tests/`, `cli/tests/` | Python unittest, Desktop `node:test` (single-concurrency), Node CLI & MCP `node:test` |
| `docs/` | User, CLI, Skill, architecture, AI summary, development, troubleshooting, release, and gallery documentation |

## 2. Non-Negotiable Rules

### Privacy, Credentials & Git Hygiene
- **NEVER** read, print, paste into responses/logs, or commit:
  - `.smartclass/session.json`, `.smartclass/webvpn.json`, `.smartclass/login_qr.*`
  - Desktop `session.bin`, `webvpn.bin`, `summary-key*.bin`, `userData/`
  - Cookies (`PowerCreatorCMSAuthenticationID`, `wengine_vpn_ticket*`), SSO passwords, SMS codes, LLM API keys, signed VOD URL query params, student names/IDs, or private course media/screenshots.
- **NEVER** commit `docs/assets/promo/promo.zip`, `artifacts/`, `downloads/`, `release/`, `desktop/build/`, or `.smartclass/`.
- Desktop credential stores (`CredentialStore`, `SecureJsonStore`) MUST fail closed when `safeStorage.isEncryptionAvailable()` is false; never fall back to `plain:`/Base64 plaintext.
- Renderer CSP MUST keep `connect-src 'none'` and `nodeIntegration: false`; all campus/AI/media requests run in the main process.

### UI Build Rule
- Whenever you edit any file under `desktop/course-library/src/`, you **MUST** rebuild the renderer bundle before testing or committing:
  ```bash
  node desktop/course-library/build.mjs
  # or: npm --prefix desktop run build:ui
  ```
- Verify `desktop/renderer/course-library/app.js` passes `node --check`.

### Windows Workspace Low Mandatory Level Note
- On Windows, workspace directories such as `C:\Projects\...` may inherit a **Low Mandatory Level** integrity label in sandboxed/agent setups, which causes NSIS installers, Electron child processes, or FFmpeg temp operations under the workspace to fail with `EPERM` or silent exit.
- Stage temporary packaging/verification runs (NSIS installer verification, portable unpack tests, FFmpeg scratch) in a Medium-IL `%TEMP%` directory when testing packaging locally.
- Before launching Electron from an IDE/Electron-hosted terminal on Windows, unset `ELECTRON_RUN_AS_NODE` (`Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue`), never set it to `""`.

### Version Synchronization Rule
All versioned manifests must match the release tag `v<X.Y.Z>` (enforced by `scripts/release-preflight.mjs`):
1. `desktop/package.json` (`version`)
2. `desktop/package-lock.json` (root `version` and `packages[""].version` — update via `npm --prefix desktop install --package-lock-only --ignore-scripts`)
3. `pyproject.toml` (`[project].version`)
4. `uv.lock` (root `buct-smartclass` package version — update via `uv lock`)
5. `smartclass.py` (`CLI_VERSION`)
6. `CHANGELOG.md` (`## [<X.Y.Z>]` section)
7. `THIRD_PARTY_NOTICES.md` (when bundled dependencies/media tools change)

### Cross-Platform & Protocol Invariants
- Keep Node (`desktop/src/core.js`) and Python (`smartclass.py`) filename sanitization aligned: UTF-8 byte truncation (`120` bytes for segments/dirs, `240` bytes for full merged `title__tracks` before `.mp4`) on whole Unicode code points.
- Keep **Building 2 C/D `ResourceMode: 1+0` segment deduplication** aligned in both JS and Python.
- macOS arm64 FFmpeg/FFprobe 9.1 MUST come only through `scripts/fetch-mac-media-tools.sh` (fixed SHA-256 + GPL/version3/nonfree/arm64/`otool -L` gate + `SOURCE-OFFER.txt`); never bundle `ffmpeg-static` darwin binaries.
- Preserve CLI output markers (`[产物]`, `[校验]`) and exit codes (`0`, `1`, `2`, `130`), and keep `buct-sc --json` / `sc study` stdout strictly single-value JSON.
- Run desktop tests single-concurrency (`--test-concurrency=1`, already configured in `npm --prefix desktop test`) and never spawn parallel heavy ASR/FFmpeg/Electron packaging jobs.

## 3. Verified Local Validation Commands

Run the subset relevant to your change (or all before release):

```bash
# 1. JS syntax gate across desktop/ and scripts/
node scripts/ci-static-check.mjs

# 2. Rebuild & syntax-check default course-library UI (required after UI edits)
node desktop/course-library/build.mjs && node --check desktop/renderer/course-library/app.js

# 3. Desktop unit tests (single-concurrency node:test)
npm --prefix desktop test

# 4. Node CLI & stdio MCP Server tests (requires Node >= 22.5)
node --test cli/tests/*.test.js

# 5. Python CLI unit tests
uv run --frozen python -m unittest discover -s tests -v
# fallback without uv: python -m unittest discover -s tests -v

# 6. Release metadata, version sync & asset manifest preflight
node scripts/release-preflight.mjs --tag v0.7.0
```

## 4. Release & Media Asset Update SOP (Summary)

Full release procedure, signing options, and CI workflow details live in [docs/releasing.md](docs/releasing.md).

1. **Sync versions & changelog**: Update all 7 versioned files above and pass `node scripts/release-preflight.mjs --tag v<X.Y.Z>`.
2. **Regenerate media assets** (mandatory for UI/UX changes, flagship features, or any `v0.x.0` release):
   ```bash
   node scripts/render-brand.mjs
   node scripts/capture-promo.mjs
   node scripts/capture-cli-promo.mjs
   node scripts/render-promo.mjs
   ```
3. **Visual & privacy gate**: Manually inspect every generated PNG/JPG/WebP for blank frames, spinners, clipping, or overflow; confirm synthetic-only data and zero credentials/QR codes; sync `README.md`, `docs/gallery.md`, `docs/promo.md`; ensure `docs/assets/promo/promo.zip` is **not** staged.
4. **Run full validation**: Execute all 6 commands in Section 3 and confirm clean `git status` / `git diff --check`.
5. **Tag & publish via GitHub Actions**: Push `main`, create and push annotated tag `v<X.Y.Z>` (`.github/workflows/release.yml` builds Windows x64 NSIS/Portable/ZIP, macOS arm64 DMG/ZIP + `SOURCE-OFFER.txt`, Python wheel/sdist, unified `SHA256SUMS`, and Build Provenance Attestation).
6. **Verify & (if approved) promote**: Confirm CI receipts and `SHA256SUMS`. Without Windows signing secrets, CI publishes as Pre-release; only after explicit maintainer approval promote via `gh release edit v<X.Y.Z> --prerelease=false --latest --title "BUCT SmartClass v<X.Y.Z>"`.
