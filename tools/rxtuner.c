/* RX TUNER. Use tools/pack_rxtuner.py to make the single web file. */
#include "app/userapp.h"
#include "radio/rxtune.h"

#define APP_VERSION "1.0"
#define APP_SYSTEM  "1.0.26"
#define APP_NEEDS   "SYS_Feature"
#define APP_WARN    "Experimental FM receiver settings. Fixed gain may overload or miss signals. Use 1 and MENU to reset. Persistence requires the audio profiles system patch."

static const StorageFeature_t *store;
static TuneRecord edit, saved;
static TuneUndo undo;
static bool redraw, second, failed, supported, have_save;
static const char *notice;
static uint8_t row;
static uint32_t last;
static const uint8_t fields[2][5] = {
	{T_BW, T_WEAK, T_AFC, T_SQ, T_HOLD},
	{T_FIX, T_LNA, T_MIX, T_PGA, T_FIELDS},
};

static void preview(void)
{
	if (!TUNE_Restore(&undo) || !TUNE_Apply(&undo, &edit, gVfo.squelch != 0))
		failed = true;
}

static void enter(void)
{
	uint16_t chip = BK4819_ReadRegister(0);
	supported = (chip == 0x4819 || chip == 0x4829) && !gVfo.wfm &&
	            (gVfo.mod == MOD_FM || (gVfo.mod == MOD_AUTO && (gVfo.freq < 10800000u || gVfo.freq >= 13600000u)));
	failed = second = have_save = false;
	notice = NULL;
	row = 0;
	redraw = true;
	edit = (TuneRecord){ T_ORIGINAL, tune_defaults[T_ORIGINAL] };
	store = SYS_Feature(SYS_FEATURE_STORE, 1);
	if (!store || !store->rev || store->size < offsetof(StorageFeature_t, capacity) || !store->load || !store->save ||
	    (store->rev >= 2 && store->size >= sizeof *store && store->capacity && store->capacity() < sizeof edit))
		store = NULL;
	uint8_t bytes[sizeof edit + 1];
	if (store && store->load(TUNE_TAG, bytes, sizeof bytes) == sizeof edit) {
		memcpy(&saved, bytes, sizeof saved);
		if (TUNE_Valid(&saved)) {
			edit = saved;
			have_save = true;
		}
	}
	if (supported && RADIO_State() != RADIO_TX)
		preview();
}

static void leave(void)
{
	TUNE_Restore(&undo);
}

static void save(void)
{
	if (!store) {
		notice = "NO APP STORAGE";
		return;
	}
	bool same = have_save && saved.preset == edit.preset;
	for (unsigned i = 0; i < T_FIELDS; i++)
		same = same && saved.custom.v[i] == edit.custom.v[i];
	if (!same && store->save(TUNE_TAG, &edit, sizeof edit) != sizeof edit) {
		notice = "RETRY AFTER 5 S";
		return;
	}
	have_save = true;
	saved = edit;
	notice = "SAVED";
}

static AppsResult_t key(KEY_Code_t k)
{
	if (k == KEY_ACT_EXIT)
		return APPS_EXIT;
	if (!supported || failed || RADIO_State() == RADIO_TX)
		return APPS_STAY;
	int digit = KEY_Digit(k);
	notice = NULL;
	if (digit >= 1 && digit <= 5) {
		edit.preset = (uint8_t)(digit - 1);
		preview();
	} else if (digit == 0) {
		second = !second;
		row = 0;
	} else if (digit >= 6 || (k == KEY_STAR && !second)) {
		row = (uint8_t)(k == KEY_STAR ? 4 : digit - 6);
		notice = "UP/DN EDIT CUSTOM";
	} else if (k == KEY_ACT_UP || k == KEY_ACT_DOWN) {
		unsigned i = fields[second][row];
		TuneValues v;
		memcpy(v.v, TUNE_Values(&edit), sizeof v.v);
		int n = v.v[i] + (k == KEY_ACT_UP ? 1 : -1);
		if (n >= tune_min[i] && n <= tune_max[i]) {
			v.v[i] = (int8_t)n;
			if (i >= T_LNA && i <= T_PGA)
				v.v[T_FIX] = 1;
			edit.custom = v;
			edit.preset = T_CUSTOM;
			preview();
		}
		if (i == T_HOLD)
			notice = "FADE ON SAVE + EXIT";
		if (i == T_SQ && !gVfo.squelch)
			notice = "SQL 0 IS ALWAYS OPEN";
	} else if (k == KEY_ACT_MENU)
		save();
	redraw = true;
	return APPS_STAY;
}

