// RELAY: one app opens another and hands it a few bytes, through the launch feature.
//
// MENU opens the app named in NEXT (here: itself) with a hop count. The opened app reads the count and the sender's
// name once, in enter(). To open a different app, put its name in NEXT. EXIT leaves.
#include <stddef.h>
#include "app/userapp.h"

#define APP_VERSION "1.0"   // raise it when you change the app
#define NEXT        "RELAY" // the name on the other app's card

static const LaunchFeature_t *s_launch;  // 0 on a system without it
static char    s_from[LAUNCH_NAME_LEN];  // who opened us, "" if a person did
static uint8_t s_hop;                    // how many apps passed it on
static bool    s_missing;                // NEXT is not installed

static void enter(void)
{
	const LaunchFeature_t *f = (const LaunchFeature_t *)SYS_Feature(SYS_FEATURE_LAUNCH, LAUNCH_FEATURE_REV);

	s_launch = f && f->size >= offsetof(LaunchFeature_t, read) + sizeof(f->read) ? f : 0;
	s_from[0] = 0;
	s_hop = 0;
	s_missing = false;
	if (s_launch && s_launch->read(&s_hop, 1, s_from) < 0)
		s_hop = 0;
}

static AppsResult_t key(KEY_Code_t k)
{
	if (k == KEY_ACT_EXIT)
		return APPS_EXIT;
	if (k == KEY_MENU && s_launch) {
		uint8_t n = (uint8_t)(s_hop + 1u);

		// open() only notes what to open: the app closes by returning APPS_EXIT
		if (s_launch->open(NEXT, &n, 1))
			return APPS_EXIT;
		s_missing = true;
	}
	return APPS_STAY;
}

static AppsResult_t tick(bool full)
{
	char b[22];

	if (full)
		Clear("RELAY", s_launch ? "" : "NO FEATURE");
	PutInt(Put(b, "HOP "), s_hop);
	Print(4, b, COLOR_TEXT);
	Put(Put(b, "FROM "), s_from[0] ? s_from : "-");
	Print(5, b, COLOR_TEXT);
	Print(7, s_missing ? "NOT INSTALLED" : "MENU   OPEN NEXT", COLOR_DIM);
	return APPS_STAY;
}

USER_APP("RELAY", enter, key, tick, 0, "OPENS ANOTHER APP\nMENU   OPEN NEXT\nEXIT   LEAVE");
