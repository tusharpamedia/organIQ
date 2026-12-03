"""Run the installed OrganIQ stack on loopback; Ctrl-C stops the owned processes."""

import json
import os
import shutil
import signal
import socket
import subprocess
import time
from contextlib import ExitStack
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / ".local"
BACK = ROOT / "backend"
BIN = BACK / ".venv/bin"
FRONT = ROOT / "frontend"
LOCAL.mkdir(mode=0o700, exist_ok=True)


def main():
    if not (FRONT / ".next/BUILD_ID").exists():
        raise SystemExit("Build the frontend with npm ci and npm run build first.")
    routes = json.loads((FRONT / ".next/routes-manifest.json").read_text())["rewrites"]
    rewrites = (
        routes
        if isinstance(routes, list)
        else [rule for group in routes.values() for rule in group]
    )
    endpoint = urlsplit(
        next(
            rule["destination"] for rule in rewrites if rule["source"] == "/api/:path*"
        )
    )
    if endpoint.hostname not in ("localhost", "127.0.0.1") or not endpoint.port:
        raise SystemExit(
            "The local launcher requires a frontend build pointing to a loopback Django API."
        )
    api_port = endpoint.port
    for port in (3000, api_port):
        with socket.socket() as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind(("127.0.0.1", port))
            except OSError:
                raise SystemExit(
                    f"Local port {port} is in use. Check whether OrganIQ is already running."
                ) from None
    redis_running = False
    try:
        with socket.create_connection(("127.0.0.1", 6391), timeout=1) as sock:
            sock.sendall(b"*1\r\n$4\r\nPING\r\n")
            if sock.recv(32) != b"+PONG\r\n":
                raise SystemExit(
                    "The configured local Redis port does not respond to PING."
                )
            redis_running = True
    except ConnectionRefusedError:
        pass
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
                f"127.0.0.1:{api_port}",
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
                if name == "redis" and redis_running:
                    continue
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
