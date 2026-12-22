/* TX POWER+ settings and the POWER shortcut. Frequencies are in 10 Hz. */
#ifndef RADIO_TXPOWER_H
#define RADIO_TXPOWER_H

#include <stdbool.h>
#include <stdint.h>
#include "module/feature.h"
#include "radio/radio.h"

#define TXPOWER_FEATURE_REV 1u
#define TXPOWER_LOCKED 0xFFFFu
#define TXPOWER_LOW_BIT 0x80000000u

/* SYS_FEATURE_TXPOWER, revision 1. Point = TX frequency in 10 Hz with bit 31 for LOW.
 * A setting packs bias in 7..0, Gain 2 in 10..8 and Gain 1 in 13..11.
 * info returns the calibrated limit and reports the active override through its
 * pointer. 0 means channel power, 0xFFFF means a different point. apply(0, 0) clears it. */
typedef struct {
	uint16_t size, rev;
	uint32_t (*info)(uint32_t *active);
	bool (*apply)(uint32_t point, unsigned setting);
} TxPowerFeature_t;

static inline uint32_t TXPOWER_Point(uint32_t freq, bool low)
{
	return freq | (low ? TXPOWER_LOW_BIT : 0u);
}

/* The two common amateur ranges in txlock.c. Reuse the v1 HIGH rows
 * measured at 145 and 435 MHz. These are storage keys, never tuning targets. */
static inline uint32_t TXPOWER_Band(uint32_t f)
{
	if (f >= 14400000u && f < 14600000u)
		return 14500000u;
	if (f >= 43000000u && f < 44000000u)
		return 43500000u;
	return 0;
}

/* L, M and H from the measurements in docs/TX-POWER.md. The key is
 * TXPOWER_Band(f). P always uses this radio's calibrated HIGH output. */
static inline const uint16_t *TXPOWER_Defaults(uint32_t band)
{
	static const uint16_t vhf[] = { 0x0101, 0x0501, 0x3FCD };
	static const uint16_t uhf[] = { 0x0158, 0x0578, 0x3FCD };

	return band == 14500000u ? vhf : band == 43500000u ? uhf : 0;
}

/* Check fields separately. Control bits belong to the system. */
static inline bool TXPOWER_Valid(unsigned setting, unsigned limit)
{
	return setting < 0x4000u && (setting & 255u) && (setting & 255u) <= (limit & 255u) &&
	       (setting & 0x0700u) <= (limit & 0x0700u) && (setting & 0x3800u) <= (limit & 0x3800u);
}

/* System side. Only the UI assigns letters and messages. */
typedef enum {
	TXPOWER_CHANNEL, TXPOWER_SLOT1, TXPOWER_SLOT2, TXPOWER_SLOT3, TXPOWER_MAXIMUM,
	TXPOWER_CUSTOM, TXPOWER_MISMATCH, TXPOWER_INVALID, TXPOWER_DUPLICATE, TXPOWER_REFUSED
} TxPowerResult_t;

extern const TxPowerFeature_t RADIO_TXPOWER;
uint32_t RADIO_TxPoint(void);
TxPowerResult_t RADIO_PowerState(const Vfo_t *vfo);
void RADIO_LoadPower(Vfo_t *vfo, unsigned slot, const uint16_t levels[3]);
TxPowerResult_t RADIO_SelectPower(unsigned slot, const uint16_t levels[3]);
TxPowerResult_t RADIO_NextPower(const uint16_t levels[3]);

#endif