static void value(char *o, unsigned i, int n)
{
	/* Width in hundredths of a kHz, per REG_43. */
	static const int widths[] = {170, 200, 250, 300, 375, 400, 425, 450};
	if (i == T_FIX)
		Put(o, n ? "FIXED" : "AUTO");
	else if (i == T_AFC)
		Put(o, n ? "ON" : "OFF");
	else if (i == T_BW || i == T_WEAK) {
		uint16_t reg = BK4819_ReadRegister(0x43);
		int w = widths[(reg >> (i == T_BW ? 12 : 9)) & 7] * (reg & 32 ? 2 : 1);
		*o++ = n < 0 ? '=' : ' ';
		*o++ = (char)('0' + w / 100);
		*o++ = '.';
		*o++ = (char)('0' + (w / 10) % 10);
		*o++ = (char)('0' + w % 10);
		Put(o, "K");
	} else if (i == T_SQ) {
		*o++ = n < 0 ? '-' : '+';
		n = n < 0 ? -n : n;
		Put(PutInt(o, n / 2), n & 1 ? ".5DB" : ".0DB");
	} else if (i == T_HOLD)
		Put(PutInt(o, n * 10), " MS");
	else
		PutInt(o, n);
}

static void draw(void)
{
	static const char keys[][11] = {"1 ORIGINAL", "2 DX", "3 CITY", "4 NARROW", "5 CUSTOM"};
	static const char labels[][12] = {"6 GAIN", "7 LNA", "8 MIXER", "9 PGA", "6 IF BW", "7 WEAK BW", "8 AFC", "9 SQL TRIM", "* FADE"};
	const int8_t *v = TUNE_Values(&edit);
	for (unsigned i = 0; i < 5; i++) {
		bool sel = edit.preset == i;
		UI_PrintPadded(keys[i], (uint8_t)(2 + 64 * (i % 2)), (uint8_t)(16 + 11 * (i / 2)),
		               sel ? COLOR_BG : COLOR_TEXT, sel ? COLOR_INFO : COLOR_BAR, 10);
	}
	UI_PrintPadded(second ? "0 FILTERS" : "0 GAIN", 66, 38, COLOR_INFO, COLOR_BAR, 10);
	for (unsigned j = 0; j < 5; j++) {
		char b[24];
		unsigned i = fields[second][j];
		if (i == T_FIELDS) {
			Print(7, v[T_FIX] ? "FIXED GAIN ACTIVE" : "7-9 EDIT = FIXED", COLOR_DIM);
			continue;
		}
		char *o = Put(Put(b, row == j ? ">" : " "), labels[i]);
		while (o < b + 14)
			*o++ = ' ';
		value(o, i, v[i]);
		Print(3 + j, b, j == row ? COLOR_INFO : COLOR_TEXT);
	}
	Print(9, notice ? notice : "MENU SAVE  EXIT BACK", notice ? COLOR_WARN : COLOR_RX);
}

static AppsResult_t tick(bool full)
{
	if (full || redraw) {
		Clear("RX TUNER", TUNE_Values(&edit)[T_FIX] ? "FIX" : "AGC");
		if (!supported || failed) {
			Print(3, failed ? "CHECK FAILED" : "FM / 4819 OR 4829", COLOR_WARN);
			Print(5, failed ? "RESTART RADIO" : "EXIT BACK", COLOR_TEXT);
		} else
			draw();
	}
	if (supported && !failed && (full || redraw || gAppsUptimeMs - last >= 250u)) {
		char b[24];
		char *o = PutInt(Put(b, "R "), (int)(BK4819_GetRSSI() / 2) - 160);
		o = PutInt(Put(o, " N "), BK4819_ReadRegister(0x65) & 127);
		PutInt(Put(o, " G "), BK4819_ReadRegister(0x63) & 255);
		Print(8, b, COLOR_INFO);
		last = gAppsUptimeMs;
	}
	redraw = false;
	return APPS_STAY;
}

USER_APP_RX("RX TUNER", enter, key, tick, leave,
            "1 ORIGINAL\n2 DX\n3 CITY\n4 NARROW\n5 CUSTOM\n0 SWITCH PAGE\n6-9/* SELECT\nUP/DN EDIT\nMENU SAVE\nR RSSI   N NOISE\nG GLITCH  = DEFAULT");
