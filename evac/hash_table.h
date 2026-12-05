#ifndef HASH_TABLE_H
#define HASH_TABLE_H

#include <stddef.h>

/* Linked-list node for separate chaining */
typedef struct HashEntry {
    char *key;              /* zone name */
    int value;              /* zone vertex ID */
    struct HashEntry *next; /* next entry in bucket chain */
} HashEntry;

/* Chaining hash table mapping zone name -> vertex ID in O(1) average time */
typedef struct HashTable {
    size_t capacity;        /* number of buckets */
    size_t size;            /* number of stored key-value pairs */
    HashEntry **buckets;    /* array of bucket list heads */
} HashTable;

/* Create a hash table with the given bucket count (defaults to 128 if 0).
 * Returns NULL on allocation failure. */
HashTable *ht_create(size_t capacity);

/* Free all entries, keys, buckets, and the hash table itself. */
void ht_free(HashTable *ht);

/* Insert or update a (name -> id) mapping.
 * Returns 0 on success, -1 on invalid arguments or allocation failure. */
int ht_insert(HashTable *ht, const char *name, int id);

/* Look up a zone name.
 * Returns the associated vertex ID (>= 0) if found, or -1 if not found. */
int ht_lookup(const HashTable *ht, const char *name);

#endif /* HASH_TABLE_H */
