#!/usr/bin/env python3
"""Thin stdlib HTTP bridge between the UI (frontend/dist or index.html) and C evac_engine."""

from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from datetime import datetime, timezone, timedelta
import hashlib
import hmac
import json
import math
import mimetypes
import os
import secrets
import subprocess
import threading
from urllib.parse import parse_qs, urlparse

DEFAULT_MAX_SNAP_M = 250.0


def haversine_m(lat1, lng1, lat2, lng2):
    """Great-circle distance in metres between two WGS84 points."""
    r = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def load_nodes_cached(path):
    """Parse nodes from city_map.txt for validation, search, and snapping."""
    return parse_city_map(path)["nodes"]


def validate_routes_against_closures(routes, blocked_keys, valid_edges, id_by_name):
    """Verify every consecutive edge in each route exists and is NOT blocked.
    Returns (valid_routes, rejected_reasons). Never allows a closed road through.
    """
    blocked_set = {(min(a, b), max(a, b)) for (a, b) in blocked_keys}
    valid = []
    rejected = []
    for r in routes or []:
        path = r.get("path") or []
        ok = len(path) >= 1
        reason = None
        for i in range(len(path) - 1):
            u_name, v_name = path[i], path[i + 1]
            u = id_by_name.get(u_name)
            v = id_by_name.get(v_name)
            if u is None or v is None:
                ok = False
                reason = f"Unknown node in route: {u_name} -> {v_name}"
                break
            ek = (min(u, v), max(u, v))
            if ek not in valid_edges:
                ok = False
                reason = f"Non-existent edge in route: ({u}, {v})"
                break
            if ek in blocked_set:
                ok = False
                reason = f"Blocked edge detected in route: ({u}, {v})"
                break
        if ok:
            valid.append(r)
        else:
            rejected.append(reason)
    return valid, rejected


def resolve_endpoint(req_name, req_latlng, field_label, nodes, by_name, max_snap_m):
    """Resolve either a named zone or {lat,lng} coordinate to a graph node dict."""
    if req_name is not None:
        if not isinstance(req_name, str) or not req_name.strip() or "\n" in req_name or "\r" in req_name:
            return None, f"Invalid '{field_label}': must be a non-empty single-line string"
        node = by_name.get(req_name.strip())
        if not node:
            return None, f"Unknown {field_label} location: {req_name.strip()}"
        return {**node, "snap_distance_m": 0.0}, None

    if req_latlng is not None:
        if not isinstance(req_latlng, dict) or "lat" not in req_latlng or "lng" not in req_latlng:
            return None, f"Invalid '{field_label}_latlng': expected object with 'lat' and 'lng'"
        try:
            lat = float(req_latlng["lat"])
            lng = float(req_latlng["lng"])
        except (TypeError, ValueError):
            return None, f"Invalid '{field_label}_latlng': lat/lng must be numeric"
        best = None
        best_d = float("inf")
        for n in nodes:
            if "lat" not in n or "lng" not in n:
                continue
            d = haversine_m(lat, lng, n["lat"], n["lng"])
            if d < best_d:
                best_d = d
                best = n
        if best is None:
            return None, f"No georeferenced graph nodes available for {field_label}"
        if best_d > max_snap_m:
            return None, (
                f"{field_label.capitalize()} ({lat:.5f}, {lng:.5f}) is {best_d:.1f} m from the "
                f"nearest mapped junction (limit: {max_snap_m:.0f} m). Choose a point inside the network."
            )
        return {**best, "snap_distance_m": round(best_d, 1)}, None

    return None, f"Missing required '{field_label}' or '{field_label}_latlng'"

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MAP_FILE = os.path.join(BASE_DIR, "city_map.txt")
GEOM_FILE = os.path.join(BASE_DIR, "city_geometry.json")
FACILITIES_FILE = os.path.join(BASE_DIR, "facilities.json")
DIST_DIR = os.path.join(BASE_DIR, "frontend", "dist")
FALLBACK_INDEX = os.path.join(BASE_DIR, "index.html")
PORT = 8000

# Lock guarding concurrent access to scenario-specific in-memory state
STATE_LOCK = threading.Lock()
# In-memory citizen road-flood reports: {(min(u,v), max(u,v)): count}
EDGE_REPORTS = {}
# Observed-flooded edges (count >= 3): {(min(u,v), max(u,v)): flood_minute}
BLOCKED_EDGES = {}
# Seen client_report_id values for idempotent offline-queue retries
SEEN_REPORT_IDS = set()
# Community-report threshold (strictly > 5 unique clients by default)
COMMUNITY_REPORT_THRESHOLD = int(os.environ.get("EVAC_COMMUNITY_THRESHOLD", "6"))
# Unique reporting clients per undirected edge: {(min(u,v), max(u,v)): {client_id: {"report_id": ..., "ts": ...}}}
EDGE_REPORT_CLIENTS = {}
# Per-client basic rate limit timestamps (epoch seconds)
CLIENT_LAST_REPORT_TS = {}
RATE_LIMIT_SECONDS = 0.5

