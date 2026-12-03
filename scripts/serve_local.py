"""Run the installed OrganIQ stack on loopback; Ctrl-C stops the owned processes."""

import os
import shutil
import signal
import socket
import subprocess
import sys
import time
from contextlib import ExitStack
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / ".local"
BACK = ROOT / "backend"
BIN = BACK / ".venv/bin"
FRONT = ROOT / "frontend"
LOCAL.mkdir(mode=0o700, exist_ok=True)


def main():
    for port in (3000, 8000, 6391):
        with socket.socket() as sock:
            sock.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
            try:
                sock.bind(("127.0.0.1", port))
            except OSError:
                raise SystemExit(
                    f"Cannot bind local port {port}. Check whether OrganIQ is already running."
                ) from None
    if not (FRONT / ".next/BUILD_ID").exists():
        raise SystemExit("Build the frontend with npm ci and npm run build first.")
    env = dict(os.environ, REDIS_URL="redis://127.0.0.1:6391/0")
    celery = str(BIN / "celery")
    services = [
        (
            "redis",
            LOCAL,
            [
                "redis-server",
                "--bind",
                "127.0.0.1",
                "--port",
                "6391",
                "--save",
                "",
                "--appendonly",
                "no",
            ],
        ),
        (
            "api",
            BACK,
            [
                str(BIN / "python"),
                "manage.py",
                "runserver",
                "127.0.0.1:8000",
                "--insecure",
                "--noreload",
            ],
        ),
        (
            "worker",
            BACK,
            [
                celery,
                "-A",
                "organiq",
                "worker",
                "--pool=solo",
                "--loglevel=WARNING",
                "--without-gossip",
                "--without-mingle",
            ],
        ),
        (
            "beat",
            BACK,
            [
                celery,
                "-A",
                "organiq",
                "beat",
                "--loglevel=WARNING",
                "--schedule",
                str(LOCAL / "celerybeat-schedule"),
            ],
        ),
        (
            "frontend",
            FRONT,
            [
                "node",
                str(FRONT / "node_modules/next/dist/bin/next"),
                "start",
                "--hostname",
                "127.0.0.1",
                "--port",
                "3000",
            ],
        ),
    ]
    processes = []
    stopping = False

    def stop(*_):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    os.umask(0o077)
    with ExitStack() as stack:
        try:
            for name, cwd, args in services:
                if not shutil.which(args[0]):
                    raise SystemExit(f"Missing executable for {name}: {args[0]}")
                log = stack.enter_context((LOCAL / (name + ".log")).open("ab"))
                child = subprocess.Popen(
                    args,
                    cwd=cwd,
                    env=env,
                    stdin=subprocess.DEVNULL,
                    stdout=log,
                    stderr=log,
                    start_new_session=True,
                )
                processes.append((name, child))
            print(
                "OrganIQ is starting at http://127.0.0.1:3000. Logs are in .local/.",
                flush=True,
            )
            while not stopping:
                for name, child in processes:
                    if child.poll() is not None:
                        raise SystemExit(f"{name} exited. See .local/{name}.log.")
                time.sleep(1)
        finally:
            for _, child in reversed(processes):
                if child.poll() is None:
                    child.terminate()
            for _, child in reversed(processes):
                try:
                    child.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    child.kill()


if __name__ == "__main__":
    main()
