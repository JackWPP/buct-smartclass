import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]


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

    @unittest.skipUnless((ROOT / "desktop/node_modules/electron/dist/electron.exe").is_file(), "desktop Electron runtime is not installed")
    def test_study_wrapper_forwards_electron_stdout(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = dict(os.environ)
            env["BUCT_SMARTCLASS_NODE"] = str(ROOT / "desktop/node_modules/electron/dist/electron.exe")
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


if __name__ == "__main__":
    unittest.main()
