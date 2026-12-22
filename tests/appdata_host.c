/* PC test of app/appdata.c: an app's own persistent record in the external flash, as docs/APP-API-DECISIONS.md decided.
 *
 * The flash is two 4 KB sectors in RAM and the shelf says which; the clock is gAppsUptimeMs. It asserts:
 *  - no app open, an app that is not on the shelf, and a background app's tick: load and save both 0;
 *  - a save reads back through APP_Load, under the app's own key only;
 *  - the newest valid record wins, a power cut or a damaged newest sector leaves the older one;
 *  - one save every 5 s, up to 4076 bytes, oversized records refused;
 *  - leave, another app's leave, and APPDATA_Init at power-on close it.
 * tests/appdata_host.py builds and runs it. */
#include <assert.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "app/appdata.h"
#include "driver/extflash.h"
#include "module/shelf.h"
#include "patch/patch.h"

static int fails;

static void ok(bool cond, const char *what)
{
	printf("%s %s\n", cond ? "ok  " : "FAIL", what);
	if (!cond)
		fails++;
}

/* ---------------------------------------------------------------- the flash: two sectors of the app's own */

#define DATA_HEAD 20u
static uint8_t s_flash[4][4096];          /* two apps, each with its two sectors */
static bool    s_shelf = true;
static bool    s_fail_next, s_fail_erase;
static int s_cut_call, s_cut_bytes, s_program_calls;
static const uint32_t S_AT[4] = { 0x100000u, 0x101000u, 0x102000u, 0x103000u };

static uint8_t *p_of(uint32_t a)
{
	for (unsigned i = 0; i < 4u; i++)
		if (a >= S_AT[i] && a < S_AT[i] + sizeof s_flash[i])
			return &s_flash[i][a - S_AT[i]];
	return 0;
}

void EXTFLASH_Read(uint32_t addr, uint8_t *buf, uint32_t len)
{
	uint8_t *p = p_of(addr);

	assert(p && len && (addr & 4095u) + len <= 4096u);
	memcpy(buf, p, len);
}

int EXTFLASH_Erase4K(uint32_t addr)
{
	uint8_t *p = p_of(addr);

	if (s_fail_erase || !p)
		return -1;
	memset(p, 0xFF, 4096);
	return 0;
}

int EXTFLASH_Program(uint32_t addr, const uint8_t *buf, uint32_t len)
{
	uint8_t *p = p_of(addr);

	s_program_calls++;
	if (s_cut_call == s_program_calls) {
		assert(p && (addr & 4095u) + len <= 4096u);
		unsigned n = (unsigned)s_cut_bytes < len ? (unsigned)s_cut_bytes : len;
		memcpy(p, buf, n);
		return -1;
	}
	if (s_fail_next) {
		s_fail_next = false;
		return -1;
	}
	if (!p || !len || (addr & 4095u) + len > 4096u)
		return -1;
	memcpy(p, buf, len);
	return 0;
}

bool SHELF_DataOf(const void *def, uint32_t *lo, uint32_t *hi, uint8_t *id)
{
	if (!s_shelf || !def)
		return false;
	if (def == (const void *)0x1234) {    /* app A */
		*lo = S_AT[0];
		*hi = S_AT[1];
		*id = 30;
		return true;
	}
	*lo = S_AT[2];                        /* app B */
	*hi = S_AT[3];
	*id = 31;
	return true;
}

uint32_t PATCH_Crc32(uint32_t crc, const uint8_t *p, uint32_t n)
{
	crc = ~crc;
	while (n--) {
		crc ^= *p++;
		for (unsigned k = 0; k < 8u; k++)
			crc = (crc >> 1) ^ (0xEDB88320u & (0u - (crc & 1u)));
	}
	return ~crc;
}

uint32_t gAppsUptimeMs;

/* ---------------------------------------------------------------- the app, starting from a blank flash */

static void fresh(void)
{
	memset(s_flash, 0xFF, sizeof s_flash);
	s_fail_next = s_fail_erase = false;
	s_cut_call = s_cut_bytes = s_program_calls = 0;
	s_shelf = true;
	gAppsUptimeMs = 1000;
	APPDATA_Init();
}

