#!/usr/bin/env python3
"""Download real drivable road network for Bellandur/Silk Board/HSR/Koramangala
via OSMnx, fetch SRTM/Open-Elevation heights (cached), pick 4 high-ground
hospitals/schools as shelters, and export city_map.txt + city_geometry.json.
"""

import json
import math
import os
import re
import time

import networkx as nx
import osmnx as ox
import requests

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "elev_cache.json")
OUT_MAP = os.path.join(BASE_DIR, "city_map.txt")
OUT_GEOM = os.path.join(BASE_DIR, "city_geometry.json")

# ~5km x 5km bbox centered on Silk Board / Koramangala / HSR Layout / Bellandur edge
# Center: (12.9225, 77.6390) -> ~4.97 km N-S x ~4.99 km E-W
SOUTH, NORTH = 12.900, 12.945
WEST, EAST = 77.616, 77.662
CENTER_LAT, CENTER_LNG = (SOUTH + NORTH) / 2.0, (WEST + EAST) / 2.0
MAX_NODES = None  # No arbitrary truncation; keep full largest connected component

SPEED_BY_CLASS = {
    "motorway": 60.0,
    "trunk": 50.0,
    "primary": 45.0,
    "secondary": 40.0,
    "tertiary": 35.0,
    "unclassified": 30.0,
    "residential": 25.0,
    "living_street": 20.0,
}

CAP_BY_CLASS = {
    "motorway": 280.0,
    "trunk": 240.0,
    "primary": 220.0,
    "secondary": 180.0,
    "tertiary": 140.0,
    "unclassified": 120.0,
    "residential": 100.0,
    "living_street": 80.0,
}


def sanitize_name(raw):
    s = re.sub(r"[^A-Za-z0-9]+", "_", raw.strip()).strip("_")
    return s[:48] if s else ""


def get_highway_class(hw):
    if isinstance(hw, list):
        hw = hw[0]
    return str(hw or "residential")


def download_graph():
    ox.settings.requests_timeout = 45
    ox.settings.use_cache = True
    ox.settings.overpass_rate_limit = False
    print(f"Downloading OSM drive network for bbox ({SOUTH},{WEST}) -> ({NORTH},{EAST})...", flush=True)
    try:
        # OSMnx >= 2.0 signature: bbox=(left, bottom, right, top)
        G = ox.graph_from_bbox(bbox=(WEST, SOUTH, EAST, NORTH), network_type="drive", simplify=True)
    except TypeError:
        # OSMnx 1.x signature
        G = ox.graph_from_bbox(NORTH, SOUTH, EAST, WEST, network_type="drive", simplify=True)

    # Convert MultiDiGraph -> simple undirected Graph keeping shortest/highest-class edge
    U = nx.Graph()
    for nid, data in G.nodes(data=True):
        U.add_node(nid, **data)

    for u, v, data in G.edges(data=True):
        if u == v:
            continue
        length = float(data.get("length", 50.0))
        if U.has_edge(u, v) and U[u][v]["length"] <= length:
            continue
        # Ensure polyline runs from u -> v
        geom = data.get("geometry")
        if geom is not None:
            coords = [[round(lat, 6), round(lng, 6)] for lng, lat in geom.coords]
        else:
            coords = [
                [round(float(G.nodes[u]["y"]), 6), round(float(G.nodes[u]["x"]), 6)],
                [round(float(G.nodes[v]["y"]), 6), round(float(G.nodes[v]["x"]), 6)],
            ]
        U.add_edge(
            u,
            v,
            length=max(5.0, length),
            highway=get_highway_class(data.get("highway")),
            name=data.get("name"),
            polyline=coords,
        )

    # Keep largest connected component (bidirectional simple graph, no duplicate edges)
    num_cc = nx.number_connected_components(U)
    largest_cc = max(nx.connected_components(U), key=len)
    U = U.subgraph(largest_cc).copy()

    # Optional node cap only if explicitly configured
    if MAX_NODES is not None and U.number_of_nodes() > MAX_NODES:
        ranked = sorted(
            U.nodes(),
            key=lambda n: (U.nodes[n]["y"] - CENTER_LAT) ** 2 + (U.nodes[n]["x"] - CENTER_LNG) ** 2,
        )
        keep = set(ranked[:MAX_NODES])
        U = U.subgraph(keep).copy()
        largest_cc = max(nx.connected_components(U), key=len)
        U = U.subgraph(largest_cc).copy()

    print(
        f"Simplified connected graph: {U.number_of_nodes()} nodes, {U.number_of_edges()} edges "
        f"(raw components: {num_cc}, kept largest: 1)"
    )
    return U


