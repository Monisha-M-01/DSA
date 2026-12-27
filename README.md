# EvacMaps — Predictive Disaster Evacuation Engine

A pure **C11** spatio-temporal disaster evacuation engine built on real **OpenStreetMap Bengaluru** road geometry (Silk Board – HSR Layout – Koramangala – Bellandur: **1,498 vertices, 2,117 road edges**), exposed through a lightweight Python stdlib HTTP bridge and visualized with a **React + Leaflet + PWA** emergency-operations dashboard.

---

## Architecture

```text
┌──────────────────────────────────────────────────────────┐
│  React 19 + Vite + Leaflet + Tailwind CSS + PWA          │
│  (OpenStreetMap tiles, progressive zoom LOD, convoy      │
│   arc-length animation, Day/Night themes, offline queue) │
└───────────────────────────┬──────────────────────────────┘
                            │ HTTP JSON (/health, /map,
                            │ /bridges, /plan, /report, /reset)
┌───────────────────────────▼──────────────────────────────┐
│  evac/bridge.py (Python stdlib ThreadingHTTPServer)      │
│  - Serves frontend/dist/ on http://0.0.0.0:8000          │
│  - Thread-safe citizen flood reports & blocked edges     │
│  - Invokes C engine binary via subprocess + stdin/stdout │
└───────────────────────────┬──────────────────────────────┘
                            │ CLI + JSON stdout
┌───────────────────────────▼──────────────────────────────┐
│  evac/evac_engine (Pure C11, zero external libraries)    │
│  graph.c · hash_table.c · heap.c · hazard.c · astar.c    │
│  tarjan.c · main.c                                       │
└──────────────────────────────────────────────────────────┘
```

---

## Core Data Structures & Algorithms (C11)

| Component | File | Description |
|---|---|---|
| **Weighted Adjacency List Graph** | `evac/graph.c/h` | Undirected road network with elevation, road length, speed, capacity, dynamic congestion `load`, and `blocked` flag. |
| **Chaining Hash Table** | `evac/hash_table.c/h` | O(1) average zone-name → vertex-ID lookup when parsing scenario commands. |
| **Indexed Min-Heap & Max-PQ** | `evac/heap.c/h` | O(log V) `decrease-key` min-heap for Dijkstra/A* and max-priority queue for risk-ordered evacuation dispatch. |
| **Multi-Source Dijkstra (Flood)** | `evac/hazard.c/h` | Directional elevation-aware flood spread (`downhill` faster, `uphill` slower) across the entire road network. |
| **Predictive A\* vs. Dijkstra** | `evac/astar.c/h` | Time-dependent routing skipping flooded edges (`arrival >= flood_time[v]`), admissible Euclidean heuristic, congestion penalty, plus plain Dijkstra baseline for node-expansion comparison. |
| **Tarjan's Bridge-Finding DFS** | `evac/tarjan.c/h` | Finds single-point-of-failure bridge roads (handling parallel edges) and computes `cut_off_count` (nodes losing access to all shelters). Updates live when citizen reports block roads. |

---

## Quick Start

### One-Command Demo Launch
- **Windows:**
  ```bat
  cd evac
  run_demo.bat
  ```
- **Linux / macOS / WSL:**
  ```bash
  cd evac
  chmod +x run_demo.sh
  ./run_demo.sh
  ```

Open **http://localhost:8000** in your browser. See [evac/README.md](evac/README.md) for manual build/dev instructions and [evac/DEMO_GUIDE.md](evac/DEMO_GUIDE.md) for the 5-scenario examination walkthrough.

### Terminal Benchmark (1,000-node synthetic map)
```bash
cd evac
python3 gen_city.py
./evac_engine --benchmark city_1000.txt
```
