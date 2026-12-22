// FKEY: claims the F (#) key for the app, so the radio does not use it as its F modifier (the key that turns UP and
// DOWN into the app's # and *), shows "# PRESSED" each time the key goes down, and holds both LEDs on while it is
// held — red on PR0 and green on PB9 — through the lights feature (app/light.h). They go out when the key is let go,
// in leave(), and the core clears them anyway (LIGHT_Reset).
//
// The key is claimed through the input feature, as KEYS claims the PTTs and MENU: a claimed contact is the app's, and
// the core does not act on it. A system without a feature answers SYS_Feature with nothing; the key then never reaches
// the app, so it says NO FEATURE rather than pretending to work.
#include <stddef.h>
#include "app/userapp.h"

#define APP_VERSION "1.1"    // raise it when you change the app
#define SHOW_MS     1000u    // how long a press stays on the screen

static const InputFeature_t *s_in;     // the system's input feature, or 0 on one without it
static const LightFeature_t *s_light;  // the lights, or 0 on a system without them
static uint32_t s_until;               // gAppsUptimeMs until which the press shows
static bool     s_show;                // what the last tick drew
static bool     s_held;                // the F key is down

static void enter(void)                // the app opens: take the F key from the radio
{
	const InputFeature_t *f = (const InputFeature_t *)SYS_Feature(SYS_FEATURE_INPUT, INPUT_FEATURE_REV);
	const uint16_t need = (uint16_t)(offsetof(InputFeature_t, release) + sizeof(f->release));
	const LightFeature_t *l = (const LightFeature_t *)SYS_Feature(SYS_FEATURE_LIGHT, LIGHT_FEATURE_REV);
	const uint16_t light_need = (uint16_t)(offsetof(LightFeature_t, led) + sizeof(l->led));

	s_in = f && f->size >= need && f->claim(INPUT_BIT(KEY_HASH)) ? f : 0;
	s_light = l && l->size >= light_need ? l : 0;
	s_until = 0;
	s_show = false;
	s_held = false;
}

static void leave(void)                // the app closes: give them back
{
	if (s_light)
		s_light->led(false, false);
	if (s_in)
		s_in->release(INPUT_BIT(KEY_HASH));
	s_in = 0;
	s_light = 0;
}

static AppsResult_t key(KEY_Code_t k)
{
	return k == KEY_ACT_EXIT ? APPS_EXIT : APPS_STAY;   // the F key is an edge: it never comes here while claimed
}

static AppsResult_t tick(bool full)    // about every 10 ms; full: the whole screen has to be drawn
{
	if (s_in) {
		InputEdge_t e[4];
		uint8_t n = s_in->edges(e, 4);

		for (uint8_t i = 0; i < n; i++)
			if (e[i].contact == KEY_HASH) {
				s_held = e[i].down;
				if (e[i].down)
					s_until = e[i].ms + SHOW_MS;
				else if (s_light)
					s_light->led(false, false);
			}
	}
	if (s_held && s_light)              // the radio writes the LEDs too; keep both on while F is down
		s_light->led(true, true);
	const bool show = s_in && (s_held || (int32_t)(s_until - gAppsUptimeMs) > 0);

	if (full)
		Clear("FKEY", s_in ? (s_light ? "F CLAIMED" : "NO LIGHT") : "NO FEATURE");
	if (full || show != s_show) {
		s_show = show;
		Print(4, show ? "# PRESSED" : "", COLOR_ACCENT);
		if (!s_in)
			Print(6, "NO INPUT FEATURE", COLOR_WARN);
		else if (!s_light)
			Print(6, "NO LIGHT FEATURE", COLOR_WARN);
		else if (!show)
			Print(6, "HOLD F", COLOR_DIM);
		else
			Print(6, "", COLOR_TEXT);
	}
	return APPS_STAY;
}

USER_APP("FKEY", enter, key, tick, leave, "CLAIMS THE F KEY\nBOTH LEDS WHILE IT\nIS HELD.\n# PRESSED SHOWS\nEACH PRESS");
