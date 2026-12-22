// SERIAL: the cable as a session. A serial tool on the K1 jack: the app claims the link, reads what comes, writes its
// own. Programming comes first — a CHIRP hello over the cable takes it away and the claim ends — and a session is
// refused while the radio is programming or updating. The cable also stops the radio transmitting, as it always does.
//
// This example shows the bytes it got and how many it sent; MENU sends a line back. On a system without the feature it
// says so and does nothing else.
#include <stddef.h>
#include "app/userapp.h"

#define APP_VERSION "1.0"   // raise it when you change the app

static const SerialFeature_t *s_se;  // the system's serial session, or 0 (no feature, refused, or taken)
static uint32_t s_got, s_sent;       // bytes read, bytes written
static bool     s_no_feature;        // the system has no serial table at all
static char     s_text[17];          // the printable end of what came
static uint8_t  s_len;
static bool     s_redraw;

static void enter(void)              // the app opens
{
	const SerialFeature_t *f = (const SerialFeature_t *)SYS_Feature(SYS_FEATURE_SERIAL, SERIAL_FEATURE_REV);

	// size: the members this app uses, down to release, are where its table ends (as web/examples/keys.c does)
	const uint16_t need = (uint16_t)(offsetof(SerialFeature_t, release) + sizeof(f->release));
	s_se = f && f->size >= need && f->claim() ? f : 0;
	s_no_feature = f == 0;
	s_got = s_sent = 0;
	s_len = 0;
	s_text[0] = 0;
	s_redraw = true;
}

static void leave(void)              // the app closes: the link is the radio's again
{
	if (s_se)
		s_se->release();
	s_se = 0;
}

static AppsResult_t key(KEY_Code_t k)
{
	static const char hello[] = "SERIAL OK\n";

	if (k == KEY_ACT_EXIT)
		return APPS_EXIT;
	if (k == KEY_MENU && s_se && s_se->write((const uint8_t *)hello, sizeof hello - 1) == sizeof hello - 1) {
		s_sent += sizeof hello - 1;
		s_redraw = true;
	}
	return APPS_STAY;
}

static AppsResult_t tick(bool full)  // about every 10 ms; full: the whole screen has to be drawn
{
	char b[22], *o;

	if (s_se) {
		uint8_t in[16];
		uint16_t n;

		while ((n = s_se->read(in, sizeof in)) != 0) {
			for (uint16_t i = 0; i < n; i++) {
				s_got++;
				if (in[i] >= 32 && in[i] < 127) {        // what came, as text: the rest is only counted
					if (s_len == 16) {
						for (uint8_t j = 1; j < 16; j++)
							s_text[j - 1] = s_text[j];
						s_len = 15;
					}
					s_text[s_len++] = (char)in[i];
					s_text[s_len] = 0;
				}
			}
			s_redraw = true;
		}
	}
	if (full)
		Clear("SERIAL", s_se ? "" : s_no_feature ? "NO FEATURE" : "NO SESSION");
	if (full || s_redraw) {
		s_redraw = false;
		PrintBig(40, "SERIAL", COLOR_ACCENT);
		o = PutInt(Put(b, "GOT "), (int)s_got);
		o = PutInt(Put(o, "  SENT "), (int)s_sent);
		Print(5, b, COLOR_TEXT);
		Print(7, s_text, COLOR_TEXT);
		Print(9, s_se ? "MENU SENDS" : s_no_feature ? "OLD SYSTEM" : "BUSY OR TAKEN", COLOR_DIM);
		Print(11, "EXIT   LEAVES", COLOR_DIM);
	}
	return APPS_STAY;
}

USER_APP("SERIAL", enter, key, tick, leave, "READS AND WRITES\nTHE CABLE\nMENU SENDS");
