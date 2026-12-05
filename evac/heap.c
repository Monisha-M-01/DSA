#include "heap.h"

#include <stdlib.h>

/* =========================================================================
 * Indexed Min-Heap Implementation
 * ========================================================================= */

static void min_swap(MinHeap *h, int i, int j)
{
    int id_i = h->heap[i];
    int id_j = h->heap[j];

    h->heap[i] = id_j;
    h->heap[j] = id_i;
    h->pos[id_j] = i;
    h->pos[id_i] = j;
}

static void min_sift_up(MinHeap *h, int idx)
{
    while (idx > 0) {
        int parent = (idx - 1) / 2;
        if (h->keys[h->heap[idx]] < h->keys[h->heap[parent]]) {
            min_swap(h, idx, parent);
            idx = parent;
        } else {
            break;
        }
    }
}

static void min_sift_down(MinHeap *h, int idx)
{
    while (1) {
        int left = 2 * idx + 1;
        int right = 2 * idx + 2;
        int smallest = idx;

        if (left < h->size &&
            h->keys[h->heap[left]] < h->keys[h->heap[smallest]]) {
            smallest = left;
        }
        if (right < h->size &&
            h->keys[h->heap[right]] < h->keys[h->heap[smallest]]) {
            smallest = right;
        }
        if (smallest != idx) {
            min_swap(h, idx, smallest);
            idx = smallest;
        } else {
            break;
        }
    }
}

void heap_init(MinHeap *h, int cap)
{
    if (!h) {
        return;
    }
    if (cap <= 0) {
        h->heap = NULL;
        h->pos = NULL;
        h->keys = NULL;
        h->size = 0;
        h->cap = 0;
        return;
    }

    h->heap = malloc((size_t)cap * sizeof(int));
    h->pos  = malloc((size_t)cap * sizeof(int));
    h->keys = malloc((size_t)cap * sizeof(double));
    h->size = 0;
    h->cap  = cap;

    if (!h->heap || !h->pos || !h->keys) {
        free(h->heap);
        free(h->pos);
        free(h->keys);
        h->heap = NULL;
        h->pos = NULL;
        h->keys = NULL;
        h->cap = 0;
        return;
    }

    for (int i = 0; i < cap; i++) {
        h->pos[i] = -1;
    }
}

void heap_free(MinHeap *h)
{
    if (!h) {
        return;
    }
    free(h->heap);
    free(h->pos);
    free(h->keys);
    h->heap = NULL;
    h->pos = NULL;
    h->keys = NULL;
    h->size = 0;
    h->cap = 0;
}

void heap_push_or_decrease(MinHeap *h, int id, double key)
{
    if (!h || !h->heap || id < 0 || id >= h->cap) {
        return;
    }

    if (h->pos[id] == -1) {
        int idx = h->size++;
        h->heap[idx] = id;
        h->pos[id] = idx;
        h->keys[id] = key;
        min_sift_up(h, idx);
    } else if (key < h->keys[id]) {
        h->keys[id] = key;
        min_sift_up(h, h->pos[id]);
    }
}

int heap_pop_min(MinHeap *h)
{
    if (!h || h->size == 0) {
        return -1;
    }

    int min_id = h->heap[0];
    h->pos[min_id] = -1;
    h->size--;

    if (h->size > 0) {
        int last_id = h->heap[h->size];
        h->heap[0] = last_id;
        h->pos[last_id] = 0;
        min_sift_down(h, 0);
    }

    return min_id;
}

int heap_empty(const MinHeap *h)
{
    return (!h || h->size == 0) ? 1 : 0;
}

/* =========================================================================
 * Max-Priority Queue Implementation (Risk Dispatch)
 * ========================================================================= */

static void max_swap(MaxPQ *pq, int i, int j)
{
    MaxPQItem tmp = pq->data[i];
    pq->data[i] = pq->data[j];
    pq->data[j] = tmp;
}

static void max_sift_up(MaxPQ *pq, int idx)
{
    while (idx > 0) {
        int parent = (idx - 1) / 2;
        if (pq->data[idx].risk > pq->data[parent].risk) {
            max_swap(pq, idx, parent);
            idx = parent;
        } else {
            break;
        }
    }
}

static void max_sift_down(MaxPQ *pq, int idx)
{
    while (1) {
        int left = 2 * idx + 1;
        int right = 2 * idx + 2;
        int largest = idx;

        if (left < pq->size &&
            pq->data[left].risk > pq->data[largest].risk) {
            largest = left;
        }
        if (right < pq->size &&
            pq->data[right].risk > pq->data[largest].risk) {
            largest = right;
        }
        if (largest != idx) {
            max_swap(pq, idx, largest);
            idx = largest;
        } else {
            break;
        }
    }
}

void maxpq_init(MaxPQ *pq, int cap)
{
    if (!pq) {
        return;
    }
    if (cap <= 0) {
        cap = 16;
    }
    pq->data = malloc((size_t)cap * sizeof(MaxPQItem));
    pq->size = 0;
    pq->cap = pq->data ? cap : 0;
}

void maxpq_free(MaxPQ *pq)
{
    if (!pq) {
        return;
    }
    free(pq->data);
    pq->data = NULL;
    pq->size = 0;
    pq->cap = 0;
}

int maxpq_push(MaxPQ *pq, int id, double risk)
{
    if (!pq) {
        return -1;
    }

    if (pq->size == pq->cap) {
        int new_cap = (pq->cap > 0) ? pq->cap * 2 : 16;
        MaxPQItem *grown = realloc(pq->data, (size_t)new_cap * sizeof(MaxPQItem));
        if (!grown) {
            return -1;
        }
        pq->data = grown;
        pq->cap = new_cap;
    }

    int idx = pq->size++;
    pq->data[idx].id = id;
    pq->data[idx].risk = risk;
    max_sift_up(pq, idx);
    return 0;
}

int maxpq_pop_max(MaxPQ *pq, double *out_risk)
{
    if (!pq || pq->size == 0) {
        return -1;
    }

    MaxPQItem top = pq->data[0];
    if (out_risk) {
        *out_risk = top.risk;
    }

    pq->size--;
    if (pq->size > 0) {
        pq->data[0] = pq->data[pq->size];
        max_sift_down(pq, 0);
    }

    return top.id;
}

int maxpq_peek_id(const MaxPQ *pq)
{
    if (!pq || pq->size == 0) {
        return -1;
    }
    return pq->data[0].id;
}

int maxpq_empty(const MaxPQ *pq)
{
    return (!pq || pq->size == 0) ? 1 : 0;
}
