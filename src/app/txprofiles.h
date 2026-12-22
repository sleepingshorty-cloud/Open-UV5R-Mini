/* TX POWER+ storage v1. Keep the 1.1 wire format. A new layout needs a new tag.
 * Rows use little-endian bytes so a ten-byte stride needs no aligned loads. */
#ifndef APP_TXPROFILES_H
#define APP_TXPROFILES_H

#include <stdint.h>

#define TXPROFILES_V1_TAG 0x47503131u
#define TXPROFILES_COUNT 25u

typedef struct {
	uint8_t id[4], lo[3], hi[3];
} TxProfileRow_t;

typedef TxProfileRow_t TxProfiles_t[TXPROFILES_COUNT];

#ifdef __cplusplus
static_assert(sizeof(TxProfiles_t) == 250, "TX POWER+ v1 record size");
#else
_Static_assert(sizeof(TxProfiles_t) == 250, "TX POWER+ v1 record size");
#endif

static inline uint32_t TXPROFILES_Point(const TxProfileRow_t *row)
{
	uint32_t point = 0;
	for (unsigned i = 0; i < 4; i++)
		point |= (uint32_t)row->id[i] << (8 * i);
	return point;
}

static inline uint16_t TXPROFILES_Get(const TxProfileRow_t *row, unsigned slot)
{
	return row->lo[slot] | (uint16_t)row->hi[slot] << 8;
}

static inline void TXPROFILES_Set(TxProfileRow_t *row, uint32_t point, unsigned slot, uint16_t value)
{
	for (unsigned i = 0; i < 4; i++)
		row->id[i] = (uint8_t)(point >> (8 * i));
	row->lo[slot] = (uint8_t)value;
	row->hi[slot] = (uint8_t)(value >> 8);
}

#endif
