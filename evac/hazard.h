#ifndef HAZARD_H
#define HAZARD_H

#include <float.h>
#include "graph.h"

#define FLOOD_BASE_SPEED 11.5  /* m/min (~690 m/hr realistic urban backwater pooling) */
#define SLOPE_K          4.0   /* how strongly slope changes speed */
#define MIN_MULT         0.2   /* uphill backwater slows down */
#define MAX_MULT         2.0   /* downhill floods rush, capped realistically */
#define INF_TIME         DBL_MAX

/* Compute the minute at which the flood hazard reaches each node v.
 * sources[0..ns-1] are the origin node IDs starting at t = 0.
 * flood_time must be an array of size g->n. */
void compute_flood_times(const Graph *g, const int *sources, int ns,
                         double *flood_time);

#endif /* HAZARD_H */
