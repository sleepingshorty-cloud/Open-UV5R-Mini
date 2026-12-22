// PIN: the one free pad, PC6, through the IO feature. It samples the receive-audio wire while it is an input, shows the
// last sample, and MENU switches the pad to a driven output. EXIT puts it back to an input; a system without the feature
// says NO IO FEATURE.
//
// PC6 is the radio's receive-audio wire pad. It may be a soldered pad on the owner's board; do not connect it while FM
// RADIO or AUDIO LINK is using the wire. This is the phase-3b example, not a promise that the pad is free on every board.
#include <stddef.h>
#include "app/userapp.h"
#include "board.h"

#define APP_VERSION "1.0"            // raise it when you change the app
#define APP_MOD "Samples or drives the PC6 receive-audio pad; do not use it while FM or AUDIO LINK has the wire."

static const IoFeature_t *s_io;      // the system's IO table, or 0 on a system without it
static int16_t s_ring[32];           // the wire's block: 24 kHz samples, filled by the core
static int16_t s_last;               // the newest sample
static bool    s_claimed;             // PC6 is this app's
static bool    s_stream;              // the wire is filling s_ring
static uint8_t s_mode;               // IO_MODE_IN, IO_MODE_OUT_LO or IO_MODE_OUT_HI
static bool    s_redraw;

static void enter(void)
{
	const IoFeature_t *f = (const IoFeature_t *)SYS_Feature(SYS_FEATURE_IO, IO_FEATURE_REV);
	// size: the table this app reads, through analog_stop. A system may hold fewer members; that is why the size is
	// checked here rather than assuming the whole header is present.
	const uint16_t need = (uint16_t)(offsetof(IoFeature_t, analog_stop) + sizeof(f->analog_stop));

	s_io = f && f->size >= need ? f : 0;
	s_claimed = s_io && s_io->pin_claim(PIN_WIRE, IO_MODE_IN);
	s_stream = s_claimed && s_io->analog_stream(PIN_WIRE, WIRE_RATE, s_ring, sizeof s_ring / sizeof s_ring[0]);
	s_last = 0;
	s_mode = IO_MODE_IN;
	s_redraw = true;
}

static void leave(void)
{
	if (s_io) {
		s_io->analog_stop();
		if (s_claimed)
			s_io->pin_release(PIN_WIRE);
	}
	s_io = 0;
	s_claimed = false;
	s_stream = false;
	s_mode = IO_MODE_IN;
}

static AppsResult_t key(KEY_Code_t k)
{
	if (k == KEY_ACT_EXIT)
		return APPS_EXIT;
	if (k == KEY_MENU && s_io && s_claimed) {
		uint8_t mode = s_mode == IO_MODE_IN ? IO_MODE_OUT_HI : s_mode == IO_MODE_OUT_HI ? IO_MODE_OUT_LO : IO_MODE_IN;

		s_io->analog_stop();
		s_stream = false;
		s_io->pin_release(PIN_WIRE);
		s_claimed = s_io->pin_claim(PIN_WIRE, mode);
		s_mode = s_claimed ? mode : IO_MODE_IN;
		if (s_claimed && mode == IO_MODE_IN)
			s_stream = s_io->analog_stream(PIN_WIRE, WIRE_RATE, s_ring, sizeof s_ring / sizeof s_ring[0]);
		s_redraw = true;
	}
	return APPS_STAY;
}

static AppsResult_t tick(bool full)
{
	char b[22];

	if (s_stream && s_mode == IO_MODE_IN) {
		int16_t v = s_io->analog_read(PIN_WIRE);
		if (v != s_last) {
			s_last = v;
			s_redraw = true;
		}
	}
	if (full)
		Clear("PIN", s_io ? "" : "NO IO FEATURE");
	if (full || s_redraw) {
		s_redraw = false;
		PrintBig(40, "PC6", COLOR_ACCENT);
		if (!s_io)
			Print(5, "NO IO FEATURE", COLOR_DIM);
		else if (!s_claimed)
			Print(5, "PAD NOT AVAILABLE", COLOR_WARN);
		else if (s_mode == IO_MODE_OUT_HI)
			Print(5, "OUTPUT HI", COLOR_TX);
		else if (s_mode == IO_MODE_OUT_LO)
			Print(5, "OUTPUT LO", COLOR_TEXT);
		else if (!s_stream)
			Print(5, "NO WIRE", COLOR_WARN);
		else {
			PutInt(Put(b, "WIRE "), s_last);
			Print(5, b, COLOR_TEXT);
			Print(7, "MENU  OUTPUT", COLOR_DIM);
		}
		Print(9, "EXIT  RELEASE", COLOR_DIM);
	}
	return APPS_STAY;
}

USER_APP("PIN", enter, key, tick, leave, "PC6: SAMPLE/DRIVE\nMENU  OUTPUT\nEXIT  RELEASE");
