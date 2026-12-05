#ifndef GRAPH_H
#define GRAPH_H

#define MAX_NAME_LEN 64

/* Represents a city zone or intersection */
typedef struct Node {
    int id;
    char name[MAX_NAME_LEN];
    double x;
    double y;
    double elev;        /* elevation in metres */
    double risk;        /* hazard/urgency risk score */
    int is_shelter;     /* 1 if designated safe shelter, 0 otherwise */
    double lat;         /* WGS84 latitude (0.0 if planar-only map) */
    double lng;         /* WGS84 longitude (0.0 if planar-only map) */
} Node;

/* Directed edge in the adjacency list (undirected roads add two edges) */
typedef struct Edge {
    int id;                 /* undirected road ID [0..m-1] */
    int to;                 /* destination node id */
    double length_m;        /* road length in metres */
    double speed_kmph;      /* speed limit in km/h */
    double travel_time_min; /* base travel time in minutes = length / speed */
    double capacity;        /* road capacity */
    double load;            /* current traffic load for congestion */
    int blocked;            /* 1 if road is blocked/collapsed, 0 otherwise */
    struct Edge *next;      /* next edge in adjacency list */
} Edge;

/* Weighted adjacency list graph */
typedef struct Graph {
    int n;          /* number of vertices (zones) */
    int m;          /* number of undirected edges (roads) */
    Node *nodes;    /* array of n nodes, indexed by id [0..n-1] */
    Edge **adj;     /* array of n adjacency list heads */
} Graph;

/* Allocate an empty graph with n nodes. Returns NULL on allocation failure. */
Graph *graph_create(int n);

/* Free all memory associated with the graph (nodes, edges, and struct). */
void graph_free(Graph *g);

/* Add an undirected road between u and v (inserts both u->v and v->u).
 * Returns 0 on success, -1 on invalid arguments or allocation failure. */
int graph_add_edge(Graph *g, int u, int v, double length_m,
                   double speed_kmph, double capacity);

/* Load a city map from a text file in the format:
 *   line 1: N M
 *   next N lines: id name x y elev risk is_shelter
 *   next M lines: u v length_m speed_kmph capacity
 * Returns a newly allocated Graph, or NULL on error. */
Graph *graph_load(const char *filename);

#endif /* GRAPH_H */
