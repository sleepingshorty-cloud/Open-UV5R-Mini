/* RX EQ. Compare receive audio on the selected side. On older systems the app can
 * use the background slot after EXIT. See docs/AUDIO-PROFILES.md. */
#include "app/userapp.h"
#include "driver/bk4819.h"

#define APP_VERSION "1.1"
#define APP_SYSTEM  "1.0.26"
#define APP_NEEDS   "SYS_Feature"
#define APP_WARN    "Experimental receive audio. Start at low volume. Save with MENU. Select 1 and save to restore normal audio."

enum { ORIGINAL, CLEAR, SOFT, CUSTOM };
enum { GAIN, LOW, HIGH, DEEMPH, EXPAND, HPF, FIELDS };
typedef struct { int8_t v[FIELDS]; } Voice;
typedef struct { uint8_t preset; Voice custom; } Settings;
#define EQ_TAG 0x31514552u  /* REQ1 */

static const Voice profiles[] = {
	{{ 0,  0,  0, 1, 0, 1}},  /* ORIGINAL uses the live register values */
	{{ 0, -2,  3, 1, 0, 1}},
	{{-2,  1, -1, 1, 0, 1}},
};
static const int8_t low[FIELDS]  = {-6, -3, -1, 0, 0, 0};
static const int8_t high[FIELDS] = { 6,  4,  4, 1, 1, 1};

/* VARIANT_Filters in src/variant/nrfb.c, ordered by nominal dB.
 * Only use the entries with known levels in the BK4819 application note. */
static const uint16_t bass[][2] = {
	{0x935A,0x2EFF}, {0x920B,0x3010}, {0x91C1,0x3040}, {0x9009,0x31A9},
	{0x8F90,0x31F3}, {0x8F46,0x31E7}, {0x8ED8,0x3232}, {0x8D8F,0x3359},
};
static const uint16_t treble[] = {0xFA02,0xF50B,0xE61C,0xDF22,0xD42D,0xCC35};

static Settings edit, saved;
static const StorageFeature_t *store;
static const char *notice;
static uint8_t field;
static bool redraw, supported, failed, have_save, resume;

static bool valid(const Settings *s)
{
	if (s->preset > CUSTOM)
		return false;
	for (unsigned i = 0; i < FIELDS; i++)
		if (s->custom.v[i] < low[i] || s->custom.v[i] > high[i])
			return false;
	return true;
}

static Voice selected(void)
{
	return edit.preset == CUSTOM ? edit.custom : profiles[edit.preset];
}

/* Restore only the bits owned by the app. REG_31 enables both directions.
 * If initially off, park the unused TX ratio at zero before enabling RX.
 * Restore the switch first. Leave an already enabled compressor alone. */
enum { BASS1, BASS2, TOP, FILTER, RX_RATIO, TX_RATIO, ENABLE, COUNT };
static const uint8_t regs[] = {0x54, 0x55, 0x75, 0x2B, 0x28, 0x29, 0x31};
static const uint16_t masks[] = {0xFFFF, 0xFFFF, 0xFFFF, 0x0500, 0xC000, 0xC000, 8};
static uint16_t before[COUNT], gain_set, gain_base;
static uint8_t changed;
static bool active, receiving;
static uint32_t checked;

static bool write_checked(uint8_t reg, uint16_t value, uint16_t mask)
{
	BK4819_WriteRegister(reg, value);
	return !((BK4819_ReadRegister(reg) ^ value) & mask);
}

static bool set_field(unsigned i, uint16_t bits)
{
	uint16_t m = masks[i], v = (uint16_t)((before[i] & ~m) | (bits & m));
	if (v == before[i])
		return true;
	changed |= 1u << i;
	return write_checked(regs[i], v, m);
}

/* Same curve as BK4819_SetVolume. A volume change may already have
 * replaced our trim with the same code at a different volume. */
static uint16_t normal_gain(void)
{
	unsigned level = gVfo.volume;
	return (uint16_t)(0xB00F | ((level ? 4 * level + 3 : 0) << 4));
}

static void restore(void)
{
	if (gain_set && normal_gain() == gain_base && BK4819_ReadRegister(0x48) == gain_set &&
	    !write_checked(0x48, gain_base, 0x03F0))
		failed = true;
	gain_set = 0;
	for (int i = COUNT - 1; i >= 0; i--) {
		if (!(changed & (1u << i)))
			continue;
		uint16_t m = masks[i], r = BK4819_ReadRegister(regs[i]);
		if (!write_checked(regs[i], (uint16_t)((r & ~m) | (before[i] & m)), m)) {
			failed = true;
			/* Never restore a nonzero TX ratio if the switch may still be on. */
			if (i == ENABLE)
				changed &= ~(1u << TX_RATIO);
		}
	}
	changed = 0;
	active = false;
}

