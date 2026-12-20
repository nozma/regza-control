"""Install the built CLI for the current macOS user, independent of the checkout."""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = Path.home() / "Library/Application Support"
TARGET = BASE / "REGZA Control"


def install():
    if sys.platform != "darwin":
        sys.exit("macOS is required.")
    node = shutil.which("node")
    if not node or not (ROOT / "dist/regza-keychain").is_file():
        sys.exit("Run npm ci and npm run build first.")
    if TARGET.exists() or TARGET.is_symlink():
        sys.exit("Installation exists. Move it aside before reinstalling.")
    os.umask(0o077)
    BASE.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=BASE) as tmp:
        stage = Path(tmp) / "app"
        (stage / "bin").mkdir(parents=True)
        for name in ["package.json", "package-lock.json"]:
            shutil.copyfile(ROOT / name, stage / name)
        subprocess.run(["npm", "ci", "--omit=dev", "--ignore-scripts", "--prefer-offline",
                        "--no-audit", "--no-fund", "--logs-max=0"], cwd=stage, check=True)
        shutil.copytree(ROOT / "dist/src", stage / "dist/src")
        shutil.copytree(ROOT / "dist/REGZA Control.app", stage / "REGZA Control.app")
        shutil.copy2(ROOT / "dist/regza-keychain", stage / "dist/regza-keychain")
        (stage / "bin/node").symlink_to(os.path.abspath(node))
        shutil.copy2(ROOT / "scripts/regza", stage / "bin/regza")
        (stage / "bin/regza").chmod(0o700)
        stage.rename(TARGET)


if __name__ == "__main__":
    install()
