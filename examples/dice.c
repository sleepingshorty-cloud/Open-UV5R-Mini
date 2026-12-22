// DICE: MENU rolls two dice, drawn as rectangles.
#include "app/userapp.h"

#define APP_VERSION "1.0"

static int  s_die[2];
static int  s_rolls, s_left;     // faces still to show before it stops
static bool s_redraw;

static void enter(void)
{
	s_die[0] = s_die[1] = 1;
	s_redraw = true;
}

static void leave(void) { }

static AppsResult_t key(KEY_Code_t k)
{
	if (k == KEY_ACT_EXIT)
		return APPS_EXIT;
	if (k == KEY_ACT_MENU && !s_left)
		s_left = 12;
	return APPS_STAY;
}

static void die(int x, int y, int n)
{
	// which of the seven places have a dot, for 1 to 6
	static const uint8_t DOTS[7] = { 0, 0x08, 0x41, 0x49, 0x63, 0x6B, 0x77 };
	static const uint8_t PX[7] = { 6, 6, 6, 18, 30, 30, 30 }, PY[7] = { 6, 18, 30, 18, 6, 18, 30 };

	ST7735S_FillRect((uint8_t)x, (uint8_t)y, 42, 42, COLOR_TEXT);
	for (int i = 0; i < 7; i++)
		if (DOTS[n] >> i & 1)
			ST7735S_FillRect((uint8_t)(x + PX[i]), (uint8_t)(y + PY[i]), 6, 6, COLOR_BG);
}

static AppsResult_t tick(bool full)
{
	static uint32_t next;
	char b[22];

	if (full)
		Clear("DICE", "");
	if (s_left && gAppsUptimeMs >= next) {
		next = gAppsUptimeMs + 60;
		s_die[0] = 1 + Random(6);
		s_die[1] = 1 + Random(6);
		if (--s_left == 0) {
			s_rolls++;
			RADIO_Beep(1200, 60);
		}
		s_redraw = true;
	}
	if (full || s_redraw) {
		s_redraw = false;
		die(16, 24, s_die[0]);
		die(70, 24, s_die[1]);
		PutInt(Put(b, "SUM "), s_die[0] + s_die[1]);
		Print(6, b, COLOR_ACCENT);
		PutInt(Put(b, "ROLLS "), s_rolls);
		Print(7, b, COLOR_DIM);
		Print(9, "MENU ROLL", COLOR_DIM);
	}
	return APPS_STAY;
}

USER_APP("DICE", enter, key, tick, leave, "MENU   ROLL\nEXIT   LEAVE");