def load_elev_cache():
    if os.path.isfile(CACHE_FILE):
        try:
            with open(CACHE_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except (OSError, json.JSONDecodeError):
            pass
    return {}


def save_elev_cache(cache):
    with open(CACHE_FILE, "w", encoding="utf-8") as f:
        json.dump(cache, f)


def fallback_elev(lat, lng):
    # Plausible Bengaluru elevation model (~882m near Bellandur/Silk Board, higher to NW)
    d_bell = math.hypot((lat - 12.922) * 111.0, (lng - 77.655) * 108.0)
    return round(883.0 + min(42.0, d_bell * 9.5), 1)


def fetch_elevations(U):
    cache = load_elev_cache()
    missing = []
    for nid, data in U.nodes(data=True):
        key = f"{data['y']:.5f},{data['x']:.5f}"
        if key not in cache:
            missing.append((key, float(data["y"]), float(data["x"])))

    if missing:
        print(f"Fetching elevation for {len(missing)} uncached nodes via Open-Elevation...")
        batch_size = 150
        for i in range(0, len(missing), batch_size):
            batch = missing[i : i + batch_size]
            payload = {"locations": [{"latitude": lat, "longitude": lng} for _, lat, lng in batch]}
            try:
                resp = requests.post(
                    "https://api.open-elevation.com/api/v1/lookup",
                    json=payload,
                    timeout=15,
                )
                resp.raise_for_status()
                results = resp.json().get("results", [])
                for (key, _, _), res in zip(batch, results):
                    cache[key] = float(res["elevation"])
                save_elev_cache(cache)
                time.sleep(0.25)
            except Exception as exc:
                print(f"Warning: Open-Elevation batch failed ({exc}); using terrain fallback for remaining.")
                for key, lat, lng in batch:
                    cache[key] = fallback_elev(lat, lng)
                save_elev_cache(cache)

    elevs = {}
    for nid, data in U.nodes(data=True):
        key = f"{data['y']:.5f},{data['x']:.5f}"
        elevs[nid] = float(cache.get(key, fallback_elev(data["y"], data["x"])))
    return elevs


def pick_shelters(U, elevs):
    candidates = set()
    ox.settings.requests_timeout = 12
    try:
        tags = {"amenity": ["hospital", "school", "college", "clinic"]}
        try:
            pois = ox.features_from_bbox(bbox=(WEST, SOUTH, EAST, NORTH), tags=tags)
        except TypeError:
            pois = ox.features_from_bbox(NORTH, SOUTH, EAST, WEST, tags=tags)

        node_coords = [(nid, float(d["y"]), float(d["x"])) for nid, d in U.nodes(data=True)]
        for _, row in pois.iterrows():
            geom = row.geometry
            if geom is None:
                continue
            c = geom.centroid
            plat, plng = float(c.y), float(c.x)
            nearest = min(node_coords, key=lambda item: (item[1] - plat) ** 2 + (item[2] - plng) ** 2)[0]
            candidates.add(nearest)
    except Exception as exc:
        print(f"Warning: OSM shelter POI query failed ({exc}); picking highest-ground nodes.")

    sorted_cands = sorted(candidates, key=lambda n: elevs[n], reverse=True)
    shelters = list(sorted_cands[:4])
    if len(shelters) < 4:
        by_elev = sorted(U.nodes(), key=lambda n: elevs[n], reverse=True)
        for n in by_elev:
            if n not in shelters:
                shelters.append(n)
            if len(shelters) == 4:
                break
    return set(shelters)


def build_node_names(U, id_map):
    used = set()
    names = {}
    for osm_id, idx in id_map.items():
        streets = []
        for nbr in U.neighbors(osm_id):
            nm = U[osm_id][nbr].get("name")
            if isinstance(nm, list):
                nm = nm[0]
            if nm:
                clean = sanitize_name(str(nm))
                if clean and clean not in streets:
                    streets.append(clean)
        base = "_&_".join(streets[:2])[:48] if streets else f"node_{idx}"
        if not base:
            base = f"node_{idx}"
        candidate = base
        suffix = 2
        while candidate in used:
            candidate = f"{base[:42]}_{suffix}"
            suffix += 1
        used.add(candidate)
        names[osm_id] = candidate
    return names


def main():
    U = download_graph()
    elevs = fetch_elevations(U)
    shelters = pick_shelters(U, elevs)

    osm_nodes = list(U.nodes())
    id_map = {osm_id: idx for idx, osm_id in enumerate(osm_nodes)}
    names = build_node_names(U, id_map)

    min_elev = min(elevs.values())
    max_elev = max(elevs.values())
    elev_span = max(1.0, max_elev - min_elev)
    cos_lat = math.cos(math.radians(CENTER_LAT))

    node_lines = []
    for osm_id in osm_nodes:
        idx = id_map[osm_id]
        lat = float(U.nodes[osm_id]["y"])
        lng = float(U.nodes[osm_id]["x"])
        x_m = (lng - WEST) * 111320.0 * cos_lat
        y_m = (lat - SOUTH) * 110540.0
        ev = elevs[osm_id]
        is_sh = 1 if osm_id in shelters else 0
        if is_sh:
            risk = 12.0
        else:
            norm = (ev - min_elev) / elev_span
            risk = round(95.0 - norm * 75.0, 1)
        node_lines.append(
            f"{idx} {names[osm_id]} {x_m:.1f} {y_m:.1f} {ev:.1f} {risk:.1f} {is_sh} {lat:.6f} {lng:.6f}"
        )

    edge_lines = []
    geom_roads = []
    for u, v, data in U.edges(data=True):
        ui, vi = id_map[u], id_map[v]
        hw = data["highway"]
        length_m = float(data["length"])
        spd = SPEED_BY_CLASS.get(hw, 30.0)
        cap = CAP_BY_CLASS.get(hw, 120.0)
        edge_lines.append(f"{ui} {vi} {length_m:.1f} {spd:.1f} {cap:.1f}")
        geom_roads.append({
            "u": ui,
            "v": vi,
            "road_class": hw,
            "length_m": round(length_m, 1),
            "speed_kmph": spd,
            "capacity": cap,
            "polyline": data["polyline"],
        })

    with open(OUT_MAP, "w", encoding="utf-8") as f:
        f.write(f"{len(node_lines)} {len(edge_lines)}\n")
        for line in node_lines:
            f.write(line + "\n")
        for line in edge_lines:
            f.write(line + "\n")

    with open(OUT_GEOM, "w", encoding="utf-8") as f:
        json.dump({"roads": geom_roads}, f)

    print(f"Exported {OUT_MAP} ({len(node_lines)} nodes, {len(edge_lines)} edges)")
    print(f"Exported {OUT_GEOM} ({len(geom_roads)} polylines)")
    print("Shelters:", [names[s] for s in shelters])


if __name__ == "__main__":
    main()
