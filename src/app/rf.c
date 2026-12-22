/* Open-UV5R-Mini: guarded RF. See app/rf.h. */
#include "app/rf.h"
#include "app/apptx.h"
#include "app/io.h"
#include "app/program.h"
#include "app/remset.h"
#include "app/updater.h"
#include "module/loader.h"
#include "radio/radio.h"
#include "store/calib.h"

#define REASON_NONE   0u
#define REASON_NO_APP 1u
#define REASON_NOT_RF 2u
#define REASON_HELD   3u
#define REASON_CORE   4u
#define REASON_IO     5u
#define REASON_POWER  6u
#define REASON_MODE   7u
#define REASON_TIME   8u
#define REASON_BAND   9u
#define REASON_TAKEN  10u
#define REASON_TIMEOUT 11u
#define REASON_TONE   12u
#define REASON_OVERLAY 13u
#define REASON_BATTERY 14u
#define REASON_LOCK   15u
#define REASON_CABLE  16u
#define REASON_BUSY   17u
#define REASON_UNPREPARED 18u
#define REASON_CW     19u
#define REASON_SERIAL 20u
#define REASON_CW_PLL 21u

static const char *const WHY[] = {
	"OK", "NO APP", "NOT APP_RF", "RADIO HELD", "CORE HAS RADIO", "PIN OR WIRE HELD", "NO SUCH POWER",
	"MODE UNDECIDED", "TIME UNDECIDED", "BAND REFUSED", "RADIO TAKEN", "TIMEOUT", "TONE UNDECIDED",
	"OVERLAY UNDECIDED", "BATTERY LOW", "KEYS LOCKED", "CABLE ACTIVE", "CHANNEL BUSY", "NOT PREPARED",
	"CW NOT ALLOWED", "SERIAL WAIT", "CW PLL UNLOCKED",
};
#define WHY_COUNT (sizeof WHY / sizeof WHY[0])

#define RF_HANDLE 1u
#define RF_RAMP_DOWN_MS 4u             /* requested, CW build's bench budget: PA off */
#define RF_DEAD_MS      1u             /* requested: neither transmit nor a new receive */
#define RF_SETTLE_MS    5u             /* requested: receive settled before the next mark */
#define RF_GAP_MS (RF_RAMP_DOWN_MS + RF_DEAD_MS + RF_SETTLE_MS)
_Static_assert(RF_GAP_MS == 10u, "the CW build's 4 + 1 + 5 ms gap changed");
#define S_OPEN    1u
#define S_FG      2u
#define S_PREP    4u
#define S_KEYED   8u
#define S_TONE    16u
#define S_TUNED   32u
#define S_SESSION 64u
#define S_OVERLAY 128u

/* In .ram2, not bss: the image has no free bss (phase 3b's state was 15 bytes and still overflowed it). */
static struct {
	const void *owner;
	uint32_t    freq, old, old_tx, deadline, gap_until;
	uint16_t    max_ms;
	uint8_t     flags, why, mode;      /* mode: RF_MODE_AS_IS or RF_MODE_CW (the request's) */
	uint8_t     old_power, old_slot;             /* the user's, put back with the frequency */
} s_rf __attribute__((section(".ram2.rf")));
static uint32_t s_service_last[3] __attribute__((section(".ram2.rfservice")));   /* display/BT/serial, in a session */
_Static_assert(sizeof(void *) != 4 || sizeof(s_rf) == 32, "the RF state's .ram2 budget changed");

static void why_set(uint8_t r) { s_rf.why = r; }

/* Every entry that may start or end something asks this: the open, foreground app, and its image says APP_RF. */
static uint8_t owner_reason(void)
{
	if (!(s_rf.flags & S_OPEN) || !(s_rf.flags & S_FG))
		return REASON_NO_APP;
	if (!MODULES_RfAllowed(s_rf.owner))
		return REASON_NOT_RF;
	return REASON_NONE;
}

