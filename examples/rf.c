// RF: the guarded radio, for an app that declares APP_RF. It asks for 145.500 MHz at the channel's calibrated power,
// shows the reason when the core refuses, and MENU prepares and keys while it is held down. EXIT releases it.
// A system without the RF table says NO RF; an app without the APP_RF marker is refused by the core.
#include "app/userapp.h"
#include "app/rf.h"

#define APP_VERSION "1.0"
#define APP_RF "TX"                  // the page writes the capability marker into the app's header

static const RfFeature_t *s_rf;      // the system's table, or 0 on a system without one
static uint8_t s_h;                  // the request's handle, 0 when refused
static bool    s_keyed;

static void enter(void)
{
	const RfFeature_t *f = (const RfFeature_t *)SYS_Feature(SYS_FEATURE_RF, RF_FEATURE_REV);
	const uint16_t need = (uint16_t)(offsetof(RfFeature_t, why) + sizeof(f->why));

	s_rf = f && f->size >= need ? f : 0;
	s_h = s_rf ? s_rf->request(14550000u, RF_POWER_CALIBRATED, RF_MODE_AS_IS, 5000u) : 0;
	s_keyed = false;
}

static void leave(void)
{
	if (s_rf && s_h)
		s_rf->release(s_h);
	s_rf = 0;
	s_h = 0;
	s_keyed = false;
}

static AppsResult_t key(KEY_Code_t k)
{
	if (k == KEY_ACT_EXIT)
		return APPS_EXIT;
	if (k == KEY_ACT_MENU && s_rf && s_h) {
		if (s_keyed)
			s_rf->key(s_h, false);
		else if (s_rf->prepare(s_h))
			s_keyed = s_rf->key(s_h, true);
		return APPS_STAY;
	}
	return APPS_STAY;
}

static AppsResult_t tick(bool full)
{
	if (full)
		Clear("RF", "");
	if (full) {
		if (!s_rf)
			Print(3, "NO RF FEATURE", COLOR_DIM);
		else if (!s_h)
			Print(3, s_rf->why(), COLOR_DIM);
		else if (s_keyed)
			Print(3, "TRANSMITTING", COLOR_ACCENT);
		else
			Print(3, "READY  MENU KEY", COLOR_TEXT);
		Print(8, "145.500  EXIT", COLOR_DIM);
	}
	return APPS_STAY;
}

USER_APP("RF", enter, key, tick, leave, "MENU   PREPARE/KEY\nEXIT   RELEASE");
