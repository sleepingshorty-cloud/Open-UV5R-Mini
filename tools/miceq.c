/* MIC EQ. The radio handles both PTT keys on its selected side.
 * Only change the voice path during a normal transmission in this app.
 * See docs/AUDIO-PROFILES.md for the controls and bench checks. */
#include "app/userapp.h"
#include "driver/bk4819.h"

#define APP_VERSION "1.1"
#define APP_SYSTEM  "1.0.26"
#define APP_NEEDS   "SYS_Feature"
#define APP_WARN    "Experimental voice filters. Both PTT keys use the selected side. MENU saves the profile. Check deviation before use."

enum { ORIGINAL, CLEAR, PUNCH, CUSTOM };
enum { GAIN, LOW, HIGH, EMPHASIS, COMPRESS, FIELDS };
typedef struct { int8_t v[FIELDS]; } Voice;
typedef struct { uint8_t preset; Voice custom; } Settings;
#define EQ_TAG 0x3151454Du  /* MEQ1 */

static const Voice profiles[] = {
	{{0,  0, 0, 1, 0}},    /* ORIGINAL bypasses every write */
	{{0, -2, 3, 1, 0}},
	{{2, -1, 2, 1, 1}},
};
static const int8_t low[FIELDS]  = {-6, -3, -1, 0, 0};
static const int8_t high[FIELDS] = { 6,  4,  4, 1, 1};

/* Same coefficients as VARIANT_Filters in src/variant/nrfb.c, ordered
 * by nominal dB instead of the factory selector. TX registers only. */
static const uint16_t bass[][2] = {
	{0x935A,0x2EFF}, {0x920B,0x3010}, {0x91C1,0x3040}, {0x9009,0x31A9},
	{0x8F90,0x31F3}, {0x8F46,0x31E7}, {0x8ED8,0x3232}, {0x8D8F,0x3359},
};
static const uint16_t treble[] = {0xFA02,0xF50B,0xE61C,0xDF22,0xD42D,0xCC35};

static Settings edit, saved;
static const StorageFeature_t *store;
static const InputFeature_t *input;
static const char *notice;
static uint16_t chip, peak;
static uint32_t shown;
static uint8_t field, applied_gain, gain_max;
static bool redraw, on_air, clipped, failed, have_save, measured;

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

/* Save exactly the fields we change. Restore the shared compander switch
 * first. Disable the RX expander while using the compressor so that a
 * transition back to receive cannot briefly expand the other station. */
enum { BASS1, BASS2, TOP, PRE, MIC, EXPAND, RATIO, ENABLE, COUNT };
static const uint8_t regs[COUNT] = {0x44,0x45,0x74,0x2B,0x7D,0x28,0x29,0x31};
static uint16_t before[COUNT], changed[COUNT];
static bool active;

static bool supported(void)
{
	return input && (chip == 0x4819 || chip == 0x4829) && !failed;
}

static unsigned mic_mask(uint16_t r)
{
	return chip == 0x4829 && !(r & 0x40u) ? 63u : 31u;
}

static void restore(void)
{
	for (int i = COUNT - 1; i >= 0; i--) {
		uint16_t m = changed[i];
		if (!m)
			continue;
		uint16_t r = BK4819_ReadRegister(regs[i]);
		uint16_t value = (uint16_t)((r & ~m) | (before[i] & m));
		BK4819_WriteRegister(regs[i], value);
		if ((BK4819_ReadRegister(regs[i]) ^ value) & m)
			failed = true;
		changed[i] = 0;
	}
	active = false;
}

static bool set_field(unsigned i, uint16_t mask, uint16_t bits)
{
	uint16_t v = (uint16_t)((before[i] & ~mask) | (bits & mask));
	if (v == before[i])
		return true;
	changed[i] = mask;
	BK4819_WriteRegister(regs[i], v);
	return (BK4819_ReadRegister(regs[i]) & mask) == (v & mask);
}