/* APP_TxRefusal's enum (app/app.c) to this table's reason. */
static uint8_t why_of_tx(AppTxRefusal_t r)
{
	switch (r) {
	case APP_TX_UPDATING: return REASON_CORE;
	case APP_TX_BUSY:     return REASON_BUSY;
	case APP_TX_BATTERY:  return REASON_BATTERY;
	case APP_TX_LOCK:     return REASON_LOCK;
	case APP_TX_CABLE:    return REASON_CABLE;
	case APP_TX_SERIAL:   return REASON_SERIAL;
	default:              return REASON_HELD;
	}
}

/* The radio is the app's, and this is the one place that says so. */
static void rf_stop(void)             /* receive again; the session stays until close */
{
	if (s_rf.flags & S_KEYED) {
		RADIO_EndTx();
		/* CW spends the same 4 + 1 + 5 ms inside RADIO_CwKeyTx(false) and ends its session there, so its next
		 * prepare re-captures; a second wait here would shorten the keyer's gap. */
		if (s_rf.mode != RF_MODE_CW)
			s_rf.gap_until = (uint32_t)gAppsUptimeMs + RF_GAP_MS;   /* requested 4 + 1 + 5 ms before a new key */
	} else if (s_rf.mode == RF_MODE_CW && RADIO_CwActive()) {
		/* Prepared, or between marks: the core's session is the app's, and it ends when the app's does (or the
		 * radio stays in RADIO_Apply's CW branch and refuses voice). */
		RADIO_EndTx();
	}
	if (s_rf.flags & S_TONE)
		RADIO_BeepCancel();
	s_rf.flags &= (uint8_t)~(S_KEYED | S_TONE);
}

static bool rf_close(void);            /* forward: the one close path */

static void rf_close_apply(void)      /* the app is done with it: receive, and both VFO fields back */
{
	if (rf_close())
		RADIO_Apply();
}

static bool rf_close(void)            /* the app is done with it: both VFO fields go back */
{
	bool had = (s_rf.flags & S_PREP) != 0;

	if (s_rf.flags & S_OVERLAY) {
		RADIO_Overlay(false);
		s_rf.flags &= (uint8_t)~S_OVERLAY;
	}
	rf_stop();
	if (s_rf.flags & S_PREP) {
		if (s_rf.old)
			gVfo.freq = s_rf.old;
		gVfo.tx_freq = s_rf.old_tx;   /* a channel's TX offset is the user's, not ours */
		gVfo.power = s_rf.old_power;
		gVfo.tx_slot = s_rf.old_slot;
	}
	s_rf.old = s_rf.old_tx = 0;
	s_rf.flags &= (uint8_t)~(S_PREP | S_TUNED | S_SESSION);
	return had;
}

void RF_Init(void)                    /* .ram2 is not cleared at start-up */
{
	s_rf.owner = 0;
	s_rf.freq = s_rf.old = s_rf.old_tx = s_rf.deadline = s_rf.gap_until = 0;
	s_rf.max_ms = 0;
	s_rf.flags = 0;
	s_rf.why = 0;
	s_rf.mode = RF_MODE_AS_IS;
	s_service_last[0] = s_service_last[1] = s_service_last[2] = 0;
}

void RF_Open(const void *owner)
{
	rf_close_apply();                 /* an app opened over another: nothing of it stays, frequency included */
	s_rf.owner = owner;
	s_rf.flags = S_OPEN | S_FG;
	s_rf.freq = s_rf.deadline = 0;    /* gap_until stays: a new session does not erase the PA's settle; RF_Init clears it at boot */
	s_rf.max_ms = 0;
	s_rf.mode = RF_MODE_AS_IS;
	why_set(REASON_NONE);
}

void RF_Reset(const void *owner)
{
	if (!(s_rf.flags & S_OPEN) || owner != s_rf.owner)
		return;                       /* not the app it is open for */
	rf_close_apply();                 /* the frequency back, and listening again */
	s_rf.flags = 0;
	s_rf.owner = 0;
	why_set(REASON_NONE);
}

void RF_Foreground(bool fg)
{
	/* Only the flag: app.c calls this around every background app's tick, not just when the owner leaves. */
	if (fg)
		s_rf.flags |= S_FG;
	else
		s_rf.flags &= (uint8_t)~S_FG;
}

void RF_LinkTaken(void)
{
	if (!(s_rf.flags & S_OPEN))
		return;
	rf_close_apply();
	why_set(REASON_TAKEN);
}

