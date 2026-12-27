#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "astar.h"
#include "graph.h"
#include "hash_table.h"
#include "hazard.h"
#include "heap.h"
#include "tarjan.h"

#define CONVOY_LOAD 40.0

typedef struct RouteRecord {
    int from_id;
    char label[24];
    EvacResult astar;
    int dijkstra_nodes;
    EvacResult unsafe_dijk;
    double unsafe_flood_min;
} RouteRecord;

static long long now_us(void)
{
    struct timespec ts;
    timespec_get(&ts, TIME_UTC);
    return (long long)ts.tv_sec * 1000000LL + (long long)(ts.tv_nsec / 1000LL);
}

static void json_print_str(const char *s)
{
    putchar('"');
    for (; *s; s++) {
        if (*s == '"' || *s == '\\') {
            putchar('\\');
        }
        putchar(*s);
    }
    putchar('"');
}

static void print_error_json(const char *msg)
{
    printf("{\"error\": ");
    json_print_str(msg);
    printf("}\n");
}

/* Add convoy load along the chosen path so later convoys see congestion */
static void add_convoy_load(Graph *g, const EvacResult *res, double load)
{
    if (!res->found || res->path_len < 2) {
        return;
    }
    for (int i = 0; i + 1 < res->path_len; i++) {
        int u = res->path[i];
        int v = res->path[i + 1];
        for (Edge *e = g->adj[u]; e; e = e->next) {
            if (e->to == v && !e->blocked) {
                e->load += load;
                break;
            }
        }
    }
}

static void print_full_json(const Graph *g,
                            const double *flood_time,
                            const RouteRecord *routes, int n_routes,
                            const int *airlift_ids, int n_airlift,
                            const BridgeList *bridges,
                            long long exec_time_us)
{
    printf("{\n");

    /* 1. flood_times: {zone: min} */
    printf("  \"flood_times\": {");
    if (flood_time) {
        int first = 1;
        for (int i = 0; i < g->n; i++) {
            if (flood_time[i] < INF_TIME * 0.5) {
                printf("%s", first ? "\n" : ",\n");
                first = 0;
                printf("    ");
                json_print_str(g->nodes[i].name);
                printf(": %.2f", flood_time[i]);
            }
        }
        if (!first) {
            printf("\n  ");
        }
    }
    printf("},\n");

    /* 2. routes */
    printf("  \"routes\": [");
    for (int i = 0; i < n_routes; i++) {
        const RouteRecord *r = &routes[i];
        printf("%s\n    {\n", (i == 0) ? "" : ",");
        printf("      \"from\": ");
        json_print_str(g->nodes[r->from_id].name);
        printf(",\n      \"from_id\": %d,\n", r->from_id);
        printf("      \"label\": ");
        json_print_str(r->label);
        printf(",\n      \"to_id\": %d,\n", r->astar.shelter_id);
        printf("      \"to\": ");
        json_print_str(g->nodes[r->astar.shelter_id].name);
        printf(",\n      \"to_shelter\": ");
        json_print_str(g->nodes[r->astar.shelter_id].name);
        printf(",\n      \"is_shelter\": %s,\n",
               g->nodes[r->astar.shelter_id].is_shelter ? "true" : "false");
        printf("      \"found\": true,\n");
        printf("      \"path\": [");
        for (int j = 0; j < r->astar.path_len; j++) {
            if (j > 0) {
                printf(", ");
            }
            json_print_str(g->nodes[r->astar.path[j]].name);
        }
        printf("],\n      \"distance_m\": %.1f,\n      \"time_min\": %.2f,\n",
               r->astar.total_distance_m, r->astar.total_time);
        if (r->astar.min_slack < INF_TIME * 0.5) {
            printf("      \"slack_min\": %.2f,\n", r->astar.min_slack);
        } else {
            printf("      \"slack_min\": null,\n");
        }
        printf("      \"astar_nodes\": %d,\n", r->astar.nodes_visited);
        printf("      \"dijkstra_nodes\": %d", r->dijkstra_nodes);
        if (r->unsafe_dijk.found && r->unsafe_flood_min < INF_TIME * 0.5) {
            printf(",\n      \"unsafe_flood_min\": %.2f,\n", r->unsafe_flood_min);
            printf("      \"unsafe_path\": [");
            for (int j = 0; j < r->unsafe_dijk.path_len; j++) {
                if (j > 0) printf(", ");
                json_print_str(g->nodes[r->unsafe_dijk.path[j]].name);
            }
            printf("]\n");
        } else {
            printf("\n");
        }
        printf("    }");
    }
    if (n_routes > 0) {
        printf("\n  ");
    }
    printf("],\n");

    /* 3. airlift */
    printf("  \"airlift\": [");
    for (int i = 0; i < n_airlift; i++) {
        if (i > 0) {
            printf(", ");
        }
        json_print_str(g->nodes[airlift_ids[i]].name);
    }
    printf("],\n");

    /* 4. bridges */
    printf("  \"bridges\": [");
    if (bridges) {
        for (int i = 0; i < bridges->count; i++) {
            Bridge b = bridges->items[i];
            printf("%s\n    {\"u\": %d, \"v\": %d, \"cut_off_count\": %d}",
                   (i == 0) ? "" : ",", b.u, b.v, b.cutoff_nodes);
        }
        if (bridges->count > 0) {
            printf("\n  ");
        }
    }
    printf("],\n");

    /* 5. exec_time_us */
    printf("  \"exec_time_us\": %lld\n", exec_time_us);
    printf("}\n");
}

