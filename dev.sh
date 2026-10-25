#!/usr/bin/env bash
# ==============================================================================
# Wetter Kesselstadt - Dev Server & Browser Launcher
# Startet den lokalen Bunny-Simulator und oeffnet die Seite im Standardbrowser.
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

PORT="${PORT:-8080}"
URL="http://localhost:${PORT}"

# Pruefen, ob Node.js installiert ist
if ! command -v node >/dev/null 2>&1; then
  echo "Fehler: Node.js (Version 18+) ist erforderlich, aber nicht im PATH gefunden." >&2
  exit 1
fi

# Pruefen, ob Port bereits belegt ist
if command -v lsof >/dev/null 2>&1 && lsof -i :"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Hinweis: Port $PORT ist bereits belegt."
  echo "Du kannst einen anderen Port nutzen mit: PORT=8081 ./dev.sh"
  exit 1
fi

# Asynchroner Browser-Start, sobald der Server antwortet
launch_browser() {
  local max_attempts=30
  local attempt=0

  while ! curl -s -f -o /dev/null "$URL" 2>/dev/null; do
    sleep 0.15
    attempt=$((attempt + 1))
    if [ "$attempt" -ge "$max_attempts" ]; then
      echo "Server-Start dauerte laenger als erwartet. Bitte manuell oeffnen: $URL"
      return 1
    fi
  done

  echo "Oeffne $URL im Standardbrowser..."
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 || true
  elif command -v sensible-browser >/dev/null 2>&1; then
    sensible-browser "$URL" >/dev/null 2>&1 || true
  elif command -v open >/dev/null 2>&1; then
    open "$URL" >/dev/null 2>&1 || true
  fi
}

launch_browser &

# Server im Vordergrund ausfuehren
exec node dev-server.mjs
