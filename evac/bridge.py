#!/usr/bin/env python3
"""Thin stdlib HTTP bridge between the UI (frontend/dist or index.html) and C evac_engine."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
import subprocess

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MAP_FILE = os.path.join(BASE_DIR, "city_map.txt")
GEOM_FILE = os.path.join(BASE_DIR, "city_geometry.json")
DIST_DIR = os.path.join(BASE_DIR, "frontend", "dist")
FALLBACK_INDEX = os.path.join(BASE_DIR, "index.html")
PORT = 8000

# In-memory citizen road-flood reports: {(min(u,v), max(u,v)): count}
EDGE_REPORTS = {}
# Observed-flooded edges (count >= 3): {(min(u,v), max(u,v)): flood_minute}
BLOCKED_EDGES = {}


def find_engine_binary():
    """Return path to evac_engine(.exe) in BASE_DIR, or None if missing."""
    candidates = ("evac_engine.exe", "evac_engine") if os.name == "nt" else ("evac_engine", "evac_engine.exe")
    for name in candidates:
        path = os.path.join(BASE_DIR, name)
        if os.path.isfile(path):
            return path
    return None


def parse_city_map(path):
    """Parse city_map.txt into {nodes: [...], edges: [...]} for the UI."""
    with open(path, "r", encoding="utf-8") as f:
        lines = [line.strip() for line in f if line.strip()]

    if not lines:
        raise ValueError("Map file is empty")

    n_str, m_str = lines[0].split()[:2]
    n, m = int(n_str), int(m_str)
    if len(lines) < 1 + n + m:
        raise ValueError(f"Expected {1 + n + m} lines in map file, got {len(lines)}")

    nodes = []
    for i in range(1, 1 + n):
        parts = lines[i].split()
        node = {
            "id": int(parts[0]),
            "name": parts[1],
            "x": float(parts[2]),
            "y": float(parts[3]),
            "elev": float(parts[4]),
            "risk": float(parts[5]),
            "is_shelter": int(parts[6]),
        }
        if len(parts) >= 9:
            node["lat"] = float(parts[7])
            node["lng"] = float(parts[8])
        nodes.append(node)

    edges = []
    for i in range(1 + n, 1 + n + m):
        parts = lines[i].split()
        edges.append({
            "u": int(parts[0]),
            "v": int(parts[1]),
            "length_m": float(parts[2]),
            "speed_kmph": float(parts[3]),
            "capacity": float(parts[4]),
        })

    geometry = []
    if os.path.isfile(GEOM_FILE):
        with open(GEOM_FILE, "r", encoding="utf-8") as gf:
            geometry = json.load(gf).get("roads", [])

    return {
        "nodes": nodes,
        "edges": edges,
        "geometry": geometry,
        "reports": {f"{u}-{v}": c for (u, v), c in EDGE_REPORTS.items()},
        "blocked_edges": {f"{u}-{v}": m for (u, v), m in BLOCKED_EDGES.items()},
    }


def run_engine(args, stdin_text=None):
    """Invoke the C evac_engine binary and return (status_code, parsed_json_dict)."""
    engine = find_engine_binary()
    if not engine:
        return 500, {"error": "Compiled evac_engine binary not found. Run make first."}

    try:
        proc = subprocess.run(
            [engine, *args],
            input=stdin_text,
            text=True,
            capture_output=True,
            cwd=BASE_DIR,
            timeout=10,
        )
    except subprocess.TimeoutExpired:
        return 504, {"error": "evac_engine timed out"}
    except OSError as exc:
        return 500, {"error": f"Failed to execute evac_engine: {exc}"}

    stdout = (proc.stdout or "").strip()
    stderr = (proc.stderr or "").strip()

    try:
        data = json.loads(stdout) if stdout else {}
    except json.JSONDecodeError:
        msg = stderr or stdout or f"evac_engine returned invalid JSON (exit {proc.returncode})"
        return 500, {"error": msg}

    if proc.returncode != 0 or "error" in data:
        if "error" not in data:
            data = {"error": stderr or f"evac_engine exited with code {proc.returncode}"}
        return 400, data

    return 200, data


class EvacBridgeHandler(BaseHTTPRequestHandler):
    def _send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, file_path):
        ctype, _ = mimetypes.guess_type(file_path)
        if not ctype:
            ctype = "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype = f"{ctype}; charset=utf-8"

        with open(file_path, "rb") as f:
            content = f.read()

        self.send_response(200)
        self._send_cors_headers()
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self):
        path = self.path.split("?", 1)[0]

        if path == "/map":
            try:
                data = parse_city_map(MAP_FILE)
                self._send_json(200, data)
            except OSError as exc:
                self._send_json(500, {"error": f"Cannot read map file: {exc}"})
            except (ValueError, IndexError) as exc:
                self._send_json(500, {"error": f"Malformed map file: {exc}"})
            return

        if path == "/bridges":
            status, data = run_engine(["--map", MAP_FILE, "--bridges"])
            self._send_json(status, data)
            return

        # Serve frontend/dist static assets, falling back to dist/index.html or evac/index.html
        if os.path.isdir(DIST_DIR):
            rel = path.lstrip("/") or "index.html"
            dist_real = os.path.realpath(DIST_DIR)
            candidate = os.path.realpath(os.path.join(dist_real, rel))
            if candidate.startswith(dist_real) and os.path.isfile(candidate):
                self._send_file(candidate)
                return
            dist_index = os.path.join(DIST_DIR, "index.html")
            if os.path.isfile(dist_index):
                self._send_file(dist_index)
                return

        if (path == "/" or path == "/index.html") and os.path.isfile(FALLBACK_INDEX):
            self._send_file(FALLBACK_INDEX)
            return

        self._send_json(404, {"error": f"Not found: {path}"})

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path not in ("/plan", "/report"):
            self._send_json(404, {"error": f"Unknown endpoint: {path}"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"error": "Invalid Content-Length header"})
            return

        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            req = json.loads(raw.decode("utf-8"))
            if not isinstance(req, dict):
                raise ValueError("JSON body must be an object")
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
            self._send_json(400, {"error": f"Invalid JSON request: {exc}"})
            return

        if path == "/report":
            try:
                u = int(req["u"])
                v = int(req["v"])
            except (KeyError, TypeError, ValueError):
                self._send_json(400, {"error": "POST /report requires integer 'u' and 'v'"})
                return
            minute = float(req.get("time", 0))
            key = (min(u, v), max(u, v))
            count = EDGE_REPORTS.get(key, 0) + 1
            EDGE_REPORTS[key] = count
            blocked = count >= 3
            if blocked and key not in BLOCKED_EDGES:
                BLOCKED_EDGES[key] = minute
            self._send_json(200, {
                "u": key[0],
                "v": key[1],
                "count": count,
                "blocked": blocked,
                "flood_time": BLOCKED_EDGES.get(key),
                "reports": {f"{a}-{b}": c for (a, b), c in EDGE_REPORTS.items()},
                "blocked_edges": {f"{a}-{b}": m for (a, b), m in BLOCKED_EDGES.items()},
            })
            return

        floods = req.get("floods", [])
        evac = req.get("evac", [])
        time_offset = req.get("time", 0)

        if not isinstance(floods, list) or not isinstance(evac, list):
            self._send_json(400, {"error": "'floods' and 'evac' must be lists of zone names"})
            return

        lines = [f"FLOOD {z}" for z in floods]
        lines.extend(f"EVAC {z}" for z in evac)
        for (bu, bv) in BLOCKED_EDGES:
            lines.append(f"BLOCK {bu} {bv}")
        lines.append(f"TIME {time_offset}")
        lines.append("END")
        stdin_text = "\n".join(lines) + "\n"

        status, data = run_engine(["--map", MAP_FILE, "--scenario"], stdin_text=stdin_text)
        if status == 200:
            data["blocked_edges"] = {f"{a}-{b}": m for (a, b), m in BLOCKED_EDGES.items()}
            data["reports"] = {f"{a}-{b}": c for (a, b), c in EDGE_REPORTS.items()}
        self._send_json(status, data)

    def log_message(self, fmt, *args):
        print(f"[bridge] {self.address_string()} - {fmt % args}")


def main():
    server = ThreadingHTTPServer(("0.0.0.0", PORT), EvacBridgeHandler)
    mode = "frontend/dist" if os.path.isdir(DIST_DIR) else "index.html fallback"
    print(f"Evacuation bridge listening on http://localhost:{PORT} (serving {mode})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down bridge...")
        server.server_close()


if __name__ == "__main__":
    main()
