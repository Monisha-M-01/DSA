#include "tarjan.h"

#include <stdlib.h>

typedef struct TarjanState {
    const Graph *g;
    int *disc;
    int *low;
    int timer;
    BridgeList *bridges;
} TarjanState;

static void add_bridge(BridgeList *bl, int u, int v, int edge_id,
                       int cutoff_nodes)
{
    if (bl->count == bl->cap) {
        int new_cap = (bl->cap > 0) ? bl->cap * 2 : 16;
        Bridge *grown = realloc(bl->items, (size_t)new_cap * sizeof(Bridge));
        if (!grown) {
            return;
        }
        bl->items = grown;
        bl->cap = new_cap;
    }

    bl->items[bl->count].u = u;
    bl->items[bl->count].v = v;
    bl->items[bl->count].edge_id = edge_id;
    bl->items[bl->count].cutoff_nodes = cutoff_nodes;
    bl->count++;
}

static void tarjan_dfs(TarjanState *st, int u, int parent_edge_id)
{
    st->disc[u] = st->low[u] = st->timer++;

    for (Edge *e = st->g->adj[u]; e; e = e->next) {
        if (e->blocked) {
            continue;
        }
        /* Skip the exact undirected edge we arrived on (handles parallel edges) */
        if (e->id == parent_edge_id) {
            continue;
        }

        int v = e->to;
        if (st->disc[v] != -1) {
            if (st->disc[v] < st->low[u]) {
                st->low[u] = st->disc[v];
            }
        } else {
            tarjan_dfs(st, v, e->id);
            if (st->low[v] < st->low[u]) {
                st->low[u] = st->low[v];
            }
            if (st->low[v] > st->disc[u]) {
                add_bridge(st->bridges, u, v, e->id, 0);
            }
        }
    }
}

/* Multi-source BFS from all shelters, skipping skip_edge_id.
 * Returns the number of nodes that can reach at least one shelter. */
static int count_shelter_reachable(const Graph *g, int skip_edge_id,
                                   int *queue, unsigned char *vis)
{
    for (int i = 0; i < g->n; i++) {
        vis[i] = 0;
    }

    int head = 0, tail = 0;
    for (int i = 0; i < g->n; i++) {
        if (g->nodes[i].is_shelter) {
            vis[i] = 1;
            queue[tail++] = i;
        }
    }

    while (head < tail) {
        int u = queue[head++];
        for (Edge *e = g->adj[u]; e; e = e->next) {
            if (e->blocked || e->id == skip_edge_id) {
                continue;
            }
            if (!vis[e->to]) {
                vis[e->to] = 1;
                queue[tail++] = e->to;
            }
        }
    }
    return tail;
}

static int cmp_bridge_desc(const void *a, const void *b)
{
    const Bridge *ba = (const Bridge *)a;
    const Bridge *bb = (const Bridge *)b;
    if (bb->cutoff_nodes != ba->cutoff_nodes) {
        return bb->cutoff_nodes - ba->cutoff_nodes;
    }
    return ba->edge_id - bb->edge_id;
}

BridgeList find_bridges(const Graph *g)
{
    BridgeList bl = {NULL, 0, 0};
    if (!g || g->n <= 0) {
        return bl;
    }

    int *disc = malloc((size_t)g->n * sizeof(int));
    int *low = malloc((size_t)g->n * sizeof(int));
    int *queue = malloc((size_t)g->n * sizeof(int));
    unsigned char *vis = malloc((size_t)g->n * sizeof(unsigned char));
    if (!disc || !low || !queue || !vis) {
        free(disc);
        free(low);
        free(queue);
        free(vis);
        return bl;
    }

    for (int i = 0; i < g->n; i++) {
        disc[i] = -1;
        low[i] = -1;
    }

    TarjanState st = {g, disc, low, 0, &bl};
    for (int i = 0; i < g->n; i++) {
        if (disc[i] == -1) {
            tarjan_dfs(&st, i, -1);
        }
    }

    /* Compute how many nodes lose access to ALL shelters if each bridge breaks */
    int baseline = count_shelter_reachable(g, -1, queue, vis);
    for (int i = 0; i < bl.count; i++) {
        int without_bridge = count_shelter_reachable(g, bl.items[i].edge_id,
                                                     queue, vis);
        int lost = baseline - without_bridge;
        bl.items[i].cutoff_nodes = (lost > 0) ? lost : 0;
    }

    if (bl.count > 1) {
        qsort(bl.items, (size_t)bl.count, sizeof(Bridge), cmp_bridge_desc);
    }

    free(disc);
    free(low);
    free(queue);
    free(vis);
    return bl;
}

void bridge_list_free(BridgeList *bl)
{
    if (!bl) {
        return;
    }
    free(bl->items);
    bl->items = NULL;
    bl->count = 0;
    bl->cap = 0;
}
