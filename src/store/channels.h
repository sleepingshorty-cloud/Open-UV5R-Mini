/* Open-UV5R-Mini: the stock channel memory, external flash 0x0000 (written only with SETTINGS_ENABLE_SAVE).
 *
 * 999 records of 32 bytes (the clone image's channel record, as Codeplug Studio's docs/reference/radios/baofeng/
 * uv-5r-mini/channel-record.md describes it; it matches a radio's own flash):
 *   0-3 RX frequency, 4-7 TX frequency: little-endian BCD in 10 Hz units; TX FF FF FF FF = receive only
 *   8-9 RX tone, 10-11 TX tone: u16; 0 or 0xFFFF none; >= 0x258 CTCSS in 0.1 Hz; else a DCS index (radio/tones.h)
 *   12 signal code (group call list entry), 13 PTT-ID: 0 off, 1 at TX start, 2 at the end, 3 both
 *   14 bits 0-1: 0 = High power, else Low
 *   15 bit 6: 1 = narrow; bit 2: scan
 *   16-19 ours (CHIRP and stock leave them as they are): 16 the app mode's id (0 none), 17 bits 0-1 modulation
 *     (Modulation_t), 2-3 which of the app's modes (map.h ModHead_t modes), 4-7 step, 18 bits 0-3 squelch,
 *     4-7 TX profile (9-11 editor, 12 P, 13-15 built-in), 19 = 0x5A ^ (16 + 17 + 18).
 *     Without that check byte (00 or FF from stock or CHIRP) the channel has none of them: AUTO, no mode, the side's step and squelch.
 *   20-31 name, ASCII, ends at 0x00 or 0xFF
 *   empty: first byte 0xFF
 */
#ifndef APP_CHANNELS_H
#define APP_CHANNELS_H

#include <stdbool.h>
#include <stdint.h>
#include "store/settings.h"
#include "driver/extflash_map.h"

#define CHANNEL_COUNT 999u
#define CHANNEL_SIZE  32u
#ifndef CHANNEL_NAMES16
#define CHANNEL_NAMES16 0
#endif
#if CHANNEL_NAMES16
#define CHANNEL_NAME_MAX 16u
#else
#define CHANNEL_NAME_MAX 12u
#endif
/* Optional suffixes: 999 eight-byte records (four ASCII bytes + CRC32), in previously blank flash. */
#define CHANNEL_NAMES_ADDR EXTFLASH_NAMES_LO
#define CHANNEL_NAMES_END  EXTFLASH_NAMES_HI
_Static_assert(CHANNEL_COUNT * 8u <= CHANNEL_NAMES_END - CHANNEL_NAMES_ADDR, "channel suffix allocation");

typedef struct {
	uint32_t rx, tx;          /* 10 Hz; tx 0 = receive only */
	uint16_t rx_tone, tx_tone;    /* radio/tones.h encoding; 0 = none */
	bool     low_power, narrow, scan;
	uint8_t  ptt_id;          /* 0-3 */
	bool     has_ext;         /* bytes 16-19 are ours: the four below */
	uint8_t  mode, mod, step, squelch;
	char     name[13];
	uint8_t  mode_idx;        /* which of the mode app's modes (0-3); in what was padding, so apps built before see the same */
} Channel_t;

/* Decode one record; false if the slot is empty or the frequency isn't valid BCD. */
bool CHANNEL_Decode(const uint8_t rec[CHANNEL_SIZE], Channel_t *ch);
/* Read and decode slot n (0-based) from the external flash. */
bool CHANNEL_Load(uint16_t n, Channel_t *ch);
/* Full channel name, without changing the 36-byte Channel_t app ABI. */
bool CHANNEL_LoadName(uint16_t n, char name[CHANNEL_NAME_MAX + 1u]);
/* 0 channel, 1..3 editor, 4 calibrated HIGH, 5..7 built-in L/M/H.
 * A stored editor selection must stay locked if the editor disappears. */
#define CHANNEL_BUILTIN_OFFSET 4u
bool CHANNEL_LoadProfile(uint16_t n, Channel_t *ch, uint8_t *level);
/* Check whether slot n has a valid RX frequency by reading only its first four bytes. */
bool CHANNEL_Filled(uint16_t n);
/* Next / previous occupied slot from n (wrapping), or -1 if none. */
int  CHANNEL_Next(int n, int dir);
/* Encode ch into a record; bytes we don't model come from old (if it is a filled record), else 0. */
void CHANNEL_Encode(uint8_t rec[CHANNEL_SIZE], const Channel_t *ch, const uint8_t old[CHANNEL_SIZE]);
#define STORE_LO 0xA800u                 /* our part of the external flash's block at 0xA000 (STORE_Put) */
#define STORE_HI 0xB000u
#if SETTINGS_ENABLE_SAVE
/* Write slot n (0-based) / make it empty, then read it back. 0 = done, -1 = failed.
 * Stock records stay at 0x0000-0x7CFF; long names also use CHANNEL_NAMES_ADDR..END. */
int  CHANNEL_Save(uint16_t n, const Channel_t *ch);
int  CHANNEL_Rename(uint16_t n, const char *name);
int  CHANNEL_SaveProfile(uint16_t n, const Channel_t *ch, uint8_t level);
int  CHANNEL_Delete(uint16_t n);
/* A 32 byte record of the external flash, as above: a channel, or at a multiple of 32 in our own part of the block at 0xA000,
 * which stock and CHIRP leave empty (both end at 0xA1BF): the radio's name (store/name.h) and what apps keep. */
int  STORE_Put(uint32_t a, const uint8_t rec[CHANNEL_SIZE]);
#endif

#endif
