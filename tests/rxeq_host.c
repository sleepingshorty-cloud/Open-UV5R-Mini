/* gcc -std=c11 -O2 -Wall -Wextra -Werror -Isrc tests/rxeq_host.c -o build/rxeq_host */
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "../tools/rxeq.c"

static uint16_t rf[128], initial[128];
static unsigned writes, saves, bad_reg, length, tx_ratio;
static uint8_t bytes[sizeof(Settings) + 1];
static bool writable, has_store, slot;
static void (*bg)(bool);
static RadioState_t mode;
Vfo_t gVfo;
uint32_t gAppsUptimeMs;

RadioState_t RADIO_State(void) { return mode; }
uint16_t BK4819_ReadRegister(uint8_t r) { return rf[r]; }
void BK4819_WriteRegister(uint8_t r, uint16_t value)
{
	assert(mode != RADIO_TX);
	assert(r == 0x54 || r == 0x55 || r == 0x75 || r == 0x2B || r == 0x48 ||
	       r == 0x28 || r == 0x29 || r == 0x31);
	writes++;
	if (r != bad_reg)
		rf[r] = value;
	/* Effective TX compression must stay the same even between writes. */
	assert(((rf[0x31] & 8) ? rf[0x29] >> 14 : 0u) == tx_ratio);
	assert((rf[0x2B] & ~0x500u) == (initial[0x2B] & ~0x500u));
}

bool APP_Background(void (*f)(bool))
{
	if (slot)
		bg = f;
	return slot;
}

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
	static const StorageFeature_t data = { sizeof data, 1, load_data, save_data, NULL };
	assert(revision == 1 && id == SYS_FEATURE_STORE);
	return has_store ? &data : NULL;
}

void ST7735S_FillRect(uint8_t x, uint8_t y, uint8_t w, uint8_t h, uint16_t c)
{
	assert(x + w <= 128 && y + h <= 128);
	(void)c;
}
void UI_TitleBar(const char *a, const char *b) { assert(*a && *b); }
uint8_t UI_PrintPadded(const char *s, uint8_t x, uint8_t y, uint16_t fg, uint16_t back, uint8_t w)
{
	assert(strlen(s) <= w && x + 6u*w <= 128 && y + 10 <= 128 && fg != back);
	return 0;
}

static void press(KEY_Code_t k)
{
	assert(APP_USER.key(k) == APPS_STAY);
	assert(APP_USER.tick(false) == APPS_STAY);
}
static void leave_app(void)
{
	assert(APP_USER.key(KEY_ACT_EXIT) == APPS_EXIT);
	APP_USER.leave();
}
static void fixture(uint16_t chip, bool compressor)
{
	/* A fresh module load zeroes app globals. Reopening from the
	 * background instead calls enter directly on the existing RAM. */
	failed = resume = have_save = active = receiving = false;
	changed = field = gain_set = 0;
	gAppsUptimeMs = 100;
	writes = saves = bad_reg = length = 0;
	writable = has_store = slot = true;
	bg = NULL;
	mode = RADIO_RX;
	gVfo.volume = 5;
	memset(rf, 0, sizeof rf);
	rf[0] = chip;
	rf[0x30] = 0xBFF1;
	rf[0x31] = compressor ? 0x10CE : 0x10C6;
	rf[0x28] = 0x0B40;
	rf[0x29] = 0xAA00;
	rf[0x2B] = 0x9705;
	rf[0x48] = 0xB17F;
	rf[0x54] = 0x935A;
	rf[0x55] = 0x2EFF;
	rf[0x75] = 0xFEF0;
	tx_ratio = compressor ? 2 : 0;
	memcpy(initial, rf, sizeof rf);
}
static void open_app(void)
{
	APP_USER.enter();
	assert(APP_USER.tick(true) == APPS_STAY);
}
static void original(void)
{
	press(KEY_1);
	assert(!active && !failed);
	assert(!memcmp(initial, rf, sizeof rf));
}

