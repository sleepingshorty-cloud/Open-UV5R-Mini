// HELLO: the smallest useful app. UP and DOWN count, MENU beeps, EXIT leaves.
#include "app/userapp.h"

#define APP_VERSION "1.0"   // raise it when you change the app

static int  s_count;        // all of this is 0 again each time the app opens
static bool s_redraw;

static void enter(void)     // the app opens
{
	s_count = 0;
	s_redraw = true;
}

static void leave(void)     // the app closes: put back what you changed
{
}

static AppsResult_t key(KEY_Code_t k)   // a key was pressed
{
	if (k == KEY_ACT_EXIT)
		return APPS_EXIT;
	if (k == KEY_ACT_UP)
		s_count++;
	if (k == KEY_ACT_DOWN)
		s_count--;
	if (k == KEY_ACT_MENU)
		RADIO_Beep(1000, 100);          // Hz, milliseconds
	s_redraw = true;
	return APPS_STAY;
}

static AppsResult_t tick(bool full)     // about every 10 ms; full: the whole screen has to be drawn
{
	char b[22];

	if (full)
		Clear("HELLO", "");
	if (full || s_redraw) {
		s_redraw = false;
		PrintBig(40, "HELLO!", COLOR_ACCENT);
		PutInt(Put(b, "COUNT "), s_count);
		Print(5, b, COLOR_TEXT);
		Print(9, "UP DOWN COUNT  EXIT", COLOR_DIM);
	}
	return APPS_STAY;
}

USER_APP("HELLO", enter, key, tick, leave, "UP/DN  COUNT\nMENU   BEEP\nEXIT   LEAVE");