static HashTable *build_zone_table(const Graph *g)
{
    HashTable *ht = ht_create((size_t)(g->n * 2 + 1));
    if (!ht) {
        return NULL;
    }
    for (int i = 0; i < g->n; i++) {
        ht_insert(ht, g->nodes[i].name, g->nodes[i].id);
    }
    return ht;
}

static int paths_equal(const EvacResult *a, const EvacResult *b)
{
    if (!a->found || !b->found || a->path_len != b->path_len) {
        return 0;
    }
    for (int k = 0; k < a->path_len; k++) {
        if (a->path[k] != b->path[k]) {
            return 0;
        }
    }
    return 1;
}

static int run_pipeline(Graph *g,
                        const int *flood_sources, int n_flood,
                        const int *evac_zones, int n_evac,
                        int dest_id,
                        double time_offset,
                        long long t_start_us)
{
    double *flood_time = malloc((size_t)g->n * sizeof(double));
    if (!flood_time) {
        print_error_json("Memory allocation failed for flood_time");
        return 1;
    }

    if (n_flood > 0) {
        compute_flood_times(g, flood_sources, n_flood, flood_time);
        if (time_offset != 0.0) {
            for (int i = 0; i < g->n; i++) {
                if (flood_time[i] < INF_TIME * 0.5) {
                    flood_time[i] -= time_offset;
                    if (flood_time[i] < 0.0) {
                        flood_time[i] = 0.0;
                    }
                }
            }
        }
    } else {
        for (int i = 0; i < g->n; i++) {
            flood_time[i] = INF_TIME;
        }
    }

    /* Push all EVAC zones into MaxPQ ordered by risk */
    MaxPQ pq;
    maxpq_init(&pq, n_evac > 0 ? n_evac : 1);
    for (int i = 0; i < n_evac; i++) {
        int id = evac_zones[i];
        maxpq_push(&pq, id, g->nodes[id].risk);
    }

    RouteRecord *routes = calloc((size_t)(n_evac > 0 ? n_evac * 2 : 1),
                                 sizeof(RouteRecord));
    int *airlift_ids = malloc((size_t)(n_evac > 0 ? n_evac : 1) * sizeof(int));
    if (!routes || !airlift_ids) {
        free(routes);
        free(airlift_ids);
        maxpq_free(&pq);
        free(flood_time);
        print_error_json("Memory allocation failed for routes");
        return 1;
    }

    int n_routes = 0;
    int n_airlift = 0;

    while (!maxpq_empty(&pq)) {
        int zone_id = maxpq_pop_max(&pq, NULL);
        EvacResult astar_res = run_astar_to(g, zone_id, dest_id, flood_time,
                                            NULL, 0, 1.0);
        EvacResult dijk_res = run_dijkstra_to(g, zone_id, dest_id, flood_time);
        EvacResult unsafe_res = (n_flood > 0)
                                    ? run_dijkstra_to(g, zone_id, dest_id, NULL)
                                    : (EvacResult){0, -1, NULL, 0, 0.0, 0.0, INF_TIME, 0};

        if (astar_res.found) {
            /* Compute Alternate route using 2.25x cost penalty on interior edges of Route 1 */
            EvacResult alt_res = run_astar_to(g, zone_id, dest_id, flood_time,
                                              astar_res.path, astar_res.path_len,
                                              2.25);
            int has_alt = alt_res.found && !paths_equal(&astar_res, &alt_res);

            add_convoy_load(g, &astar_res, CONVOY_LOAD);
            routes[n_routes].from_id = zone_id;
            snprintf(routes[n_routes].label, sizeof(routes[n_routes].label), "Safest");
            routes[n_routes].astar = astar_res;
            routes[n_routes].dijkstra_nodes = dijk_res.nodes_visited;

            /* Check if plain shortest path differs from safe path */
            int differs = unsafe_res.found && !paths_equal(&unsafe_res, &astar_res);

            if (differs) {
                double min_ft = INF_TIME;
                for (int k = 0; k < unsafe_res.path_len; k++) {
                    double ft = flood_time[unsafe_res.path[k]];
                    if (ft < min_ft) {
                        min_ft = ft;
                    }
                }
                routes[n_routes].unsafe_dijk = unsafe_res;
                routes[n_routes].unsafe_flood_min = min_ft;
            } else {
                evac_result_free(&unsafe_res);
                routes[n_routes].unsafe_dijk = (EvacResult){0, -1, NULL, 0, 0.0, 0.0, INF_TIME, 0};
                routes[n_routes].unsafe_flood_min = INF_TIME;
            }
            n_routes++;

            if (has_alt) {
                routes[n_routes].from_id = zone_id;
                snprintf(routes[n_routes].label, sizeof(routes[n_routes].label), "Alternate");
                routes[n_routes].astar = alt_res;
                routes[n_routes].dijkstra_nodes = dijk_res.nodes_visited;
                routes[n_routes].unsafe_dijk = (EvacResult){0, -1, NULL, 0, 0.0, 0.0, INF_TIME, 0};
                routes[n_routes].unsafe_flood_min = INF_TIME;
                n_routes++;
            } else {
                evac_result_free(&alt_res);
            }
        } else {
            evac_result_free(&astar_res);
            evac_result_free(&unsafe_res);
            airlift_ids[n_airlift++] = zone_id;
        }
        evac_result_free(&dijk_res);
    }

    long long exec_us = now_us() - t_start_us;

    print_full_json(g, (n_flood > 0) ? flood_time : NULL,
                    routes, n_routes, airlift_ids, n_airlift,
                    NULL, exec_us);

    for (int i = 0; i < n_routes; i++) {
        evac_result_free(&routes[i].astar);
        evac_result_free(&routes[i].unsafe_dijk);
    }
    free(routes);
    free(airlift_ids);
    maxpq_free(&pq);
    free(flood_time);
    return 0;
}

