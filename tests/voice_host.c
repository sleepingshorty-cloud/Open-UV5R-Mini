/* gcc -std=c11 -O2 -Wall -Wextra -Werror -Isrc tests/voice_host.c src/radio/voice.c -o build/voice_host */
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "radio/radio.h"
#include "radio/voice.h"
#include "radio/squelch.h"

Vfo_t gVfo;
SqlLevels_t gSqlLevels;
static uint16_t rf[128], base[128];
static unsigned writes, stuck;

uint16_t BK4819_ReadRegister(uint8_t r) { return rf[r]; }
void BK4819_WriteRegister(uint8_t r, uint16_t v)
{
	assert(r != 0x30 && r != 0x36 && r != 0x40);
	if (r == 0x43)
		assert(!((rf[r] ^ v) & ~0x7E00u));
	if (r == 0x7E)
		assert(!((rf[r] ^ v) & 0x0FFFu));
	writes++;
	if (r != stuck)
		rf[r] = v;
}

static void reset_chip(void)
{
	VOICE_Off();
	memset(rf, 0, sizeof rf);
	rf[0] = 0x4829;
	rf[0x13] = 0x03DE;
	rf[0x7E] = 0x303E;
	rf[0x43] = 0x3028;
	rf[0x73] = 0x4682;
	rf[0x78] = 0x4C46;
	rf[0x28] = 0x0B40;
	rf[0x29] = 0xAA00;
	rf[0x31] = 0x0102;
	rf[0x2B] = 0x0707;
	rf[0x48] = 0xB17F;
	rf[0x7D] = 0xE912;
	gVfo.volume = 5;
	gVfo.squelch = 1;
	memcpy(base, rf, sizeof rf);
	stuck = writes = 0;
}

static void restored(void)
{
	VOICE_Off();
	assert(!memcmp(rf, base, sizeof rf));
	assert(VOICE_FadeTicks() == 10);
}

int main(void)
{
	VoiceProfiles p = { .mic = {2, {0}}, .rx = {3, {-2,1,-1,1,1,1}},
	                    .tuner = {T_DX, {{0,6,3,6,-1,-1,1,0,10}}} };
	reset_chip();
	VOICE_Load(&p);
	for (int i = 0; i < 10; i++) {
		VOICE_Receive();
		assert(rf[0x48] == 0xB15F && rf[0x75] == 0xFA02 && rf[0x2B] == 0x0207);
		assert(rf[0x28] == 0x4B40 && rf[0x29] == 0x2A00 && rf[0x31] == 0x010A);
		assert(rf[0x78] == 0x4842 && rf[0x43] == 0x3228);
		uint8_t o = 0x4C, c = 0x46;
		VOICE_Squelch(&o, &c);
		assert(o == 0x48 && c == 0x42 && VOICE_FadeTicks() == 20);
		restored();
		VOICE_Transmit();
		assert(rf[0x7D] == 0xE914 && rf[0x74] == 0xDF22 && rf[0x2B] == 0x0706);
		assert(rf[0x28] == 0x0B40 && rf[0x29] == 0x6A00 && rf[0x31] == 0x010A);
		restored();
	}
	gSqlLevels.open[0] = 17;
	VOICE_Receive();
	uint8_t open = 76, close = 70;
	VOICE_Squelch(&open, &close);
	assert(open == 76 && close == 70 && rf[0x78] == 0x4C46 && VOICE_FadeTicks() == 20);
	restored();
	gSqlLevels.open[0] = 0;
	gVfo.volume = gVfo.squelch = 0;
	VOICE_Receive();
	assert(rf[0x48] == base[0x48] && rf[0x78] == base[0x78]);
	restored();
	VOICE_Receive();
	stuck = 0x31;
	VOICE_Off();
	assert(!(rf[0x28] & 0xC000) && !(rf[0x29] & 0xC000));
	reset_chip();
	p.tuner.preset = T_CITY;
	VOICE_Load(&p);
	VOICE_Receive();
	assert(rf[0x13] == 0x39E && rf[0x7E] == 0xB03E);
	restored();
	p.tuner.preset = T_CUSTOM;
	p.tuner.custom = (TuneValues){{1,7,3,7,7,7,0,12,30}};
	VOICE_Load(&p);
	VOICE_Receive();
	assert(rf[0x13] == 0x3FF && rf[0x7E] == 0xB03E && rf[0x43] == 0x7E28);
	assert(rf[0x73] == 0x4692 && rf[0x78] == 0x5852 && VOICE_FadeTicks() == 30);
	restored();
	stuck = 0x73;
	VOICE_Receive();
	assert(rf[0x13] == base[0x13] && rf[0x7E] == base[0x7E] && rf[0x43] == base[0x43]);
	assert(rf[0x48] == 0xB15F && VOICE_FadeTicks() == 10);
	restored();
	stuck = 0x74;
	VOICE_Transmit();
	assert(!memcmp(rf, base, sizeof rf));
	reset_chip();
	rf[0] = 0xFFFF;
	VOICE_Receive();
	VOICE_Transmit();
	assert(!writes);
	reset_chip();
	p.tuner.custom.v[T_MIX] = 4;
	p.rx.custom[1] = -4;
	p.mic.preset = 255;
	VOICE_Load(&p);
	VOICE_Receive();
	VOICE_Transmit();
	assert(!writes);
	assert(TUNE_Shift(2, -12) == 0 && TUNE_Shift(250, 12) == 255);
	puts("FM audio profiles: isolation, restore, trim, limits, rollback and corrupt settings OK");
	return 0;
}
