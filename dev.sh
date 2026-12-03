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

echo "API       http://127.0.0.1:8000"
echo "Dashboard http://127.0.0.1:3000"
echo "Ctrl-C stops both."

(
  cd "$ROOT/backend"
  exec "$PYTHON" manage.py runserver 127.0.0.1:8000 --insecure
) &

(
  cd "$ROOT/frontend"
  exec npm run dev -- --hostname 127.0.0.1 --port 3000
) &

wait
