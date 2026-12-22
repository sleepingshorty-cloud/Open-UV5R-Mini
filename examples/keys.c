// KEYS: every contact the radio has (the keypad, PTT-A, PTT-B) as a level and as edges, through the input feature,
// and a count kept in the app's own 256 bytes of the external flash through the storage feature.
//
// PTT normally keys the radio and closes an app; here the app claims it, so a press counts in this list and the radio
// stays as it is. MENU is claimed too: it still reaches the app as an edge, but not as a key. EXIT still leaves.
// A system without a feature answers SYS_Feature with nothing: the app then shows only what key() delivers, and the
// count starts again (KEPT 1) because there is nowhere to keep it.
#include <stddef.h>
#include "app/userapp.h"

#define APP_VERSION "1.2"   // raise it when you change the app
#define KEPT_KEY    0x4B455953u   // the app's own tag for the bytes it keeps

static const InputFeature_t *s_in;   // the system's input feature, or 0 on one without it
static const StorageFeature_t *s_store;  // the flash's 256 bytes, or 0 where there are none
static int      s_a, s_b, s_keys, s_ev;  // PTT-A, PTT-B and key presses since the app opened; keys it was given
static uint32_t s_ms;                // the time of the newest edge
static uint32_t s_kept;              // how many times the app has opened, as the flash remembers it
static bool     s_redraw;

static void enter(void)              // the app opens
{
	const InputFeature_t *f = (const InputFeature_t *)SYS_Feature(SYS_FEATURE_INPUT, INPUT_FEATURE_REV);

	// size: the members this app uses, down to release, are where its table ends. A system may hold fewer than this
	// header knows; that is what asking by size is for, not the whole of the header.
	const uint16_t need = (uint16_t)(offsetof(InputFeature_t, release) + sizeof(f->release));
	// claim: the PTTs and MENU are ours from here.
	s_in = f && f->size >= need && f->claim(INPUT_PTT | INPUT_BIT(KEY_MENU)) ? f : 0;

	// storage: the same size check; the system may be one that keeps no bytes for an app
	const StorageFeature_t *st = (const StorageFeature_t *)SYS_Feature(SYS_FEATURE_STORE, APPDATA_FEATURE_REV);
	const uint16_t kept_need = (uint16_t)(offsetof(StorageFeature_t, save) + sizeof(st->save));
	uint32_t kept = 0;

	s_store = st && st->size >= kept_need ? st : 0;
	s_kept = s_store && s_store->load(KEPT_KEY, &kept, sizeof kept) == sizeof kept ? kept + 1u : 1u;
	s_a = s_b = s_keys = s_ev = 0;
	s_ms = 0;
	s_redraw = true;
}

static void leave(void)              // the app closes: hand them back
{
	if (s_in)
		s_in->release(INPUT_PTT | INPUT_BIT(KEY_MENU));
	s_in = 0;
	if (s_store)                     // the count for the next opening; a system without the feature keeps nothing
		s_store->save(KEPT_KEY, &s_kept, sizeof s_kept);
	s_store = 0;
}

static AppsResult_t key(KEY_Code_t k)
{
	if (k == KEY_ACT_EXIT)
		return APPS_EXIT;
	if (k != KEY_INVALID)
		s_ev++;                      // a key it was given: the claimed ones are edges only
	s_redraw = true;
	return APPS_STAY;
}

static AppsResult_t tick(bool full)  // about every 10 ms; full: the whole screen has to be drawn
{
	char b[22], *o;

	if (s_in) {                      // the edges since the last tick; a press is down and a let-go is not
		InputEdge_t e[8];
		uint8_t n = s_in->edges(e, 8);

		for (uint8_t i = 0; i < n; i++)
			if (e[i].down) {
				if (e[i].contact == INPUT_PTT_A)
					s_a++;
				else if (e[i].contact == INPUT_PTT_B)
					s_b++;
				else
					s_keys++;
				s_ms = e[i].ms;
				s_redraw = true;
			}
	}
	if (full)
		Clear("KEYS", s_in ? "" : "NO FEATURE");
	if (full || s_redraw) {
		s_redraw = false;
		PrintBig(40, "KEYS", COLOR_ACCENT);
		o = PutInt(Put(b, "A "), s_a);
		o = PutInt(Put(o, "  B "), s_b);
		Print(5, b, COLOR_TEXT);
		o = PutInt(Put(b, "KEY "), s_ev);
		o = PutInt(Put(o, "  KEYS "), s_keys);
		Print(6, b, COLOR_TEXT);
		o = PutInt(Put(b, "AT "), (int)(s_ms % 100000u));
		Print(7, b, COLOR_TEXT);
		o = PutInt(Put(b, "KEPT "), (int)s_kept);
		Put(o, s_store ? "" : "  NO STORE");
		Print(8, b, COLOR_TEXT);
		Print(9, "EXIT   LEAVE", COLOR_DIM);
	}
	return APPS_STAY;
}

USER_APP("KEYS", enter, key, tick, leave, "READS THE KEYPAD\nAND BOTH PTTs\nEXIT   LEAVE");
