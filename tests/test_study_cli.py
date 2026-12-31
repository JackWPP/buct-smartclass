import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]


def _electron_binary() -> Path:
    if sys.platform == "darwin":
        return ROOT / "desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
    if sys.platform == "win32":
        return ROOT / "desktop/node_modules/electron/dist/electron.exe"
    return ROOT / "desktop/node_modules/electron/dist/electron"


ELECTRON_BINARY = _electron_binary()


class StudyCliWrapperTest(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Node.js is required for the study CLI")
    def test_study_wrapper_returns_pure_json_with_explicit_data_dir(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = dict(os.environ)
            env.pop("BUCT_APP_DATA_DIR", None)
            completed = subprocess.run(
                [sys.executable, str(ROOT / "smartclass.py"), "study", "list", "--data-dir", tmp],
                cwd=ROOT,
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=30,
                check=False,
            )
            self.assertEqual(completed.returncode, 0, completed.stderr)
            self.assertEqual(completed.stderr, "")
            self.assertEqual(json.loads(completed.stdout), {"schemaVersion": 1, "count": 0, "items": []})
            self.assertFalse((Path(tmp) / "content.db").exists())

    @unittest.skipUnless(ELECTRON_BINARY.is_file(), "desktop Electron runtime is not installed")
    def test_study_wrapper_forwards_electron_stdout(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = dict(os.environ)
            env["BUCT_SMARTCLASS_NODE"] = str(ELECTRON_BINARY)
            completed = subprocess.run(
                [sys.executable, str(ROOT / "smartclass.py"), "study", "list", "--data-dir", tmp],
                cwd=ROOT,
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=30,
                check=False,
            )
            self.assertEqual(completed.returncode, 0, completed.stderr)
            self.assertEqual(json.loads(completed.stdout), {"schemaVersion": 1, "count": 0, "items": []})

    @unittest.skipUnless(shutil.which("node"), "Node.js is required for the study CLI")
    def test_study_help_and_no_args_do_not_append_data_dir(self):
        env = dict(os.environ)
        env.pop("BUCT_APP_DATA_DIR", None)
        help_res = subprocess.run(
            [sys.executable, str(ROOT / "smartclass.py"), "study", "help"],
            cwd=ROOT,
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=30,
            check=False,
        )
        self.assertEqual(help_res.returncode, 0, help_res.stderr)
        self.assertIn("用法", help_res.stdout)

        empty_res = subprocess.run(
            [sys.executable, str(ROOT / "smartclass.py"), "study"],
            cwd=ROOT,
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=30,
            check=False,
        )
        self.assertEqual(empty_res.returncode, 2)
        self.assertEqual(json.loads(empty_res.stderr)["error"]["code"], "INVALID_ARGUMENTS")
        self.assertNotIn("--data-dir", empty_res.stderr)


if __name__ == "__main__":
    unittest.main()