# Official Government-to-Citizen Emergency Announcements (In-Memory Demo Store)
# NOTE: For the college demonstration, ONLY the simulated authority issuer is configured.
# It is ALWAYS marked simulated=True and "DEMONSTRATION ONLY".
# Ordinary citizens cannot publish alerts without a valid configured issuer token/signature.
DEMO_AUTHORITY_KEY = os.environ.get("EVAC_DEMO_AUTHORITY_KEY", "evac-demo-authority-local-key")
AUTHORIZED_ISSUERS = {
    "sim-bbmp-ddma": {
        "issuer_id": "sim-bbmp-ddma",
        "name": "Simulated Authority — Bengaluru Disaster Management (Demo)",
        "channel": "SIMULATED AUTHORITY",
        "secret": DEMO_AUTHORITY_KEY,
        "simulated": True,
        "official_ref": "DEMO-SIM-BBMP-DDMA",
    }
}
ALLOWED_SEVERITIES = ("INFORMATION", "ADVISORY", "WARNING", "CRITICAL")
ALLOWED_SCOPES = ("city", "district", "locality", "road", "region")
ALERTS_STORE = {}  # alert_id -> alert dict
ALERT_DELIVERY_LOG = {}  # alert_id -> {published_at, in_app_delivered, push_eligible, sms_broadcast: 'not_configured'}


def iso_now():
    return datetime.now(timezone.utc).isoformat()


