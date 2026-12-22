/* PC preview of the screens: src/ui/screen_main.c and screen_menu.c drawn into a framebuffer through a stand-in LCD, for a few
 * made-up scenes. tests/ui_preview.py builds it, checks the drawing stays on screen, and writes PNGs. */
#include <stdio.h>
#include <string.h>
#include "driver/extflash.h"
#include "driver/st7735s.h"
#include "ui/screen_main.h"
#include "ui/screen_menu.h"
#include "ui/screen_apps.h"
#include "ui/theme.h"
#include "ui/userfont.h"
#if CHANNEL_NAMES16
#include "ui/font9x12.h"
#endif
#include "ui/status.h"
#include "ui/helper.h"
#include "ui/font6x6.h"
#include "app/apps.h"
#include "app/app.h"
#include "app/keys.h"
#include "driver/system.h"

/* no font installed: the previews draw channel names with the built-in font */
static unsigned font_slot;
static uint8_t font_bytes[4096];
void EXTFLASH_Read(uint32_t addr, uint8_t *b, uint32_t n) {
 if(addr>=EXTFLASH_FONT_LO && addr+n<=EXTFLASH_FONT_HI) memcpy(b,font_bytes+addr-EXTFLASH_FONT_LO,n);
 else memset(b,255,n);
}
unsigned THEME_FontGet(void) { return font_slot; }
unsigned THEME_SysFontGet(void) { return 0; }

bool test_pins[128];
static uint16_t fb[LCD_HEIGHT][LCD_WIDTH];
static uint8_t wx, wy, ww, wh;
static unsigned wpos, bad, drawn;        /* drawn: pixels written since it was last set to 0 */

void ST7735S_SetWindow(uint8_t x, uint8_t y, uint8_t w, uint8_t h)
{
	if (!w || !h || x + w > LCD_WIDTH || y + h > LCD_HEIGHT) {
		bad++;
		printf("off screen: window %u,%u %ux%u\n", x, y, w, h);
	}
	wx = x; wy = y; ww = w; wh = h; wpos = 0;
}

void ST7735S_PushPixel(uint16_t c)
{
	unsigned x = wx + wpos % ww, y = wy + wpos / ww;
	if (wpos >= (unsigned)ww * wh || x >= LCD_WIDTH || y >= LCD_HEIGHT)
		bad++;
	else
		fb[y][x] = c;
	drawn++;
	wpos++;
}

void ST7735S_End(void)
{
	if (wpos != (unsigned)ww * wh) {
		bad++;
		printf("window %u,%u %ux%u ended after %u pixels\n", wx, wy, ww, wh, wpos);
	}
}

void ST7735S_FillRect(uint8_t x, uint8_t y, uint8_t w, uint8_t h, uint16_t c)
{
	ST7735S_SetWindow(x, y, w, h);
	for (unsigned n = (unsigned)w * h; n; n--)
		ST7735S_PushPixel(c);
}

/* the WEATHER and HEARD apps (the real files) with a made-up receiver and list */
uint16_t gAppTickMs = 10;
uint32_t gAppsUptimeMs = 400000u, gAppsTune;
int      gAppsChannel;
static uint32_t listening;
void     RADIO_ProbeBegin(void) {}
void     RADIO_ProbeEnd(void) {}
void     RADIO_ProbeListen(uint32_t f) { listening = f; }
uint16_t RADIO_ProbeLevel(void) { return 150; }
static unsigned probe_n;
uint16_t RADIO_ProbeRssi(uint32_t f, uint16_t us)
{
	(void)us;
	if (f >= 14600000u && f < 14700000u) {   /* for the WATERFALL: noise, a steady carrier, two that come and go */
		unsigned t = probe_n++ / 64u, x = (f - 14600000u) / 1250u;
		unsigned n = 60u + (probe_n * 2654435761u >> 28) / 2u;
		if (x == 60u || (x >= 37u && x <= 39u && t % 24u > 13u) || (x >= 70u && x <= 71u && t % 17u < 6u))
			return (uint16_t)(n + (x == 38u ? 56u : x == 37u || x == 39u ? 24u : 44u));
		return (uint16_t)n;
	}
	return f == 16247500u ? 150 : 60;
}
void     RADIO_Beep(uint16_t hz, uint16_t ms) { (void)hz; (void)ms; }
uint16_t RADIO_StepAt(uint8_t i) { (void)i; return 1250; }
uint8_t  RADIO_StepN(void) { return 8; }
Vfo_t    gVfo;
void     SYSTEM_WatchdogClear(void) {}
char *APPS_PutInt(char *b, int v) { return b + sprintf(b, "%d", v); }
char *APPS_FormatMhz(char *b, uint32_t f) { return b + sprintf(b, "%u.%03u", (unsigned)(f / 100000u), (unsigned)(f / 100u % 1000u)); }
static int n_heard = 4;
void APP_TimerSet(uint8_t which, const AppTimer_t *t) { (void)which; (void)t; }
bool APP_Heard(int i, Reception_t *h)
{
	static const Reception_t H[4] = { { 46256250u, 395000u, 4000u, -1, 0 }, { 14652000u, 370000u, 63000u, -1, 1 },
	                                  { 46271250u, 200000u, 12000u, 21, 0 }, { 14694000u, 20000u, 125000u, 998, 1 } };
	if (i < 0 || i >= n_heard)
		return false;
	*h = H[i];
	return true;
}
void APP_HeardClear(void) { n_heard = 0; }

static void dump(const char *path)
{
	FILE *f = fopen(path, "wb");
	fprintf(f, "P6\n%d %d\n255\n", LCD_WIDTH, LCD_HEIGHT);
	for (int y = 0; y < LCD_HEIGHT; y++)
		for (int x = 0; x < LCD_WIDTH; x++) {
			uint16_t c = fb[y][x];
			unsigned char px[3] = { (unsigned char)((c >> 11) << 3), (unsigned char)(((c >> 5) & 63) << 2),
			                        (unsigned char)((c & 31) << 3) };
			fwrite(px, 1, 3, f);
		}
	fclose(f);
}

static void side(UiSide_t *s, uint32_t f, const char *label, int tone_kind, const char *tone)
{
	memset(s, 0, sizeof *s);
	s->freq = f;
	strcpy(s->label, label);
	s->tone_kind = (uint8_t)tone_kind;
	strcpy(s->tone, tone);
	s->meter = -1;
}

