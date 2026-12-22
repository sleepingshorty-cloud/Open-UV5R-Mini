// COIN: an app of three files. MENU tosses a coin, face.c draws it.
#include "app/userapp.h"
#include "face.h"

#define APP_VERSION "1.0"

static int  s_side, s_heads, s_tosses;
static bool s_redraw;

static void enter(void)
{
	s_side = 0;
	s_redraw = true;
}

static void leave(void) { }

static AppsResult_t key(KEY_Code_t k)
{
	if (k == KEY_ACT_EXIT)
		return APPS_EXIT;
	if (k == KEY_ACT_MENU) {
		s_side = Random(2);
		s_heads += s_side;
		s_tosses++;
		s_redraw = true;
	}
	return APPS_STAY;
}

static AppsResult_t tick(bool full)
{
	char b[22];

	if (full)
		Clear("COIN", "");
	if (full || s_redraw) {
		s_redraw = false;
		Face(s_side);
		PutInt(Put(PutInt(Put(b, "HEADS "), s_heads), " OF "), s_tosses);
		Print(8, b, COLOR_TEXT);
		Print(9, "MENU TOSS  EXIT", COLOR_DIM);
	}
	return APPS_STAY;
}

USER_APP("COIN", enter, key, tick, leave, "MENU   TOSS\nEXIT   LEAVE");
