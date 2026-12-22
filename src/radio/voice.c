/* Normal FM audio. Keep TX and RX mutually exclusive, including the
 * compander enable which is shared by the two directions. No flash I/O. */
#include "radio/voice.h"
#include "radio/squelch.h"
#include "radio/radio.h"
#include "driver/bk4819.h"

_Static_assert(sizeof(MicRecord) == 6 && sizeof(RxRecord) == 7 && sizeof(TuneRecord) == 10, "profile v1 sizes");

enum { GAIN, LOW, HIGH, EMPHASIS, DYNAMICS, HPF, FIELDS };
enum { ORIGINAL, CLEAR, THIRD, CUSTOM };
static const int8_t clear[FIELDS] = {0, -2, 3, 1, 0, 1};
static const int8_t punch[FIELDS] = {2, -1, 2, 1, 1, 0};
static const int8_t soft[FIELDS] = {-2, 1, -1, 1, 0, 1};

/* Same coefficients as VARIANT_Filters, in nominal dB order. */
static const uint16_t bass[][2] = {
	{0x935A,0x2EFF}, {0x920B,0x3010}, {0x91C1,0x3040}, {0x9009,0x31A9},
	{0x8F90,0x31F3}, {0x8F46,0x31E7}, {0x8ED8,0x3232}, {0x8D8F,0x3359},
};
static const uint16_t treble[] = {0xFA02,0xF50B,0xE61C,0xDF22,0xD42D,0xCC35};

static VoiceProfiles profiles;
static TuneUndo tuning;
static bool tuned;
static struct { uint16_t prior, mask; uint8_t reg; } undo[8];
static unsigned used;

static bool valid(uint8_t preset, const int8_t *v, unsigned n)
{
	static const int8_t lo[] = {-6, -3, -1, 0, 0, 0};
	static const int8_t hi[] = { 6,  4,  4, 1, 1, 1};
	if (preset > CUSTOM)
		return false;
	for (unsigned i = 0; i < n; i++)
		if (v[i] < lo[i] || v[i] > hi[i])
			return false;
	return true;
}

void VOICE_Load(const VoiceProfiles *p)
{
	VOICE_Off();
	profiles = *p;
	if (!valid(p->mic.preset, p->mic.custom, sizeof p->mic.custom))
		profiles.mic.preset = ORIGINAL;
	if (!valid(p->rx.preset, p->rx.custom, sizeof p->rx.custom))
		profiles.rx.preset = ORIGINAL;
	if (!TUNE_Valid(&p->tuner))
		profiles.tuner.preset = T_ORIGINAL;
}

static bool change(uint8_t reg, uint16_t mask, uint16_t bits)
{
	uint16_t r = BK4819_ReadRegister(reg);
	if (!((r ^ bits) & mask))
		return true;
	if (used >= sizeof undo / sizeof undo[0])
		return false;
	undo[used].reg = reg;
	undo[used].prior = r;
	undo[used++].mask = mask;
	BK4819_WriteRegister(reg, (uint16_t)((r & ~mask) | (bits & mask)));
	return !((BK4819_ReadRegister(reg) ^ bits) & mask);
}

static void restore_eq(void)
{
	bool switch_stuck = false;
	while (used) {
		--used;
		uint8_t reg = undo[used].reg;
		uint16_t m = undo[used].mask;
		uint16_t r = BK4819_ReadRegister(reg);
		/* If the shared enable would not turn off, keep both ratios at
		 * zero instead of enabling a dormant TX compressor on return. */
		uint16_t prior = switch_stuck && (reg == 0x28 || reg == 0x29) ? 0 : undo[used].prior;
		BK4819_WriteRegister(reg, (uint16_t)((r & ~m) | (prior & m)));
		if (reg == 0x31 && !(prior & 8) && (BK4819_ReadRegister(reg) & 8))
			switch_stuck = true;
	}
}

void VOICE_Off(void)
{
	restore_eq();
	if (tuned && !TUNE_Restore(&tuning))
		profiles.tuner.preset = T_ORIGINAL;
	tuned = false;
}

static bool trim(bool tx, int delta, uint16_t chip)
{
	if (!delta)
		return true;
	uint8_t reg = tx ? 0x7D : 0x48;
	unsigned shift = tx ? 0 : 4;
	uint16_t raw = BK4819_ReadRegister(reg);
	int max = tx && (chip != 0x4829 || (raw & 0x40)) ? 31 : 63;
	int g = (raw >> shift) & max;
	if (!g || (!tx && !gVfo.volume))
		return true;
	g += delta;
	g = g > max ? max : g < 1 ? 1 : g;
	return change(reg, (uint16_t)(max << shift), (uint16_t)(g << shift));
}

static bool dynamics(bool tx, bool on)
{
	if (tx) {
		if (!on)
			return change(0x31, 8, 0);
		return change(0x28, 0xC000, 0) && change(0x29, 0xC000, 0x4000) && change(0x31, 8, 8);
	}
	if (BK4819_ReadRegister(0x31) & 8)
		return change(0x28, 0xC000, on ? 0x4000 : 0);
	return !on || (change(0x28, 0xC000, 0x4000) && change(0x29, 0xC000, 0) && change(0x31, 8, 8));
}

static void equalize(bool tx, uint16_t chip)
{
	uint8_t preset = tx ? profiles.mic.preset : profiles.rx.preset;
	if (!preset)
		return;
	const int8_t *v = preset == CLEAR ? clear : preset == THIRD ? (tx ? punch : soft) :
	                  tx ? profiles.mic.custom : profiles.rx.custom;
	const uint16_t *b = bass[v[LOW] + 3];
	uint16_t bypass = v[EMPHASIS] ? 0 : tx ? 1 : 0x100;
	if (!tx && !v[HPF])
		bypass |= 0x400;
	if (!change(tx ? 0x44 : 0x54, 0xFFFF, b[0]) ||
	    !change(tx ? 0x45 : 0x55, 0xFFFF, b[1]) ||
	    !change(tx ? 0x74 : 0x75, 0xFFFF, treble[v[HIGH] + 1]) ||
	    !change(0x2B, tx ? 1 : 0x500, bypass) ||
	    !trim(tx, v[GAIN], chip) || !dynamics(tx, v[DYNAMICS]))
		restore_eq();
}

static bool known(uint16_t chip) { return chip == 0x4819 || chip == 0x4829; }

void VOICE_Receive(void)
{
	if (!profiles.rx.preset && !profiles.tuner.preset)
		return;
	uint16_t chip = BK4819_ReadRegister(0);
	if (!known(chip))
		return;
	equalize(false, chip);
	bool trim = gVfo.squelch && !SQL_Manual(gVfo.squelch);
	tuned = profiles.tuner.preset && TUNE_Apply(&tuning, &profiles.tuner, trim);
}

void VOICE_Transmit(void)
{
	if (profiles.mic.preset) {
		uint16_t chip = BK4819_ReadRegister(0);
		if (known(chip))
			equalize(true, chip);
	}
}

void VOICE_Squelch(uint8_t *open, uint8_t *close)
{
	if (tuned && gVfo.squelch && !SQL_Manual(gVfo.squelch)) {
		int d = TUNE_Values(&profiles.tuner)[T_SQ];
		*open = TUNE_Shift(*open, d);
		*close = TUNE_Shift(*close, d);
	}
}

unsigned VOICE_FadeTicks(void)
{
	return tuned ? TUNE_Values(&profiles.tuner)[T_HOLD] : 10;
}
