/* gcc -std=c11 -Wall -Wextra -Werror -Isrc tests/miceq_host.c -o build/miceq_host */
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "../tools/miceq.c"

static uint16_t rf[128], initial[128];
static unsigned writes, saves, bad_reg, length;
static uint8_t bytes[sizeof(Settings) + 1];
static bool writable, has_input, has_store;
static RadioState_t mode;
static uint32_t buttons;
static char footer[22];
Vfo_t gVfo;
uint32_t gAppsUptimeMs;

RadioState_t RADIO_State(void) { return mode; }
char APP_Side(void) { return 'B'; }
uint16_t BK4819_ReadRegister(uint8_t r) { return rf[r]; }
void BK4819_WriteRegister(uint8_t r, uint16_t value)
{
	assert(r == 0x44 || r == 0x45 || r == 0x74 || r == 0x2B || r == 0x7D ||
	       r == 0x28 || r == 0x29 || r == 0x31);
	writes++;
	if (r != bad_reg)
		rf[r] = value;
}

static uint32_t down(void) { return buttons; }
static uint32_t load_data(uint32_t tag, void *b, uint32_t n)
{
	assert(tag == EQ_TAG && n >= length);
	memcpy(b, bytes, length);
	return length;
}
static uint32_t save_data(uint32_t tag, const void *b, uint32_t n)
{
	assert(tag == EQ_TAG && n == sizeof(Settings) && mode != RADIO_TX);
	saves++;
	if (!writable)
		return 0;
	memcpy(bytes, b, n);
	return length = n;
}
const void *SYS_Feature(uint16_t id, uint16_t revision)
{
	static const InputFeature_t keys = { sizeof keys, 1, down, NULL, NULL, NULL };
	static const StorageFeature_t data = { sizeof data, 1, load_data, save_data, NULL };
	assert(revision == 1);
	if (id == SYS_FEATURE_INPUT)
		return has_input ? &keys : NULL;
	assert(id == SYS_FEATURE_STORE);
	return has_store ? &data : NULL;
}

void ST7735S_FillRect(uint8_t x, uint8_t y, uint8_t w, uint8_t h, uint16_t c)
{
	assert(x + w <= 128 && y + h <= 128);
	(void)c;
}
void UI_TitleBar(const char *a, const char *b) { assert(*a && *b); }
char *APPS_PutInt(char *b, int v) { return b + sprintf(b, "%d", v); }
char *APPS_FormatMhz(char *b, uint32_t f) { return b + sprintf(b, "%.3f", f / 100000.0); }
uint8_t UI_PrintPadded(const char *s, uint8_t x, uint8_t y, uint16_t fg, uint16_t bg, uint8_t w)
{
	assert(strlen(s) <= w && x + 6u*w <= 128 && y + 10 <= 128 && fg != bg);
	if (y == 104)
		strcpy(footer, s);
	return 0;
}

static void frame(void)
{
	gAppsUptimeMs += 150;
	assert(APP_USER.tick(false) == APPS_STAY);
}
static void press(KEY_Code_t k)
{
	assert(APP_USER.key(k) == APPS_STAY);
	frame();
}
static void start(void)
{
	memcpy(initial, rf, sizeof rf);
	buttons = INPUT_BIT(INPUT_PTT_A);
	mode = RADIO_TX;
	frame();
}
static void finish(void)
{
	buttons = 0;
	mode = RADIO_RX;
	frame();
	assert(!active && !memcmp(rf, initial, sizeof rf));
}
static void init(unsigned id, unsigned gain)
{
	writes = bad_reg = 0;
	memset(rf, 0, sizeof rf);
	rf[0] = id;
	rf[0x30] = BK4819_REG30_TX_ON;
	rf[0x40] = 0x150A;
	rf[0x44] = 0x9009;
	rf[0x45] = 0x31A9;
	rf[0x74] = 0xF50B;
	rf[0x28] = 0x6B38;
	rf[0x29] = 0xAA00;
	rf[0x31] = 0x1202;
	rf[0x2B] = 0x0701;
	rf[0x7D] = gain;
	rf[0x64] = 0xFFFF;
	gVfo.freq = 43902500;
	gVfo.tx_freq = 43142500;
	APP_USER.enter();
	APP_USER.tick(true);
}