static uint32_t head_word(unsigned slot, unsigned word)
{
	uint32_t w;

	memcpy(&w, &s_flash[slot][word * 4u], 4);
	return w;
}

int main(void)
{
	const void *a = (const void *)0x1234, *b = (const void *)0x5678;
	uint8_t buf[APPDATA_CAPACITY + 1u], out[4096];

	memset(buf, 0, sizeof buf);
	for (unsigned i = 0; i < sizeof buf; i++)
		buf[i] = (uint8_t)(i * 7u + 1u);
	fresh();
	memset(out, 0, sizeof out);

	/* nothing open */
	ok(APP_Save(1, buf, 4) == 0 && APP_Load(1, out, 4) == 0, "no app open: save and load are 0");

	/* an app that is not on the shelf */
	s_shelf = false;
	APPDATA_Open(a);
	ok(APP_Save(1, buf, 4) == 0 && APP_Load(1, out, 4) == 0, "an app built into the system: no bytes to keep");
	APPDATA_Reset(a);

	/* a shelf app: save, read back, other key */
	s_shelf = true;
	APPDATA_Open(a);
	ok(APP_Save(0x4B455953u, buf, 32) == 32, "32 bytes saved");
	ok(head_word(0, 0) == 0x31414441u && head_word(0, 1) == 1u, "a record in the first sector, sequence 1");
	ok(APP_Load(0x4B455953u, out, sizeof out) == 32 && memcmp(out, buf, 32) == 0, "and read back under its key");
	ok(APP_Load(0x4B455954u, out, sizeof out) == 0, "another key: not its record");

	/* one save every 5 s */
	gAppsUptimeMs += 1000;
	ok(APP_Save(0x4B455953u, buf + 32, 32) == 0, "a second save after 1 s: refused");
	gAppsUptimeMs += 4000;
	ok(APP_Save(0x4B455953u, buf + 32, 32) == 32, "after 5 s: saved, in the other sector");
	ok(head_word(0, 1) == 1u && head_word(1, 1) == 2u, "the sectors go round: sequence 1 then 2");
	ok(APPDATA_Record(a, 0x4B455953u, out, 32) && !memcmp(out, buf + 32, 32), "read the latest profile without changing owner");
	ok(!APPDATA_Record(a, 0x4B455953u, out, 31) && !APPDATA_Record(a, 0x4B455954u, out, 32),
	   "a different profile size or key is refused");
	ok(APP_Load(0x4B455953u, out, sizeof out) == 32 && memcmp(out, buf + 32, 32) == 0,
	   "the newest record is the one an app gets");

	/* a damaged newest record leaves the older one */
	memset(out, 0, sizeof out);
	s_flash[1][DATA_HEAD] ^= 0xFFu;
	ok(APPDATA_Record(a, 0x4B455953u, out, 32) && !memcmp(out, buf, 32), "the profile reader also falls back on a damaged CRC");
	ok(APP_Load(0x4B455953u, out, sizeof out) == 32 && memcmp(out, buf, 32) == 0,
	   "the newest damaged: the older valid one wins");
	ok(head_word(1, 1) == 2u, "(the damaged sector still says sequence 2; its CRC refuses it)");

	/* a power cut while a save is written: the record before it stays */
	gAppsUptimeMs += 5000;
	s_fail_next = true;                       /* the erase happens, then nothing is programmed */
	ok(APP_Save(0x4B455953u, buf, 16) == 0, "a save that fails: 0");
	s_fail_next = false;
	memset(out, 0, sizeof out);
	ok(APP_Load(0x4B455953u, out, sizeof out) == 32 && memcmp(out, buf, 32) == 0,
	   "and the record from before it is still there");

	/* lengths */
	gAppsUptimeMs += 5000;
	ok(APP_Save(0x4B455953u, buf, 0) == 0, "0 bytes: refused");
	ok(APP_Save(0x4B455953u, buf, APPDATA_CAPACITY + 1u) == 0, "4077 bytes: refused");
	ok(APP_Save(0x4B455953u, buf, APPDATA_CAPACITY) == APPDATA_CAPACITY, "4076 bytes: saved");
	ok(APP_Load(0x4B455953u, out, sizeof out) == APPDATA_CAPACITY && memcmp(out, buf, APPDATA_CAPACITY) == 0,
	   "and read back whole");

	/* the owner: leave, another app's leave, background, power-on */
	APPDATA_Reset(b);
	ok(APP_Load(0x4B455953u, out, sizeof out) == APPDATA_CAPACITY, "another app's reset: this app's record stays open");
	APPDATA_Foreground(false);
	ok(APP_Load(0x4B455953u, out, sizeof out) == 0 && APP_Save(0x4B455953u, buf, 4) == 0,
	   "a background tick: neither load nor save");
	APPDATA_Foreground(true);
	APPDATA_Reset(a);
	ok(APP_Load(0x4B455953u, out, sizeof out) == 0 && APP_Save(0x4B455953u, buf, 4) == 0,
	   "after it leaves: save and load are the core's again (0)");

	/* what it kept is still there when it opens again */
	APPDATA_Open(a);
	ok(APP_Load(0x4B455953u, out, sizeof out) == APPDATA_CAPACITY && memcmp(out, buf, APPDATA_CAPACITY) == 0,
	   "opening it again: the bytes are still there");
	gAppsUptimeMs += 1000;
	ok(APP_Save(0x4B455953u, buf, 4) == 0, "opened again inside 5 s: still no second write");
	gAppsUptimeMs += 4000;
	ok(APP_Save(0x4B455953u, buf, 4) == 4, "after 5 s: saved");

	/* the 5 s belongs to each app: B's save does not spend A's, and A's own still holds */
	APPDATA_Open(b);
	ok(APP_Save(0x4B455954u, buf, 8) == 8, "another app saves right after A: its own 5 s");
	ok(APP_Save(0x4B455954u, buf, 8) == 0, "then its own 5 s holds for it");
	APPDATA_Open(a);
	ok(APP_Save(0x4B455953u, buf, 8) == 0, "A again at the same time: its save a moment ago still holds");
	gAppsUptimeMs += 5000;
	ok(APP_Save(0x4B455953u, buf, 8) == 8, "A after its own 5 s: saved, B's save did not spend its time");
	ok(APP_Load(0x4B455953u, out, sizeof out) == 8 && memcmp(out, buf, 8) == 0,
	   "and it is the newest record even without a load before the save");

	/* a record from before the power going spends nothing, even when the new uptime is past its time */
	gAppsUptimeMs = 30000;
	APPDATA_Init();
	APPDATA_Open(a);
	ok(APP_Save(0x4B455953u, buf, 8) == 8, "power-on: a record from before it does not refuse the first save");
	ok(APP_Save(0x4B455953u, buf, 8) == 0, "and the new record's own 5 s holds");

	/* .ram2 is not cleared: power-on clears the owner */
	APPDATA_Init();
	ok(APP_Load(0x4B455953u, out, sizeof out) == 0 && APP_Save(0x4B455953u, buf, 4) == 0,
	   "power-on: no app's record is open");

	/* The old 256-byte format survives both upgrade and a normal reopen. */
	fresh();
	ok(APP_Capacity() == 0, "closed app has no capacity");
	s_shelf = false; APPDATA_Open(a);
	ok(APP_Capacity() == 0, "built-in app has no capacity");
	s_shelf = true; APPDATA_Open(a);
	ok(APP_Capacity() == 4076, "shelf app has one sector minus the header");
	ok(APP_Save(7, buf, 256) == 256, "legacy 256-byte record saved");
	APPDATA_Init(); APPDATA_Open(a);
	ok(APP_Load(7, out, sizeof out) == 256 && !memcmp(buf, out, 256), "legacy record survives reboot");
	APPDATA_Foreground(false);
	ok(APP_Capacity() == 0, "background app has no capacity");
	APPDATA_Foreground(true);
	ok(APP_Save(7, buf, APPDATA_CAPACITY) == APPDATA_CAPACITY, "legacy record replaced by full record");
	APPDATA_Init(); APPDATA_Open(a);
	ok(APP_Load(7, out, sizeof out) == APPDATA_CAPACITY && !memcmp(buf, out, APPDATA_CAPACITY),
	   "full record survives reboot");
	memset(out, 0xA5, sizeof out);
	ok(APP_Load(7, out, 256) == 256 && out[256] == 0xA5, "old caller's small buffer is respected");
	/* Interrupted header/payload writes never consume the previous valid copy. */
	const unsigned cuts[] = {0, 1, 19, 20, 255, 256, 2048, 4075};
	for (unsigned call = 1; call <= 2; call++) {
		for (unsigned i = 0; i < sizeof cuts / sizeof cuts[0]; i++) {
			fresh(); APPDATA_Open(a);
			assert(APP_Save(9, buf, APPDATA_CAPACITY) == APPDATA_CAPACITY);
			gAppsUptimeMs += 6000;
			s_program_calls = 0; s_cut_call = call; s_cut_bytes = (int)cuts[i];
			assert(APP_Save(9, buf + 1, APPDATA_CAPACITY) == 0);
			APPDATA_Init(); APPDATA_Open(a);
			assert(APP_Load(9, out, sizeof out) == APPDATA_CAPACITY);
			assert(!memcmp(out, buf, APPDATA_CAPACITY));
		}
	}
	ok(true, "partial header and payload writes retain the previous full record after reboot");
	gAppsUptimeMs += 6000; s_cut_call = 0; s_fail_erase = true;
	ok(APP_Save(9, buf + 1, APPDATA_CAPACITY) == 0 && APP_Load(9, out, sizeof out) == APPDATA_CAPACITY
	   && !memcmp(out, buf, APPDATA_CAPACITY), "erase failure retains the previous full record");

	fresh();
	uint16_t levels[3];
	uint8_t profile[250] = {0};
	uint8_t row[] = {1,2,3,4,1,1,205,1,5,63};
	memcpy(profile + 240, row, sizeof row);
	APPDATA_Open(a);
	ok(!APPDATA_TxLevels(a, 0x04030201, levels), "ignore unrelated data");
	ok(APP_Save(0x47503131u, profile, 250) == 250, "save TX POWER+ format");
	APPDATA_Init();
	APPDATA_Open(b);
	ok(APPDATA_TxLevels(a, 0x04030201, levels) && levels[0] == 0x101 && levels[1] == 0x501 &&
	   levels[2] == 0x3FCD, "read the last profile after restart");
	ok(!APPDATA_TxLevels(a, 0x84030201, levels), "HIGH and LOW remain separate");
	ok(APP_Save(123, buf, 8) == 8 && APP_Load(123, out, 8) == 8, "other owner still open");
	ok(APPDATA_TxLevels(a, 0x04030201, levels), "other save left profiles intact");

	APPDATA_Open(a);
	gAppsUptimeMs += 6000;
	ok(APP_Save(123, buf, 8) == 8 && !APPDATA_TxLevels(a, 0x04030201, levels),
	   "newer unrelated record supersedes the older TX format");
	s_flash[1][DATA_HEAD] ^= 0xFF;
	ok(APPDATA_TxLevels(a, 0x04030201, levels), "torn write retains the earlier profile");
	s_flash[0][DATA_HEAD] ^= 0xFF;
	ok(APPDATA_TxLevels(a, 0x04030201, levels) < 0, "detect damaged profiles when both CRCs fail");
	fresh();
	APPDATA_Open(a);
	ok(APP_Save(0x47503131u, profile, 249) == 249 && APPDATA_TxLevels(a, 0x04030201, levels) < 0,
	   "refuse a truncated profile even with a valid CRC");

	printf(fails ? "FAIL: %d\n" : "all ok\n", fails);
	return fails != 0;
}
