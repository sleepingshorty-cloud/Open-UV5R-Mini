/* Open-UV5R-Mini: stock channel memory. See store/channels.h. */
#include "store/channels.h"
#include "store/settings.h"
#include "radio/tones.h"
#ifndef CHANNELS_HOST_TEST
#include "driver/extflash.h"
#else
void EXTFLASH_Read(uint32_t addr, uint8_t *buf, uint32_t len);
int  EXTFLASH_Erase4K(uint32_t addr);
int  EXTFLASH_Program(uint32_t addr, const uint8_t *buf, uint32_t len);
#endif

static bool bcd32(const uint8_t *p, uint32_t *out)
{
	uint32_t v = 0;

	for (int i = 3; i >= 0; i--) {
		uint8_t hi = p[i] >> 4, lo = p[i] & 15u;
		if (hi > 9 || lo > 9)
			return false;
		v = v * 100u + hi * 10u + lo;
	}
	*out = v;
	return true;
}

static uint16_t tone(const uint8_t *p)
{
	return TONE_Normalise((uint16_t)(p[0] | p[1] << 8));
}

_Static_assert(sizeof(Channel_t) == 36, "Channel_t: apps built before have this size");

bool CHANNEL_Decode(const uint8_t rec[CHANNEL_SIZE], Channel_t *ch)
{
	int i;

	if (rec[0] == 0xFF || !bcd32(rec, &ch->rx) || ch->rx == 0)
		return false;
	if ((rec[4] & rec[5] & rec[6] & rec[7]) == 0xFF || !bcd32(rec + 4, &ch->tx))
		ch->tx = 0;
	else if (ch->tx == 0)
		ch->tx = ch->rx;                 /* 00 00 00 00 read as simplex */
	ch->rx_tone = tone(rec + 8);
	ch->tx_tone = tone(rec + 10);
	ch->low_power = (rec[14] & 3u) != 0;
	ch->ptt_id = rec[13] & 3u;
	ch->narrow = (rec[15] & 0x40u) != 0;
	ch->scan = (rec[15] & 0x04u) != 0;
	ch->has_ext = (uint8_t)(0x5Au ^ (uint8_t)(rec[16] + rec[17] + rec[18])) == rec[19];
	ch->mode = ch->has_ext ? rec[16] : 0;
	ch->mod = ch->has_ext ? rec[17] & 3u : 0;
	ch->mode_idx = ch->has_ext ? rec[17] >> 2 & 3u : 0;
	ch->step = ch->has_ext ? rec[17] >> 4 : 0;
	ch->squelch = ch->has_ext ? rec[18] & 15u : 0;
	for (i = 0; i < 12 && rec[20 + i] && rec[20 + i] != 0xFF; i++)
		ch->name[i] = (char)(rec[20 + i] >= 0x20 && rec[20 + i] < 0x7F ? rec[20 + i] : '?');
	while (i && ch->name[i - 1] == ' ')   /* CHIRP pads names with spaces: an all-space name is no name */
		i--;
	ch->name[i] = 0;
	return true;
}

/* Only use the upper nibble of our checksummed extension. Stock power
 * remains the fallback for firmware that does not know these codes. */
static uint8_t profile_of(const uint8_t *rec)
{
	unsigned tag = rec[18] >> 4;
	return tag >= 9 ? (uint8_t)(tag - 8) : 0;
}

bool CHANNEL_LoadProfile(uint16_t n, Channel_t *ch, uint8_t *level)
{
	uint8_t rec[CHANNEL_SIZE];

	if (n >= CHANNEL_COUNT)
		return false;
	EXTFLASH_Read((uint32_t)n * CHANNEL_SIZE, rec, sizeof rec);
	if (!CHANNEL_Decode(rec, ch))
		return false;
	if (level)
		*level = ch->has_ext && ch->tx ? profile_of(rec) : 0;
	return true;
}

bool CHANNEL_Load(uint16_t n, Channel_t *ch)
{
	return CHANNEL_LoadProfile(n, ch, 0);
}

