#ifndef ASTAR_H
#define ASTAR_H

#include "graph.h"

/* Result of an evacuation route search (A* or Dijkstra) */
typedef struct EvacResult {
    int found;          /* 1 if a time-safe route to a shelter was found, 0 otherwise */
    int shelter_id;     /* destination shelter vertex ID, or -1 if not found */
    int *path;          /* array of vertex IDs from start to shelter_id */
    int path_len;       /* number of vertices in path */
    double total_time;  /* total congested travel time in minutes */
    double min_slack;   /* min(flood_time[v] - arrive_v) along path (DBL_MAX if dry) */
    int nodes_visited;  /* number of vertices popped/expanded during search */
} EvacResult;

/* Predictive A* search from start to the nearest reachable shelter.
 * Skips any edge u->v where evacuee arrival >= flood_time[v].
 * flood_time may be NULL if no hazard is active. */
EvacResult run_astar(const Graph *g, int start, const double *flood_time);

/* Plain Dijkstra baseline (h = 0) with the same time-safety and congestion rules. */
EvacResult run_dijkstra(const Graph *g, int start, const double *flood_time);

/* Free dynamically allocated path array inside an EvacResult. */
void evac_result_free(EvacResult *res);

#endif /* ASTAR_H */
