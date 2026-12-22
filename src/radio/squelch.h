/* Radio-wide RSSI thresholds. Channels still select their usual level, 0..9.
 * Zero in a row follows calibration and RX TUNER. Manual values are absolute. */
#ifndef RADIO_SQUELCH_H
#define RADIO_SQUELCH_H

#include <stdint.h>

#define SQL_LEVELS 9u
#define SQL_MIN_RAW 60u                 /* -130 dBm at half a dB per count from -160 */
#define SQL_VALUES 112u                 /* AUTO then -130.0 .. -75.0 dBm */
#define SQL_GAPS 12u                    /* 0.5 .. 6.0 dB */
typedef struct {
	uint8_t open[SQL_LEVELS];           /* index 0 is level 1 */
	uint8_t gap;                        /* index 0 is 0.5 dB */
} SqlLevels_t;
extern SqlLevels_t gSqlLevels;

static inline uint8_t SQL_Manual(unsigned level)
{
	if (!level || level > SQL_LEVELS)
		return 0;
	uint8_t v = gSqlLevels.open[level - 1u];
	return v && v < SQL_VALUES ? (uint8_t)(SQL_MIN_RAW + v - 1u) : 0;
}

#endif