void RF_Tick(void)
{
	AppTxRefusal_t r;

	if (!(s_rf.flags & (S_PREP | S_KEYED)))
		return;
	if ((s_rf.flags & S_KEYED) && RADIO_State() != RADIO_TX) {
		rf_close_apply();          /* APPTX's ceiling or TOT ended it: receive, frequency back */
		why_set(REASON_TIMEOUT);
		return;
	}
	if (s_rf.mode != RF_MODE_CW && (s_rf.flags & S_PREP) && !(s_rf.flags & S_KEYED) && RADIO_State() == RADIO_TX)
		return;                    /* someone else is transmitting: do not retune under them (CW's own TX is its own) */
	if ((r = APP_TxRefusal()) != APP_TX_OK) {   /* it was allowed when keyed; it is not now */
		rf_close_apply();
		why_set(why_of_tx(r));
		return;
	}
	if (PROGRAM_Busy() || UPD_Busy() || REMSET_Busy()) {
		rf_close_apply();
		why_set(REASON_CORE);
		return;
	}
	if (s_rf.mode == RF_MODE_CW && (s_rf.flags & S_KEYED) && !RADIO_CwCheckPll()) {
		rf_close_apply();
		why_set(REASON_CW_PLL);
		return;
	}
	if ((int32_t)(gAppsUptimeMs - s_rf.deadline) >= 0) {   /* the app asked for at most this long */
		rf_close_apply();             /* receive, and the app's frequency back: it must ask again */
		why_set(REASON_TIMEOUT);
	}
}

uint8_t RF_Request(uint32_t freq, uint8_t power, uint8_t mode, uint16_t max_ms)
{
	AppTxRefusal_t r;
	uint8_t bad = owner_reason();

	if (bad != REASON_NONE) {
		why_set(bad);
		return 0;
	}
	if ((s_rf.flags & (S_PREP | S_KEYED)) || RADIO_State() == RADIO_TX) {
		why_set(REASON_HELD);
		return 0;
	}
	if (PROGRAM_Busy() || UPD_Busy() || REMSET_Busy()) {
		why_set(REASON_CORE);
		return 0;
	}
	if (IO_Conflicting()) {
		why_set(REASON_IO);
		return 0;
	}
	if ((r = APP_TxRefusal()) != APP_TX_OK) {
		why_set(why_of_tx(r));
		return 0;
	}
	if (power > RF_POWER_HIGH) {
		why_set(REASON_POWER);
		return 0;                      /* only levels the radio has calibration for */
	}
	if (mode != RF_MODE_AS_IS && mode != RF_MODE_CW) {
		why_set(REASON_MODE);
		return 0;                      /* the overlay and other modes are the owner's call */
	}
	if (max_ms == 0u || max_ms > APPTX_CEILING_MS) {
		why_set(REASON_TIME);
		return 0;                      /* no unbounded hold, and nothing past the app ceiling */
	}
	s_rf.freq = freq;                  /* also kept for RF_Why(): a CW refusal shows the core's own words */
	s_rf.old_power = gVfo.power;      /* the checks below are for the level asked for */
	s_rf.old_slot = gVfo.tx_slot;
	if (power != RF_POWER_CALIBRATED) {
		gVfo.tx_slot = 0;              /* an explicit LOW request must never inherit a HIGH profile */
		gVfo.power = power == RF_POWER_LOW ? POWER_LOW : POWER_HIGH;
	}
	if (mode == RF_MODE_CW ? RADIO_CwTxRefusalAt(freq) != 0 : RADIO_TxRefusalAt(freq) != 0) {
		why_set(mode == RF_MODE_CW ? REASON_CW : REASON_BAND);   /* the radio's own words are in its refusal; the app gets a reason */
		gVfo.power = s_rf.old_power;
		gVfo.tx_slot = s_rf.old_slot;
		return 0;
	}
	s_rf.old = gVfo.freq;
	s_rf.old_tx = gVfo.tx_freq;
	s_rf.max_ms = max_ms;
	s_rf.mode = mode;
	s_rf.deadline = (uint32_t)gAppsUptimeMs + max_ms;   /* a prepared session that never keys still ends */
	s_rf.flags |= S_PREP;              /* the handle: prepare and key know it is this app's */
	s_rf.flags &= (uint8_t)~S_TUNED;
	/* gap_until is left alone: a request after release waits the same 4 + 1 + 5 ms; only RF_Init clears it. */
	why_set(REASON_NONE);
	return RF_HANDLE;
}

