#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "[EvacMaps] Checking C engine binary..."
if [[ ! -f "./evac_engine" && ! -f "./evac_engine.exe" ]]; then
  echo "[EvacMaps] Building evac_engine with make..."
  make
fi

echo "[EvacMaps] Checking React-Leaflet frontend build..."
if [[ ! -f "frontend/dist/index.html" ]]; then
  echo "[EvacMaps] Installing frontend dependencies and building dist/..."
  (cd frontend && npm install && npm run build)
fi

PYTHON_BIN="python3"
if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  PYTHON_BIN="python"
fi

echo "[EvacMaps] Starting HTTP bridge at http://localhost:8000 ..."
exec "$PYTHON_BIN" bridge.py