/* Bind a suffix to its RX frequency and exact stock name. A legacy programmer changing either makes it stale.
 * CRC32 includes the suffix itself and a format-specific seed; invalid/partial records fall back to 12 chars. */
#if CHANNEL_NAMES16
static uint32_t name_crc(const uint8_t rec[32], const uint8_t tail[4])
{
	uint32_t crc = 0x55494E31u;
	for (unsigned i = 0; i < 20; i++) {
		crc ^= i < 4 ? rec[i] : i < 16 ? rec[16 + i] : tail[i - 16];
		for (unsigned b = 0; b < 8; b++)
			crc = (crc >> 1) ^ (0xEDB88320u & (0u - (crc & 1u)));
	}
	return crc ^ 0xFFFFFFFFu;
}

static bool name_tail(uint16_t n, const uint8_t rec[32], uint8_t tail[8])
{
	EXTFLASH_Read(CHANNEL_NAMES_ADDR + 8u * n, tail, 8);
	for (unsigned i = 20; i < 32; i++)
		if (rec[i] < 32 || rec[i] > 126)
			return false;
	bool ended = false;
	for (unsigned i = 0; i < 4; i++) {
		if (!tail[i]) ended = true;
		else if (ended || tail[i] < 32 || tail[i] > 126) return false;
	}
	uint32_t crc = name_crc(rec, tail);
	return tail[0] && tail[4] == (uint8_t)crc && tail[5] == (uint8_t)(crc >> 8)
	       && tail[6] == (uint8_t)(crc >> 16) && tail[7] == (uint8_t)(crc >> 24);
}
#endif

bool CHANNEL_LoadName(uint16_t n, char name[CHANNEL_NAME_MAX + 1u])
{
	uint8_t rec[32];
	Channel_t ch;
	name[0] = 0;
	if (n >= CHANNEL_COUNT) return false;
	EXTFLASH_Read(32u * n, rec, 32);
	if (!CHANNEL_Decode(rec, &ch)) return false;
	for (unsigned i = 0; i < 13; i++) name[i] = ch.name[i];
#if CHANNEL_NAMES16
	uint8_t tail[8];
	if (name_tail(n, rec, tail)) {
		for (unsigned i = 0; i < 12; i++) name[i] = (char)rec[20 + i];
		for (unsigned i = 0; i < 4; i++) name[12 + i] = (char)tail[i];
		name[16] = 0;
	}
#endif
	return true;
}

bool CHANNEL_Filled(uint16_t n)
{
	uint8_t freq[4];
	uint32_t rx;

	if (n >= CHANNEL_COUNT)
		return false;
	EXTFLASH_Read((uint32_t)n * CHANNEL_SIZE, freq, sizeof freq);
	return freq[0] != 0xFF && bcd32(freq, &rx) && rx != 0;
}

int CHANNEL_Next(int n, int dir)
{
	for (unsigned k = 1; k <= CHANNEL_COUNT; k++) {
		int m = (n + dir * (int)k) % (int)CHANNEL_COUNT;

		if (m < 0)
			m += (int)CHANNEL_COUNT;
		if (CHANNEL_Filled((uint16_t)m))
			return m;
	}
	return -1;
}

/* ------------------------------------------------------------------------------------------- writing */
static void put_bcd32(uint8_t *p, uint32_t v)
{
	for (int i = 0; i < 4; i++) {
		uint32_t two = v % 100u;
		p[i] = (uint8_t)((two / 10u) << 4 | two % 10u);
		v /= 100u;
	}
}

