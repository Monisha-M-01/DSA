#include "astar.h"
#include "hazard.h"
#include "heap.h"

#include <float.h>
#include <math.h>
#include <stdlib.h>

/* Realistic Bengaluru monsoon traffic speed caps (km/h) */
#define ARTERIAL_SPEED_THRESHOLD_KMPH 35.0
#define MAX_ARTERIAL_MONSOON_KMPH     18.0  /* ~5.0 m/s */
#define MAX_RESIDENTIAL_MONSOON_KMPH  12.0  /* ~3.33 m/s */
#define NEAR_FLOOD_WINDOW_MIN         15.0
#define NEAR_FLOOD_SLOWDOWN           1.45  /* wet-weather / near-flood slowdown */

/* Effective wet-weather road speed in km/h (capped by road class) */
static double effective_monsoon_speed_kmph(const Edge *e)
{
    double cap = (e->speed_kmph >= ARTERIAL_SPEED_THRESHOLD_KMPH)
                     ? MAX_ARTERIAL_MONSOON_KMPH
                     : MAX_RESIDENTIAL_MONSOON_KMPH;
    return (e->speed_kmph > 0.0 && e->speed_kmph < cap) ? e->speed_kmph : cap;
}

/* Congested, monsoon-adjusted edge travel time in minutes */
static double edge_travel_time(const Edge *e, const double *flood_time, double t_at_u)
{
    double eff_kmph = effective_monsoon_speed_kmph(e);
    double eff_m_per_min = eff_kmph * (1000.0 / 60.0);
    double base_min = (eff_m_per_min > 0.0) ? (e->length_m / eff_m_per_min) : e->travel_time_min;

    /* Modelled convoy load/capacity factor */
    double load_factor = (e->capacity > 0.0) ? (1.0 + e->load / e->capacity) : 1.0;

    /* Extra slowdown when destination junction is within 15 min of flooding */
    double flood_factor = 1.0;
    if (flood_time && flood_time[e->to] < INF_TIME * 0.5) {
        double rem = flood_time[e->to] - t_at_u;
        if (rem >= 0.0 && rem <= NEAR_FLOOD_WINDOW_MIN) {
            flood_factor = NEAR_FLOOD_SLOWDOWN;
        }
    }

    return base_min * load_factor * flood_factor;
}

/* Return 1 if undirected edge (u, v) is an interior edge of penalty_path */
static int is_penalized_interior_edge(int u, int v, const int *penalty_path, int penalty_len)
{
    if (!penalty_path || penalty_len < 4) {
        return 0;
    }
    /* Interior edges: indices [1 .. penalty_len-3] -> (path[i], path[i+1]) */
    for (int i = 1; i + 2 < penalty_len; i++) {
        int a = penalty_path[i];
        int b = penalty_path[i + 1];
        if ((u == a && v == b) || (u == b && v == a)) {
            return 1;
        }
    }
    return 0;
}

/* Compute global max monsoon road speed (m/min) and min coordinate-to-metre scale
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
            double spd = effective_monsoon_speed_kmph(e) * (1000.0 / 60.0);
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

/* Admissible heuristic: min Euclidean monsoon travel time to target(s) */
static double heuristic_to_targets(const Graph *g, int v,
                                   const int *targets, int n_targets,
                                   double max_speed, double min_scale)
{
    if (max_speed <= 0.0 || min_scale <= 0.0 || n_targets <= 0) {
        return 0.0;
    }

    double best_dist = DBL_MAX;
    double vx = g->nodes[v].x;
    double vy = g->nodes[v].y;
    for (int i = 0; i < n_targets; i++) {
        int s = targets[i];
        double d = hypot(g->nodes[s].x - vx, g->nodes[s].y - vy);
        if (d < best_dist) {
            best_dist = d;
        }
    }

    return (best_dist * min_scale) / max_speed;
}

