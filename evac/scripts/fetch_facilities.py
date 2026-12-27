#!/usr/bin/env python3
"""Fetch real OpenStreetMap public infrastructure POIs inside the 5x5 km
EvacMaps study area and snap each POI to its nearest graph junction node.

NEVER invents locations and NEVER marks schools/hospitals as verified shelters.
Exports evac/facilities.json for hypothetical Tarjan bridge impact analysis.
"""

import json
import math
import os
import osmnx as ox

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAP_FILE = os.path.join(BASE_DIR, "city_map.txt")
OUT_FILE = os.path.join(BASE_DIR, "facilities.json")


def haversine_m(lat1, lng1, lat2, lng2):
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def load_graph_nodes():
    with open(MAP_FILE, "r", encoding="utf-8") as f:
        lines = [ln.strip() for ln in f if ln.strip()]
    n = int(lines[0].split()[0])
    nodes = []
    for i in range(1, 1 + n):
        parts = lines[i].split()
        if len(parts) >= 9:
            nodes.append({
                "id": int(parts[0]),
                "name": parts[1],
                "lat": float(parts[7]),
                "lng": float(parts[8]),
            })
    return nodes


def fetch_pois(bbox, tags, category):
    west, south, east, north = bbox
    try:
        gdf = ox.features_from_bbox(bbox=(west, south, east, north), tags=tags)
    except Exception as exc:
        print(f"Note: OSM query for {category} returned none or failed: {exc}")
        return []
    out = []
    for _, row in gdf.iterrows():
        geom = row.geometry
        if geom is None:
            continue
        c = geom.centroid
        lat, lng = float(c.y), float(c.x)
        if not (south <= lat <= north and west <= lng <= east):
            continue
        name = row.get("name")
        if name is None or (isinstance(name, float) and math.isnan(name)):
            name = f"Unnamed {category}"
        out.append({
            "name": str(name).strip()[:80],
            "category": category,
            "lat": round(lat, 6),
            "lng": round(lng, 6),
            "source": "OpenStreetMap",
        })
    return out


def main():
    nodes = load_graph_nodes()
    lats = [n["lat"] for n in nodes]
    lngs = [n["lng"] for n in nodes]
    south, north = min(lats), max(lats)
    west, east = min(lngs), max(lngs)
    bbox = (west, south, east, north)

    ox.settings.requests_timeout = 30
    ox.settings.use_cache = True

    raw = []
    raw.extend(fetch_pois(bbox, {"amenity": ["hospital", "clinic"]}, "hospital_clinic"))
    raw.extend(fetch_pois(bbox, {"amenity": ["school", "college"]}, "school_college"))
    raw.extend(fetch_pois(bbox, {"amenity": ["fire_station", "police"]}, "emergency_service"))
    raw.extend(fetch_pois(bbox, {"aeroway": ["helipad"]}, "helipad"))

    # Snap each real POI to nearest graph node (max 300 m)
    snapped = []
    seen = set()
    for p in raw:
        best = min(nodes, key=lambda n: (n["lat"] - p["lat"]) ** 2 + (n["lng"] - p["lng"]) ** 2)
        d_m = haversine_m(p["lat"], p["lng"], best["lat"], best["lng"])
        if d_m > 300.0:
            continue
        dedup = (p["category"], p["name"].lower(), best["id"])
        if dedup in seen:
            continue
        seen.add(dedup)
        snapped.append({
            **p,
            "node_id": best["id"],
            "node_name": best["name"],
            "snap_m": round(d_m, 1),
        })

    counts = {}
    for item in snapped:
        counts[item["category"]] = counts.get(item["category"], 0) + 1

    payload = {
        "source": "OpenStreetMap (real POIs snapped to graph nodes)",
        "verified_shelters_note": "No manually verified government emergency shelters are bundled; schools/hospitals are NOT assumed to be shelters.",
        "verified_shelters": [],
        "counts": counts,
        "facilities": snapped,
    }
    with open(OUT_FILE, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)
    print(f"Exported {len(snapped)} real OSM facilities to {OUT_FILE}: {counts}")


if __name__ == "__main__":
    main()