static int contains_id(const int *arr, int count, int id)
{
    for (int i = 0; i < count; i++) {
        if (arr[i] == id) {
            return 1;
        }
    }
    return 0;
}

static void mark_edge_blocked(Graph *g, int bu, int bv)
{
    if (bu >= 0 && bu < g->n && bv >= 0 && bv < g->n) {
        for (Edge *e = g->adj[bu]; e; e = e->next) {
            if (e->to == bv) e->blocked = 1;
        }
        for (Edge *e = g->adj[bv]; e; e = e->next) {
            if (e->to == bu) e->blocked = 1;
        }
    }
}

static int mode_bridges(const char *map_path)
{
    Graph *g = graph_load(map_path);
    if (!g) {
        print_error_json("Failed to load map file");
        return 1;
    }

    char line[256];
    char cmd[32];
    while (fgets(line, sizeof(line), stdin)) {
        if (sscanf(line, "%31s", cmd) != 1) {
            continue;
        }
        if (strcmp(cmd, "END") == 0) {
            break;
        } else if (strcmp(cmd, "BLOCK") == 0) {
            int bu = -1, bv = -1;
            if (sscanf(line, "%*31s %d %d", &bu, &bv) != 2) {
                print_error_json("Malformed BLOCK line");
                graph_free(g);
                return 1;
            }
            mark_edge_blocked(g, bu, bv);
        } else {
            char msg[128];
            snprintf(msg, sizeof(msg), "Unknown command in --bridges mode: %s", cmd);
            print_error_json(msg);
            graph_free(g);
            return 1;
        }
    }

    long long t0 = now_us();
    BridgeList bridges = find_bridges(g);
    long long exec_us = now_us() - t0;

    print_full_json(g, NULL, NULL, 0, NULL, 0, &bridges, exec_us);

    bridge_list_free(&bridges);
    graph_free(g);
    return 0;
}

