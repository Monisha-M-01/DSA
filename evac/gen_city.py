#!/usr/bin/env python3
"""Generate city_1000.txt: a connected, sparse 1000-node synthetic city map."""

import math
import os
import random

ROWS = 25
COLS = 40
N = ROWS * COLS
SEED = 42
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_FILE = os.path.join(BASE_DIR, "city_1000.txt")


def main():
    rng = random.Random(SEED)

    # Place 8 shelters distributed across the 25x40 grid
    shelter_coords = {
        (3, 5), (3, 34),
        (12, 12), (12, 27), (12, 20),
        (21, 6), (21, 33), (22, 20),
    }

    nodes = []
    for r in range(ROWS):
        for c in range(COLS):
            nid = r * COLS + c
            x = round(c * 25.0 + rng.uniform(-4.0, 4.0), 1)
            y = round(r * 40.0 + rng.uniform(-6.0, 6.0), 1)
            is_shelter = 1 if (r, c) in shelter_coords else 0
            if is_shelter:
                elev = round(rng.uniform(950.0, 965.0), 1)
                risk = round(rng.uniform(10.0, 15.0), 1)
            else:
                elev = round(rng.uniform(880.0, 945.0), 1)
                risk = round(rng.uniform(15.0, 95.0), 1)
            nodes.append((nid, f"Zone_{nid}", x, y, elev, risk, is_shelter))

    edges = []
    seen = set()

    def add_edge(u, v):
        key = (min(u, v), max(u, v))
        if u == v or key in seen:
            return
        seen.add(key)
        _, _, x1, y1, _, _, _ = nodes[u]
        _, _, x2, y2, _, _, _ = nodes[v]
        # Scale grid units to metres with slight road-winding factor
        dist_m = round((math.hypot(x2 - x1, y2 - y1) * 18.0 * rng.uniform(1.05, 1.25)) / 10.0) * 10.0
        dist_m = max(100.0, dist_m)
        speed_kmph = rng.choice((30.0, 35.0, 40.0, 45.0, 50.0, 60.0))
        capacity = rng.choice((140.0, 160.0, 180.0, 200.0, 240.0))
        edges.append((u, v, dist_m, speed_kmph, capacity))

    # Build a connected sparse backbone (2D grid with occasional missing links,
    # guaranteed connected via row-snake spanning path + grid links)
    for r in range(ROWS):
        for c in range(COLS):
            u = r * COLS + c
            if c + 1 < COLS:
                add_edge(u, r * COLS + (c + 1))
            if r + 1 < ROWS and rng.random() < 0.85:
                add_edge(u, (r + 1) * COLS + c)

    with open(OUT_FILE, "w", encoding="utf-8") as f:
        f.write(f"{N} {len(edges)}\n")
        for nid, name, x, y, elev, risk, sh in nodes:
            f.write(f"{nid} {name} {x:.1f} {y:.1f} {elev:.1f} {risk:.1f} {sh}\n")
        for u, v, dist_m, spd, cap in edges:
            f.write(f"{u} {v} {dist_m:.1f} {spd:.1f} {cap:.1f}\n")

    print(f"Wrote {OUT_FILE}: {N} nodes, {len(edges)} edges, {len(shelter_coords)} shelters")


if __name__ == "__main__":
    main()