bool RF_Prepare(uint8_t h)
{
	AppTxRefusal_t r;
	uint8_t bad = owner_reason();

	if (h != RF_HANDLE || !(s_rf.flags & S_PREP) || (s_rf.flags & S_KEYED)) {
		why_set(REASON_HELD);
		return false;
	}
	if ((int32_t)(gAppsUptimeMs - s_rf.deadline) >= 0) {
		rf_close_apply();
		why_set(REASON_TIMEOUT);
		return false;
	}
	if (bad != REASON_NONE) {
		why_set(bad);
		return false;
	}
	if (PROGRAM_Busy() || UPD_Busy() || REMSET_Busy()) {
		why_set(REASON_CORE);
		return false;
	}
	if (IO_Conflicting()) {
		why_set(REASON_IO);
		return false;
	}
	if ((r = APP_TxRefusal()) != APP_TX_OK) {
		why_set(why_of_tx(r));
		return false;
	}
	if (s_rf.mode == RF_MODE_CW) {
		/* Between marks the radio is in receive and prepared again here, in the preceding gap (the CW build's
		 * RADIO_CwTxPrepare). The session's own PA-off TX state is not "the radio held". */
		if (RADIO_State() == RADIO_TX && !RADIO_CwActive()) {
			why_set(REASON_HELD);
			return false;
		}
		if (RADIO_CwTxRefusalAt(s_rf.freq) != 0) {
			why_set(REASON_CW);
			return false;
		}
		gVfo.tx_freq = s_rf.freq;      /* the CW gap still listens on the original receive frequency */
		if (!RADIO_CwPrepare()) {
			gVfo.tx_freq = s_rf.old_tx;
			s_rf.flags &= (uint8_t)~S_TUNED;
			why_set(RADIO_CwPllFault() ? REASON_CW_PLL : REASON_CW);
			return false;
		}
		s_rf.flags |= S_TUNED;
		why_set(REASON_NONE);
		return true;
	}
	if (RADIO_State() == RADIO_TX) {
		why_set(REASON_HELD);
		return false;
	}
	if (RADIO_TxRefusalAt(s_rf.freq) != 0) {
		why_set(REASON_BAND);
		return false;
	}
	gVfo.tx_freq = 0;                  /* the request's frequency is both ways (the radio's own tx_freq rule) */
	gVfo.freq = s_rf.freq;
	RADIO_Apply();                     /* PA off: this is the gap's retune */
	s_rf.flags |= S_TUNED;
	why_set(REASON_NONE);
	return true;
}

