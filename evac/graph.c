#include "graph.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

Graph *graph_create(int n)
{
    if (n <= 0) {
        return NULL;
    }

    Graph *g = malloc(sizeof(Graph));
    if (!g) {
        return NULL;
    }

    g->n = n;
    g->m = 0;
    g->nodes = calloc((size_t)n, sizeof(Node));
    g->adj = calloc((size_t)n, sizeof(Edge *));

    if (!g->nodes || !g->adj) {
        free(g->nodes);
        free(g->adj);
        free(g);
        return NULL;
    }

    return g;
}

void graph_free(Graph *g)
{
    if (!g) {
        return;
    }

    if (g->adj) {
        for (int i = 0; i < g->n; i++) {
            Edge *curr = g->adj[i];
            while (curr) {
                Edge *next = curr->next;
                free(curr);
                curr = next;
            }
        }
        free(g->adj);
    }

    free(g->nodes);
    free(g);
}

/* Helper to prepend a single directed edge u -> v */
static int add_directed_edge(Graph *g, int edge_id, int u, int v,
                             double length_m, double speed_kmph,
                             double travel_time_min, double capacity)
{
    Edge *e = malloc(sizeof(Edge));
    if (!e) {
        return -1;
    }

    e->id = edge_id;
    e->to = v;
    e->length_m = length_m;
    e->speed_kmph = speed_kmph;
    e->travel_time_min = travel_time_min;
    e->capacity = capacity;
    e->load = 0.0;
    e->blocked = 0;
    e->next = g->adj[u];
    g->adj[u] = e;

    return 0;
}

int graph_add_edge(Graph *g, int u, int v, double length_m,
                   double speed_kmph, double capacity)
{
    if (!g || u < 0 || u >= g->n || v < 0 || v >= g->n) {
        return -1;
    }
    if (length_m <= 0.0 || speed_kmph <= 0.0) {
        return -1;
    }

    /* Convert speed from km/h to m/min: 1 km/h = 1000 / 60 m/min */
    double speed_m_per_min = speed_kmph * (1000.0 / 60.0);
    double travel_time_min = length_m / speed_m_per_min;
    int edge_id = g->m;

    if (add_directed_edge(g, edge_id, u, v, length_m, speed_kmph,
                          travel_time_min, capacity) != 0) {
        return -1;
    }
    if (add_directed_edge(g, edge_id, v, u, length_m, speed_kmph,
                          travel_time_min, capacity) != 0) {
        /* Roll back the u -> v edge on partial failure */
        Edge *first = g->adj[u];
        g->adj[u] = first->next;
        free(first);
        return -1;
    }

    g->m++;
    return 0;
}

Graph *graph_load(const char *filename)
{
    if (!filename) {
        return NULL;
    }

    FILE *fp = fopen(filename, "r");
    if (!fp) {
        fprintf(stderr, "Error: cannot open map file '%s'\n", filename);
        return NULL;
    }

    int n = 0, m = 0;
    if (fscanf(fp, "%d %d", &n, &m) != 2 || n <= 0 || m < 0) {
        fprintf(stderr, "Error: invalid header (N M) in '%s'\n", filename);
        fclose(fp);
        return NULL;
    }

    Graph *g = graph_create(n);
    if (!g) {
        fprintf(stderr, "Error: failed to allocate graph for %d nodes\n", n);
        fclose(fp);
        return NULL;
    }

    /* Read N nodes: id name x y elev risk is_shelter [lat lng] */
    char line[512];
    /* Consume remainder of header line */
    if (!fgets(line, sizeof(line), fp)) {
        /* ignore if header was already at newline */
    }
    for (int i = 0; i < n; i++) {
        int id = -1, is_shelter = 0;
        char name[MAX_NAME_LEN];
        double x = 0.0, y = 0.0, elev = 0.0, risk = 0.0;
        double lat = 0.0, lng = 0.0;

        while (fgets(line, sizeof(line), fp)) {
            int cols = sscanf(line, "%d %63s %lf %lf %lf %lf %d %lf %lf",
                              &id, name, &x, &y, &elev, &risk, &is_shelter,
                              &lat, &lng);
            if (cols <= 0) {
                continue; /* skip blank lines */
            }
            if (cols != 7 && cols != 9) {
                fprintf(stderr, "Error: malformed node line %d in '%s'\n",
                        i + 1, filename);
                graph_free(g);
                fclose(fp);
                return NULL;
            }
            break;
        }

        if (id < 0 || id >= n) {
            fprintf(stderr, "Error: node id %d out of range [0, %d)\n", id, n);
            graph_free(g);
            fclose(fp);
            return NULL;
        }

        g->nodes[id].id = id;
        snprintf(g->nodes[id].name, MAX_NAME_LEN, "%s", name);
        g->nodes[id].x = x;
        g->nodes[id].y = y;
        g->nodes[id].elev = elev;
        g->nodes[id].risk = risk;
        g->nodes[id].is_shelter = is_shelter ? 1 : 0;
        g->nodes[id].lat = lat;
        g->nodes[id].lng = lng;
    }

    /* Read M undirected roads: u v length_m speed_kmph capacity */
    for (int i = 0; i < m; i++) {
        int u = -1, v = -1;
        double length_m = 0.0, speed_kmph = 0.0, capacity = 0.0;

        if (fscanf(fp, "%d %d %lf %lf %lf",
                   &u, &v, &length_m, &speed_kmph, &capacity) != 5) {
            fprintf(stderr, "Error: malformed edge line %d in '%s'\n",
                    i + 1, filename);
            graph_free(g);
            fclose(fp);
            return NULL;
        }

        if (graph_add_edge(g, u, v, length_m, speed_kmph, capacity) != 0) {
            fprintf(stderr, "Error: invalid edge (%d -> %d) on line %d\n",
                    u, v, i + 1);
            graph_free(g);
            fclose(fp);
            return NULL;
        }
    }

    fclose(fp);
    return g;
}
