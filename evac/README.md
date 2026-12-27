# Predictive Disaster Evacuation Engine (`evac/`)

A pure **C11** spatio-temporal evacuation routing engine paired with a Python stdlib HTTP bridge (`bridge.py`) and a **React + Vite + Leaflet** emergency-operations UI.

## 1. Quick Launch (One Command)

- **Windows:** `run_demo.bat`
- **Linux / macOS / WSL:** `chmod +x run_demo.sh && ./run_demo.sh`

Each script compiles `evac_engine` if missing, builds `frontend/dist/` if missing, and starts `bridge.py` on **http://localhost:8000**.

## 2. Build the C Engine Manually

From inside `evac/`:

```bash
# Windows (MinGW)
mingw32-make

# Linux / macOS / WSL
make
```

This compiles `evac_engine` (`evac_engine.exe` on Windows) with `-std=c11 -O2 -Wall -Wextra -pedantic`.

### Terminal Benchmark (1,000-node map)

```bash
python3 gen_city.py
./evac_engine --benchmark city_1000.txt
```

## 3. Production Run

```bash
cd frontend
npm install
npm run build
cd ..
python bridge.py    # or: python3 bridge.py
```

Open **http://localhost:8000** in your browser. If `frontend/dist/` has not been built yet, `bridge.py` automatically serves `evac/index.html` as a zero-build fallback.

## 4. Development Mode (Hot Reload)

```bash
# Terminal 1 (from evac/)
python bridge.py    # or: python3 bridge.py

# Terminal 2 (from evac/frontend/)
npm run dev
```

Open the Vite dev URL printed in Terminal 2 (typically **http://localhost:5173**). All API routes (`/health`, `/map`, `/bridges`, `/plan`, `/report`, `/reset`) are proxied to port `8000`.

## 5. HTTP Bridge Endpoints (`bridge.py`)

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/health` | Bridge, C engine, and map availability status. |
| `GET` | `/map` | Parsed Bengaluru graph (`nodes`, `edges`, `geometry`), active citizen reports, and blocked edges. |
| `GET` | `/bridges` | Runs `evac_engine --bridges` with currently active `BLOCKED_EDGES` passed via `stdin`. |
| `POST` | `/plan` | Body `{floods: [names], evac: [names], time: number}` → runs `evac_engine --scenario` and returns flood ETAs, safe A* routes, avoided shortest paths, airlift zones, and timing (`µs`). |
| `POST` | `/report` | Body `{u, v, time, client_report_id?}` → records a citizen flood report (idempotent with `client_report_id`); marks the road blocked at `3/3` reports. |
| `POST` | `/reset` | Clears all in-memory reports, blocked edges, and seen report IDs under a thread lock (`{"ok": true, "cleared": true, ...}`). |