bool RF_Key(uint8_t h, bool on)
{
	AppTxRefusal_t r;
	uint8_t bad;

	if (h != RF_HANDLE || !(s_rf.flags & S_PREP)) {
		why_set(REASON_HELD);
		return false;
	}
	if (s_rf.mode == RF_MODE_CW) {
		/* A mark, or its fall: the 4 ms ramp, 1 ms dead time and 5 ms settle live in RADIO_CwKeyTx, and the PA is
		 * gated off by the time it returns. After a fall the next mark prepares again (RF_Prepare). */
		bad = owner_reason();
		if (bad != REASON_NONE) {
			why_set(bad);             /* a background app neither keys nor unkeys */
			return false;
		}
		if (!on) {
			if (!(s_rf.flags & S_KEYED)) {
				why_set(REASON_HELD);
				return false;
			}
			if (!RADIO_CwKeyTx(false)) {
				rf_close_apply();     /* it failed closed: the radio is already back in receive */
				why_set(RADIO_CwPllFault() ? REASON_CW_PLL : REASON_CW);
				return false;
			}
			s_rf.flags &= (uint8_t)~(S_KEYED | S_TUNED);
			why_set(REASON_NONE);
			return true;
		}
		if (!(s_rf.flags & S_TUNED)) {
			why_set(REASON_UNPREPARED);
			return false;
		}
		if (s_rf.flags & S_KEYED) {
			if (RADIO_State() == RADIO_TX)
				return true;
			rf_close_apply();         /* APPTX's ceiling or TOT ended it: no stale session */
			why_set(REASON_TIMEOUT);
			return false;
		}
		if ((int32_t)(gAppsUptimeMs - s_rf.deadline) >= 0) {
			rf_close_apply();
			why_set(REASON_TIMEOUT);
			return false;
		}
		if (PROGRAM_Busy() || UPD_Busy() || REMSET_Busy()) {
			why_set(REASON_CORE);
			return false;
		}
		if ((r = APP_TxRefusal()) != APP_TX_OK) {
			why_set(why_of_tx(r));
			return false;
		}
		if (IO_Conflicting()) {
			why_set(REASON_IO);
			return false;
		}
		if (RADIO_CwTxRefusalAt(s_rf.freq) != 0) {
			why_set(REASON_CW);
			return false;
		}
		if (!RADIO_CwKeyTx(true)) {
			rf_close_apply();
			why_set(RADIO_CwPllFault() ? REASON_CW_PLL : REASON_CW);
			return false;
		}
		s_rf.flags |= S_KEYED;
		s_rf.deadline = (uint32_t)gAppsUptimeMs + s_rf.max_ms;
		why_set(REASON_NONE);
		return true;
	}
	if (!on) {
		bad = owner_reason();
		if (bad != REASON_NONE) {
			why_set(bad);
			return false;
		}
		rf_stop();                     /* PA off, and the requested 4 + 1 + 5 ms gap starts */
		why_set(REASON_NONE);
		return true;
	}
	bad = owner_reason();
	if (bad != REASON_NONE) {
		why_set(bad);                 /* a background app neither keys nor unkeys */
		return false;
	}
	if (!(s_rf.flags & S_TUNED)) {
		why_set(REASON_UNPREPARED);   /* keying without prepare would transmit on the old frequency */
		return false;
	}
	if (s_rf.gap_until && (int32_t)(gAppsUptimeMs - s_rf.gap_until) < 0) {
		why_set(REASON_HELD);         /* the 4 + 1 + 5 ms gap after the last mark */
		return false;
	}
	if (s_rf.flags & S_KEYED) {
		if (RADIO_State() == RADIO_TX)
			return true;
		rf_close_apply();            /* APPTX ended it: no stale session, and both VFO fields back */
		why_set(REASON_TIMEOUT);
		return false;
	}
	if ((int32_t)(gAppsUptimeMs - s_rf.deadline) >= 0) {
		rf_close_apply();
		why_set(REASON_TIMEOUT);
		return false;
	}
	if (PROGRAM_Busy() || UPD_Busy() || REMSET_Busy()) {
		why_set(REASON_CORE);
		return false;
	}
	if ((r = APP_TxRefusal()) != APP_TX_OK) {
		why_set(why_of_tx(r));
		return false;
	}
	if (IO_Conflicting() || RADIO_State() == RADIO_TX) {
		why_set(IO_Conflicting() ? REASON_IO : REASON_HELD);
		return false;
	}
	if (RADIO_TxRefusalAt(s_rf.freq) != 0 || !RADIO_StartTx()) {
		why_set(REASON_BAND);
		return false;
	}
	s_rf.flags |= S_KEYED;
	s_rf.deadline = (uint32_t)gAppsUptimeMs + s_rf.max_ms;
	why_set(REASON_NONE);
	return true;
}

void RF_Release(uint8_t h)
{
	uint8_t bad = owner_reason();

	if (h != RF_HANDLE || bad != REASON_NONE) {
		why_set(h != RF_HANDLE || !(s_rf.flags & S_OPEN) ? REASON_HELD : bad);
		return;
	}
	rf_close_apply();
	why_set(REASON_NONE);
}