static int mode_scenario(const char *map_path)
{
    Graph *g = graph_load(map_path);
    if (!g) {
        print_error_json("Failed to load map file");
        return 1;
    }

    HashTable *ht = build_zone_table(g);
    if (!ht) {
        graph_free(g);
        print_error_json("Failed to allocate zone hash table");
        return 1;
    }

    int *flood_sources = malloc((size_t)g->n * sizeof(int));
    int *evac_zones = malloc((size_t)g->n * sizeof(int));
    if (!flood_sources || !evac_zones) {
        free(flood_sources);
        free(evac_zones);
        ht_free(ht);
        graph_free(g);
        print_error_json("Memory allocation failed");
        return 1;
    }

    int n_flood = 0;
    int n_evac = 0;
    int dest_id = -1;
    double time_offset = 0.0;

    char line[256];
    char cmd[32];
    char arg[MAX_NAME_LEN];

    while (fgets(line, sizeof(line), stdin)) {
        if (sscanf(line, "%31s", cmd) != 1) {
            continue;
        }
        if (strcmp(cmd, "END") == 0) {
            break;
        } else if (strcmp(cmd, "FLOOD") == 0) {
            if (sscanf(line, "%*31s %63s", arg) != 1) {
                print_error_json("Malformed FLOOD line");
                goto err;
            }
            int id = ht_lookup(ht, arg);
            if (id < 0) {
                char msg[128];
                snprintf(msg, sizeof(msg), "Unknown FLOOD zone: %s", arg);
                print_error_json(msg);
                goto err;
            }
            if (n_flood < g->n && !contains_id(flood_sources, n_flood, id)) {
                flood_sources[n_flood++] = id;
            }
        } else if (strcmp(cmd, "EVAC") == 0) {
            if (sscanf(line, "%*31s %63s", arg) != 1) {
                print_error_json("Malformed EVAC line");
                goto err;
            }
            int id = ht_lookup(ht, arg);
            if (id < 0) {
                char msg[128];
                snprintf(msg, sizeof(msg), "Unknown EVAC zone: %s", arg);
                print_error_json(msg);
                goto err;
            }
            if (n_evac < g->n && !contains_id(evac_zones, n_evac, id)) {
                evac_zones[n_evac++] = id;
            }
        } else if (strcmp(cmd, "DEST") == 0) {
            if (sscanf(line, "%*31s %63s", arg) != 1) {
                print_error_json("Malformed DEST line");
                goto err;
            }
            int id = ht_lookup(ht, arg);
            if (id < 0) {
                char msg[128];
                snprintf(msg, sizeof(msg), "Unknown DEST zone: %s", arg);
                print_error_json(msg);
                goto err;
            }
            dest_id = id;
        } else if (strcmp(cmd, "TIME") == 0) {
            double t = 0.0;
            if (sscanf(line, "%*31s %lf", &t) != 1) {
                print_error_json("Malformed TIME line");
                goto err;
            }
            time_offset = t;
        } else if (strcmp(cmd, "BLOCK") == 0) {
            int bu = -1, bv = -1;
            if (sscanf(line, "%*31s %d %d", &bu, &bv) != 2) {
                print_error_json("Malformed BLOCK line");
                goto err;
            }
            mark_edge_blocked(g, bu, bv);
        } else {
            char msg[128];
            snprintf(msg, sizeof(msg), "Unknown scenario command: %s", cmd);
            print_error_json(msg);
            goto err;
        }
    }

    long long t0 = now_us();
    int rc = run_pipeline(g, flood_sources, n_flood, evac_zones, n_evac,
                          dest_id, time_offset, t0);

    free(flood_sources);
    free(evac_zones);
    ht_free(ht);
    graph_free(g);
    return rc;

err:
    free(flood_sources);
    free(evac_zones);
    ht_free(ht);
    graph_free(g);
    return 1;
}

static int pick_random_non_shelter(const Graph *g, const int *exclude, int n_ex)
{
    for (int tries = 0; tries < g->n * 4; tries++) {
        int id = rand() % g->n;
        if (g->nodes[id].is_shelter) {
            continue;
        }
        int skip = 0;
        for (int i = 0; i < n_ex; i++) {
            if (exclude[i] == id) {
                skip = 1;
                break;
            }
        }
        if (!skip) {
            return id;
        }
    }
    return -1;
}

