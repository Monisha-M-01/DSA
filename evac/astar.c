#include "astar.h"
#include "hazard.h"
#include "heap.h"

#include <float.h>
#include <math.h>
#include <stdlib.h>

/* Congested edge travel time: base * (1 + load / capacity) */
static double edge_travel_time(const Edge *e)
{
    double factor = (e->capacity > 0.0) ? (1.0 + e->load / e->capacity) : 1.0;
    return e->travel_time_min * factor;
}

/* Compute global max road speed (m/min) and min coordinate-to-metre scale
 * so that Euclidean distance * min_scale / max_speed is strictly admissible. */
static void compute_heuristic_params(const Graph *g, double *out_max_speed,
                                     double *out_min_scale)
{
    double max_speed = 0.0;
    double min_scale = DBL_MAX;

    for (int u = 0; u < g->n; u++) {
        for (Edge *e = g->adj[u]; e; e = e->next) {
            if (e->blocked) {
                continue;
            }
            double spd = e->speed_kmph * (1000.0 / 60.0);
            if (spd > max_speed) {
                max_speed = spd;
            }
            double dx = g->nodes[e->to].x - g->nodes[u].x;
            double dy = g->nodes[e->to].y - g->nodes[u].y;
            double euclid = hypot(dx, dy);
            if (euclid > 1e-9) {
                double scale = e->length_m / euclid;
                if (scale < min_scale) {
                    min_scale = scale;
                }
            }
        }
    }

    *out_max_speed = max_speed;
    *out_min_scale = (min_scale == DBL_MAX) ? 0.0 : min_scale;
}

/* Admissible heuristic: min Euclidean travel time to any shelter */
static double heuristic_to_shelter(const Graph *g, int v,
                                   const int *shelters, int n_shelters,
                                   double max_speed, double min_scale)
{
    if (max_speed <= 0.0 || min_scale <= 0.0 || n_shelters <= 0) {
        return 0.0;
    }

    double best_dist = DBL_MAX;
    double vx = g->nodes[v].x;
    double vy = g->nodes[v].y;
    for (int i = 0; i < n_shelters; i++) {
        int s = shelters[i];
        double d = hypot(g->nodes[s].x - vx, g->nodes[s].y - vy);
        if (d < best_dist) {
            best_dist = d;
        }
    }

    return (best_dist * min_scale) / max_speed;
}

static EvacResult search_evac(const Graph *g, int start,
                              const double *flood_time, int use_heuristic)
{
    EvacResult res = {0, -1, NULL, 0, 0.0, DBL_MAX, 0};

    if (!g || start < 0 || start >= g->n) {
        return res;
    }

    /* If start zone is already flooded at t = 0, no ground evacuation possible */
    if (flood_time && flood_time[start] <= 0.0) {
        return res;
    }

    double max_speed = 0.0, min_scale = 0.0;
    int *shelters = NULL;
    int n_shelters = 0;
    if (use_heuristic) {
        compute_heuristic_params(g, &max_speed, &min_scale);
        shelters = malloc((size_t)g->n * sizeof(int));
        if (shelters) {
            for (int i = 0; i < g->n; i++) {
                if (g->nodes[i].is_shelter) {
                    shelters[n_shelters++] = i;
                }
            }
        }
    }

    double *t_at = malloc((size_t)g->n * sizeof(double));
    int *parent  = malloc((size_t)g->n * sizeof(int));
    int *closed  = calloc((size_t)g->n, sizeof(int));
    if (!t_at || !parent || !closed) {
        free(shelters);
        free(t_at);
        free(parent);
        free(closed);
        return res;
    }

    for (int i = 0; i < g->n; i++) {
        t_at[i] = INF_TIME;
        parent[i] = -1;
    }

    MinHeap pq;
    heap_init(&pq, g->n);

    t_at[start] = 0.0;
    double h0 = use_heuristic
                    ? heuristic_to_shelter(g, start, shelters, n_shelters,
                                           max_speed, min_scale)
                    : 0.0;
    heap_push_or_decrease(&pq, start, h0);

    int goal = -1;

    while (!heap_empty(&pq)) {
        int u = heap_pop_min(&pq);
        if (closed[u]) {
            continue;
        }
        closed[u] = 1;
        res.nodes_visited++;

        if (g->nodes[u].is_shelter) {
            goal = u;
            break;
        }

        for (Edge *e = g->adj[u]; e; e = e->next) {
            if (e->blocked || closed[e->to]) {
                continue;
            }

            double arrive_v = t_at[u] + edge_travel_time(e);

            /* Time-safety check: evacuee must reach v strictly before flood */
            if (flood_time && arrive_v >= flood_time[e->to]) {
                continue;
            }

            if (arrive_v < t_at[e->to]) {
                t_at[e->to] = arrive_v;
                parent[e->to] = u;
                double h_v = use_heuristic
                                 ? heuristic_to_shelter(g, e->to, shelters,
                                                        n_shelters, max_speed,
                                                        min_scale)
                                 : 0.0;
                heap_push_or_decrease(&pq, e->to, arrive_v + h_v);
            }
        }
    }

    if (goal != -1) {
        int len = 0;
        for (int curr = goal; curr != -1; curr = parent[curr]) {
            len++;
        }

        res.path = malloc((size_t)len * sizeof(int));
        if (res.path) {
            res.found = 1;
            res.shelter_id = goal;
            res.path_len = len;
            res.total_time = t_at[goal];

            double min_slack = DBL_MAX;
            int idx = len - 1;
            for (int curr = goal; curr != -1; curr = parent[curr]) {
                res.path[idx--] = curr;
                if (flood_time && flood_time[curr] < INF_TIME) {
                    double slack = flood_time[curr] - t_at[curr];
                    if (slack < min_slack) {
                        min_slack = slack;
                    }
                }
            }
            res.min_slack = min_slack;
        }
    }

    heap_free(&pq);
    free(shelters);
    free(t_at);
    free(parent);
    free(closed);
    return res;
}

EvacResult run_astar(const Graph *g, int start, const double *flood_time)
{
    return search_evac(g, start, flood_time, 1);
}

EvacResult run_dijkstra(const Graph *g, int start, const double *flood_time)
{
    return search_evac(g, start, flood_time, 0);
}

void evac_result_free(EvacResult *res)
{
    if (!res) {
        return;
    }
    free(res->path);
    res->path = NULL;
    res->path_len = 0;
    res->found = 0;
}
