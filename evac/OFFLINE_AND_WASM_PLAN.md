# EvacMaps — Local Network Mode & WebAssembly Feasibility Plan

## 1. Current Offline Reality (Honest Status)
- **What works offline today:**
  - The PWA app shell (`index.html`, JS/CSS, icons, manifest) is precached via `vite-plugin-pwa` (`11` entries, ~735 KiB).
  - Static map data (`nodes`, `edges`, `geometry`) is cached in `localStorage` (`evac_cache_map_v1`).
  - Citizen road reports submitted while the backend is unreachable are persisted in **IndexedDB** (`PENDING`) and auto-synced with `client_report_id` deduplication once `GET /health` responds `200 OK`.
  - Previously viewed OSM tiles are cached runtime (`CacheFirst`, max 2,000 tiles) — **no bulk downloading** from public `tile.openstreetmap.org` servers is performed.
- **What does NOT work with zero backend:**
  - Live route computation (`evac_engine.exe` runs on the host computer until WebAssembly is compiled and tested).

---

## 2. Local Network Emergency Mode (Available Today)
```text
Phone browser ──(Wi-Fi / Laptop Hotspot, no internet needed)──► Laptop (bridge.py :8000) ──► evac_engine.exe
```

### Safe Setup
1. Bind `bridge.py` to `0.0.0.0:8000` (already configured in `evac/bridge.py`).
2. Connect the laptop and phone to the same local Wi-Fi or mobile hotspot (internet can be off).
3. Find the laptop's IPv4 address via `ipconfig` (Windows) or `hostname -I` (Linux).
4. Add a **Private-network-only** inbound firewall rule for TCP port `8000` (do **not** expose port `8000` on Public networks).
5. Open `http://<LAPTOP_IPV4>:8000` on the phone.
6. **HTTPS note:** Plain `http://<LAN_IP>:8000` works for routing and Simulated GPS, but browsers restrict Service Worker installation and `navigator.geolocation` to HTTPS (e.g., local cert via `mkcert`) or `localhost`.

---

## 3. True Offline Phone Routing — WebAssembly Feasibility Plan
**Status:** Feasible, **not yet compiled** (`emcc` / Emscripten SDK is not installed on this machine).

### Core C11 Files Reused Unchanged (No JS Rewrite)
- `graph.c/h`, `hash_table.c/h`, `heap.c/h`, `hazard.c/h`, `astar.c/h`, `tarjan.c/h`
- Compiled native binary size is only **88.4 KB**; `city_map.txt` is **159.9 KB**.

### Build Plan (When `emsdk` Is Installed)
1. Add a thin `evac/wasm_api.c` exposing:
   - `int evac_wasm_init(const char *map_text)` — parses `city_map.txt` from an in-memory buffer.
   - `const char *evac_wasm_bridges(const char *block_cmds)` — returns exact Tarjan JSON.
   - `const char *evac_wasm_scenario(const char *scenario_cmds)` — runs `run_pipeline()` and returns exact scenario JSON.
2. Compile with Emscripten:
   ```bash
   emcc -std=c11 -O2 wasm_api.c graph.c hash_table.c heap.c hazard.c astar.c tarjan.c \
     -sMODULARIZE=1 -sEXPORT_NAME=createEvacModule \
     -sEXPORTED_FUNCTIONS='["_evac_wasm_init","_evac_wasm_bridges","_evac_wasm_scenario","_malloc","_free"]' \
     -o frontend/public/evac_engine.js
   ```
3. Store `city_map.txt` in IndexedDB / Cache API and initialize the WASM module once on load.
4. Route in `api.js` with strict fallback order:
   `Local HTTP bridge` → `WASM engine (only once compiled & verified)` → `ROUTING UNAVAILABLE`.

### Test Plan
- Assert byte-for-byte / numeric parity of `flood_times`, `path`, `time_min`, `slack_min`, `astar_nodes`, `dijkstra_nodes`, and `bridges` between native `evac_engine` and WASM on `node_1091` Exam Demo.
- Disconnect both internet and `bridge.py` in browser DevTools Offline mode and verify live rerouting succeeds inside the phone browser.

---

## 4. Legally Permitted Offline Map Data Options
Do **not** bulk-download tiles from `tile.openstreetmap.org` (violates OSM tile usage policy). For true offline basemaps, use:
1. Self-hosted **PMTiles / MBTiles** generated from a Bengaluru OpenStreetMap PBF extract (with `© OpenStreetMap contributors` attribution).
2. Or the built-in **No-Tiles Grid** mode displaying the locally cached Bengaluru road geometry directly.