bool RF_Session(bool on)
{
	uint8_t bad = owner_reason();

	if (bad != REASON_NONE) {
		why_set(bad);
		return false;
	}
	if (on && (PROGRAM_Busy() || UPD_Busy() || REMSET_Busy())) {
		why_set(REASON_CORE);
		return false;                  /* never defer while programming, updating or the picture has the link */
	}
	if (on) {
		s_rf.flags |= S_SESSION;   /* requested 20/10/5 ms service budget; the main loop runs at 2 ms */
		s_service_last[0] = s_service_last[1] = s_service_last[2] = gAppsUptimeMs;
	} else
		s_rf.flags &= (uint8_t)~S_SESSION;
	why_set(REASON_NONE);
	return true;
}

bool RF_SessionActive(void)
{
	return (s_rf.flags & S_SESSION) != 0 && !PROGRAM_Busy() && !UPD_Busy() && !REMSET_Busy();
}

bool RF_ServiceDue(uint8_t service)
{
	static const uint16_t period[3] = { 20u, 10u, 5u };   /* display, Bluetooth, serial: requested */

	if (!RF_SessionActive() || service > 2u)
		return true;
	if ((uint32_t)(gAppsUptimeMs - s_service_last[service]) >= period[service]) {
		s_service_last[service] = gAppsUptimeMs;
		return true;
	}
	return false;
}

bool RF_Overlay(uint8_t mode)
{
	uint8_t bad = owner_reason();

	if (bad != REASON_NONE) {
		why_set(bad);
		return false;
	}
	if (mode > RF_OVERLAY_USB) {
		why_set(REASON_OVERLAY);
		return false;                  /* only off and USB/700 Hz are defined */
	}
	if (mode == RF_OVERLAY_USB && (PROGRAM_Busy() || UPD_Busy() || REMSET_Busy())) {
		why_set(REASON_CORE);
		return false;
	}
	if (mode == RF_OVERLAY_USB && (RADIO_State() == RADIO_TX || RADIO_Parked())) {
		why_set(REASON_HELD);          /* receive-only: do not claim an overlay over transmit or the parked FM radio */
		return false;
	}
	if (mode == RF_OVERLAY_USB) {
		RADIO_Overlay(true);
		s_rf.flags |= S_OVERLAY;
	} else if (s_rf.flags & S_OVERLAY) {
		RADIO_Overlay(false);
		s_rf.flags &= (uint8_t)~S_OVERLAY;
	}
	why_set(REASON_NONE);
	return true;
}

bool RF_Sidetone(uint16_t hz, uint16_t ms)
{
	uint8_t bad = owner_reason();

	if (bad != REASON_NONE) {
		why_set(bad);
		return false;
	}
	/* A CW mark is the one transmission with a local sidetone: the MCU's DAC plays it while the carrier is on, and
	 * RADIO_Beep refuses any other tone during a transmission (the BK4819's generator would go out on the air). */
	if (RADIO_State() == RADIO_TX &&
	    !(s_rf.mode == RF_MODE_CW && (s_rf.flags & (S_TUNED | S_KEYED)))) {
		why_set(REASON_HELD);          /* RADIO_Beep is silent here: do not claim a tone */
		return false;
	}
	if (RADIO_Parked() || RADIO_Probing()) {
		why_set(REASON_HELD);
		return false;
	}
	if (hz < 200u || hz > 4000u || ms == 0u || ms > 1000u) {
		why_set(REASON_TONE);
		return false;                  /* outside the beep's tested range */
	}
	RADIO_Beep(hz, ms);
	s_rf.flags |= S_TONE;
	why_set(REASON_NONE);
	return true;
}

void RF_Cancel(void)
{
	uint8_t bad = owner_reason();

	if (bad != REASON_NONE) {
		why_set(bad);
		return;                        /* another app may not end this app's tone */
	}
	RADIO_BeepCancel();
	s_rf.flags &= (uint8_t)~S_TONE;
	why_set(REASON_NONE);
}

const char *RF_Why(void)
{
	if (s_rf.why == REASON_CW) {       /* which check refused a CW carrier: the core's own message (radio.h) */
		const char *w = RADIO_CwTxRefusalAt(s_rf.freq);
		if (w)
			return w;
	}
	return s_rf.why < WHY_COUNT ? WHY[s_rf.why] : 0;
}