int main(int argc, char **argv)
{
	gUiStatus.battery = 3;                   /* the apps' bars: battery icon, F on in the FM radio */
	const char *dir = argc > 1 ? argv[1] : ".";
	char path[512];
	UiMain_t v;

	memset(&v, 0, sizeof v);
	side(&v.side[0], 14652000u, "", UI_TONE_NONE, "");
	side(&v.side[1], 44600625u, "CH-003 PMR3", UI_TONE_CTCSS, "88.5");
	v.side[0].power_letter = 'H';
	v.side[1].narrow = true;
	v.side[0].meter = 1;
	v.side[0].squelch = 3; v.side[1].squelch = 5; v.battery = 3;
	v.bottom[0] = 0;
	v.bottom_color = COLOR_DIM;
	UI_MainDraw(&v, true);
	snprintf(path, sizeof path, "%s/main_idle.ppm", dir);
	dump(path);
	{
		UiMain_t power = v;
		power.side[0].freq = 14500000u;
		power.side[0].power_preset = true;
		side(&power.side[1], 43500000u, "", UI_TONE_NONE, "");
		power.side[1].squelch = 5;
		for (const char *level = "LMHP"; *level; ++level) {
			power.side[0].power_letter = *level;
			power.side[1].power_letter = *level == 'L' ? 'L' : 'H';
			UI_MainDraw(&power, false);
			snprintf(path, sizeof path, "%s/power_%c.ppm", dir, *level);
			dump(path);
		}
		power.side[0].shift = -1;
		power.side[0].tone_kind = UI_TONE_CTCSS;
		strcpy(power.side[0].tone, "123.0/D023N");
		UI_MainDraw(&power, false);
		snprintf(path, sizeof path, "%s/power_split.ppm", dir);
		dump(path);
	}
	UI_MainDraw(&v, false);
	{
		/* channel mode with names (DISPLAY: NAME), as app.c side_view fills it: the name large, number and frequency small */
		UiMain_t n;

		memset(&n, 0, sizeof n);
		side(&n.side[0], 14655000u, "005 146.550", UI_TONE_NONE, "");
		strcpy(n.side[0].big, "SIMPLEX"); n.side[0].channel_name = true;
		n.side[0].power_letter = 'H';
		n.side[0].meter = 1;
		side(&n.side[1], 44200000u, "012 442.000", UI_TONE_CTCSS, "100.0");
		strcpy(n.side[1].big, "RPT 70CM"); n.side[1].channel_name = true;
		n.side[1].shift = 1;
		n.side[1].power_letter = 'H';
		n.side[0].squelch = 3; n.side[1].squelch = 9; n.battery = 4;
		n.bottom_color = COLOR_DIM;
		UI_MainDraw(&n, true);
		snprintf(path, sizeof path, "%s/main_names.ppm", dir);
		dump(path);
		/* receiving on a named channel, the other side a long single-line name */
		n.side[0].state = UI_STATE_RX;
		n.side[0].meter = 5;
		side(&n.side[1], 46256250u, "001 462.5625", UI_TONE_NONE, "");
		strcpy(n.side[1].big, "FAMILY CH 1"); n.side[1].channel_name = true;
		n.side[1].narrow = true;
		n.dual_watch = true;
		n.side[0].rx_only = true;            /* the crossed-out "TX" icon on the big line */
		n.side[1].tone_kind = UI_TONE_CTCSS;
		n.side[1].shift = -1;
		strcpy(n.side[1].tone, "254.1/D023N");   /* a long pair: the squelch is only its digit */
		n.side[1].squelch = 4;
		UI_MainDraw(&n, true);
		snprintf(path, sizeof path, "%s/main_names_rx.ppm", dir);
		dump(path);
		/* receive only on a frequency: all 9 large characters still fit beside the icon */
		side(&n.side[0], 44600625u, "VFO", UI_TONE_NONE, "");
		n.side[0].rx_only = true;
		UI_MainDraw(&n, false);
		snprintf(path, sizeof path, "%s/main_rxonly.ppm", dir);
		dump(path);
	}
	for (v.fkey = UI_F_NEWS; v.fkey <= UI_F_BT_WAITS; v.fkey++) {   /* the place on the left of the bar */
		UI_MainDraw(&v, false);
		snprintf(path, sizeof path, "%s/bar_%d.ppm", dir, v.fkey);
		dump(path);
	}
	v.fkey = UI_F_NONE;

	/* receiving on A, dual watch and lamp on, then B in channel mode with DCS and a shift */
	v.side[0].state = UI_STATE_RX;
	v.side[0].meter = 6;
	v.dual_watch = v.lamp = v.locked = v.scan = v.warning = true;
	v.fkey = UI_F_KEY;
	strcpy(v.battery_text, "100%");               /* MENU -> BATTERY: PERCENT; every status icon on */
	side(&v.side[1], 43950000u, "012 439.500", UI_TONE_DCS, "D023N");
	v.side[1].shift = -1;
	strcpy(v.side[1].big, "CITY RPTR 70"); v.side[1].channel_name = true;   /* a long name remains on one line */
	strcpy(v.bottom, "DTMF 123*#");
	v.bottom_color = COLOR_WARN;
	UI_MainDraw(&v, false);
	snprintf(path, sizeof path, "%s/main_rx.ppm", dir);
	dump(path);

	/* transmitting: the microphone meter at the right end of the bottom line, at 0, 7 and 12 segments */
	{
		UiMain_t t = v;
		static const uint8_t lit[3] = { 0, 7, 12 };

		t.side[0].state = UI_STATE_TX;
		t.side[0].meter = 4;
		strcpy(t.bottom, "TX 0:42");
		t.bottom_color = COLOR_TX;
		for (int i = 0; i < 3; i++) {
			t.mic = (uint8_t)(1 + lit[i]);
			UI_MainDraw(&t, i == 0);
			snprintf(path, sizeof path, "%s/main_tx_mic%d.ppm", dir, i);
			dump(path);
		}
		t.mic = 0;
		UI_MainDraw(&t, false);   /* the meter goes when the transmission ends */
		snprintf(path, sizeof path, "%s/main_tx_mic_off.ppm", dir);
		dump(path);
		UI_MainDraw(&v, true);
	}

	/* B active, typing a frequency, scanning, low battery, airband AM on A */
	side(&v.side[0], 11850000u, "", UI_TONE_NONE, "");
	v.side[0].am = v.side[0].narrow = true;
	v.active = 1;
	strcpy(v.entry, "145.5--  ");
	v.scan = true;
	v.battery = 1;
	v.battery_low = true;
	v.warning = true;
	strcpy(v.bottom, "CHANNEL SAVED");
	v.bottom_color = COLOR_ACCENT;
	UI_MainDraw(&v, false);
	snprintf(path, sizeof path, "%s/main_entry.ppm", dir);
	dump(path);

	/* broadcast FM in the VFO (release 1.0.0): A on WFM at 101.1 MHz with its RDS name (a made-up station), playing */
	{
		UiMain_t w = v;
		side(&w.side[0], 10110000u, "WOPN-FM", UI_TONE_NONE, "");
		w.side[0].wfm = true;
		w.side[0].state = UI_STATE_RX;
		w.side[0].meter = 5;
		w.active = 0;
		w.entry[0] = 0;
		w.scan = w.battery_low = w.warning = false;
		w.battery = 3;
		w.bottom[0] = 0;
		UI_MainDraw(&w, true);
		snprintf(path, sizeof path, "%s/main_wfm.ppm", dir);
		dump(path);
		/* the time since the last reception on both sides, a countdown in the battery's place; by changes as whole */
		w = v;
		side(&w.side[0], 14652000u, "", UI_TONE_NONE, "");
		side(&w.side[1], 46256250u, "CH-003 OPEN", UI_TONE_CTCSS, "100.0");
		w.side[0].power_letter = w.side[1].power_letter = 'H';
		w.side[0].meter = 0;
		w.side[1].shift = 1;
		w.active = 0;
		w.entry[0] = 0;
		w.battery_low = false;
		UI_MainDraw(&w, false);
		strcpy(w.side[0].since, "42S");
		w.side[0].since_new = true;
		strcpy(w.side[1].since, "5M");
		strcpy(w.battery_text, "09:58");
		w.timer = COLOR_WARN;
		w.bottom[0] = 0;
		UI_MainDraw(&w, false);
		snprintf(path, sizeof path, "%s/main_since.ppm", dir);
		dump(path);
		{
			static uint16_t keep[LCD_HEIGHT][LCD_WIDTH];
			UiMain_t x = w;
			x.side[0].state = UI_STATE_RX;   /* heard again, then quiet with the time again */
			x.side[0].meter = 5;
			x.side[0].since[0] = 0;
			UI_MainDraw(&x, false);
			UI_MainDraw(&w, false);
			memcpy(keep, fb, sizeof fb);
			UI_MainDraw(&w, true);
			if (memcmp(keep, fb, sizeof fb)) {
				printf("FAIL: the time since a reception left something behind\n");
				return 1;
			}
		}
		UI_MainDraw(&v, true);           /* back to the scene the next checks expect */
	}

	/* the same scene drawn from scratch must look the same as the one drawn by changes */
	{
		static uint16_t keep[LCD_HEIGHT][LCD_WIDTH];
		memcpy(keep, fb, sizeof fb);
		memset(fb, 0xAA, sizeof fb);
		UI_MainDraw(&v, true);
		if (memcmp(keep, fb, sizeof fb)) {
			printf("FAIL: drawing only the changes left a different screen than a full redraw\n");
			return 1;
		}
	}
	/* the menu (src/ui/screen_menu.c): the first page (sections with their number ranges, ABOUT last), a section,
	 * a channel name being edited, and SYSTEM with the hidden items after a start with = held. Names and numbers
	 * as the app has them (ENABLE_KEYTEST on). */
	{
		static const char *const PAGE[] = { "CHANNEL", "SCAN", "TRANSMIT", "APPS", "BLUETOOTH", "SYSTEM", "ABOUT" };
		static const char *const PAGE_R[] = { "1-14", "15-21", "22-32", "33-40", "41-45", "46-59", 0 };
		static const char *const CH[] = { "SHIFT", "OFFSET", "TX POWER", "BANDWIDTH", "MODULATION", "STEP",
		                                  "SQUELCH" };
		static const char *const SYS[] = { "AUTO LOCK", "LOCK PTT", "MENU EXIT", "BUTTON MAP", "TASK MANAGER", "SLEEP NOW",
		                                   "KEY TEST", "REGION", "TX LOCK" };
		UiMenu_t m;
		memset(&m, 0, sizeof m);
		m.title = "MENU";
		m.count = 7;
		m.sel = 0;
		m.cursor = -1;
		for (int r = 0; r < 7; r++) {
			m.name[r] = PAGE[r];
			m.right[r] = PAGE_R[r];
		}
		m.value = "14 ITEMS";
		UI_MenuDraw(&m, true);
		snprintf(path, sizeof path, "%s/menu.ppm", dir);
		dump(path);
		{                                           /* What a key costs the panel, in pixels. This is what drawing by
		                                             * changes saves, and the last case must write nothing at all. */
			static uint16_t keep[LCD_HEIGHT][LCD_WIDTH];
			unsigned page, row, corner;
			UiMenu_t w = m;                         /* the first page, as it is on screen now */

			drawn = 0;
			UI_MenuDraw(&w, true);
			page = drawn;
			w.sel = 1;                              /* UP or DOWN: two rows move, and the value with them */
			w.value = "21 ITEMS";
			drawn = 0;
			UI_MenuDraw(&w, false);
			row = drawn;
			strcpy(w.corner, "02/07");              /* a number typed in the corner: the corner alone */
			drawn = 0;
			UI_MenuDraw(&w, false);
			corner = drawn;
			memcpy(keep, fb, sizeof fb);
			drawn = 0;
			UI_MenuDraw(&w, false);                 /* nothing changed */
			if (drawn || memcmp(keep, fb, sizeof fb)) {
				printf("FAIL: a menu drawn again with nothing changed wrote %u pixels\n", drawn);
				return 1;
			}
			printf("menu redraw in pixels: the page %u, a row %u, the corner %u, nothing %u\n", page, row, corner, drawn);
			UI_MenuDraw(&m, true);                  /* back to the scene the next checks expect */
		}
		{                                           /* a page is drawn over the page before it: the result must be the same as
		                                             * drawing that page into a blank panel */
			static uint16_t keep[LCD_HEIGHT][LCD_WIDTH];
			UiMenu_t u = m;
			u.title = "SYSTEM";
			u.count = 9;
			u.sel = 1;
			u.value = "ON";
			for (int r = 0; r < UI_MENU_ROWS; r++) {
				u.name[r] = SYS[r];
				u.num[r] = (uint8_t)(46 + r);
				u.right[r] = 0;
			}
			UI_MenuDraw(&u, true);
			memcpy(keep, fb, sizeof fb);
			memset(fb, 0xAA, sizeof fb);
			UI_MenuDraw(&u, true);
			if (memcmp(keep, fb, sizeof fb)) {
				printf("FAIL: a menu page leaves something of the page before it\n");
				return 1;
			}
			/* One row scrolled off the top. The rows move up one and nothing is cleared first, so each row paints over
			 * the one it replaces. Drawn by changes, the panel must match that page drawn whole. */
			u.top = 1;
			u.sel = 4;
			for (int r = 0; r < UI_MENU_ROWS; r++)
				u.num[r] = (uint8_t)(47 + r);
			UI_MenuDraw(&u, true);                  /* the page the radio shows */
			u.top = 2;                              /* DOWN: one row on, and the selection with it */
			u.sel = 5;
			for (int r = 0; r < UI_MENU_ROWS; r++)
				u.num[r] = (uint8_t)(48 + r);
			UI_MenuDraw(&u, false);                 /* only what changed */
			memcpy(keep, fb, sizeof fb);
			memset(fb, 0xAA, sizeof fb);
			UI_MenuDraw(&u, true);
			if (memcmp(keep, fb, sizeof fb)) {
				printf("FAIL: a menu scrolled a row is not that page drawn whole\n");
				return 1;
			}

			/* A page with fewer rows than the page before it, as APPS with three apps after a page of seven. The rows
			 * it hasn't got get their background, or the rows of the page before show through. */
			UI_MenuDraw(&m, true);                  /* the page of seven, as the next page finds it */
			u = m;
			u.count = 3;
			u.sel = 1;
			u.top = 0;
			u.value = "3 ITEMS";
			for (int r = 0; r < UI_MENU_ROWS; r++) {
				u.name[r] = r < 3 ? PAGE[r] : 0;
				u.right[r] = r < 3 ? PAGE_R[r] : 0;
			}
			UI_MenuDraw(&u, true);                  /* a page change is drawn whole (app.c sets s_redraw) */
			memcpy(keep, fb, sizeof fb);
			memset(fb, 0xAA, sizeof fb);
			UI_MenuDraw(&u, true);
			if (memcmp(keep, fb, sizeof fb)) {
				printf("FAIL: a shorter menu page keeps rows of the page before it\n");
				return 1;
			}
			UI_MenuDraw(&m, true);
		}

		memset(&m, 0, sizeof m);                    /* an app's row: its version, then asked whether to delete it */
		m.title = "APPS";
		m.count = 4;
		m.sel = 2;
		m.cursor = -1;
		m.name[0] = "FM RADIO"; m.name[1] = "WEATHER"; m.name[2] = "SPECTRUM"; m.name[3] = "SNAKE";
		for (int r = 0; r < 4; r++)
			m.num[r] = (uint8_t)(30 + r);
		strcpy(m.corner, "32/58");
		m.value = "OPEN";
		m.note = "V1.0";
		UI_MenuDraw(&m, true);
		snprintf(path, sizeof path, "%s/menu_apps.ppm", dir);
		dump(path);
		{                                           /* DOWN moves to the next app: the value is the same word, OPEN, but the
		                                             * version under it is another, so the value line must be drawn again
		                                             * (2026-12-05) */
			static uint16_t keep[LCD_HEIGHT][LCD_WIDTH];
			UiMenu_t a = m;
			a.sel = 3;                              /* SNAKE */
			strcpy(a.corner, "33/58");
			a.note = "V1.3";
			UI_MenuDraw(&a, false);
			memcpy(keep, fb, sizeof fb);
			memset(fb, 0xAA, sizeof fb);
			UI_MenuDraw(&a, true);
			if (memcmp(keep, fb, sizeof fb)) {
				printf("FAIL: the menu's value line keeps the note of the row before it\n");
				return 1;
			}
			UI_MenuDraw(&m, true);                  /* back to the scene the next checks expect */
		}
		m.value = "DELETE?";
		m.note = "MENU YES   EXIT NO";
		m.warn = true;
		UI_MenuDraw(&m, false);
		snprintf(path, sizeof path, "%s/menu_delete.ppm", dir);
		dump(path);

		memset(&m, 0, sizeof m);
		m.title = "CHANNEL";
		m.count = 14;
		m.sel = 10;                                 /* SQUELCH, item 11 */
		m.top = UI_MenuTop(m.sel);
		m.cursor = -1;
		for (int r = 0; r < UI_MENU_ROWS; r++) {
			m.name[r] = CH[r];
			m.num[r] = (uint8_t)(m.top + r + 1);
		}
		strcpy(m.corner, "11/51");
		m.value = "3";
		UI_MenuDraw(&m, true);
		snprintf(path, sizeof path, "%s/menu_channel.ppm", dir);
		dump(path);

		m.sel = 1;                                  /* CH NAME, item 2, being edited */
		m.top = 0;
		{
			static const char *const TOP[] = { "FREQUENCY", "CH NAME", "RX TONE", "TX TONE", "SHIFT", "OFFSET",
			                                   "TX POWER" };
			for (int r = 0; r < UI_MENU_ROWS; r++) {
				m.name[r] = TOP[r];
				m.num[r] = (uint8_t)(r + 1);
			}
		}
		strcpy(m.corner, "ABC");             /* typing: letters (F: 123) */
		m.corner_warn = true;
		m.value = "CITY RPT";
		m.edit = true;
		m.cursor = 8;                                /* after the text: the next letter */
		UI_MenuDraw(&m, true);
		snprintf(path, sizeof path, "%s/menu_name.ppm", dir);
		dump(path);

		memset(&m, 0, sizeof m);
		m.title = "SYSTEM";
		m.count = 16;
		m.sel = 14;                                 /* REGION, item 52 */
		m.top = UI_MenuTop(m.sel);
		m.cursor = -1;
		for (int r = 0; r < UI_MENU_ROWS; r++) {
			m.name[r] = SYS[m.top + r - 7];
			m.num[r] = (uint8_t)(38 + m.top + r);
			m.hidden[r] = m.top + r >= 14;
		}
		strcpy(m.corner, "52/53");
		m.corner_warn = true;
		m.value = "US";
		m.edit = true;
		UI_MenuDraw(&m, true);
		snprintf(path, sizeof path, "%s/menu_hidden.ppm", dir);
		dump(path);
		{                                           /* a key draws only what changed, and that is the same screen */
			static uint16_t keep[LCD_HEIGHT][LCD_WIDTH];
			UiMenu_t n = m;
			UI_MenuDraw(&n, true);                  /* the page as it is, whole */
			n.sel = 12;                             /* the selection moved, its value with it */
			n.value = "OFF";
			UI_MenuDraw(&n, false);
			memcpy(keep, fb, sizeof fb);
			memset(fb, 0xAA, sizeof fb);
			UI_MenuDraw(&n, true);
			if (memcmp(keep, fb, sizeof fb)) {
				printf("FAIL: the menu's changes are not the same screen as the whole page\n");
				return 1;
			}
			UI_MenuDraw(&m, true);
		}
	}

	/* the apps (src/ui/screen_apps.c), with made-up readings */
	{
		/* spectrum: noise, a strong carrier left of centre, a weaker one right */
		UI_SpectrumFrame("12.5K 3.2MS", "-400K", "145.520", "+400K");
		for (int i = 0; i < UI_SPECTRUM_N; i++) {
			int h = 6 + (i * 7919) % 9;
			if (i >= 20 && i <= 22)
				h = i == 21 ? 70 : 38;
			if (i == 44)
				h = 30;
			UI_SpectrumBar((uint8_t)i, (uint8_t)h, i == 21);
		}
		UI_SpectrumPeak("PK 145.395 -76dBm", false);
		snprintf(path, sizeof path, "%s/app_spectrum.ppm", dir);
		dump(path);

		/* signal meter: a fox getting closer */
		static UiMeter_t m;
		memset(&m, 0, sizeof m);
		strcpy(m.left, "MR 012");
		strcpy(m.right, "FOX HUNT");
		m.dbm = -87;
		m.peak_dbm = -79;
		strcpy(m.sunits, "S9");
		m.hist_n = 90;
		for (int i = 0; i < m.hist_n; i++)
			m.hist[i] = (uint8_t)(8 + i * 30 / 90 + (i * 31) % 6);
		m.tick_sound = true;
		m.open = true;
		UI_MeterDraw(&m, true);
		snprintf(path, sizeof path, "%s/app_meter.ppm", dir);
		dump(path);

		/* system info */
		UiInfo_t p;
		memset(&p, 0, sizeof p);
		p.title = "SYSTEM INFO";
		p.label[0] = "BATTERY";  p.value[0] = "7.42V 63%";
		p.label[1] = "CALIB";    p.value[1] = "OK";
		p.label[2] = "FLASH";    p.value[2] = "OK";
		p.label[3] = "CHANNELS"; p.value[3] = "37 USED";
		p.label[4] = "TX LOCK";  p.value[4] = "HAM US";
		p.label[5] = "UPTIME";   p.value[5] = "1:23:45";
		p.label[6] = "VERSION";  p.value[6] = "1.0.18";
		p.label[7] = "BUILD";    p.value[7] = "81689c1";
		p.label[8] = "START";    p.value[8] = "NORMAL";
		p.hint = "ANY KEY: BACK";
		UI_InfoDraw(&p, true);
		snprintf(path, sizeof path, "%s/app_sysinfo.ppm", dir);
		dump(path);

		/* FM radio, with its diagnostic lines as they should read when it runs */
		static UiFm_t fm;
		memset(&fm, 0, sizeof fm);
		strcpy(fm.freq, "101.5");
		fm.stereo = true;
		fm.level = 72;
		fm.vol = 10;
		strcpy(fm.diag[0], "S9 CK0200/01C2 H10272");
		strcpy(fm.diag[1], "IRQ/S 1172 PK 9311");
		strcpy(fm.diag[2], "OUT/S 48000 DR 0 A0");
		strcpy(fm.bottom, "=SEEK A/B RDS * F+UP");
		gUiStatus.fkey = UI_F_KEY;
		UI_FmDraw(&fm, true);
		gUiStatus.fkey = UI_F_NONE;
		snprintf(path, sizeof path, "%s/app_fm.ppm", dir);
		dump(path);

		/* a call over an app's bar, answering it, and the app's own bar after it, changed meanwhile */
		{
			static uint16_t keep[LCD_HEIGHT][LCD_WIDTH];
			UI_StatusRefresh();
			strcpy(gUiStatus.call, "B: CITY RPTR 70");
			gUiStatus.call_bars = 5;
			UI_StatusRefresh();
			snprintf(path, sizeof path, "%s/app_call.ppm", dir);
			dump(path);
			UI_TitleRight("MONO", COLOR_WARN);
			strcpy(gUiStatus.call, "A: 462.5625");
			gUiStatus.call_tx = true;
			gUiStatus.call_bars = 7;
			UI_StatusRefresh();
			snprintf(path, sizeof path, "%s/app_call_tx.ppm", dir);
			dump(path);
			gUiStatus.call[0] = 0;
			gUiStatus.call_tx = false;
			UI_StatusRefresh();
			memcpy(keep, fb, sizeof fb);
			UI_TitleBar("FM RADIO", "");
			UI_TitleRight("MONO", COLOR_WARN);
			if (memcmp(keep, fb, sizeof fb)) {
				printf("FAIL: the bar after a call\n");
				return 1;
			}
			strcpy(gUiStatus.battery_text, "1:05");
			gUiStatus.timer = COLOR_INFO;
			UI_StatusRefresh();
			snprintf(path, sizeof path, "%s/app_timerbar.ppm", dir);
			dump(path);
			gUiStatus.battery_text[0] = 0;
			gUiStatus.timer = 0;
			UI_StatusRefresh();
		}

		/* FM radio in a normal build: no diagnostics, RDS station name and radio text instead */
		memset(fm.diag, 0, sizeof fm.diag);
		strcpy(fm.freq, "101.1");
		strcpy(fm.ps, "WOPN    ");
		strcpy(fm.rt, "NOW PLAYING: SOME SON");
		UI_FmDraw(&fm, true);
		snprintf(path, sizeof path, "%s/app_fm_rds.ppm", dir);
		dump(path);

		/* the RDS page (A/B), as the FM app fills it */
		static UiRds_t rp;
		static const char *const RL[UI_RDS_LINES] = {
			"PI 7B33 WOPN", "PS  WOPN", "PTY 10 COUNTRY", "PTYN COUNTRY!", "TP1 TA0 MUSIC DI 0001",
			"UTC 2026-11-27 07:45", "LOCAL 02:45 -5.0H", "AF 101.1 103.3", "NOW PLAYING: SOME SON",
			"G BY SOMEONE ON WOPN ", "101.1                ", "S P 453/0 0 2 4 A" };
		memset(&rp, 0, sizeof rp);
		strcpy(rp.right, "101.1");
		for (int i = 0; i < UI_RDS_LINES; i++)
			strcpy(rp.line[i], RL[i]);
		UI_RdsDraw(&rp, true);
		snprintf(path, sizeof path, "%s/app_rds.ppm", dir);
		dump(path);

		/* channel book, drawn with the menu screen */
		static const char *const CH[] = { "001 CALLING", "002 145.500", "005 CITY RPTR", "012 W1AW",
		                                  "013 GMRS 20", "020 MARINE 16", "021 NOAA 1" };
		UiMenu_t c;
		memset(&c, 0, sizeof c);
		c.title = "CHANNELS";
		c.count = 7;
		c.sel = 2;
		c.cursor = -1;
		for (int r = 0; r < 7; r++)
			c.name[r] = CH[r];
		strcpy(c.corner, "CH 5");
		c.value = "146.94000";
		UI_MenuDraw(&c, true);
		snprintf(path, sizeof path, "%s/app_channels.ppm", dir);
		dump(path);

		/* snake */
		UI_GameFrame("SNAKE");
		UI_GameScore("SCORE 7");
		for (int i = 0; i < 9; i++)
			UI_GameCell((uint8_t)(6 + i), 9, i == 8 ? COLOR_ACCENT : COLOR_RX);
		for (int i = 0; i < 3; i++)
			UI_GameCell(5, (uint8_t)(9 - i), COLOR_RX);
		UI_GameCell(16, 4, COLOR_TX);
		snprintf(path, sizeof path, "%s/app_snake.ppm", dir);
		dump(path);

		/* WATERFALL, FREQ LIST, MARINE, TIMER and HAM REF are apps of UV-5R-Mini-Apps since 1.0.18 (commit 67eae4d took
		 * their sources out of this repo), so this preview has no scenes for them. */

		/* FREQ COPY, as app/fcopy.c lays it out, a radio caught */
		ST7735S_FillRect(0, 0, LCD_WIDTH, LCD_HEIGHT, COLOR_BG);
		UI_TitleBar("FREQ COPY", "");
		UI_PrintString("FREQ", 2, 14, COLOR_DIM, COLOR_BG, 1);
		UI_PrintString("TONE", 2, 46, COLOR_DIM, COLOR_BG, 1);
		UI_PrintString("146.52000 ", 2, 24, COLOR_ACCENT, COLOR_BG, 2);
		UI_PrintString("100.0HZ   ", 2, 56, COLOR_ACCENT, COLOR_BG, 2);
		UI_PrintString("SCAN CMP. ", 2, 80, COLOR_TEXT, COLOR_BG, 2);
		UI_PrintPadded("MENU SAVE  * AGAIN", 2, 118, COLOR_DIM, COLOR_BG, 21);
		snprintf(path, sizeof path, "%s/app_fcopy.ppm", dir);
		dump(path);

		/* MORSE, as app/morseapp.c lays it out: reading a CQ, then typing */
		for (int typing = 0; typing < 2; typing++) {
			static const char *const R[2][10] = {
				{ "HEARD  18 WPM", "", "CQ CQ CQ DE W1AW W1AW", "W1AW K", "SEND ON A 146.52000",
				  "CQ CQ DE N0CALL K", "SPEED 15 WPM (UP/DN)", "MENU TYPE A MESSAGE", "1 TRANSMIT IT",
				  "2 PLAY   3 PRACTICE" },
				{ "HEARD  18 WPM", "", "CQ CQ CQ DE W1AW W1AW", "W1AW K", "TYPE THE MESSAGE",
				  "CQ CQ DE N0C_     ABC", "2-9 LETTERS  0 SPACE", "SAME KEY: NEXT LETTER",
				  "* DELETE  # ABC/123", "MENU DONE" } };
			static const uint8_t Y[10] = { 13, 23, 33, 43, 66, 76, 86, 96, 106, 118 };
			ST7735S_FillRect(0, 0, LCD_WIDTH, LCD_HEIGHT, COLOR_BG);
			UI_TitleBar("MORSE", "");
			UI_TitleRight("RX", COLOR_RX);
			for (int r = 0; r < 10; r++)
				UI_PrintPadded(R[typing][r], 2, Y[r], r == 4 ? (typing ? COLOR_WARN : COLOR_ACCENT)
				               : (r >= 1 && r <= 3) || r == 5 ? COLOR_TEXT : typing && r == 9 ? COLOR_ACCENT
				               : COLOR_DIM, COLOR_BG, 21);
			UI_PrintPadded("CARRIER 172       KEY", 2, 53, COLOR_RX, COLOR_BG, 21);
			snprintf(path, sizeof path, "%s/app_morse%s.ppm", dir, typing ? "_type" : "");
			dump(path);
		}

		APP_WEATHER.enter();
		APP_WEATHER.tick(true);
		if (listening != 16247500u) {
			printf("WEATHER did not choose the strongest\n");
			bad++;
		}
		snprintf(path, sizeof path, "%s/app_weather.ppm", dir);
		dump(path);
		APP_WEATHER.key(KEY_ACT_DOWN);       /* WX2, then past the ends */
		if (listening != 16240000u || (APP_WEATHER.key(KEY_7), listening != 16252500u)
		    || (APP_WEATHER.key(KEY_ACT_UP), listening != 16255000u)) {
			printf("WEATHER keys\n");
			bad++;
		}
		APP_HEARD.enter();
		APP_HEARD.tick(true);
		APP_HEARD.key(KEY_ACT_DOWN);
		APP_HEARD.key(KEY_ACT_DOWN);
		snprintf(path, sizeof path, "%s/app_heard.ppm", dir);
		dump(path);
		if (APP_HEARD.key(KEY_ACT_MENU) != APPS_CHANNEL || gAppsChannel != 21 || (APP_HEARD.key(KEY_ACT_UP), APP_HEARD.key(KEY_ACT_MENU)) != APPS_TUNE
		    || gAppsTune != 14652000u || (APP_HEARD.key(KEY_0), APP_HEARD.key(KEY_ACT_MENU)) != APPS_STAY) {
			printf("HEARD keys\n");
			bad++;
		}

		/* the main screen reading Morse on the bottom line */
		{
			static UiMain_t m;
			memset(&m, 0, sizeof m);
			side(&m.side[0], 14405000u, "", UI_TONE_NONE, "");
			side(&m.side[1], 44600625u, "CH-003 PMR3", UI_TONE_CTCSS, "88.5");
			m.side[0].state = UI_STATE_RX;
			m.side[0].meter = 5;
			m.side[0].squelch = 3; m.side[1].squelch = 3; m.battery = 3;
			strcpy(m.bottom, "CW CQ DE W1AW K");
			m.bottom_color = COLOR_ACCENT;
			UI_MainDraw(&m, true);
			snprintf(path, sizeof path, "%s/main_cw.ppm", dir);
			dump(path);
		}
	}

	/* Scan panel: both sides/layouts, all display choices, 12-character names and 999/999.
	 * Every incremental transition must exactly match a clean render, including RX/hold/stop/typing. */
	{
		UiMain_t n = {0};
		static uint16_t keep[128][128];
		side(&n.side[0], 44287500u, "LOCAL", UI_TONE_CTCSS, "107.2");
		side(&n.side[1], 14652000u, "001 LOCAL", UI_TONE_NONE, "");
		strcpy(n.side[1].big, "SIMPLEX"); n.side[1].channel_name = true;
		n.battery = 3; n.bottom_color = COLOR_DIM;
		for (unsigned single = 0; single < 2; single++) for (unsigned active = 0; active < 2; active++) {
			n.single = single; n.active = active; n.scan = true; n.scan_hold = false;
			UiSide_t *a = &n.side[active];
			strcpy(a->label, "LOCAL"); a->state = UI_STATE_IDLE;
			for (unsigned mode = 0; mode < 4; mode++) {
				strcpy(a->big, mode == 1 ? "CH-211" : mode == 2 ? "" : "KJ7IY COLTON");
				a->channel_name = mode == 0 || mode == 3;
				a->name_freq = mode == 3;
				n.scan_pos = 37; n.scan_total = 100;
				UI_MainDraw(&n, true);
				if (!single && !active) {
					const char *names[] = {"name", "number", "freq", "name_frequency"};
					snprintf(path, sizeof path, "%s/scan_%s.ppm", dir, names[mode]); dump(path);
				}
				for (unsigned change = 0; change < 13; change++) {
					UiMain_t next = n; UiSide_t *b = &next.side[active];
					if (change == 0) strcpy(b->big, "NORTH COUNTY");
					if (change == 1) strcpy(b->big, "X");
					if (change == 2) next.scan_pos = next.scan_total = 999;
					if (change == 3) next.scan_pos = next.scan_total = 1;
					if (change == 4) next.scan_pos = next.scan_total = 0;
					if (change == 5) {b->state = UI_STATE_RX; b->meter = 5;}
					if (change == 6) next.scan_hold = true;
					if (change == 7) next.scan = false;
					if (change == 8) b->state = UI_STATE_TX;
					if (change == 9) strcpy(next.entry, "146.52000");
					if (change == 10) next.active ^= 1;
					if (change == 11) next.single = !single;
					if (change == 12) strcpy(b->label, "ABCDEFGHIJKL");
					UI_MainDraw(&n, true); UI_MainDraw(&next, false); memcpy(keep, fb, sizeof fb);
					UI_MainDraw(&next, true);
					if (change == 2) { /* verify the rendered digits, not just incremental/full agreement */
						unsigned cy = single ? 92 : 53 + active * 51;
						UI_PrintString6x6("999/999", 84, cy, COLOR_INFO, COLOR_BG);
					}
					if (memcmp(keep, fb, sizeof fb)) {printf("scan transition %u mode %u single %u active %u\n", change, mode, single, active);bad++;}
					UI_MainDraw(&n, false); memcpy(keep, fb, sizeof fb); UI_MainDraw(&n, true);
					if (memcmp(keep, fb, sizeof fb)) {printf("scan return %u mode %u single %u active %u\n", change, mode, single, active);bad++;}
					if (!active && mode == 0 && change == 0) {
						UI_MainDraw(&next, true); snprintf(path, sizeof path, "%s/scan_%s.ppm", dir, single ? "single" : "long_name"); dump(path);
					}
					if (!single && !active && mode == 0 && change == 5) {
						UI_MainDraw(&next, true); snprintf(path, sizeof path, "%s/scan_receiving.ppm", dir); dump(path);
					}
				}
				UI_MainDraw(&n, true); drawn = 0; UI_MainDraw(&n, false);
				if (drawn) {printf("unchanged scan redrew %u pixels\n", drawn);bad++;}
			}
		}
	}

	/* Combined name/frequency layout: partial redraws must match a complete redraw. */
	for (unsigned single = 0; single < 2; single++) for (unsigned active = 0; active < 2; active++) {
		UiMain_t n = {0};
		n.single = single; n.active = active; n.battery = 3; n.bottom_color = COLOR_DIM;
		side(&n.side[0], 14652000u, "CH-001", UI_TONE_NONE, "");
		side(&n.side[1], 44200000u, "CH-002", UI_TONE_CTCSS, "100.0");
		strcpy(n.side[0].big, "NORTH COUNTY"); n.side[0].channel_name = true; strcpy(n.side[1].big, "SOUTH COUNTY"); n.side[1].channel_name = true;
		n.side[0].name_freq = n.side[1].name_freq = true;
		n.side[0].squelch = n.side[1].squelch = 3; n.side[0].power_letter = 'H';
		if (!active) {
			UI_MainDraw(&n, true);
			snprintf(path, sizeof path, "%s/name_frequency_%s.ppm", dir, single ? "single" : "dual"); dump(path);
		}
		for (unsigned change = 0; change < 13; change++) {
			UiMain_t next = n; UiSide_t *a = &next.side[active];
			if (change == 0) a->name_freq = false;
			if (change == 1) a->freq = 44600625u;
			if (change == 2) strcpy(a->big, "SHORT");
			if (change == 3) a->rx_only = true;
			if (change == 4) a->state = UI_STATE_RX;
			if (change == 5) a->state = UI_STATE_TX;
			if (change == 6) strcpy(next.entry, "145.52500");
			if (change == 7) next.scan = true;
			if (change == 8) next.single = !single;
			if (change == 9) next.active ^= 1;
			if (change == 10) strcpy(a->label, "001 LOCAL");
			if (change == 11) { a->tone_kind = UI_TONE_DCS; strcpy(a->tone, "88.5/D023N"); a->shift = 1; }
			if (change == 12) { a->name_freq = a->channel_name = false; a->big[0] = 0; }
			uint16_t keep[LCD_HEIGHT][LCD_WIDTH];
			UI_MainDraw(&n, true); UI_MainDraw(&next, false); memcpy(keep, fb, sizeof fb);
			UI_MainDraw(&next, true);
			if (memcmp(keep, fb, sizeof fb)) { printf("name/freq transition %u single %u active %u\n", change, single, active); bad++; }
			UI_MainDraw(&n, false); memcpy(keep, fb, sizeof fb); UI_MainDraw(&n, true);
			if (memcmp(keep, fb, sizeof fb)) { printf("name/freq return %u single %u active %u\n", change, single, active); bad++; }
		}
		UI_MainDraw(&n, true); drawn = 0; UI_MainDraw(&n, false);
		if (drawn) { printf("unchanged name/freq redrew %u pixels\n", drawn); bad++; }
	}

	/* Ordinary NAME uses all twelve glyphs on one row, including RX-only and both panel layouts. */
	for (unsigned single = 0; single < 2; single++) for (unsigned active = 0; active < 2; active++)
	for (unsigned rx_only = 0; rx_only < 2; rx_only++) {
		UiMain_t n = {0};
		n.single = single; n.active = active; n.battery = 3; n.bottom_color = COLOR_DIM;
		side(&n.side[0], 14652000u, "001 146.520", UI_TONE_NONE, "");
		side(&n.side[1], 44200000u, "002 442.000", UI_TONE_NONE, "");
		UiSide_t *a = &n.side[active];
		a->channel_name = true; a->rx_only = rx_only; strcpy(a->big, "KJ7IY COLTON");
		if (!active && !rx_only) {
			UI_MainDraw(&n, true);
			snprintf(path, sizeof path, "%s/name_12_%s.ppm", dir, single ? "single" : "dual"); dump(path);
		}
		uint16_t keep[LCD_HEIGHT][LCD_WIDTH];
		UI_MainDraw(&n, true); memcpy(keep, fb, sizeof fb);
		UiMain_t tail = n; tail.side[active].big[11] = 'X'; UI_MainDraw(&tail, true);
		unsigned changed = 0, bx = rx_only ? 15 : 10;
		unsigned y0 = single ? 47 : 28 + 51 * active;
		for (unsigned y = 0; y < LCD_HEIGHT; y++) for (unsigned x = 0; x < LCD_WIDTH; x++)
			if (keep[y][x] != fb[y][x]) {
				changed++;
				if (y < y0 || y >= y0 + 12 || x < bx + 11 * 9 || x >= bx + 12 * 9) bad++;
			}
		if (!changed) { puts("twelfth name character missing"); bad++; }
		for (unsigned change = 0; change < 11; change++) {
			UiMain_t next = n; UiSide_t *b = &next.side[active];
			if (change == 0) strcpy(b->big, "X");
			if (change == 1) b->name_freq = true;
			if (change == 2) { b->channel_name = false; strcpy(b->big, "CH-001"); }
			if (change == 3) { b->channel_name = false; b->big[0] = 0; }
			if (change == 4) b->rx_only = !rx_only;
			if (change == 5) strcpy(next.entry, "145.52500");
			if (change == 6) next.scan = true;
			if (change == 7) b->state = UI_STATE_RX;
			if (change == 8) b->state = UI_STATE_TX;
			if (change == 9) next.active ^= 1;
			if (change == 10) next.single = !single;
			UI_MainDraw(&n, true); UI_MainDraw(&next, false); memcpy(keep, fb, sizeof fb);
			UI_MainDraw(&next, true);
			if (memcmp(keep, fb, sizeof fb)) { printf("name transition %u single %u active %u rxonly %u\n", change, single, active, rx_only); bad++; }
			UI_MainDraw(&n, false); memcpy(keep, fb, sizeof fb); UI_MainDraw(&n, true);
			if (memcmp(keep, fb, sizeof fb)) { printf("name return %u single %u active %u rxonly %u\n", change, single, active, rx_only); bad++; }
		}
	}
#if CHANNEL_NAMES16
	/* Timing boundaries and incremental redraws after leaving a scrolled name. */
	{
		UiMain_t n = {0}, next;
		uint16_t pixels[128][128];
		side(&n.side[0], 14652000u, "001 146.520", UI_TONE_NONE, "");
		side(&n.side[1], 44200000u, "002 442.000", UI_TONE_NONE, "");
		n.side[0].channel_name = n.side[1].channel_name = true;
		strcpy(n.side[0].big, "MOUNT HOOD NORTH");
		strcpy(n.side[1].big, "ABCDEFGHIJKLMNOP");
		n.battery = 4;
		for (unsigned state = 0; state < 5; state++) {
			n.now_ms = 0; UI_MainDraw(&n, true);
			n.now_ms = 4050; UI_MainDraw(&n, false);
			next = n; next.now_ms = 4100;
			if (state == 0) next.scan = true;
			if (state == 1) next.side[0].state = UI_STATE_TX;
			if (state == 2) next.active = 1;
			if (state == 3) strcpy(next.side[0].big, "SHORT");
			if (state == 4) strcpy(next.entry, "146.52000");
			UI_MainDraw(&next, false); memcpy(pixels, fb, sizeof fb); UI_MainDraw(&next, true);
			if (memcmp(pixels, fb, sizeof fb)) { printf("name scroll reset %u\n", state); bad++; }
		}
		for (unsigned len = 0; len <= 12; len++)
			for (unsigned t = 0; t < 10000; t += 137)
				if (UI_NameWindowOffset(len, 9, 113, t)) bad++;
		for (unsigned width = 111; width <= 113; width += 2) for (unsigned len = 13; len <= 16; len++) {
			unsigned end = len * 9 - width, end_at = 3000 + (len - 13) * 350;
			if (UI_NameWindowOffset(len, 9, width, 2999)
			    || UI_NameWindowOffset(len, 9, width, end_at) != end
			    || UI_NameWindowOffset(len, 9, width, end_at + 2999) != end
			    || UI_NameWindowOffset(len, 9, width, end_at + 3000)
			    || UI_NameWindowOffset(len, 9, width, 60000)) bad++;
		}
	}
	/* Combined layout: prove the long name actually moves, the frequency stays fixed,
	 * and incremental resets match full frames. No uploaded font is selected here. */
	for (unsigned single = 0; single < 2; single++) for (unsigned rx = 0; rx < 2; rx++) {
		UiMain_t n = {0}; uint16_t start[128][128], end[128][128], keep[128][128];
		n.single = single; n.battery = 3;
		side(&n.side[0], 14652000u, "CH-001", UI_TONE_NONE, "");
		side(&n.side[1], 44200000u, "CH-002", UI_TONE_CTCSS, "100.0");
		for (unsigned side_n = 0; side_n < 2; side_n++) {
			n.side[side_n].name_freq = n.side[side_n].channel_name = true;
			strcpy(n.side[side_n].big, "ABCDEFGHIJKLMNOP");
		}
		n.side[0].rx_only = rx;
		UI_MainDraw(&n, true); memcpy(start, fb, sizeof fb);
		n.now_ms = 4050; UI_MainDraw(&n, false); memcpy(end, fb, sizeof fb);
		unsigned x = rx ? 15u : 10u, y = single ? 43u : 26u;
		if (!memcmp(start, end, sizeof fb)) { puts("combined name did not scroll"); bad++; }
		for (unsigned row = 0; row < 128; row++) if (row < y || row >= y + 12)
			if (memcmp(start[row], end[row], sizeof start[row])) { puts("combined scroll changed another row"); bad++; }
		UI_MainDraw(&n, true);
		UI_PrintWindow9x12(n.side[0].big, x, y, rx ? 111 : 113, rx ? 33 : 31, COLOR_TEXT, COLOR_BG);
		if (memcmp(end, fb, sizeof fb)) { puts("combined scroll end pixels"); bad++; }
		n.now_ms = 0; UI_MainDraw(&n, true);
		if (!rx) { snprintf(path, sizeof path, "%s/name_frequency_16_%s_start.ppm", dir, single ? "single" : "dual"); dump(path); }
		n.now_ms = 4050; UI_MainDraw(&n, false);
		if (!rx) { snprintf(path, sizeof path, "%s/name_frequency_16_%s_end.ppm", dir, single ? "single" : "dual"); dump(path); }
		n.now_ms = 8000; UI_MainDraw(&n, false);
		if (memcmp(start, fb, sizeof fb)) { puts("combined name did not return"); bad++; }
		for (unsigned state = 0; state < 7; state++) {
			n.now_ms = 0; UI_MainDraw(&n, true); n.now_ms = 4050; UI_MainDraw(&n, false);
			UiMain_t next = n;
			if (state == 0) next.scan = true;
			if (state == 1) next.side[0].state = UI_STATE_TX;
			if (state == 2) next.active = 1;
			if (state == 3) strcpy(next.side[0].big, "SHORT");
			if (state == 4) strcpy(next.entry, "146.52000");
			if (state == 5) next.side[0].name_freq = false;
			if (state == 6) next.side[0].rx_only = !rx;
			UI_MainDraw(&next, false); memcpy(keep, fb, sizeof fb); UI_MainDraw(&next, true);
			if (memcmp(keep, fb, sizeof fb)) { printf("combined reset %u single=%u rx=%u\n", state, single, rx); bad++; }
		}
	}
	/* Actual optional NAME slot and bundled fallback, in both panel layouts. */
	{
		FILE *f=fopen("assets/fonts/uploadable/ui-plus-9x12.fnt","rb");
		if(!f) return 2;
		memset(font_bytes,255,sizeof font_bytes);
		if(fread(font_bytes,1,2048,f)<1184) return 2;
		fclose(f);font_slot=1;UFONT_Reload();
		if(!UFONT_Ready() || UFONT_Width()!=9 || UFONT_Height()!=12) bad++;
		UiMain_t n={0}; uint16_t startpx[128][128], endpx[128][128];
		side(&n.side[0],14652000,"001",UI_TONE_NONE,"");
		n.side[0].channel_name=true;strcpy(n.side[0].big,"ABCDEFGHIJKLMNOP");n.battery=4;
		for(unsigned single=0;single<2;single++) for(unsigned rx=0;rx<2;rx++) {
			n.single=single;n.side[0].rx_only=rx;
			n.now_ms=0;UI_MainDraw(&n,true);memcpy(startpx,fb,sizeof fb);
			n.now_ms=4050;UI_MainDraw(&n,false);memcpy(endpx,fb,sizeof fb);
			unsigned x=rx?15:10,y=single?47:28;
			UI_MainDraw(&n,true);
			UFONT_PrintWindow(n.side[0].big,x,y,rx?111:113,rx?33:31,COLOR_TEXT,COLOR_BG);
			if(memcmp(endpx,fb,sizeof fb)) { printf("uploaded font scroll pixels single=%u rx=%u\n",single,rx);bad++; }
			n.now_ms=0;UI_MainDraw(&n,true);n.now_ms=8000;UI_MainDraw(&n,false);
			if(memcmp(startpx,fb,sizeof fb)) {puts("uploaded font one-pass return");bad++;}
			/* Reload same dimensions: reset without changing channel or forcing redraw. */
			n.now_ms=0;UI_MainDraw(&n,true);n.now_ms=4050;UI_MainDraw(&n,false);
			UFONT_Reload();UI_MainDraw(&n,false);
			if(memcmp(startpx,fb,sizeof fb)) {puts("font reload reset");bad++;}
		}
		n.single=false;n.side[0].rx_only=false;
		n.now_ms=0;UI_MainDraw(&n,true);snprintf(path,sizeof path,"%s/optional_name_font.ppm",dir);dump(path);
		font_slot=0;UFONT_Reload();strcpy(n.side[0].big,"ABCDEFGHIJKLMN X");
		UI_MainDraw(&n,false);memcpy(startpx,fb,sizeof fb);UI_MainDraw(&n,true);
		if(memcmp(startpx,fb,sizeof fb)) {puts("font removal fallback redraw");bad++;}
		/* Even without a slot, extended names remain one 9x12 line; never wrap. */
		UI_PrintWindow9x12("ABCDEFGHIJKLMN X",10,28,113,0,COLOR_TEXT,COLOR_BG);
		if(memcmp(startpx,fb,sizeof fb)) {puts("fallback wrapped or changed font");bad++;}
		/* A valid uploaded font of another size must not change this presentation either. */
		font_bytes[4]=8;
		unsigned crc=0;
		for(unsigned k=0;k<30+8*2*64;k++) {
			unsigned at=k<30?k:k+2;crc^=(unsigned)font_bytes[at]<<8;
			for(unsigned bit=0;bit<8;bit++) crc=((crc<<1)^((crc&0x8000)?0x1021:0))&0xffff;
		}
		font_bytes[30]=crc&255;font_bytes[31]=crc>>8;font_slot=1;UFONT_Reload();
		if(!UFONT_Ready() || UFONT_Width()!=8) {puts("alternate font fixture invalid");bad++;}
		/* A valid uploaded font of another size is used in its own size: its own cell is the scroll step. */
		n.now_ms=0;UI_MainDraw(&n,true);
		if(!memcmp(startpx,fb,sizeof fb)) {puts("non-9x12 slot was not used");bad++;}
		n.now_ms=4050;UI_MainDraw(&n,false);memcpy(endpx,fb,sizeof fb);
		n.now_ms=0;UI_MainDraw(&n,true);
		UFONT_PrintWindow(n.side[0].big,10,28,113,16*8-113,COLOR_TEXT,COLOR_BG);
		if(memcmp(endpx,fb,sizeof fb)) {puts("non-9x12 slot scroll pixels");bad++;}
		n.now_ms=0;UI_MainDraw(&n,true);
		font_bytes[0]='X';UFONT_Reload();UI_MainDraw(&n,false);
		if(memcmp(startpx,fb,sizeof fb)) {puts("corrupt slot changed required presentation");bad++;}
	}
#endif
	if (bad) {
		printf("FAIL: %u pixels or windows off the screen\n", bad);
		return 1;
	}
	printf("ui_preview: all passed\n");
	return 0;
}
