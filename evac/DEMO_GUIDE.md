# EvacMaps — Final Examination Demonstration Guide

## Starting the Server (One Command)
```powershell
cd "c:\Users\Monisha M\Downloads\DSA PBL\evac"
python bridge.py
```
Open `http://localhost:8000` on the laptop (or `http://<LAPTOP_IPV4>:8000` from a phone on the same hotspot/Wi-Fi).

---

## Five-Scenario Examination Workflow

### Scenario 1: Evacuation
1. Stay in **Overview** or **Evacuation**.
2. Drag the **Simulated GPS** marker to a road junction (or click **Live GPS** if inside the Bengaluru study area).
3. Click **Evacuate Me**.
4. Show:
   - Auto-selected nearest reachable safe shelter (`to_shelter` from C engine).
   - Route distance, modelled travel time, flood ETA at origin, and minimum route safety margin.
   - Highlighted cyan route and synchronized cumulative-distance convoy animation.

### Scenario 2: Flood Prediction
1. Switch to **Command** mode and click **`▶ RUN EXAM DEMO`** (loads `7th_Cross_Road_&_13th_Main_Road` and `7th_Cross_Road_&_Outer_Ring_Road`, origin `node_1091`).
2. Observe the initial safe route (`Service_Road`), avoided shortest path (`unsafe_path` dashed grey), and `slack_min`.
3. Use the **Predictive Timeline** chips (`NOW` → `+10` → `+20` → `+30` → `+60`) and **`Next Hour (+60m)`**.
4. Show how the forecast shifts by exact 60-minute increments in `main.c` (`flood_time[i] -= time_offset`) and when `node_1091` transitions from a safe route (`t=0`) to **`AIRLIFT REQUIRED`** (`t=60`).

### Scenario 3: Road Failure & Critical Bridges
1. Open the **Road Reports** tab and click **Report Flooded Road**.
2. Tap any road on the active route **3 times** (1/3 → 2/3 → 3/3 → marked **CLOSED** and automatically rerouted via `BLOCK u v` in `evac_engine`).
3. Open **Network Analysis** and click **Scan Weak-Link Roads (Tarjan)**.
4. Show the top critical bridges (`cut_off_count >= 15`) highlighted in gold.

### Scenario 4: Connectivity Failure & Local Network Mode
- Disconnect internet while keeping `bridge.py` running on the laptop hotspot:
  - Header accurately shifts from **`ONLINE`** to **`LOCAL NETWORK`** (backend & C engine remain reachable via `GET /health`).
- Stop `bridge.py` and submit a citizen road report:
  - Header shows **`ROUTING UNAVAILABLE`**.
  - Report is saved persistently in IndexedDB as **`PENDING`** (`SYNC PENDING`).
- Restart `bridge.py`:
  - Next `/health` probe automatically flushes queued reports using `client_report_id` deduplication.

### Scenario 5: DSA Insights & Final Technical Summary
1. Open the **DSA Insights** tab.
2. Show the **Final Examination Technical Summary** card containing live C engine metrics:
   - Graph vertices (`1,498`) and edges (`2,117`), route distance, travel time, safety margin, A* vs Dijkstra nodes visited, critical bridges count, and connectivity state.
3. Reference the C11 implementations: `graph.c`, `hash_table.c`, `heap.c`, `hazard.c`, `astar.c`, `tarjan.c`.

---

## Local Network Mode (Phone ↔ Hotspot ↔ Laptop)
1. Connect laptop and phone to the same Wi-Fi / mobile hotspot.
2. On Windows, run `ipconfig` and note the laptop's **IPv4 Address**.
3. Allow TCP port `8000` inbound on the **Private** firewall profile in Windows Defender Firewall.
4. Open `http://<LAPTOP_IPV4>:8000` on the phone.
5. **HTTPS note:** Browsers treat plain `http://<LAN_IP>:8000` as an insecure origin — routing and Simulated GPS work, but PWA installation and `navigator.geolocation` require HTTPS (e.g., via `mkcert`) or `localhost`.