static void apply(void)
{
	Voice p = selected();
	for (unsigned i = 0; i < COUNT; i++)
		before[i] = BK4819_ReadRegister(regs[i]);
	/* Open starts voice with the user's MIC GAIN already applied.
	 * Only use the sixth bit on a 4829 with the NRFB initialisation.
	 * Never raise a muted mic, or turn a live one off. */
	gain_max = mic_mask(before[MIC]);
	int base = before[MIC] & gain_max;
	int g = base + p.v[GAIN];
	applied_gain = !base ? 0 : g < 1 ? 1 : g > gain_max ? gain_max : g;
	clipped = applied_gain != g;
	const uint16_t *b = bass[p.v[LOW] - low[LOW]];
	if (!set_field(BASS1, 0xFFFF, b[0]) ||
	    !set_field(BASS2, 0xFFFF, b[1]) ||
	    !set_field(TOP, 0xFFFF, treble[p.v[HIGH] - low[HIGH]]) ||
	    !set_field(PRE, 1, !p.v[EMPHASIS]) ||
	    !set_field(MIC, gain_max, applied_gain) ||
	    (p.v[COMPRESS] && (!set_field(EXPAND, 0xC000, 0) ||
	                       !set_field(RATIO, 0xC000, 0x4000))) ||
	    !set_field(ENABLE, 8, p.v[COMPRESS] ? 8 : 0)) {
		restore();
		failed = true;
		redraw = true;
		return;
	}
	active = true;
}

/* PTT is neither claimed nor generated here. Ignore the tone generators,
 * muted gaps, non-voice modes and the tail. Release before the help screen. */
static bool voice(void)
{
	uint32_t keys = input->down();
	return (keys & INPUT_PTT) && !(keys & INPUT_BIT(KEY_LAMP)) &&
	       BK4819_ReadRegister(0x30) == BK4819_REG30_TX_ON &&
	       !(BK4819_ReadRegister(0x70) & 0x8080u) &&
	       !(BK4819_ReadRegister(0x50) & 0x8000u);
}

static void enter(void)
{
	active = on_air = failed = have_save = measured = false;
	notice = NULL;
	edit = (Settings){ ORIGINAL, profiles[CLEAR] };
	chip = BK4819_ReadRegister(0);
	input = SYS_Feature(SYS_FEATURE_INPUT, 1);
	if (!input || input->rev < 1 || input->size < sizeof *input || !input->down)
		input = NULL;
	store = SYS_Feature(SYS_FEATURE_STORE, 1);
	if (!store || store->rev < 1 || store->size < offsetof(StorageFeature_t, capacity) || !store->load || !store->save ||
	    (store->rev >= 2 && store->size >= sizeof *store && store->capacity && store->capacity() < sizeof edit))
		store = NULL;
	/* Request one extra byte so an oversized record cannot look valid. */
	uint8_t bytes[sizeof edit + 1];
	if (store && store->load(EQ_TAG, bytes, sizeof bytes) == sizeof edit) {
		memcpy(&saved, bytes, sizeof saved);
		if (valid(&saved)) {
			edit = saved;
			have_save = true;
		}
	}
	field = GAIN;
	redraw = true;
}

static void leave(void)
{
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
	if (!supported() || RADIO_State() == RADIO_TX)
		return APPS_STAY;
	int d = KEY_Digit(k);
	notice = NULL;
	measured = false;
	if (d >= 1 && d <= 4) {
		edit.preset = (uint8_t)(d - 1);
		field = GAIN;
	} else if (d >= 5 || k == KEY_ACT_UP || k == KEY_ACT_DOWN) {
		if (edit.preset == ORIGINAL)
			edit.preset = CUSTOM;
		if (d >= 5) {
			field = (uint8_t)(d - 5);
		} else {
			Voice p = selected();
			int v = p.v[field] + (k == KEY_ACT_UP ? 1 : -1);
			if (v >= low[field] && v <= high[field]) {
				p.v[field] = (int8_t)v;
				edit.custom = p;
				edit.preset = CUSTOM;
			}
		}
		notice = "UP/DN EDIT CUSTOM";
	} else if (k == KEY_ACT_MENU)
		save();
	redraw = true;
	return APPS_STAY;
}

