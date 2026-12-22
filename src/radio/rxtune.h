/* RX TUNER v1. The web app includes this file too. All frequencies are
 * relative to the channel's existing narrow/wide mode (REG_43 bit 5). */
#ifndef RADIO_RXTUNE_H
#define RADIO_RXTUNE_H

#include <stdbool.h>
#include <stdint.h>
#include "driver/bk4819.h"

#define TUNE_TAG 0x314E5452u  /* RTN1 */
enum { T_ORIGINAL, T_DX, T_CITY, T_NARROW, T_CUSTOM };
enum { T_FIX, T_LNA, T_MIX, T_PGA, T_BW, T_WEAK, T_AFC, T_SQ, T_HOLD, T_FIELDS };
typedef struct { int8_t v[T_FIELDS]; } TuneValues;
typedef struct { uint8_t preset; TuneValues custom; } TuneRecord;

static const TuneValues tune_defaults[] = {
	/* fixed gain, LNA, mixer, PGA, normal BW, weak BW, AFC, SQL (0.5 dB), fade (10 ms) */
	{{0, 6, 3, 6, -1, -1, 1,  0, 10}},
	{{0, 6, 3, 6, -1,  1, 1, -4, 20}},
	{{1, 4, 3, 6, -1, -1, 1,  0, 10}},
	{{0, 6, 3, 6,  2,  0, 1,  0, 10}},
};
static const int8_t tune_min[] = {0, 0, 0, 0, -1, -1, 0, -12,  3};
static const int8_t tune_max[] = {1, 7, 3, 7,  7,  7, 1,  12, 30};

static inline bool TUNE_Valid(const TuneRecord *p)
{
	if (p->preset > T_CUSTOM)
		return false;
	for (unsigned i = 0; i < T_FIELDS; i++)
		if (p->custom.v[i] < tune_min[i] || p->custom.v[i] > tune_max[i])
			return false;
	return true;
}

static inline const int8_t *TUNE_Values(const TuneRecord *p)
{
	return p->preset == T_CUSTOM ? p->custom.v : tune_defaults[p->preset].v;
}

static inline uint8_t TUNE_Shift(uint8_t value, int shift)
{
	int n = value + shift;
	return (uint8_t)(n < 0 ? 0 : n > 255 ? 255 : n);
}

/* Index 3 is the manual gain entry. Restore the switch before the table.
 * Keep the other bits of shared registers, including TX bandwidth. */
enum { T_GAIN_REG, T_MODE_REG, T_FILTER_REG, T_AFC_REG, T_SQL_REG, T_REGS };
static const uint8_t tune_regs[] = {0x13, 0x7E, 0x43, 0x73, 0x78};
static const uint16_t tune_masks[] = {0x03FF, 0xF000, 0x7E00, 0x0010, 0xFFFF};
typedef struct { uint16_t prev[T_REGS]; uint8_t changed; } TuneUndo;

static inline bool TUNE_Restore(TuneUndo *undo)
{
	bool ok = true;
	for (int i = T_REGS - 1; i >= 0; i--) {
		if (!(undo->changed & (1u << i)))
			continue;
		uint16_t m = tune_masks[i], r = BK4819_ReadRegister(tune_regs[i]);
		BK4819_WriteRegister(tune_regs[i], (uint16_t)((r & ~m) | (undo->prev[i] & m)));
		if ((BK4819_ReadRegister(tune_regs[i]) ^ undo->prev[i]) & m)
			ok = false;
	}
	undo->changed = 0;
	return ok;
}

/* Once after the radio has set its FM bandwidth and squelch. */
static inline bool TUNE_Apply(TuneUndo *undo, const TuneRecord *p, bool sql)
{
	if (!p->preset)
		return true;
	if (!TUNE_Valid(p))
		return false;
	const int8_t *v = TUNE_Values(p);
	for (int i = 0; i < T_REGS; i++) {
		uint16_t r = BK4819_ReadRegister(tune_regs[i]), n = r;
		switch (i) {
		case T_GAIN_REG:
			if (v[T_FIX])
				n = (uint16_t)((r & ~0x3FFu) | 0x300 | (v[T_LNA] << 5) | (v[T_MIX] << 3) | v[T_PGA]);
			break;
		case T_MODE_REG:
			if (v[T_FIX])
				n = (uint16_t)((r & 0x0FFFu) | 0xB000);
			break;
		case T_FILTER_REG:
			if (v[T_BW] >= 0)
				n = (uint16_t)((n & ~0x7000u) | (v[T_BW] << 12));
			if (v[T_WEAK] >= 0)
				n = (uint16_t)((n & ~0x0E00u) | (v[T_WEAK] << 9));
			break;
		case T_AFC_REG:
			n = (uint16_t)((r & ~0x10u) | (v[T_AFC] ? 0 : 0x10));
			break;
		case T_SQL_REG:
			if (sql && v[T_SQ])
				n = (uint16_t)((TUNE_Shift(r >> 8, v[T_SQ]) << 8) | TUNE_Shift((uint8_t)r, v[T_SQ]));
			break;
		}
		if (n == r)
			continue;
		undo->prev[i] = r;
		undo->changed |= 1u << i;
		BK4819_WriteRegister(tune_regs[i], n);
		if ((BK4819_ReadRegister(tune_regs[i]) ^ n) & tune_masks[i]) {
			TUNE_Restore(undo);
			return false;
		}
	}
	return true;
}
#endif
