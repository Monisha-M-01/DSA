#ifndef ASTAR_H
#define ASTAR_H

#include "graph.h"

/* Result of an evacuation route search (A* or Dijkstra) */
typedef struct EvacResult {
    int found;               /* 1 if a time-safe route to goal was found, 0 otherwise */
    int shelter_id;          /* destination vertex ID (shelter or custom dest), or -1 */
    int *path;               /* array of vertex IDs from start to shelter_id */
    int path_len;            /* number of vertices in path */
    double total_distance_m; /* total actual traversed road-edge distance in metres */
    double total_time;       /* total true (unpenalized) travel time in minutes */
    double min_slack;        /* min(flood_time[v] - arrive_v) along path (DBL_MAX if dry) */
    int nodes_visited;       /* number of vertices popped/expanded during search */
} EvacResult;

/* Predictive A* search from start to dest_id (or nearest reachable shelter if dest_id < 0).
 * Skips any edge u->v where evacuee arrival >= flood_time[v].
 * If penalty_path is non-NULL (len = penalty_len), interior edges along that path
 * incur a search-cost multiplier (penalty_mult) to discover an alternate corridor,
 * while total_time reports the true unpenalized travel time. */
EvacResult run_astar_to(const Graph *g, int start, int dest_id,
                        const double *flood_time,
                        const int *penalty_path, int penalty_len,
                        double penalty_mult);

/* Plain Dijkstra baseline (h = 0) from start to dest_id (or nearest shelter if dest_id < 0). */
EvacResult run_dijkstra_to(const Graph *g, int start, int dest_id,
                           const double *flood_time);

/* Backward-compatible nearest-shelter wrappers */
EvacResult run_astar(const Graph *g, int start, const double *flood_time);
EvacResult run_dijkstra(const Graph *g, int start, const double *flood_time);

/* Free dynamically allocated path array inside an EvacResult. */
void evac_result_free(EvacResult *res);

#endif /* ASTAR_H */