void CHANNEL_Encode(uint8_t rec[CHANNEL_SIZE], const Channel_t *ch, const uint8_t old[CHANNEL_SIZE])
{
	int i;

	for (i = 0; i < (int)CHANNEL_SIZE; i++)
		rec[i] = old && old[0] != 0xFF ? old[i] : 0x00;      /* bytes we don't model are kept (signal code etc.) */
	put_bcd32(rec, ch->rx);
	if (ch->tx)
		put_bcd32(rec + 4, ch->tx);
	else
		rec[4] = rec[5] = rec[6] = rec[7] = 0xFF;            /* receive only */
	rec[8] = (uint8_t)ch->rx_tone;
	rec[9] = (uint8_t)(ch->rx_tone >> 8);
	rec[10] = (uint8_t)ch->tx_tone;
	rec[11] = (uint8_t)(ch->tx_tone >> 8);
	rec[13] = (uint8_t)((rec[13] & ~3u) | (ch->ptt_id & 3u));
	rec[14] = (uint8_t)((rec[14] & ~3u) | (ch->low_power ? 1u : 0u));
	rec[15] = (uint8_t)((rec[15] & ~0x44u) | (ch->narrow ? 0x40u : 0u) | (ch->scan ? 0x04u : 0u));
	if (ch->has_ext) {
		rec[16] = ch->mode;
		rec[17] = (uint8_t)((ch->mod & 3u) | (ch->mode_idx & 3u) << 2 | (ch->step & 15u) << 4);
		rec[18] = ch->squelch & 15u;
		rec[19] = (uint8_t)(0x5Au ^ (uint8_t)(rec[16] + rec[17] + rec[18]));
	}
	for (i = 0; i < 12; i++) {
		char c = ch->name[i];
		rec[20 + i] = (uint8_t)(c ? c : 0);
		if (!c) {
			for (i++; i < 12; i++)
				rec[20 + i] = 0;
			break;
		}
	}
}

#if SETTINGS_ENABLE_SAVE
/* One 4 KB sector holds 128 records. A record that only clears bits (an empty slot being filled) is programmed in
 * place; anything else reads the sector, erases it and writes it back, then reads the record back to check. */
static uint8_t s_sec[4096];

int STORE_Put(uint32_t a, const uint8_t rec[CHANNEL_SIZE])
{
	uint32_t base = a & ~0xFFFu;
	uint8_t old[CHANNEL_SIZE], back[CHANNEL_SIZE];
	bool clear_only = true;
	unsigned i;

	if ((a & 31u) || (a >= CHANNEL_COUNT * CHANNEL_SIZE && (a < STORE_LO || a >= STORE_HI)
#if CHANNEL_NAMES16
	    && (a < CHANNEL_NAMES_ADDR || a >= CHANNEL_NAMES_END)
#endif
	    ))
		return -1;
	EXTFLASH_Read(a, old, sizeof old);
	for (i = 0; i < CHANNEL_SIZE; i++)
		if ((old[i] & rec[i]) != rec[i])
			clear_only = false;
	if (clear_only) {
		if (EXTFLASH_Program(a, rec, CHANNEL_SIZE))
			return -1;
	} else {
		EXTFLASH_Read(base, s_sec, sizeof s_sec);
		for (i = 0; i < CHANNEL_SIZE; i++)
			s_sec[a - base + i] = rec[i];
		if (EXTFLASH_Erase4K(base) || EXTFLASH_Program(base, s_sec, sizeof s_sec))
			return -1;
	}
	EXTFLASH_Read(a, back, sizeof back);
	for (i = 0; i < CHANNEL_SIZE; i++)
		if (back[i] != rec[i])
			return -1;
	return 0;
}

#if CHANNEL_NAMES16
static int save_tail(uint16_t n, const uint8_t rec[32], const uint8_t tail[4])
{
	uint32_t a = CHANNEL_NAMES_ADDR + 8u * n, base = a & ~31u;
	uint8_t group[32];
	EXTFLASH_Read(base, group, 32);
	unsigned off = a & 31u;
	uint32_t crc = name_crc(rec, tail);
	for (unsigned i = 0; i < 4; i++) {
		group[off + i] = tail[i];
		group[off + 4 + i] = (uint8_t)(crc >> (8u * i));
	}
	return STORE_Put(base, group);
}
#endif