static void draw(void)
{
	static const char names[][11] = {"1 ORIGINAL", "2 CLEAR", "3 PUNCH", "4 CUSTOM"};
	static const char rows[][13] = {"5 MIC TRIM", "6 LOW 300 HZ", "7 HIGH 3 KHZ", "8 PRE-EMPH", "9 COMPRESS"};
	for (unsigned i = 0; i < 4; i++) {
		uint8_t x = (uint8_t)(1 + 64 * (i % 2)), y = (uint8_t)(15 + 13 * (i / 2));
		bool sel = edit.preset == i;
		UI_PrintPadded(names[i], x + 1, y + 1, sel ? COLOR_BG : COLOR_TEXT, sel ? COLOR_INFO : COLOR_BAR, 10);
	}
	if (edit.preset == ORIGINAL) {
		static const char help[][22] = {"NORMAL RADIO AUDIO", "2  BRIGHTER VOICE", "3  MILD COMPRESSION",
		                                "4  YOUR SETTINGS", "5-9 PICK   UP/DN EDIT"};
		for (unsigned i = 0; i < 5; i++)
			Print(i + 3, help[i], !i ? COLOR_INFO : i == 4 ? COLOR_DIM : COLOR_TEXT);
		return;
	}
	Voice p = selected();
	for (unsigned i = 0; i < FIELDS; i++) {
		char b[24];
		char *o = Put(Put(b, i == field ? ">" : " "), rows[i]);
		while (o < b + 14)
			*o++ = ' ';
		int v = p.v[i];
		if (i >= EMPHASIS)
			Put(o, v ? "     ON" : "    OFF");
		else {
			*o++ = ' ';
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

static void status(void)
{
	char b[32];
	if (!supported()) {
		Print(8, failed ? "CHECK FAILED" : !input ? "NO INPUT API" : "UNKNOWN CHIP", COLOR_WARN);
		Print(9, failed ? "RESTART RADIO" : "EXIT BACK", COLOR_DIM);
	} else if (on_air || measured) {
		if (measured) {
			char *o = PutInt(Put(b, on_air ? "TX G " : " G "), applied_gain);
			o = PutInt(Put(o, "/"), gain_max);
			PutInt(Put(o, clipped ? "! PK " : "  PK "), peak);
		} else {
			Put(b, "TX RADIO");
		}
		Print(8, b, on_air || clipped ? COLOR_WARN : COLOR_INFO);
		Print(9, on_air ? "RELEASE TO EDIT" : "MENU SAVE  EXIT BACK", COLOR_DIM);
	} else {
		char *o = Put(b, "PTT ");
		*o++ = APP_Side();
		APPS_FormatMhz(Put(o, "  "), gVfo.tx_freq ? gVfo.tx_freq : gVfo.freq);
		Print(8, notice ? notice : b, notice ? COLOR_WARN : COLOR_RX);
		Print(9, "MENU SAVE  EXIT BACK", COLOR_DIM);
	}
}

static AppsResult_t tick(bool full)
{
	bool tx = RADIO_State() == RADIO_TX;
	bool was = active;
	bool transition = tx != on_air;
	bool speech = tx && supported() && voice();
	if (active && !speech)
		restore();
	if (speech && !active && edit.preset != ORIGINAL)
		apply();
	if (transition) {
		on_air = tx;
		notice = NULL;
		if (tx) {
			measured = false;
			peak = 0;
		}
	}
	if (speech && !failed) {
		if (!measured && !active) {
			uint16_t g = BK4819_ReadRegister(0x7D);
			gain_max = mic_mask(g);
			applied_gain = g & gain_max;
			clipped = false;
		}
		measured = true;
		uint16_t v = BK4819_ReadRegister(0x64) & 0x7FFF;
		if (v > peak)
			peak = v;
	}
	if (full)
		Clear("MIC EQ", chip == 0x4829 ? "4829" : chip == 0x4819 ? "4819" : "?");
	if (full || redraw)
		draw();
	if (full || redraw || transition || active != was || (tx && gAppsUptimeMs - shown >= 120u)) {
		status();
		shown = gAppsUptimeMs;
	}
	redraw = false;
	return APPS_STAY;
}

USER_APP_FULL("MIC EQ", enter, key, tick, leave, false, true,
              "1-4 PRESET\n5-9 ROW\nUP/DN EDIT\nPTT ACTIVE SIDE\nMENU SAVE\nEXIT BACK", 0);