int main(void)
{
	has_input = has_store = writable = true;
	assert(APP_USER.ptt_stays && !APP_USER.ptt_tunes);
	init(0x4829, 0xE925);
	assert(strstr(footer, "B  431.425"));
	start();
	assert(!writes && peak == 32767);
	finish();
	press(KEY_2);
	assert(!writes);
	start();
	assert(active && rf[0x44] == 0x920B && rf[0x45] == 0x3010 && rf[0x74] == 0xD42D);
	assert(rf[0x2B] == 0x0700 && rf[0x7D] == 0xE925);
	unsigned once = writes;
	press(KEY_MENU);
	press(KEY_3);
	assert(edit.preset == CLEAR && !saves && writes == once);
	rf[0x70] = 0xE0E0;
	frame();
	assert(!active && rf[0x44] == 0x9009);
	rf[0x70] = 0;
	frame();
	assert(active);
	buttons |= INPUT_BIT(KEY_LAMP);
	frame();
	assert(!active);
	finish();
	press(KEY_3);
	start();
	assert(active && rf[0x7D] == 0xE927 && rf[0x31] == 0x120A && rf[0x29] == 0x6A00);
	assert(rf[0x28] == 0x2B38 && rf[0x74] == 0xDF22 && rf[0x44] == 0x91C1);
	APP_USER.leave();
	finish();
	puts("Original, clear, punch, PTT, tones, help and cleanup passed");

	init(0x4819, 0xE95F);
	press(KEY_3);
	start();
	assert(clipped && rf[0x7D] == 0xE95F && strstr(footer, "31/31!"));
	finish();
	init(0x4829, 0xE93E);
	press(KEY_3);
	start();
	assert(clipped && rf[0x7D] == 0xE93F);
	finish();
	init(0x4829, 0xE900);
	press(KEY_3);
	start();
	assert(!applied_gain && rf[0x7D] == 0xE900);
	finish();
	init(0x4829, 0xE901);
	press(KEY_2);
	for (int i = 0; i < 10; i++)
		press(KEY_ACT_DOWN);
	start();
	assert(clipped && rf[0x7D] == 0xE901 && edit.custom.v[GAIN] == -6);
	finish();
	for (unsigned i = 0; i < FIELDS; i++) {
		press((KEY_Code_t[]){KEY_5, KEY_6, KEY_7, KEY_8, KEY_9}[i]);
		for (int j = 0; j < 15; j++) press(KEY_ACT_UP);
		assert(edit.custom.v[i] == high[i]);
		for (int j = 0; j < 15; j++) press(KEY_ACT_DOWN);
		assert(edit.custom.v[i] == low[i]);
	}
	start();
	assert(rf[0x2B] == 0x0701 && rf[0x74] == 0xFA02 && rf[0x44] == 0x935A);
	finish();
	puts("Control bounds, gain mask and clipping passed");

	press(KEY_ACT_MENU);
	assert(saves == 1 && have_save);
	press(KEY_ACT_MENU);
	assert(saves == 1);
	press(KEY_2);
	writable = false;
	press(KEY_ACT_MENU);
	assert(strstr(footer, "RETRY") && saves == 2);
	init(0x4829, 0xE920);
	assert(edit.preset == CUSTOM && edit.custom.v[LOW] == -3);
	press(KEY_1);
	press(KEY_4);
	assert(edit.custom.v[GAIN] == -6);
	length++;
	init(0x4829, 0xE920);
	assert(edit.preset == ORIGINAL);
	length--;
	for (unsigned i = 0; i < length; i++) {
		uint8_t old = bytes[i];
		bytes[i] = 127;
		init(0x4829, 0xE920);
		assert(edit.preset == ORIGINAL && !have_save);
		bytes[i] = old;
	}
	has_store = false;
	init(0x4829, 0xE920);
	press(KEY_ACT_MENU);
	assert(strstr(footer, "NO APP STORAGE"));
	puts("Save, reopen, throttling, missing storage and invalid records passed");

	for (unsigned i = 0; i < COUNT; i++) {
		init(0x4829, 0xE921);
		press(KEY_3);
		bad_reg = regs[i];
		start();
		assert(failed && !active && strstr(footer, "CHECK FAILED"));
		finish();
	}
	for (unsigned i = 0; i < 6; i++) {
		has_input = i != 0;
		init(i == 1 ? 0x9999 : 0x4819, 0xE950);
		press(KEY_3);
		if (i == 2) rf[0x50] = 0x8000;
		if (i == 3) rf[0x30] = 0x0302;
		if (i == 4) rf[0x70] = 0x8000;
		mode = RADIO_TX;
		buttons = i == 5 ? 0 : INPUT_BIT(INPUT_PTT_B);
		frame();
		assert(!writes && !active);
		mode = RADIO_RX;
		buttons = 0;
		assert(APP_USER.key(KEY_ACT_EXIT) == APPS_EXIT);
		APP_USER.leave();
	}
	puts("Readback failure, unknown chip, missing input, mute, no PTT and non-voice paths passed");
	return 0;
}
