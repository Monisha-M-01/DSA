#ifndef HEAP_H
#define HEAP_H

/* -------------------------------------------------------------------------
 * Indexed Min-Heap (for Dijkstra / A* / Hazard propagation)
 * Supports O(log V) insert, decrease-key, and extract-min.
 * ------------------------------------------------------------------------- */
typedef struct MinHeap {
    int *heap;      /* binary heap storing vertex IDs [0..size-1] */
    int *pos;       /* pos[id] = index in heap[], or -1 if not in heap */
    double *keys;   /* keys[id] = current priority key for vertex id */
    int size;       /* current number of items in heap */
    int cap;        /* maximum vertex ID capacity (valid IDs: 0..cap-1) */
} MinHeap;

/* Initialize an indexed min-heap for vertex IDs in [0, cap - 1]. */
void heap_init(MinHeap *h, int cap);

/* Free internal arrays allocated by heap_init. */
void heap_free(MinHeap *h);

/* Insert vertex id with priority key, or decrease its key if already present
 * with a larger key. */
void heap_push_or_decrease(MinHeap *h, int id, double key);

/* Remove and return the vertex ID with the minimum key, or -1 if empty. */
int heap_pop_min(MinHeap *h);

/* Return 1 if the min-heap is empty, 0 otherwise. */
int heap_empty(const MinHeap *h);

/* -------------------------------------------------------------------------
 * Max-Priority Queue (for risk-ordered evacuation dispatch)
 * Orders evacuation requests so highest-risk zones are routed first.
 * ------------------------------------------------------------------------- */
typedef struct MaxPQItem {
    int id;         /* zone/vertex ID */
    double risk;    /* risk priority score (higher = more urgent) */
} MaxPQItem;

typedef struct MaxPQ {
    MaxPQItem *data;
    int size;
    int cap;
} MaxPQ;

/* Initialize a max-priority queue with initial capacity cap. */
void maxpq_init(MaxPQ *pq, int cap);

/* Free internal array allocated by maxpq_init. */
void maxpq_free(MaxPQ *pq);

/* Push a zone ID and its risk score onto the queue (auto-resizes if full).
 * Returns 0 on success, -1 on allocation failure. */
int maxpq_push(MaxPQ *pq, int id, double risk);

/* Remove and return the zone ID with the highest risk score (or -1 if empty).
 * If out_risk is non-NULL, stores the popped item's risk score there. */
int maxpq_pop_max(MaxPQ *pq, double *out_risk);

/* Return the zone ID with the highest risk score without removing it (-1 if empty). */
int maxpq_peek_id(const MaxPQ *pq);

/* Return 1 if the max-priority queue is empty, 0 otherwise. */
int maxpq_empty(const MaxPQ *pq);

#endif /* HEAP_H */
