#!/usr/bin/env bash
# Start the Django API and the Next.js dev server. Ctrl-C stops both.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PYTHON="$ROOT/backend/.venv/bin/python"

if [[ ! -x "$PYTHON" ]]; then
  echo "Backend virtualenv is missing. From the project root, run:" >&2
  echo "  python3.12 -m venv backend/.venv && backend/.venv/bin/pip install -r backend/requirements.lock" >&2
  exit 1
fi

if [[ ! -d "$ROOT/frontend/node_modules" ]]; then
  echo "Frontend dependencies are missing. From frontend/, run: npm ci" >&2
  exit 1
fi

cleanup() {
  trap - INT TERM EXIT
  kill 0 2>/dev/null || true
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

redis_ready() {
  python3 - "$1" <<'PY'
import socket, sys
port = int(sys.argv[1])
try:
    sock = socket.create_connection(("127.0.0.1", port), 0.4)
except OSError:
    sys.exit(1)
sock.sendall(b"*1\r\n$4\r\nPING\r\n")
sys.exit(0 if sock.recv(16).startswith(b"+PONG") else 1)
PY
}

if ! redis_ready 6391; then
  if ! command -v redis-server >/dev/null 2>&1; then
    echo "Redis is not running, and redis-server is not installed." >&2
    exit 1
  fi
  redis-server --bind 127.0.0.1 --port 6391 --save '' --appendonly no >/dev/null &
  for _ in {1..25}; do
    redis_ready 6391 && break
    sleep 0.2
  done
  if ! redis_ready 6391; then
    echo "Redis did not start on 127.0.0.1:6391." >&2
    exit 1
  fi
fi

echo "API       http://127.0.0.1:8000"
echo "Dashboard http://127.0.0.1:3000"
echo "Ctrl-C stops both."

(
  cd "$ROOT/backend"
  exec "$PYTHON" manage.py runserver 127.0.0.1:8000 --insecure
) &

for _ in {1..50}; do
  python3 - <<'PY' && break
import socket
socket.create_connection(("127.0.0.1", 8000), 0.2).close()
PY
  sleep 0.2
done

(
  cd "$ROOT/frontend"
  exec npm run dev -- --hostname 127.0.0.1 --port 3000
) &

wait