static int mode_benchmark(const char *map_path)
{
    Graph *g = graph_load(map_path);
    if (!g) {
        print_error_json("Failed to load benchmark map file");
        return 1;
    }

    srand((unsigned)time(NULL));

    /* 1. Flood from 3 random non-shelter nodes */
    int flood_sources[3];
    int n_flood = 0;
    for (int i = 0; i < 3; i++) {
        int id = pick_random_non_shelter(g, flood_sources, n_flood);
        if (id >= 0) {
            flood_sources[n_flood++] = id;
        }
    }

    double *flood_time = malloc((size_t)g->n * sizeof(double));
    if (!flood_time) {
        graph_free(g);
        print_error_json("Memory allocation failed in benchmark");
        return 1;
    }

    long long t_flood_start = now_us();
    compute_flood_times(g, flood_sources, n_flood, flood_time);
    long long flood_us = now_us() - t_flood_start;

    /* 2. Run 20 random evacuations with A* and Dijkstra */
    int used[23];
    for (int i = 0; i < n_flood; i++) {
        used[i] = flood_sources[i];
    }
    int evac_ids[20];
    int n_evac = 0;
    for (int i = 0; i < 20; i++) {
        int id = pick_random_non_shelter(g, used, n_flood + n_evac);
        if (id >= 0) {
            evac_ids[n_evac] = id;
            used[n_flood + n_evac] = id;
            n_evac++;
        }
    }

    long long astar_total_us = 0;
    long long dijk_total_us = 0;
    long long astar_total_nodes = 0;
    long long dijk_total_nodes = 0;
    int routes_found = 0;

    for (int i = 0; i < n_evac; i++) {
        long long t0 = now_us();
        EvacResult a = run_astar(g, evac_ids[i], flood_time);
        astar_total_us += (now_us() - t0);

        t0 = now_us();
        EvacResult d = run_dijkstra(g, evac_ids[i], flood_time);
        dijk_total_us += (now_us() - t0);

        astar_total_nodes += a.nodes_visited;
        dijk_total_nodes += d.nodes_visited;
        if (a.found) {
            routes_found++;
        }

        evac_result_free(&a);
        evac_result_free(&d);
    }

    double a_avg_us = n_evac ? (double)astar_total_us / n_evac : 0.0;
    double d_avg_us = n_evac ? (double)dijk_total_us / n_evac : 0.0;
    double a_avg_nodes = n_evac ? (double)astar_total_nodes / n_evac : 0.0;
    double d_avg_nodes = n_evac ? (double)dijk_total_nodes / n_evac : 0.0;

    printf("Benchmark '%s' (%d nodes, %d edges)\n", map_path, g->n, g->m);
    printf("  Flood sources (%d): ", n_flood);
    for (int i = 0; i < n_flood; i++) {
        printf("%s%s", g->nodes[flood_sources[i]].name,
               (i + 1 < n_flood) ? ", " : "\n");
    }
    printf("  Flood spread time:  %lld us\n", flood_us);
    printf("  Evacuations run:    %d (%d safe routes, %d airlift)\n",
           n_evac, routes_found, n_evac - routes_found);
    printf("  Predictive A*   -> avg time: %.2f us | avg nodes visited: %.2f\n",
           a_avg_us, a_avg_nodes);
    printf("  Plain Dijkstra  -> avg time: %.2f us | avg nodes visited: %.2f\n",
           d_avg_us, d_avg_nodes);

    free(flood_time);
    graph_free(g);
    return 0;
}

int main(int argc, char **argv)
{
    const char *map_path = NULL;
    int do_bridges = 0;
    int do_scenario = 0;
    const char *bench_path = NULL;

    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--map") == 0 && i + 1 < argc) {
            map_path = argv[++i];
        } else if (strcmp(argv[i], "--bridges") == 0) {
            do_bridges = 1;
        } else if (strcmp(argv[i], "--scenario") == 0) {
            do_scenario = 1;
        } else if (strcmp(argv[i], "--benchmark") == 0 && i + 1 < argc) {
            bench_path = argv[++i];
        } else {
            print_error_json("Invalid or incomplete CLI arguments");
            return 1;
        }
    }

    if (bench_path) {
        return mode_benchmark(bench_path);
    }
    if (map_path && do_bridges) {
        return mode_bridges(map_path);
    }
    if (map_path && do_scenario) {
        return mode_scenario(map_path);
    }

    print_error_json("Usage: evac_engine --map <file> (--bridges | --scenario) | --benchmark <file>");
    return 1;
}