static bool apply(Voice p)
{
	for (unsigned i = 0; i < COUNT; i++)
		before[i] = BK4819_ReadRegister(regs[i]);
	const uint16_t *b = bass[p.v[LOW] - low[LOW]];
	uint16_t bypass = (p.v[DEEMPH] ? 0 : 0x100) | (p.v[HPF] ? 0 : 0x400);
	if (!set_field(BASS1, b[0]) || !set_field(BASS2, b[1]) ||
	    !set_field(TOP, treble[p.v[HIGH] - low[HIGH]]) || !set_field(FILTER, bypass))
		return false;
	if (before[ENABLE] & 8)
		return set_field(RX_RATIO, p.v[EXPAND] ? 0x4000 : 0);
	return !p.v[EXPAND] || (set_field(RX_RATIO, 0x4000) && set_field(TX_RATIO, 0) && set_field(ENABLE, 8));
}

/* BK4819_SetVolume writes a new code after a retune, volume change or
 * PTT. Only trim that exact code, never a previous trim or a sidetone. */
static bool trim(int delta)
{
	unsigned level = gVfo.volume;
	if (!level || level > 15)
		return true;
	uint16_t normal = normal_gain();
	int base = (normal >> 4) & 63;
	if (BK4819_ReadRegister(0x48) != normal)
		return true;
	int g = base + delta;
	g = g > 63 ? 63 : g < 1 ? 1 : g;
	if (g == base)
		return true;
	gain_base = normal;
	gain_set = (uint16_t)(0xB00F | (g << 4));
	return write_checked(0x48, gain_set, 0x03F0);
}

static void listen(void)
{
	if (!supported || failed || edit.preset == ORIGINAL)
		return;
	RadioState_t state = RADIO_State();
	bool was_open = receiving;
	receiving = state == RADIO_RX_OPEN;
	if (state == RADIO_TX)
		return;
	Voice p = selected();
	/* Check at squelch opening even if dual watch just retuned. */
	if (active && (!p.v[GAIN] || ((!receiving || was_open) && gAppsUptimeMs - checked < 100u)))
		return;
	checked = gAppsUptimeMs;
	if (BK4819_ReadRegister(0x30) != 0xBFF1)
		return;
	if ((!active && !apply(p)) || (p.v[GAIN] && !trim(p.v[GAIN]))) {
		restore();
		failed = true;
		redraw = true;
		return;
	}
	active = true;
}

static void background(bool run)
{
	if (run)
		listen();
	else
		restore();
}

static void enter(void)
{
	notice = NULL;
	redraw = true;
	if (resume) {
		resume = false;
		listen();
		return;
	}
	uint16_t chip = BK4819_ReadRegister(0);
	supported = chip == 0x4819 || chip == 0x4829;
	edit = (Settings){ ORIGINAL, profiles[CLEAR] };
	store = SYS_Feature(SYS_FEATURE_STORE, 1);
	if (!store || store->rev < 1 || store->size < offsetof(StorageFeature_t, capacity) || !store->load || !store->save ||
	    (store->rev >= 2 && store->size >= sizeof *store && store->capacity && store->capacity() < sizeof edit))
		store = NULL;
	uint8_t bytes[sizeof edit + 1];
	if (store && store->load(EQ_TAG, bytes, sizeof bytes) == sizeof edit) {
		memcpy(&saved, bytes, sizeof saved);
		if (valid(&saved)) {
			edit = saved;
			have_save = true;
		}
	}
	listen();
}

static void leave(void)
{
	resume = supported && !failed && edit.preset != ORIGINAL && APP_Background(background);
	if (!resume)
		restore();
}

static void save(void)
{
	if (!store) {
		notice = "NO APP STORAGE";
		return;
	}
	bool same = have_save && saved.preset == edit.preset;
	for (unsigned i = 0; i < FIELDS; i++)
		same = same && saved.custom.v[i] == edit.custom.v[i];
	if (!same && store->save(EQ_TAG, &edit, sizeof edit) != sizeof edit) {
		notice = "RETRY AFTER 5 S";
		return;
	}
	saved = edit;
	have_save = true;
	notice = "SAVED";
}