static EvacResult search_evac(const Graph *g, int start, int dest_id,
                              const double *flood_time, int use_heuristic,
                              const int *penalty_path, int penalty_len,
                              double penalty_mult)
{
    EvacResult res = {0, -1, NULL, 0, 0.0, 0.0, DBL_MAX, 0};

    if (!g || start < 0 || start >= g->n) {
        return res;
    }
    if (dest_id < -1 || dest_id >= g->n) {
        return res;
    }

    /* If start zone is already flooded at t = 0, no ground evacuation possible */
    if (flood_time && flood_time[start] <= 0.0) {
        return res;
    }
    /* If explicit destination is already flooded at t = 0, reject immediately */
    if (dest_id >= 0 && flood_time && flood_time[dest_id] <= 0.0) {
        return res;
    }

    double max_speed = 0.0, min_scale = 0.0;
    int *targets = NULL;
    int n_targets = 0;
    if (use_heuristic) {
        compute_heuristic_params(g, &max_speed, &min_scale);
        targets = malloc((size_t)(dest_id >= 0 ? 1 : g->n) * sizeof(int));
        if (targets) {
            if (dest_id >= 0) {
                targets[n_targets++] = dest_id;
            } else {
                for (int i = 0; i < g->n; i++) {
                    if (g->nodes[i].is_shelter) {
                        targets[n_targets++] = i;
                    }
                }
            }
        }
    }

    double *t_at    = malloc((size_t)g->n * sizeof(double));
    double *dist_at = malloc((size_t)g->n * sizeof(double));
    double *gcost   = malloc((size_t)g->n * sizeof(double));
    int *parent     = malloc((size_t)g->n * sizeof(int));
    int *closed     = calloc((size_t)g->n, sizeof(int));
    if (!t_at || !dist_at || !gcost || !parent || !closed) {
        free(targets);
        free(t_at);
        free(dist_at);
        free(gcost);
        free(parent);
        free(closed);
        return res;
    }

    for (int i = 0; i < g->n; i++) {
        t_at[i] = INF_TIME;
        dist_at[i] = 0.0;
        gcost[i] = INF_TIME;
        parent[i] = -1;
    }

    MinHeap pq;
    heap_init(&pq, g->n);

    t_at[start] = 0.0;
    dist_at[start] = 0.0;
    gcost[start] = 0.0;
    double h0 = use_heuristic
                    ? heuristic_to_targets(g, start, targets, n_targets,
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

        int reached = (dest_id >= 0) ? (u == dest_id) : (g->nodes[u].is_shelter != 0);
        if (reached) {
            goal = u;
            break;
        }

        for (Edge *e = g->adj[u]; e; e = e->next) {
            if (e->blocked || closed[e->to]) {
                continue;
            }

            double dt = edge_travel_time(e, flood_time, t_at[u]);
            double arrive_v = t_at[u] + dt;

            /* Time-safety check: evacuee must reach v strictly before flood */
            if (flood_time && arrive_v >= flood_time[e->to]) {
                continue;
            }

            double mult = (penalty_mult > 1.0 &&
                           is_penalized_interior_edge(u, e->to, penalty_path, penalty_len))
                              ? penalty_mult
                              : 1.0;
            double cand_g = gcost[u] + dt * mult;

            if (cand_g < gcost[e->to]) {
                gcost[e->to] = cand_g;
                t_at[e->to] = arrive_v;
                dist_at[e->to] = dist_at[u] + e->length_m;
                parent[e->to] = u;
                double h_v = use_heuristic
                                 ? heuristic_to_targets(g, e->to, targets,
                                                        n_targets, max_speed,
                                                        min_scale)
                                 : 0.0;
                heap_push_or_decrease(&pq, e->to, cand_g + h_v);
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
            res.total_distance_m = dist_at[goal];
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
    free(targets);
    free(t_at);
    free(dist_at);
    free(gcost);
    free(parent);
    free(closed);
    return res;
}

EvacResult run_astar_to(const Graph *g, int start, int dest_id,
                        const double *flood_time,
                        const int *penalty_path, int penalty_len,
                        double penalty_mult)
{
    return search_evac(g, start, dest_id, flood_time, 1,
                       penalty_path, penalty_len, penalty_mult);
}

EvacResult run_dijkstra_to(const Graph *g, int start, int dest_id,
                           const double *flood_time)
{
    return search_evac(g, start, dest_id, flood_time, 0, NULL, 0, 1.0);
}

EvacResult run_astar(const Graph *g, int start, const double *flood_time)
{
    return run_astar_to(g, start, -1, flood_time, NULL, 0, 1.0);
}

EvacResult run_dijkstra(const Graph *g, int start, const double *flood_time)
{
    return run_dijkstra_to(g, start, -1, flood_time);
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
