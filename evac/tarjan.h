#ifndef TARJAN_H
#define TARJAN_H

#include "graph.h"

/* Represents a single-point-of-failure bridge road */
typedef struct Bridge {
    int u;              /* endpoint on the main/parent DFS side */
    int v;              /* endpoint on the isolated/subtree side */
    int edge_id;        /* undirected road ID */
    int cutoff_nodes;   /* number of nodes in v's subtree cut off if broken */
} Bridge;

typedef struct BridgeList {
    Bridge *items;
    int count;
    int cap;
} BridgeList;

/* Run Tarjan's Bridge-Finding DFS in O(V + E) time.
 * Skips parent edge by edge_id (correctly handles parallel edges)
 * and computes subtree_size (cutoff_nodes) for each bridge. */
BridgeList find_bridges(const Graph *g);

/* Free memory allocated inside BridgeList. */
void bridge_list_free(BridgeList *bl);

#endif /* TARJAN_H */
