#include "hash_table.h"

#include <stdlib.h>
#include <string.h>

#define DEFAULT_HT_CAPACITY 128

/* djb2 string hash function */
static unsigned long hash_str(const char *str)
{
    unsigned long hash = 5381;
    int c;
    while ((c = (unsigned char)*str++) != '\0') {
        hash = ((hash << 5) + hash) + (unsigned long)c; /* hash * 33 + c */
    }
    return hash;
}

/* Portable C11 string duplication (avoids POSIX strdup dependency) */
static char *dup_str(const char *s)
{
    size_t len = strlen(s) + 1;
    char *copy = malloc(len);
    if (copy) {
        memcpy(copy, s, len);
    }
    return copy;
}

HashTable *ht_create(size_t capacity)
{
    if (capacity == 0) {
        capacity = DEFAULT_HT_CAPACITY;
    }

    HashTable *ht = malloc(sizeof(HashTable));
    if (!ht) {
        return NULL;
    }

    ht->capacity = capacity;
    ht->size = 0;
    ht->buckets = calloc(capacity, sizeof(HashEntry *));
    if (!ht->buckets) {
        free(ht);
        return NULL;
    }

    return ht;
}

void ht_free(HashTable *ht)
{
    if (!ht) {
        return;
    }

    if (ht->buckets) {
        for (size_t i = 0; i < ht->capacity; i++) {
            HashEntry *curr = ht->buckets[i];
            while (curr) {
                HashEntry *next = curr->next;
                free(curr->key);
                free(curr);
                curr = next;
            }
        }
        free(ht->buckets);
    }

    free(ht);
}

int ht_insert(HashTable *ht, const char *name, int id)
{
    if (!ht || !name) {
        return -1;
    }

    size_t idx = (size_t)(hash_str(name) % ht->capacity);

    /* Update existing entry if key is already present */
    for (HashEntry *curr = ht->buckets[idx]; curr; curr = curr->next) {
        if (strcmp(curr->key, name) == 0) {
            curr->value = id;
            return 0;
        }
    }

    /* Otherwise prepend a new entry to the bucket chain */
    HashEntry *entry = malloc(sizeof(HashEntry));
    if (!entry) {
        return -1;
    }

    entry->key = dup_str(name);
    if (!entry->key) {
        free(entry);
        return -1;
    }

    entry->value = id;
    entry->next = ht->buckets[idx];
    ht->buckets[idx] = entry;
    ht->size++;

    return 0;
}

int ht_lookup(const HashTable *ht, const char *name)
{
    if (!ht || !name) {
        return -1;
    }

    size_t idx = (size_t)(hash_str(name) % ht->capacity);
    for (HashEntry *curr = ht->buckets[idx]; curr; curr = curr->next) {
        if (strcmp(curr->key, name) == 0) {
            return curr->value;
        }
    }

    return -1;
}