def sign_announcement(alert, secret):
    """Deterministic HMAC-SHA256 signature over immutable announcement fields."""
    canonical = json.dumps(
        {
            "id": alert["id"],
            "title": alert["title"],
            "message": alert["message"],
            "issuer_id": alert["issuer_id"],
            "severity": alert["severity"],
            "scope": alert["scope"],
            "area": alert["area"],
            "issued_at": alert["issued_at"],
            "updated_at": alert["updated_at"],
            "expires_at": alert["expires_at"],
            "revision": alert["revision"],
            "status": alert["status"],
            "closed_edges": alert.get("closed_edges", []),
        },
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hmac.new(secret.encode("utf-8"), canonical, hashlib.sha256).hexdigest()


def verify_announcement(alert):
    """Verify issuer membership and HMAC-SHA256 signature."""
    issuer = AUTHORIZED_ISSUERS.get(alert.get("issuer_id"))
    if not issuer:
        return False, "Unknown or unauthorized issuer"
    expected = sign_announcement(alert, issuer["secret"])
    actual = alert.get("signature", "")
    ok = bool(actual) and hmac.compare_digest(expected, actual)
    return ok, ("Signature verified (DEMONSTRATION ONLY)" if ok and issuer["simulated"] else "Signature verified" if ok else "Signature mismatch")


def build_alert_payload(alert):
    verified, verify_note = verify_announcement(alert)
    now_dt = datetime.now(timezone.utc)
    try:
        exp_dt = datetime.fromisoformat(alert["expires_at"])
        is_expired = now_dt >= exp_dt
    except (KeyError, ValueError):
        is_expired = False
    effective_status = (
        "withdrawn"
        if alert.get("status") == "withdrawn"
        else "expired"
        if is_expired
        else "active"
    )
    return {
        **alert,
        "verified": verified,
        "verification_note": verify_note,
        "is_expired": is_expired,
        "effective_status": effective_status,
        "delivery": ALERT_DELIVERY_LOG.get(alert["id"], {
            "in_app": "available",
            "web_push": "client_permission_required",
            "sms_cell_broadcast": "reserved_not_connected",
        }),
    }


def seed_demo_agara_alert(map_file):
    """Build a realistic simulated Agara Lake flood warning anchored to actual graph nodes."""
    nodes = load_nodes_cached(map_file)
    # Pick genuine nodes near Agara Lake edge (highest lng / southern-east Bellandur-HSR corner)
    geo = [n for n in nodes if "lat" in n and "lng" in n]
    geo.sort(key=lambda n: (-n["lng"], n["lat"]))
    center = geo[0] if geo else None
    nearby = [
        n for n in geo
        if center and haversine_m(center["lat"], center["lng"], n["lat"], n["lng"]) <= 350.0
    ][:6]
    # Also find one real edge inside this cluster for closure-sync testing
    map_edges = parse_city_map(map_file)["edges"]
    near_ids = {n["id"] for n in nearby}
    sample_edge = None
    for e in map_edges:
        if e["u"] in near_ids and e["v"] in near_ids:
            sample_edge = [min(e["u"], e["v"]), max(e["u"], e["v"])]
            break
    if not sample_edge and map_edges:
        e = map_edges[0]
        sample_edge = [min(e["u"], e["v"]), max(e["u"], e["v"])]

    return {
        "title": "Avoid Agara Lake & Surrounding Roads — Flooding",
        "message": (
            "Waterlogging reported along the Agara Lake – Outer Ring Road edge. "
            "Use interior HSR Layout / Koramangala corridors and avoid low-lying stretches."
        ),
        "severity": "WARNING",
        "scope": "locality",
        "area": "Agara Lake",
        "official_ref": "DEMO-SIM-AGARA-001",
        "lat": center["lat"] if center else 12.9218,
        "lng": center["lng"] if center else 77.6485,
        "affected_nodes": [n["name"] for n in nearby],
        "closed_edges": [sample_edge] if sample_edge else [],
        "expires_minutes": 120,
    }


def analyze_bridge_infrastructure(map_file, bridges, blocked_keys):
    """For every Tarjan bridge edge (u, v), temporarily exclude it and compute
    disconnected components + real OSM facilities on BOTH sides.
    Never modifies tarjan.c/tarjan.h and never labels links as physically damaged.
    """
    map_data = parse_city_map(map_file)
    nodes = map_data["nodes"]
    edges = map_data["edges"]
    node_by_id = {n["id"]: n for n in nodes}
    blocked_set = {(min(a, b), max(a, b)) for (a, b) in blocked_keys}

    adj = {n["id"]: [] for n in nodes}
    for e in edges:
        ek = (min(e["u"], e["v"]), max(e["u"], e["v"]))
        if ek in blocked_set:
            continue
        adj[e["u"]].append(e["v"])
        adj[e["v"]].append(e["u"])

    facilities_by_node = {}
    verified_shelters_by_node = {}
    facilities_loaded = False
    if os.path.isfile(FACILITIES_FILE):
        try:
            with open(FACILITIES_FILE, "r", encoding="utf-8") as ff:
                fdata = json.load(ff)
            facilities_loaded = True
            for fitem in fdata.get("facilities", []):
                nid = int(fitem["node_id"])
                facilities_by_node.setdefault(nid, []).append(fitem)
            for s_id in fdata.get("verified_shelters", []):
                verified_shelters_by_node[int(s_id)] = True
        except (OSError, ValueError, KeyError, json.JSONDecodeError):
            pass

    def bfs_component(start, skip_u, skip_v):
        seen = {start}
        q = deque([start])
        while q:
            cur = q.popleft()
            for nb in adj.get(cur, ()):
                if (cur == skip_u and nb == skip_v) or (cur == skip_v and nb == skip_u):
                    continue
                if nb not in seen:
                    seen.add(nb)
                    q.append(nb)
        return seen

    def summarize_side(comp):
        hosp, sch, emer, heli = [], [], [], []
        v_shelters = 0
        for nid in comp:
            if nid in verified_shelters_by_node:
                v_shelters += 1
            for fitem in facilities_by_node.get(nid, ()):
                cat = fitem.get("category")
                nm = fitem.get("name", cat)
                if cat == "hospital_clinic":
                    hosp.append(nm)
                elif cat == "school_college":
                    sch.append(nm)
                elif cat == "emergency_service":
                    emer.append(nm)
                elif cat == "helipad":
                    heli.append(nm)
        return {
            "junction_count": len(comp),
            "hospitals_inaccessible": len(hosp),
            "schools_inaccessible": len(sch),
            "emergency_inaccessible": len(emer),
            "helipads_inaccessible": len(heli),
            "verified_shelters_inaccessible": v_shelters,
            "hospital_names": hosp[:5],
            "school_names": sch[:5],
            "emergency_names": emer[:5],
            "helipad_names": heli[:5],
        }

    results = []
    for b in bridges:
        u, v = int(b["u"]), int(b["v"])
        comp_u = bfs_component(u, u, v)
        if v in comp_u:
            # Not disconnected (parallel/alternate path exists under current edges)
            continue
        comp_v = bfs_component(v, u, v)
        side_u = summarize_side(comp_u)
        side_v = summarize_side(comp_v)
        affected = side_u if side_u["junction_count"] <= side_v["junction_count"] else side_v
        total_fac = (
            affected["hospitals_inaccessible"]
            + affected["schools_inaccessible"]
            + affected["emergency_inaccessible"]
            + affected["helipads_inaccessible"]
        )
        nu = node_by_id.get(u, {})
        nv = node_by_id.get(v, {})
        results.append({
            "u": u,
            "v": v,
            "label": f"{nu.get('name', f'Node {u}').replace('_', ' ')} – {nv.get('name', f'Node {v}').replace('_', ' ')}",
            "analysis_type": "hypothetical_graph_connectivity",
            "affected_junction_count": affected["junction_count"],
            "hospitals_inaccessible": affected["hospitals_inaccessible"],
            "schools_inaccessible": affected["schools_inaccessible"],
            "emergency_inaccessible": affected["emergency_inaccessible"],
            "helipads_inaccessible": affected["helipads_inaccessible"],
            "verified_shelters_inaccessible": affected["verified_shelters_inaccessible"],
            "total_facilities_inaccessible": total_fac,
            "alternative_connectivity": "unavailable",
            "both_sides": {"u_side": side_u, "v_side": side_v},
            "hospital_names": affected["hospital_names"],
            "school_names": affected["school_names"],
            "emergency_names": affected["emergency_names"],
            "helipad_names": affected["helipad_names"],
        })

    results.sort(
        key=lambda x: (x["total_facilities_inaccessible"], x["affected_junction_count"]),
        reverse=True,
    )
    return {
        "analysis_note": "Hypothetical graph connectivity analysis (not a physical bridge damage report).",
        "facilities_loaded": facilities_loaded,
        "total_bridges_analyzed": len(results),
        "critical_links": results[:15],
    }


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

    with STATE_LOCK:
        reports_snap = {f"{u}-{v}": c for (u, v), c in EDGE_REPORTS.items()}
        blocked_snap = {f"{u}-{v}": m for (u, v), m in BLOCKED_EDGES.items()}

    return {
        "nodes": nodes,
        "edges": edges,
        "geometry": geometry,
        "reports": reports_snap,
        "blocked_edges": blocked_snap,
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

        if path == "/health":
            engine = find_engine_binary()
            self._send_json(200, {
                "ok": True,
                "service": "evac-bridge",
                "engine_available": bool(engine),
                "map_available": os.path.isfile(MAP_FILE),
                "geometry_available": os.path.isfile(GEOM_FILE),
                "pending_reports_supported": True,
            })
            return

        if path == "/map":
            try:
                data = parse_city_map(MAP_FILE)
                self._send_json(200, data)
            except OSError as exc:
                self._send_json(500, {"error": f"Cannot read map file: {exc}"})
            except (ValueError, IndexError) as exc:
                self._send_json(500, {"error": f"Malformed map file: {exc}"})
            return

        if path == "/locations":
            qs = parse_qs(urlparse(self.path).query)
            q = (qs.get("q", [""])[0] or "").strip().lower()
            try:
                limit = max(1, min(100, int(qs.get("limit", ["25"])[0])))
            except ValueError:
                self._send_json(400, {"error": "Invalid 'limit' query parameter"})
                return
            try:
                nodes = load_nodes_cached(MAP_FILE)
            except (OSError, ValueError, IndexError) as exc:
                self._send_json(500, {"error": f"Cannot read map locations: {exc}"})
                return
            matches = []
            for n in nodes:
                clean = n["name"].replace("_", " ").strip()
                if q and q not in n["name"].lower() and q not in clean.lower():
                    continue
                matches.append({
                    "id": n["id"],
                    "name": n["name"],
                    "label": clean,
                    "lat": n.get("lat"),
                    "lng": n.get("lng"),
                    "elev": n["elev"],
                    "risk": n["risk"],
                    "is_shelter": bool(n["is_shelter"]),
                })
            matches.sort(key=lambda x: (not x["is_shelter"], x["name"].startswith("node_"), x["label"]))
            self._send_json(200, {
                "query": q,
                "count": len(matches),
                "locations": matches[:limit],
            })
            return

        if path == "/alerts":
            now_dt = datetime.now(timezone.utc)
            sev_rank = {"CRITICAL": 0, "WARNING": 1, "ADVISORY": 2, "INFORMATION": 3}
            with STATE_LOCK:
                items = [build_alert_payload(a) for a in ALERTS_STORE.values()]
            items.sort(
                key=lambda a: (
                    0 if a.get("effective_status") == "active" else 1,
                    sev_rank.get(a.get("severity", "INFORMATION"), 3),
                    -(datetime.fromisoformat(a["issued_at"]).timestamp() if a.get("issued_at") else 0),
                )
            )
            self._send_json(200, {
                "server_time": now_dt.isoformat(),
                "simulated_authority_mode": True,
                "disclaimer": "DEMONSTRATION ONLY — Not connected to live government alert systems.",
                "alerts": items,
                "count": len(items),
            })
            return

        if path == "/bridges/infrastructure":
            with STATE_LOCK:
                blocked_keys = list(BLOCKED_EDGES.keys())
            lines = [f"BLOCK {bu} {bv}" for (bu, bv) in blocked_keys]
            lines.append("END")
            stdin_text = "\n".join(lines) + "\n"
            status, data = run_engine(["--map", MAP_FILE, "--bridges"], stdin_text=stdin_text)
            if status != 200:
                self._send_json(status, data)
                return
            try:
                infra = analyze_bridge_infrastructure(MAP_FILE, data.get("bridges", []), blocked_keys)
                infra["exec_time_us"] = data.get("exec_time_us")
                self._send_json(200, infra)
            except (OSError, ValueError, KeyError) as exc:
                self._send_json(500, {"error": f"Infrastructure analysis failed: {exc}"})
            return

        if path == "/bridges":
            with STATE_LOCK:
                blocked_keys = list(BLOCKED_EDGES.keys())
            lines = [f"BLOCK {bu} {bv}" for (bu, bv) in blocked_keys]
            lines.append("END")
            stdin_text = "\n".join(lines) + "\n"
            status, data = run_engine(["--map", MAP_FILE, "--bridges"], stdin_text=stdin_text)
            self._send_json(status, data)
            return

        # Serve frontend/dist static assets, falling back to dist/index.html or evac/index.html
        if os.path.isdir(DIST_DIR):
            rel = path.lstrip("/") or "index.html"
            dist_real = os.path.realpath(DIST_DIR)
            candidate = os.path.realpath(os.path.join(dist_real, rel))
            try:
                in_dist = os.path.commonpath([dist_real, candidate]) == dist_real
            except ValueError:
                in_dist = False
            if in_dist and os.path.isfile(candidate):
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
        if path not in (
            "/plan",
            "/route",
            "/report",
            "/reset",
            "/alerts/publish",
            "/alerts/update",
            "/alerts/withdraw",
            "/alerts/demo/agara",
            "/alerts/demo/seed-three",
        ):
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

        if path == "/alerts/demo/seed-three":
            try:
                agara_spec = seed_demo_agara_alert(MAP_FILE)
                nodes = load_nodes_cached(MAP_FILE)
                hsr_node = next(
                    (n for n in nodes if "7th_Cross" in n["name"] and "lat" in n and "lng" in n),
                    None,
                ) or next((n for n in nodes if "lat" in n and "lng" in n), None)
            except (OSError, ValueError, IndexError) as exc:
                self._send_json(500, {"error": f"Cannot seed demo alerts: {exc}"})
                return

            issuer = AUTHORIZED_ISSUERS["sim-bbmp-ddma"]
            now_dt = datetime.now(timezone.utc)
            apply_closures = bool(req.get("apply_closures", True))
            specs = [
                {
                    "id": "demo-crit-hsr-evac",
                    "title": "Immediate Evacuation Advisory — HSR Layout Low-Lying Stretch",
                    "message": (
                        "Severe waterlogging predicted around 7th Cross Road & nearby low-lying lanes. "
                        "Evacuate via elevated corridors to the nearest designated safe shelter immediately."
                    ),
                    "severity": "CRITICAL",
                    "scope": "locality",
                    "area": "HSR Layout",
                    "official_ref": "DEMO-SIM-CRIT-001",
                    "lat": hsr_node["lat"] if hsr_node else 12.918,
                    "lng": hsr_node["lng"] if hsr_node else 77.638,
                    "affected_nodes": [hsr_node["name"]] if hsr_node else [],
                    "closed_edges": [],
                    "expires_minutes": 180,
                },
                {
                    "id": "demo-agara-lake-flood",
                    "title": agara_spec["title"],
                    "message": agara_spec["message"],
                    "severity": "WARNING",
                    "scope": "locality",
                    "area": agara_spec["area"],
                    "official_ref": agara_spec["official_ref"],
                    "lat": agara_spec["lat"],
                    "lng": agara_spec["lng"],
                    "affected_nodes": agara_spec["affected_nodes"],
                    "closed_edges": agara_spec["closed_edges"],
                    "expires_minutes": 120,
                },
                {
                    "id": "demo-info-helplines",
                    "title": "Updated Emergency Assistance Contact Details",
                    "message": (
                        "Emergency Response: 112 · Disaster Helpline (Demo): 1070 · "
                        "Check designated shelters inside EvacMaps before travelling. Keep phones charged."
                    ),
                    "severity": "INFORMATION",
                    "scope": "city",
                    "area": "Bengaluru (City-wide)",
                    "official_ref": "DEMO-SIM-INFO-001",
                    "lat": None,
                    "lng": None,
                    "affected_nodes": [],
                    "closed_edges": [],
                    "expires_minutes": 720,
                },
            ]

            created = []
            with STATE_LOCK:
                for i, sp in enumerate(specs):
                    existing = ALERTS_STORE.get(sp["id"])
                    revision = (existing["revision"] + 1) if existing else 1
                    issued = existing["issued_at"] if existing else (now_dt - timedelta(seconds=i * 5)).isoformat()
                    alert = {
                        "id": sp["id"],
                        "title": sp["title"],
                        "message": sp["message"],
                        "issuer_id": issuer["issuer_id"],
                        "issuer_name": issuer["name"],
                        "channel": issuer["channel"],
                        "simulated": True,
                        "official_label": "DEMONSTRATION ONLY",
                        "official_ref": sp["official_ref"],
                        "severity": sp["severity"],
                        "scope": sp["scope"],
                        "area": sp["area"],
                        "lat": sp["lat"],
                        "lng": sp["lng"],
                        "affected_nodes": sp["affected_nodes"],
                        "closed_edges": sp["closed_edges"],
                        "issued_at": issued,
                        "updated_at": now_dt.isoformat(),
                        "expires_at": (now_dt + timedelta(minutes=sp["expires_minutes"])).isoformat(),
                        "revision": revision,
                        "status": "active",
                    }
                    alert["signature"] = sign_announcement(alert, issuer["secret"])
                    ALERTS_STORE[sp["id"]] = alert
                    ALERT_DELIVERY_LOG[sp["id"]] = {
                        "in_app": "published",
                        "web_push": "client_permission_required" if sp["severity"] != "INFORMATION" else "suppressed_non_urgent",
                        "sms_cell_broadcast": "reserved_not_connected",
                    }
                    if apply_closures:
                        for edge in sp["closed_edges"]:
                            if isinstance(edge, list) and len(edge) == 2:
                                ek = (min(int(edge[0]), int(edge[1])), max(int(edge[0]), int(edge[1])))
                                BLOCKED_EDGES[ek] = 0.0
                    created.append(build_alert_payload(alert))
                blocked_snap = {f"{a}-{b}": m for (a, b), m in BLOCKED_EDGES.items()}
            self._send_json(200, {"ok": True, "alerts": created, "blocked_edges": blocked_snap})
            return

        if path == "/alerts/demo/agara":
            try:
                spec = seed_demo_agara_alert(MAP_FILE)
            except (OSError, ValueError, IndexError) as exc:
                self._send_json(500, {"error": f"Cannot build Agara Lake demo alert: {exc}"})
                return
            issuer = AUTHORIZED_ISSUERS["sim-bbmp-ddma"]
            now_dt = datetime.now(timezone.utc)
            exp_dt = now_dt + timedelta(minutes=spec["expires_minutes"])
            alert_id = "demo-agara-lake-flood"
            apply_closures = bool(req.get("apply_closures", False))
            with STATE_LOCK:
                existing = ALERTS_STORE.get(alert_id)
                revision = (existing["revision"] + 1) if existing else 1
                alert = {
                    "id": alert_id,
                    "title": spec["title"],
                    "message": spec["message"],
                    "issuer_id": issuer["issuer_id"],
                    "issuer_name": issuer["name"],
                    "channel": issuer["channel"],
                    "simulated": True,
                    "official_label": "DEMONSTRATION ONLY",
                    "official_ref": spec["official_ref"],
                    "severity": spec["severity"],
                    "scope": spec["scope"],
                    "area": spec["area"],
                    "lat": spec["lat"],
                    "lng": spec["lng"],
                    "affected_nodes": spec["affected_nodes"],
                    "closed_edges": spec["closed_edges"],
                    "issued_at": existing["issued_at"] if existing else now_dt.isoformat(),
                    "updated_at": now_dt.isoformat(),
                    "expires_at": exp_dt.isoformat(),
                    "revision": revision,
                    "status": "active",
                }
                alert["signature"] = sign_announcement(alert, issuer["secret"])
                ALERTS_STORE[alert_id] = alert
                ALERT_DELIVERY_LOG[alert_id] = {
                    "in_app": "published",
                    "web_push": "client_permission_required",
                    "sms_cell_broadcast": "reserved_not_connected",
                }
                if apply_closures:
                    for edge in alert["closed_edges"]:
                        if isinstance(edge, list) and len(edge) == 2:
                            ek = (min(int(edge[0]), int(edge[1])), max(int(edge[0]), int(edge[1])))
                            BLOCKED_EDGES[ek] = 0.0
                blocked_snap = {f"{a}-{b}": m for (a, b), m in BLOCKED_EDGES.items()}
                payload = build_alert_payload(alert)
            self._send_json(200, {"ok": True, "alert": payload, "blocked_edges": blocked_snap})
            return

        if path == "/alerts/publish":
            issuer_id = str(req.get("issuer_id", "")).strip()
            authority_token = str(req.get("authority_token", ""))
            issuer = AUTHORIZED_ISSUERS.get(issuer_id)
            if not issuer or not hmac.compare_digest(authority_token, issuer["secret"]):
                self._send_json(403, {
                    "error": "Unauthorized issuer. Official announcements require verified authority credentials."
                })
                return
            title = str(req.get("title", "")).strip()
            message = str(req.get("message", "")).strip()
            severity = str(req.get("severity", "ADVISORY")).upper()
            scope = str(req.get("scope", "locality")).lower()
            area = str(req.get("area", "Bengaluru")).strip()
            if not title or not message:
                self._send_json(400, {"error": "Both 'title' and 'message' are required"})
                return
            if severity not in ALLOWED_SEVERITIES:
                self._send_json(400, {"error": f"Invalid severity. Use one of: {ALLOWED_SEVERITIES}"})
                return
            if scope not in ALLOWED_SCOPES:
                self._send_json(400, {"error": f"Invalid scope. Use one of: {ALLOWED_SCOPES}"})
                return
            try:
                exp_min = max(1, min(10080, int(req.get("expires_minutes", 120))))
            except (TypeError, ValueError):
                self._send_json(400, {"error": "'expires_minutes' must be an integer"})
                return
            raw_edges = req.get("closed_edges", [])
            closed_edges = []
            if isinstance(raw_edges, list):
                for edge in raw_edges:
                    if isinstance(edge, list) and len(edge) == 2:
                        try:
                            closed_edges.append([min(int(edge[0]), int(edge[1])), max(int(edge[0]), int(edge[1]))])
                        except (TypeError, ValueError):
                            pass

            now_dt = datetime.now(timezone.utc)
            exp_dt = now_dt + timedelta(minutes=exp_min)
            alert_id = str(req.get("id") or f"alert-{secrets.token_hex(6)}")
            with STATE_LOCK:
                existing = ALERTS_STORE.get(alert_id)
                revision = (existing["revision"] + 1) if existing else 1
                alert = {
                    "id": alert_id,
                    "title": title,
                    "message": message,
                    "issuer_id": issuer["issuer_id"],
                    "issuer_name": issuer["name"],
                    "channel": issuer["channel"],
                    "simulated": issuer["simulated"],
                    "official_label": "DEMONSTRATION ONLY" if issuer["simulated"] else "OFFICIAL",
                    "official_ref": str(req.get("official_ref") or f"{issuer['official_ref']}-{revision}"),
                    "severity": severity,
                    "scope": scope,
                    "area": area,
                    "lat": req.get("lat"),
                    "lng": req.get("lng"),
                    "affected_nodes": req.get("affected_nodes", []),
                    "closed_edges": closed_edges,
                    "issued_at": existing["issued_at"] if existing else now_dt.isoformat(),
                    "updated_at": now_dt.isoformat(),
                    "expires_at": exp_dt.isoformat(),
                    "revision": revision,
                    "status": "active",
                }
                alert["signature"] = sign_announcement(alert, issuer["secret"])
                ALERTS_STORE[alert_id] = alert
                ALERT_DELIVERY_LOG[alert_id] = {
                    "in_app": "published",
                    "web_push": "client_permission_required",
                    "sms_cell_broadcast": "reserved_not_connected",
                }
                if req.get("apply_closures"):
                    for ek_list in closed_edges:
                        BLOCKED_EDGES[(ek_list[0], ek_list[1])] = 0.0
                payload = build_alert_payload(alert)
            self._send_json(200, {"ok": True, "alert": payload})
            return

        if path == "/alerts/update":
            alert_id = str(req.get("id", "")).strip()
            issuer_id = str(req.get("issuer_id", "sim-bbmp-ddma")).strip()
            authority_token = str(req.get("authority_token", ""))
            issuer = AUTHORIZED_ISSUERS.get(issuer_id)
            if not issuer or not hmac.compare_digest(authority_token, issuer["secret"]):
                self._send_json(403, {"error": "Unauthorized issuer."})
                return
            with STATE_LOCK:
                existing = ALERTS_STORE.get(alert_id)
                if not existing:
                    self._send_json(404, {"error": f"Unknown alert id: {alert_id}"})
                    return
                updated = {**existing}
                for field in ("title", "message", "area"):
                    if field in req and str(req[field]).strip():
                        updated[field] = str(req[field]).strip()
                if "severity" in req and str(req["severity"]).upper() in ALLOWED_SEVERITIES:
                    updated["severity"] = str(req["severity"]).upper()
                updated["revision"] = existing["revision"] + 1
                updated["updated_at"] = iso_now()
                updated["status"] = "active"
                updated["signature"] = sign_announcement(updated, issuer["secret"])
                ALERTS_STORE[alert_id] = updated
                payload = build_alert_payload(updated)
            self._send_json(200, {"ok": True, "alert": payload})
            return

        if path == "/alerts/withdraw":
            alert_id = str(req.get("id", "")).strip()
            issuer_id = str(req.get("issuer_id", "sim-bbmp-ddma")).strip()
            authority_token = str(req.get("authority_token", ""))
            issuer = AUTHORIZED_ISSUERS.get(issuer_id)
            if not issuer or not hmac.compare_digest(authority_token, issuer["secret"]):
                self._send_json(403, {"error": "Unauthorized issuer."})
                return
            with STATE_LOCK:
                existing = ALERTS_STORE.get(alert_id)
                if not existing:
                    self._send_json(404, {"error": f"Unknown alert id: {alert_id}"})
                    return
                updated = {**existing}
                updated["status"] = "withdrawn"
                if req.get("reason"):
                    updated["message"] = f"[WITHDRAWN] {req['reason']} — {existing['message']}"
                updated["revision"] = existing["revision"] + 1
                updated["updated_at"] = iso_now()
                updated["signature"] = sign_announcement(updated, issuer["secret"])
                ALERTS_STORE[alert_id] = updated
                payload = build_alert_payload(updated)
            self._send_json(200, {"ok": True, "alert": payload})
            return

        if path == "/reset":
            with STATE_LOCK:
                EDGE_REPORTS.clear()
                EDGE_REPORT_CLIENTS.clear()
                CLIENT_LAST_REPORT_TS.clear()
                BLOCKED_EDGES.clear()
                SEEN_REPORT_IDS.clear()
            self._send_json(200, {
                "ok": True,
                "cleared": True,
                "reports": {},
                "blocked_edges": {},
                "message": "Scenario state reset",
            })
            return

        if path == "/report":
            try:
                u = int(req["u"])
                v = int(req["v"])
            except (KeyError, TypeError, ValueError):
                self._send_json(400, {"error": "POST /report requires integer 'u' and 'v'"})
                return
            minute = float(req.get("time", 0))
            instant = bool(req.get("instant", False))
            threshold = 1 if instant else COMMUNITY_REPORT_THRESHOLD
            client_id = str(req.get("client_id") or req.get("client_report_id") or "anon-client").strip()
            report_id = str(req.get("client_report_id") or f"rpt-{secrets.token_hex(4)}")
            key = (min(u, v), max(u, v))
            now_ts = datetime.now(timezone.utc).timestamp()

            with STATE_LOCK:
                clients_map = EDGE_REPORT_CLIENTS.setdefault(key, {})
                already_reported = (
                    (report_id in SEEN_REPORT_IDS)
                    or (client_id in clients_map)
                )
                if already_reported:
                    count = len(clients_map)
                    blocked = key in BLOCKED_EDGES
                    status_label = (
                        "community_reported_flooded"
                        if blocked
                        else "community_reports_received"
                    )
                    payload = {
                        "u": key[0],
                        "v": key[1],
                        "count": count,
                        "unique_clients": count,
                        "blocked": blocked,
                        "duplicate": True,
                        "threshold": threshold,
                        "status_label": status_label,
                        "flood_time": BLOCKED_EDGES.get(key),
                        "reports": {f"{a}-{b}": c for (a, b), c in EDGE_REPORTS.items()},
                        "blocked_edges": {f"{a}-{b}": m for (a, b), m in BLOCKED_EDGES.items()},
                    }
                else:
                    last_ts = CLIENT_LAST_REPORT_TS.get(client_id, 0.0)
                    if not instant and (now_ts - last_ts) < RATE_LIMIT_SECONDS:
                        self._send_json(429, {"error": "Rate limit exceeded. Please wait briefly before submitting another report."})
                        return
                    CLIENT_LAST_REPORT_TS[client_id] = now_ts
                    SEEN_REPORT_IDS.add(report_id)
                    clients_map[client_id] = {
                        "report_id": report_id,
                        "timestamp": iso_now(),
                    }
                    count = len(clients_map)
                    EDGE_REPORTS[key] = count
                    blocked = count >= threshold
                    if blocked and key not in BLOCKED_EDGES:
                        BLOCKED_EDGES[key] = minute
                    status_label = (
                        "community_reported_flooded"
                        if blocked
                        else "community_reports_received"
                    )
                    payload = {
                        "u": key[0],
                        "v": key[1],
                        "count": count,
                        "unique_clients": count,
                        "blocked": blocked,
                        "duplicate": False,
                        "threshold": threshold,
                        "status_label": status_label,
                        "report_id": report_id,
                        "flood_time": BLOCKED_EDGES.get(key),
                        "reports": {f"{a}-{b}": c for (a, b), c in EDGE_REPORTS.items()},
                        "blocked_edges": {f"{a}-{b}": m for (a, b), m in BLOCKED_EDGES.items()},
                    }
            self._send_json(200, payload)
            return

        if path == "/route":
            try:
                nodes = load_nodes_cached(MAP_FILE)
            except (OSError, ValueError, IndexError) as exc:
                self._send_json(500, {"error": f"Cannot load graph nodes: {exc}"})
                return
            by_name = {n["name"]: n for n in nodes}

            try:
                max_snap_m = float(req.get("max_snap_m", DEFAULT_MAX_SNAP_M))
                if max_snap_m <= 0:
                    raise ValueError("max_snap_m must be > 0")
            except (TypeError, ValueError):
                self._send_json(400, {"error": "'max_snap_m' must be a positive number"})
                return

            origin_node, o_err = resolve_endpoint(
                req.get("origin"), req.get("origin_latlng"), "origin",
                nodes, by_name, max_snap_m,
            )
            if o_err:
                self._send_json(400, {"error": o_err})
                return

            dest_node, d_err = resolve_endpoint(
                req.get("dest"), req.get("dest_latlng"), "dest",
                nodes, by_name, max_snap_m,
            )
            if d_err:
                self._send_json(400, {"error": d_err})
                return

            floods = req.get("floods", [])
            if not isinstance(floods, list):
                self._send_json(400, {"error": "'floods' must be a list of zone names"})
                return
            for fz in floods:
                if not isinstance(fz, str) or "\n" in fz or "\r" in fz or fz not in by_name:
                    self._send_json(400, {"error": f"Unknown or invalid flood source: {fz}"})
                    return

            try:
                time_offset = float(req.get("time", 0))
            except (TypeError, ValueError):
                self._send_json(400, {"error": "'time' must be a numeric minute offset"})
                return

            with STATE_LOCK:
                blocked_keys = list(BLOCKED_EDGES.keys())

            lines = [f"FLOOD {z}" for z in floods]
            lines.append(f"EVAC {origin_node['name']}")
            lines.append(f"DEST {dest_node['name']}")
            for (bu, bv) in blocked_keys:
                lines.append(f"BLOCK {bu} {bv}")
            lines.append(f"TIME {time_offset}")
            lines.append("END")
            stdin_text = "\n".join(lines) + "\n"

            status, data = run_engine(["--map", MAP_FILE, "--scenario"], stdin_text=stdin_text)
            if status != 200:
                self._send_json(status, data)
                return

            routes = data.get("routes", [])
            try:
                map_data = parse_city_map(MAP_FILE)
                valid_edges = {(min(e["u"], e["v"]), max(e["u"], e["v"])) for e in map_data["edges"]}
                id_by_name = {n["name"]: n["id"] for n in map_data["nodes"]}
                routes, rejected = validate_routes_against_closures(
                    routes, blocked_keys, valid_edges, id_by_name
                )
            except (OSError, ValueError, IndexError):
                rejected = []
            primary = routes[0] if routes else None
            is_shelter = bool(dest_node["is_shelter"])
            with STATE_LOCK:
                blocked_snap = {f"{a}-{b}": m for (a, b), m in BLOCKED_EDGES.items()}
                reports_snap = {f"{a}-{b}": c for (a, b), c in EDGE_REPORTS.items()}

            self._send_json(200, {
                "origin": {
                    "id": origin_node["id"],
                    "name": origin_node["name"],
                    "lat": origin_node.get("lat"),
                    "lng": origin_node.get("lng"),
                    "is_shelter": bool(origin_node["is_shelter"]),
                    "snap_distance_m": origin_node["snap_distance_m"],
                },
                "destination": {
                    "id": dest_node["id"],
                    "name": dest_node["name"],
                    "lat": dest_node.get("lat"),
                    "lng": dest_node.get("lng"),
                    "is_shelter": is_shelter,
                    "destination_type": "safe_shelter" if is_shelter else "ordinary_destination",
                    "snap_distance_m": dest_node["snap_distance_m"],
                },
                "route_found": primary is not None,
                "primary_route": primary,
                "routes": routes,
                "rejected_routes": rejected,
                "flood_times": data.get("flood_times", {}),
                "blocked_edges": blocked_snap,
                "reports": reports_snap,
                "exec_time_us": data.get("exec_time_us"),
                "message": (
                    None
                    if primary is not None
                    else "NO VALID ROUTE AVAILABLE between origin and destination with the current closures and flood forecast."
                ),
            })
            return

        floods = req.get("floods", [])
        evac = req.get("evac", [])
        dest = req.get("dest")
        time_offset = req.get("time", 0)

        if not isinstance(floods, list) or not isinstance(evac, list):
            self._send_json(400, {"error": "'floods' and 'evac' must be lists of zone names"})
            return

        for field_name, items in (("floods", floods), ("evac", evac)):
            for item in items:
                if not isinstance(item, str) or "\n" in item or "\r" in item:
                    self._send_json(
                        400,
                        {"error": f"Invalid entry in '{field_name}': must be a single-line string"},
                    )
                    return

        if dest is not None and (not isinstance(dest, str) or "\n" in dest or "\r" in dest):
            self._send_json(400, {"error": "Invalid 'dest': must be a single-line string"})
            return

        with STATE_LOCK:
            blocked_keys = list(BLOCKED_EDGES.keys())

        lines = [f"FLOOD {z}" for z in floods]
        lines.extend(f"EVAC {z}" for z in evac)
        if dest:
            lines.append(f"DEST {dest}")
        for (bu, bv) in blocked_keys:
            lines.append(f"BLOCK {bu} {bv}")
        lines.append(f"TIME {time_offset}")
        lines.append("END")
        stdin_text = "\n".join(lines) + "\n"

        status, data = run_engine(["--map", MAP_FILE, "--scenario"], stdin_text=stdin_text)
        if status == 200:
            try:
                map_data = parse_city_map(MAP_FILE)
                valid_edges = {(min(e["u"], e["v"]), max(e["u"], e["v"])) for e in map_data["edges"]}
                id_by_name = {n["name"]: n["id"] for n in map_data["nodes"]}
                valid_routes, rejected = validate_routes_against_closures(
                    data.get("routes", []), blocked_keys, valid_edges, id_by_name
                )
                data["routes"] = valid_routes
                if rejected:
                    data["rejected_routes"] = rejected
            except (OSError, ValueError, IndexError):
                pass
            with STATE_LOCK:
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