static void profiles_test(uint16_t chip, bool compressor)
{
	fixture(chip, compressor);
	open_app();
	assert(!writes && !saves);
	press(KEY_2);
	assert(rf[0x54] == 0x920B && rf[0x55] == 0x3010 && rf[0x75] == 0xD42D);
	assert(rf[0x2B] == 0x9205 && rf[0x48] == 0xB17F);
	press(KEY_3);
	assert(rf[0x54] == 0x8F90 && rf[0x55] == 0x31F3 && rf[0x75] == 0xFA02);
	assert(rf[0x48] == 0xB15F);
	press(KEY_8);
	press(KEY_DOWN);
	assert(edit.preset == CUSTOM && rf[0x2B] == 0x9305);
	press(KEY_0);
	press(KEY_DOWN);
	assert(rf[0x2B] == 0x9705);
	press(KEY_9);
	press(KEY_UP);
	assert(rf[0x28] == 0x4B40 && (rf[0x31] & 8));
	assert(rf[0x29] == (compressor ? 0xAA00 : 0x2A00));
	leave_app();
	assert(bg && !saves);
	unsigned n = writes;
	for (unsigned i = 0; i < 10; i++) {
		gAppsUptimeMs += 101;
		bg(true);
	}
	assert(writes == n);
	mode = RADIO_TX;
	rf[0x48] = 0xB8A2;
	gAppsUptimeMs += 200;
	bg(true);
	assert(writes == n);
	mode = RADIO_RX;
	bg(true);
	assert(rf[0x48] == 0xB8A2);
	rf[0x48] = 0xB17F;
	mode = RADIO_RX_OPEN;
	bg(true);
	assert(rf[0x48] == 0xB15F);
	bg(false);
	assert(!memcmp(initial, rf, sizeof rf));
	bg(true);
	assert(rf[0x48] == 0xB15F && rf[0x28] == 0x4B40);
	open_app();
	assert(edit.preset == CUSTOM);
	original();
	press(KEY_4);
	assert(rf[0x28] == 0x4B40);
	slot = false;
	leave_app();
	assert(!memcmp(initial, rf, sizeof rf));
}

static void volume_test(void)
{
	fixture(0x4829, false);
	open_app();
	press(KEY_2);
	for (int i = 0; i < 10; i++)
		press(KEY_UP);
	assert(edit.custom.v[GAIN] == 6 && rf[0x48] == 0xB1DF);
	leave_app();
	for (unsigned i = 0; i <= 15; i++) {
		gVfo.volume = i;
		unsigned normal = i ? i * 4 + 3 : 0;
		unsigned raised = !i ? 0 : normal > 57 ? 63 : normal + 6;
		rf[0x48] = (uint16_t)(0xB00F | normal << 4);
		gAppsUptimeMs += 150;
		bg(true);
		assert(rf[0x48] == (0xB00F | raised << 4));
	}
	open_app();
	press(KEY_1);
	assert(rf[0x48] == 0xB3FF);
	/* A 2 dB trim and a one-step volume change can have the same code. */
	gVfo.volume = 5;
	rf[0x48] = 0xB17F;
	press(KEY_2);
	for (int i = 0; i < 4; i++)
		press(KEY_UP);
	assert(rf[0x48] == 0xB1BF);
	gVfo.volume = 6;
	press(KEY_1);
	assert(rf[0x48] == 0xB1BF);
}

static void storage_test(void)
{
	fixture(0x4819, false);
	open_app();
	static const KEY_Code_t row[] = { KEY_5, KEY_6, KEY_7, KEY_8, KEY_9, KEY_0 };
	for (unsigned i = 0; i < FIELDS; i++) {
		press(row[i]);
		for (int j = 0; j < 15; j++)
			press(KEY_DOWN);
		assert(edit.custom.v[i] == low[i]);
		for (int j = 0; j < 15; j++)
			press(KEY_UP);
		assert(edit.custom.v[i] == high[i]);
	}
	assert(!saves);
	writable = false;
	press(KEY_MENU);
	assert(saves == 1 && !have_save);
	writable = true;
	press(KEY_MENU);
	press(KEY_MENU);
	assert(saves == 2 && length == sizeof edit);
	original();
	for (unsigned i = 0; i < sizeof edit; i++) {
		uint8_t old = bytes[i];
		bytes[i] = 0x7F;
		open_app();
		assert(edit.preset == ORIGINAL);
		bytes[i] = old;
	}
	length++;
	open_app();
	assert(edit.preset == ORIGINAL);
	length = sizeof edit;
	open_app();
	assert(edit.preset == CUSTOM && active);
	original();
	has_store = false;
	open_app();
	press(KEY_MENU);
	assert(!store && saves == 2);
}

static void faults(void)
{
	fixture(0xFFFF, false);
	open_app();
	press(KEY_2);
	press(KEY_MENU);
	leave_app();
	assert(!writes && !saves && !bg);
	for (unsigned i = 0; i < COUNT + 1; i++) {
		fixture(0x4829, false);
		open_app();
		bad_reg = i < COUNT ? regs[i] : 0x48;
		press(KEY_3);
		press(KEY_9);
		press(KEY_UP);
		assert(failed && !active);
		assert(!memcmp(initial, rf, sizeof rf));
		leave_app();
		assert(!bg);
	}
}

int main(void)
{
	profiles_test(0x4819, true);
	profiles_test(0x4829, false);
	volume_test();
	storage_test();
	faults();
	puts("RX EQ: profiles, TX isolation, background, volume, storage and rollback OK");
	return 0;
}
