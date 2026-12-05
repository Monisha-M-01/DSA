/* hazard.c  --  Multi-Source Dijkstra flood spread, elevation-aware. */
#include "hazard.h"
#include "heap.h"

/* Minutes for flood to travel along edge u -> v.
 * Downhill (dz < 0) -> faster. Uphill (dz > 0) -> slower.
 * Directional on purpose: u->v and v->u get different times. */
static double flood_edge_time(const Graph *g, int u, const Edge *e)
{
    double dz    = g->nodes[e->to].elev - g->nodes[u].elev;
    double slope = dz / e->length_m;
    double mult  = 1.0 - SLOPE_K * slope;
    if (mult < MIN_MULT) mult = MIN_MULT;
    if (mult > MAX_MULT) mult = MAX_MULT;
    return e->length_m / (FLOOD_BASE_SPEED * mult);
}

void compute_flood_times(const Graph *g, const int *sources, int ns,
                         double *flood_time)
{
    if (!g || !flood_time || g->n <= 0) {
        return;
    }

    MinHeap h;
    heap_init(&h, g->n);

    for (int i = 0; i < g->n; i++) {
        flood_time[i] = INF_TIME;
    }

    for (int i = 0; i < ns; i++) {
        int s = sources[i];
        if (s >= 0 && s < g->n) {
            flood_time[s] = 0.0;
            heap_push_or_decrease(&h, s, 0.0);
        }
    }

    while (!heap_empty(&h)) {
        int u = heap_pop_min(&h);
        for (Edge *e = g->adj[u]; e; e = e->next) {
            if (e->blocked) {
                continue;
            }
            double nt = flood_time[u] + flood_edge_time(g, u, e);
            if (nt < flood_time[e->to]) {
                flood_time[e->to] = nt;
                heap_push_or_decrease(&h, e->to, nt);
            }
        }
    }

    heap_free(&h);
}
