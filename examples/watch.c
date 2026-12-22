// WATCH: the signal on three frequencies you choose, with a beep when one comes up. Receive only.
#include "app/userapp.h"

#define APP_VERSION "1.0"

// in 10 Hz: 14652000 is 146.520 MHz
static const uint32_t FREQ[] = { 14652000, 44600000, 43350000 };
#define N ((int)(sizeof FREQ / sizeof FREQ[0]))
#define LOUD (-100)              // dBm

static int      s_dbm[N];
static bool     s_up[N];
static int      s_at;
static bool     s_redraw;
static uint32_t s_next;

static void enter(void)
{
	RADIO_ProbeBegin();          // the receiver is ours until RADIO_ProbeEnd
	s_redraw = true;
}

static void leave(void)
{
	RADIO_ProbeEnd();
}

static AppsResult_t key(KEY_Code_t k)
{
	return k == KEY_ACT_EXIT ? APPS_EXIT : APPS_STAY;
}

static AppsResult_t tick(bool full)
{
	char b[22], f[12], *o;

	if (full)
		Clear("WATCH", "RX ONLY");
	if (gAppsUptimeMs >= s_next) {
		s_next = gAppsUptimeMs + 50;
		s_dbm[s_at] = RADIO_ProbeRssi(FREQ[s_at], 10000) / 2 - 160;   // tuned, 10 ms later read
		bool up = s_dbm[s_at] > LOUD;
		if (up && !s_up[s_at])
			RADIO_Beep(1500, 100);
		s_up[s_at] = up;
		s_at = (s_at + 1) % N;
		s_redraw = true;
	}
	if (full || s_redraw) {
		s_redraw = false;
		for (int i = 0; i < N; i++) {
			APPS_FormatMhz(f, FREQ[i]);
			o = Put(b, f);
			o = Put(o, "  ");
			PutInt(o, s_dbm[i]);
			Print(2 * i, b, s_up[i] ? COLOR_RX : COLOR_TEXT);
			int w = (s_dbm[i] + 130) * 124 / 90;
			w = w < 0 ? 0 : w > 124 ? 124 : w;
			if (w)
				ST7735S_FillRect(2, (uint8_t)(27 + 22 * i), (uint8_t)w, 6, s_up[i] ? COLOR_RX : COLOR_ACCENT);
			if (w < 124)
				ST7735S_FillRect((uint8_t)(2 + w), (uint8_t)(27 + 22 * i), (uint8_t)(124 - w), 6, COLOR_FAINT);
		}
		Print(9, "EXIT LEAVE", COLOR_DIM);
	}
	return APPS_STAY;
}

USER_APP("WATCH", enter, key, tick, leave, "BEEPS WHEN ONE OF\nTHREE FREQUENCIES\nCOMES UP");
