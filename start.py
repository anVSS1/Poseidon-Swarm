"""Start the control room and open it in the browser.

The first start installs what is needed and takes a few minutes.
Needs Python 3.10 or newer, and Node.js 20.19 or newer for the first start.
"""
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import venv
import webbrowser
from pathlib import Path

HERE = Path(__file__).resolve().parent
BACKEND, FRONTEND, ENV = HERE / "backend", HERE / "frontend", HERE / ".venv"
PYTHON = ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
PORT = os.environ.get("PORT", "8000")
URL = f"http://localhost:{PORT}"


def answering():
    try:
        with urllib.request.urlopen(f"{URL}/api/system", timeout=2) as r:
            return r.status == 200
    except OSError:
        return False


def open_when_ready():
    for _ in range(60):
        if answering():
            return webbrowser.open(URL)
        time.sleep(1)


def main():
    if sys.version_info < (3, 10):
        sys.exit("Python 3.10 or newer is needed.")
    if answering():
        print("Already running.")
        return webbrowser.open(URL)
    ready = ENV / "installed"
    if not ready.exists():
        print("First start: installing the server...", flush=True)
        venv.create(ENV, with_pip=True)
        subprocess.run([PYTHON, "-m", "pip", "install", "-q", "-r", BACKEND / "requirements.txt"], check=True)
        check = subprocess.run([PYTHON, "-c", "import server, numpy.random"], cwd=BACKEND, capture_output=True, text=True)
        if check.returncode:
            print(check.stderr.strip().splitlines()[-1])
            if "Application Control" in check.stderr:
                print("Windows security blocked one of the installed files. Ask your IT administrator to allow it.")
            sys.exit("The server cannot start.")
        ready.touch()
    if not (FRONTEND / "dist").exists():
        npm = shutil.which("npm")
        if not npm:
            sys.exit("Node.js is needed once to build the screens. Get it from https://nodejs.org and start again.")
        print("First start: building the screens...", flush=True)
        subprocess.run([npm, "ci", "--no-audit", "--no-fund"], cwd=FRONTEND, check=True)
        subprocess.run([npm, "run", "build"], cwd=FRONTEND, check=True)
    print(f"\nControl room: {URL}\nClose this window or press Ctrl+C to stop.\n", flush=True)
    if "--no-browser" not in sys.argv:
        threading.Thread(target=open_when_ready, daemon=True).start()
    try:
        subprocess.run([PYTHON, "server.py"], cwd=BACKEND, env={**os.environ, "PORT": PORT})
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