static AppsResult_t key(KEY_Code_t k)
{
	if (k == KEY_ACT_EXIT)
		return APPS_EXIT;
	if (!supported || failed || RADIO_State() == RADIO_TX)
		return APPS_STAY;
	int d = KEY_Digit(k);
	notice = NULL;
	uint8_t old = edit.preset;
	bool modified = false;
	if (d >= 1 && d <= 4) {
		edit.preset = (uint8_t)(d - 1);
		field = GAIN;
	} else if (d >= 5 || d == 0 || k == KEY_ACT_UP || k == KEY_ACT_DOWN) {
		if (edit.preset == ORIGINAL)
			edit.preset = CUSTOM;
		if (d >= 0) {
			field = (uint8_t)(d ? d - 5 : HPF);
		} else {
			Voice p = selected();
			int v = p.v[field] + (k == KEY_ACT_UP ? 1 : -1);
			if (v >= low[field] && v <= high[field]) {
				p.v[field] = (int8_t)v;
				edit.custom = p;
				edit.preset = CUSTOM;
				modified = true;
			}
		}
	} else if (k == KEY_ACT_MENU)
		save();
	if (modified || old != edit.preset) {
		restore();
		listen();
	}
	redraw = true;
	return APPS_STAY;
}

static void draw(void)
{
	static const char names[][11] = {"1 ORIGINAL", "2 CLEAR", "3 SOFT", "4 CUSTOM"};
	static const char rows[][13] = {"5 AF GAIN", "6 LOW 300 HZ", "7 HIGH 3 KHZ", "8 DE-EMPH", "9 EXPANDER", "0 HPF 300 HZ"};
	for (unsigned i = 0; i < 4; i++) {
		uint8_t x = (uint8_t)(2 + 64 * (i % 2)), y = (uint8_t)(16 + 11 * (i / 2));
		bool sel = edit.preset == i;
		UI_PrintPadded(names[i], x, y, sel ? COLOR_BG : COLOR_TEXT, sel ? COLOR_INFO : COLOR_BAR, 10);
	}
	Print(2, notice ? notice : edit.preset == ORIGINAL ? "NORMAL RADIO AUDIO" : "UP/DN EDIT CUSTOM",
	      notice ? COLOR_WARN : COLOR_DIM);
	if (edit.preset == ORIGINAL) {
		static const char help[][22] = {"", "2  CLEARER VOICE", "3  SOFTER SOUND", "4  YOUR SETTINGS", "", "5-9 / 0  PICK ROW"};
		for (unsigned i = 0; i < FIELDS; i++)
			Print(i + 3, help[i], i == HPF ? COLOR_DIM : COLOR_TEXT);
	} else {
		Voice p = selected();
		for (unsigned i = 0; i < FIELDS; i++) {
			char b[22];
			char *o = Put(Put(b, i == field ? ">" : " "), rows[i]);
			while (o < b + 15)
				*o++ = ' ';
			int v = p.v[i];
			if (i >= DEEMPH)
				Put(o, v ? "    ON" : "   OFF");
			else {
				if (i != GAIN)
					*o++ = ' ';
				*o++ = v < 0 ? '-' : '+';
				int n = v < 0 ? -v : v;
				*o++ = (char)('0' + (i == GAIN ? n / 2 : n));
				Put(o, i == GAIN ? (n % 2 ? ".5DB" : ".0DB") : " DB");
			}
			Print(i + 3, b, i == field ? COLOR_INFO : COLOR_TEXT);
		}
	}
	Print(9, "MENU SAVE  EXIT BACK", COLOR_RX);
}

static AppsResult_t tick(bool full)
{
	listen();
	if (full || redraw) {
		if (full || failed)
			Clear("RX EQ", "FM");
		if (!supported || failed) {
			Print(3, failed ? "CHECK FAILED" : "UNKNOWN CHIP", COLOR_WARN);
			Print(5, failed ? "RESTART RADIO" : "EXIT BACK", COLOR_TEXT);
		} else
			draw();
		redraw = false;
	}
	return APPS_STAY;
}

USER_APP_RX("RX EQ", enter, key, tick, leave,
            "1 ORIGINAL\n2 CLEAR\n3 SOFT\n4 CUSTOM\n5-9/0 ROW\nUP/DN EDIT\nMENU SAVE\nEXIT BACK");