int CHANNEL_Rename(uint16_t n, const char *name)
{
	uint8_t rec[32];
#if CHANNEL_NAMES16
	uint8_t tail[4] = {0}, previous[8];
#endif
	Channel_t ch;
	unsigned len = 0;
	if (n >= CHANNEL_COUNT || !name) return -1;
	while (name[len]) {
		if (len == CHANNEL_NAME_MAX || name[len] < 32 || name[len] > 126) return -1;
		len++;
	}
	while (len && name[len - 1] == ' ') len--;
	EXTFLASH_Read(32u * n, rec, 32);
	if (!CHANNEL_Decode(rec, &ch)) return -1;
#if CHANNEL_NAMES16
	bool had_tail = name_tail(n, rec, previous);
#endif
	for (unsigned i = 0; i < 12; i++) rec[20 + i] = i < len ? (uint8_t)name[i] : 0;
#if CHANNEL_NAMES16
	for (unsigned i = 12; i < len; i++) tail[i - 12] = (uint8_t)name[i];
	/* The stock prefix remains usable if interrupted. A mismatched suffix never gets displayed. */
	if ((len > 12 || had_tail) && save_tail(n, rec, tail)) return -1;
#endif
	return STORE_Put(32u * n, rec);
}

static int save_channel(uint16_t n, const Channel_t *ch, int level)
{
	uint8_t old[CHANNEL_SIZE], rec[CHANNEL_SIZE];

	if (n >= CHANNEL_COUNT || !ch->rx || level > 7)
		return -1;
	EXTFLASH_Read((uint32_t)n * CHANNEL_SIZE, old, sizeof old);
	CHANNEL_Encode(rec, ch, old);
	Channel_t before;
	bool tagged = profile_of(old) && CHANNEL_Decode(old, &before) && before.has_ext;
	if (level < 0) {                     /* an edit through the original channel API */
		level = tagged && before.rx == ch->rx && before.tx == ch->tx &&
		        before.low_power == ch->low_power ? profile_of(old) : 0;
	}
	if (ch->has_ext || tagged) {
		rec[18] &= 15u;
		if (level && ch->tx)
			rec[18] |= (uint8_t)((8 + level) << 4);
		rec[19] = (uint8_t)(0x5Au ^ (uint8_t)(rec[16] + rec[17] + rec[18]));
	}
#if CHANNEL_NAMES16
	uint8_t tail[8];
	Channel_t previous;
	if (CHANNEL_Decode(old, &previous) && name_tail(n, old, tail)) {
		bool same = true;
		for (unsigned i = 0; i < 13; i++) {
			if (previous.name[i] != ch->name[i]) { same = false; break; }
			if (!previous.name[i]) break;
		}
		if (same) {
			/* The legacy decoder trims spaces. Preserve a space at position 12 in a full name. */
			for (unsigned i = 20; i < 32; i++) rec[i] = old[i];
			if (name_crc(old, tail) != name_crc(rec, tail) && save_tail(n, rec, tail)) return -1;
		}
	}
#endif
	return STORE_Put((uint32_t)n * CHANNEL_SIZE, rec);
}

int CHANNEL_Save(uint16_t n, const Channel_t *ch)
{
	return save_channel(n, ch, -1);
}

int CHANNEL_SaveProfile(uint16_t n, const Channel_t *ch, uint8_t level)
{
	if (level && (!ch->has_ext || !ch->tx))
		return -1;
	return save_channel(n, ch, level);
}

int CHANNEL_Delete(uint16_t n)
{
	uint8_t rec[CHANNEL_SIZE];
#if CHANNEL_NAMES16
	uint8_t tail[4] = {0}, previous[8];
#endif

	if (n >= CHANNEL_COUNT) return -1;
#if CHANNEL_NAMES16
	EXTFLASH_Read(32u * n, rec, 32);
	bool had_tail = name_tail(n, rec, previous);
#endif
	for (unsigned i = 0; i < CHANNEL_SIZE; i++)
		rec[i] = 0xFF;                                       /* empty, as stock and CHIRP leave it */
#if CHANNEL_NAMES16
	if (had_tail && save_tail(n, rec, tail)) return -1;
#endif
	return STORE_Put((uint32_t)n * CHANNEL_SIZE, rec);
}
#endif
