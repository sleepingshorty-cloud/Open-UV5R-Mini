/* PC test of guarded RF (app/rf.c): grants, every refusal, the takeover, timeouts, restore and residue.
 * tests/rf_host.py builds and runs it, and builds the mutation: no APP_RF predicate must fail it. */
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "app/rf.h"
#include "store/calib.h"
#include "module/loader.h"
#include "radio/radio.h"

static int fails;
static int app_a, app_b;
static void ok(bool c, const char *w)
{
	printf("%s %s\n", c ? "ok  " : "FAIL", w);
	if (!c)
		fails++;
}

Vfo_t gVfo;
uint32_t gAppsUptimeMs;
static bool s_allowed, s_prog, s_upd, s_rem, s_io;
static AppTxRefusal_t s_blocked;
static unsigned s_apply, s_start, s_end, s_beep, s_cancel, s_monitor;
static unsigned s_overlay_on, s_overlay_off;
static unsigned s_cw_prep, s_cw_on, s_cw_off;
static bool s_cw_active, s_cw_ok = true, s_cw_refuses;
static RadioState_t s_state;

bool MODULES_RfAllowed(const AppDef_t *def) { return s_allowed && def != 0; }
bool PROGRAM_Busy(void) { return s_prog; }
bool UPD_Busy(void) { return s_upd; }
bool REMSET_Busy(void) { return s_rem; }
bool IO_Conflicting(void) { return s_io; }
AppTxRefusal_t APP_TxRefusal(void) { return s_blocked; }
RadioState_t RADIO_State(void) { return s_state; }
bool RADIO_Parked(void) { return false; }
bool RADIO_Probing(void) { return false; }
const char *RADIO_TxRefusalAt(uint32_t f) { return f == 999u ? "NO TX PATH HERE" : 0; }
void RADIO_Apply(void) { s_apply++; }
bool RADIO_StartTx(void) { s_start++; s_state = RADIO_TX; return true; }
void RADIO_EndTx(void) { s_end++; s_state = RADIO_RX; s_cw_active = false; }
const char *RADIO_CwTxRefusalAt(uint32_t f) { return s_cw_refuses || f == 999u ? "NO CW: CALIB FF" : 0; }
bool RADIO_CwPrepare(void)
{
	s_cw_prep++;
	if (!s_cw_ok)
		return false;
	s_cw_active = true;
	s_state = RADIO_TX;          /* as the radio's: PA off, the transmitter's path set up */
	return true;
}
bool RADIO_CwKeyTx(bool on)
{
	if (!s_cw_ok)
		return false;
	if (on) { s_cw_on++; s_state = RADIO_TX; }
	else { s_cw_off++; s_state = RADIO_RX; }
	return true;
}
bool RADIO_CwActive(void) { return s_cw_active; }
bool RADIO_CwCheckPll(void) { return true; }
bool RADIO_CwPllFault(void) { return false; }
void RADIO_Beep(uint16_t hz, uint16_t ms) { (void)hz; (void)ms; s_beep++; }
void RADIO_BeepCancel(void) { s_cancel++; }
void RADIO_Monitor(bool on) { if (!on) s_monitor++; }
void RADIO_Overlay(bool on) { if (on) s_overlay_on++; else s_overlay_off++; }

static void open_a(void) { gAppsUptimeMs += 100u; RF_Open(&app_a); }

int main(void)
{
	setvbuf(stdout, NULL, _IONBF, 0);
	uint8_t h;
	(void)app_b;

	ok(!RF_Request(14500000u, 0, 0, 1000u) && s_start == 0, "no app: refused, nothing keyed");
	ok(!strcmp(RF_Why(), "NO APP"), "no app: the reason");
	open_a();
	ok(!RF_Request(14500000u, 0, 0, 1000u), "undeclared RF: refused");
	ok(!strcmp(RF_Why(), "NOT APP_RF"), "undeclared RF: the reason");
	s_allowed = true;
	ok(!RF_Request(14500000u, 3, 0, 1000u) && !strcmp(RF_Why(), "NO SUCH POWER"), "a power level the radio has not: refused");
	{
		uint8_t was = gVfo.power, h;

		gVfo.power = POWER_HIGH;
		gVfo.tx_slot = 4;
		h = RF_Request(14500000u, RF_POWER_LOW, 0, 1000u);
		ok(h && gVfo.power == POWER_LOW && !gVfo.tx_slot, "RF_POWER_LOW: the session is at low power");
		RF_Release(h);
		ok(gVfo.power == POWER_HIGH && gVfo.tx_slot == 4, "released: the user's power is back");
		gVfo.tx_slot = 0;
		gVfo.power = was;
		s_apply = 0;
	}
	s_allowed = false;
	RF_Release(1);
	ok(!strcmp(RF_Why(), "NOT APP_RF"), "release: an undeclared app cannot end a session");
	RF_Cancel();
	ok(!strcmp(RF_Why(), "NOT APP_RF"), "cancel: an undeclared app cannot end its tone");
	s_allowed = true;
	ok(!RF_Request(14500000u, 0, 2, 1000u) && !strcmp(RF_Why(), "MODE UNDECIDED"), "mode: refused");
	ok(!RF_Request(14500000u, 0, 0, 0) && !strcmp(RF_Why(), "TIME UNDECIDED"), "no time: refused");
	ok(!RF_Request(14500000u, 0, 0, 60001u) && !strcmp(RF_Why(), "TIME UNDECIDED"), "past the ceiling: refused");
	ok(!RF_Request(999u, 0, 0, 1000u) && !strcmp(RF_Why(), "BAND REFUSED"), "the radio's band refusal: refused");
	s_prog = true;
	ok(!RF_Request(14500000u, 0, 0, 1000u) && !strcmp(RF_Why(), "CORE HAS RADIO"), "programming: refused");
	s_prog = false;
	s_io = true;
	ok(!RF_Request(14500000u, 0, 0, 1000u) && !strcmp(RF_Why(), "PIN OR WIRE HELD"), "pin/wire held: refused");
	s_io = false;
	s_blocked = APP_TX_BUSY;
	ok(!RF_Request(14500000u, 0, 0, 1000u) && !strcmp(RF_Why(), "CHANNEL BUSY"), "busy channel: refused");
	s_blocked = APP_TX_BATTERY;
	ok(!RF_Request(14500000u, 0, 0, 1000u) && !strcmp(RF_Why(), "BATTERY LOW"), "low battery: refused");
	s_blocked = APP_TX_LOCK;
	ok(!RF_Request(14500000u, 0, 0, 1000u) && !strcmp(RF_Why(), "KEYS LOCKED"), "key lock: refused");
	s_blocked = APP_TX_CABLE;
	ok(!RF_Request(14500000u, 0, 0, 1000u) && !strcmp(RF_Why(), "CABLE ACTIVE"), "cable activity: refused");
	s_blocked = APP_TX_OK;
	s_state = RADIO_TX;
	ok(!RF_Request(14500000u, 0, 0, 1000u) && !strcmp(RF_Why(), "RADIO HELD") && s_start == 0,
	   "radio already keyed: refused, nothing keyed");
	s_state = RADIO_RX;

	gVfo.freq = 43350000u;
	gVfo.tx_freq = 14400000u;
	h = RF_Request(14500000u, 0, 0, 1000u);
	ok(h == 1, "declared RF: granted a handle");
	ok(!RF_Request(14550000u, 0, 0, 1000u) && !strcmp(RF_Why(), "RADIO HELD"), "a second request: refused");
	ok(RF_Prepare(h), "prepare: tuned and ready");
	ok(s_apply == 1 && gVfo.freq == 14500000u, "prepare: the app's frequency");
	ok(RF_Key(h, true) && s_start == 1, "key: the radio transmits");
	gAppsUptimeMs += 1000u;
	RF_Tick();
	ok(s_end == 1 && s_state == RADIO_RX, "deadline: back to receive");
	ok(!strcmp(RF_Why(), "TIMEOUT"), "deadline: the reason");
	ok(gVfo.freq == 43350000u, "deadline: receive, and the app's frequency back");
	gAppsUptimeMs += 100u;           /* the 4 + 1 + 5 ms gap after the mark */
	h = RF_Request(14500000u, 0, 0, 1000u);
	ok(h && RF_Prepare(h) && RF_Key(h, true), "key again after the timeout (a new request)");
	RF_LinkTaken();
	ok(s_end == 2 && s_state == RADIO_RX, "link taken: back to receive");
	ok(!strcmp(RF_Why(), "RADIO TAKEN"), "link taken: the reason");
	gAppsUptimeMs += 100u;           /* the gap after that mark */

	h = RF_Request(14500000u, 0, 0, 2000u);
	ok(h && RF_Prepare(h) && RF_Key(h, true), "a session for the leave cases");
	RF_Reset(&app_b);
	ok(s_state == RADIO_TX, "another app's end: not this one");
	RF_Reset(&app_a);
	ok(s_end == 3 && s_state == RADIO_RX && gVfo.freq == 43350000u && gVfo.tx_freq == 14400000u,
	   "leave/evict/power: receive, both VFO fields back");
	ok(!RF_Request(14500000u, 0, 0, 1000u) && !strcmp(RF_Why(), "NO APP"), "closed: refused");

	open_a();
	h = RF_Request(14500000u, 0, 0, 2000u);
	ok(h && RF_Prepare(h) && RF_Key(h, true) && RADIO_State() == RADIO_TX, "keyed again: the tick cases");
	{
		unsigned e = s_end;
		s_blocked = APP_TX_BATTERY;
		RF_Tick();
		ok(s_end == e + 1 && s_state == RADIO_RX && gVfo.freq == 43350000u && !strcmp(RF_Why(), "BATTERY LOW"),
		   "the tick: low battery ends it, receive and the frequency back");
		s_blocked = APP_TX_OK;
	}
	ok(RF_Overlay(0) && s_monitor == 0, "overlay off: the user's monitor is untouched");
	open_a();
	h = RF_Request(14500000u, 0, 0, 5000u);
	ok(h && RF_Prepare(h) && RF_Key(h, true), "background: a session that must survive");
	RF_Foreground(false);
	ok(s_state == RADIO_TX && gVfo.freq == 14500000u && gVfo.tx_freq == 0,
	   "another app's background tick leaves the foreground RF transmission alone");
	ok(!RF_Key(h, true) && !strcmp(RF_Why(), "NO APP"), "background: key refused");
	ok(!RF_Key(h, false) && !strcmp(RF_Why(), "NO APP"), "background: even unkey is not this app's to ask");
	RF_Foreground(true);
	ok(RF_Key(h, false) && s_state == RADIO_RX, "foreground again: the owner can unkey");
	RF_Reset(&app_a);
	open_a();
	ok(RF_Overlay(1) && s_overlay_on == 1, "overlay on: USB/700 Hz requested");
	ok(RF_Overlay(0) && s_overlay_off == 1, "overlay off: monitor and tune restored");
	s_state = RADIO_TX;
	ok(!RF_Overlay(1) && !strcmp(RF_Why(), "RADIO HELD"), "overlay on while transmitting: refused");
	s_state = RADIO_RX;
	ok(RF_Sidetone(700u, 100u) && s_beep == 1, "sidetone: beep");
	RF_Cancel();
	ok(s_cancel == 1, "cancel: the beep primitive's cancel");
	ok(!RF_Sidetone(100u, 10u) && !strcmp(RF_Why(), "TONE UNDECIDED"), "out of range: refused");
	s_state = RADIO_TX;
	ok(!RF_Sidetone(700u, 100u) && !strcmp(RF_Why(), "RADIO HELD"), "a tone while transmitting: refused");
	s_state = RADIO_RX;
	open_a();
	h = RF_Request(14500000u, 0, 0, 1000u);
	ok(h, "prepared, never keyed");
	gAppsUptimeMs += 2000u;
	RF_Tick();
	ok(!strcmp(RF_Why(), "TIMEOUT") && !RF_Key(h, true) && gVfo.freq == 43350000u && gVfo.tx_freq == 14400000u,
	   "prepared deadline: the radio goes back, timeout");
	RF_Reset(&app_a);
	open_a();
	h = RF_Request(14500000u, 0, 0, 3000u);
	ok(h && RF_Prepare(h) && RF_Key(h, true), "a session the core will end");
	RADIO_EndTx();                       /* APPTX's ceiling does this; RF must notice */
	RF_Tick();
	ok(!strcmp(RF_Why(), "TIMEOUT") && gVfo.freq == 43350000u, "an externally ended TX is a timeout, frequency back");
	gAppsUptimeMs += 100u;           /* the gap after that mark */
	h = RF_Request(14500000u, 0, 0, 1000u);
	ok(h && RF_Prepare(h) && RF_Key(h, true), "and the app may key again with a new request");
	RADIO_EndTx();
	ok(!RF_Key(h, true) && !strcmp(RF_Why(), "TIMEOUT") && s_state == RADIO_RX
	   && gVfo.freq == 43350000u && gVfo.tx_freq == 14400000u,
	   "key before the tick: the stale keyed session is closed and both VFO fields are back");
	RF_Reset(&app_a);
	open_a();
	h = RF_Request(14500000u, 0, 0, 1000u);
	gAppsUptimeMs += 2000u;
	ok(!RF_Prepare(h) && !strcmp(RF_Why(), "TIMEOUT") && gVfo.freq == 43350000u,
	   "prepare after the prepared deadline: closed, not keyed");
	open_a();
	gAppsUptimeMs = 100000u;
	h = RF_Request(14500000u, 0, 0, 5000u);
	ok(h && RF_Prepare(h) && RF_Key(h, true) && RF_Key(h, false), "a mark to time the gap from");
	{
		bool early = true;
		for (unsigned t = 0; t < 10u; t++) {
			gAppsUptimeMs = 100000u + t;
			early = early && !RF_Key(h, true) && !strcmp(RF_Why(), "RADIO HELD") && s_state == RADIO_RX;
		}
		ok(early, "the requested 4 + 1 + 5 ms gap: a new mark before 10 ms is refused");
		gAppsUptimeMs = 100010u;
		ok(RF_Key(h, true), "a new mark at 10 ms is allowed");
		gAppsUptimeMs = 100011u;
		ok(RF_Key(h, false), "unkey starts the gap again");
		RF_Release(h);
		h = RF_Request(14500000u, 0, 0, 5000u);
		ok(h && RF_Prepare(h), "a new request and prepare after the release");
		gAppsUptimeMs = 100020u;
		ok(!RF_Key(h, true) && !strcmp(RF_Why(), "RADIO HELD"),
		   "a request does not erase the gap");
		gAppsUptimeMs = 100021u;
		ok(RF_Key(h, true), "the request's mark at 10 ms is allowed");
		gAppsUptimeMs = 100022u;
		ok(RF_Key(h, false), "unkey before the session change");
		RF_Reset(&app_a);
		RF_Open(&app_a);
		h = RF_Request(14500000u, 0, 0, 5000u);
		ok(h && RF_Prepare(h), "the next session's request");
		gAppsUptimeMs = 100026u;
		ok(!RF_Key(h, true) && !strcmp(RF_Why(), "RADIO HELD"), "a new session does not erase the gap");
		gAppsUptimeMs = 100032u;
		ok(RF_Key(h, true), "the new session's mark after 10 ms");
		RF_Release(h);
	}
	open_a();
	h = RF_Request(14500000u, 0, 0, 5000u);
	ok(h && RF_Prepare(h) && RF_Key(h, true), "a keyed session to open over");
	open_a();
	ok(s_state == RADIO_RX && gVfo.freq == 43350000u && gVfo.tx_freq == 14400000u,
	   "RF_Open over a keyed session ends it and puts both VFO fields back");
	open_a();
	h = RF_Request(14500000u, 0, 0, 5000u);
	ok(h && RF_Prepare(h), "a prepared session to open over");
	open_a();
	ok(gVfo.freq == 43350000u && gVfo.tx_freq == 14400000u,
	   "RF_Open over a prepared session puts both VFO fields back");
	gAppsUptimeMs += 200u;
	h = RF_Request(14500000u, 0, 0, 5000u);
	ok(h && RF_Prepare(h) && RF_Key(h, true), "the new opener can key after the gap");
	RF_Release(h);
	open_a();
	h = RF_Request(14500000u, 0, 0, 1000u);
	ok(!RF_Key(h, true) && !strcmp(RF_Why(), "NOT PREPARED") && s_state == RADIO_RX,
	   "key without prepare: refused, nothing keyed");
	ok(RF_Prepare(h), "prepare after the refused key");
	s_state = RADIO_TX;
	open_a();
	h = RF_Request(14500000u, 0, 0, 1000u);
	ok(!RF_Prepare(h) && !strcmp(RF_Why(), "RADIO HELD") && gVfo.freq == 43350000u,
	   "prepare while another transmission is up: refused, frequency untouched");
	s_state = RADIO_RX;
	open_a();
	h = RF_Request(14500000u, 0, 0, 1000u);
	s_blocked = APP_TX_BATTERY;
	ok(!RF_Prepare(h) && !strcmp(RF_Why(), "BATTERY LOW"), "prepare after the battery dropped: refused");
	s_blocked = APP_TX_OK;
	ok(RF_Session(false), "session off: true");
	ok(RF_Session(true) && RF_SessionActive(), "session on: foreground APP_RF gets the 2 ms loop budget");
	ok(!RF_ServiceDue(RF_SERVICE_SERIAL), "serial service: not due immediately");
	gAppsUptimeMs += 4u;
	ok(!RF_ServiceDue(RF_SERVICE_SERIAL), "serial service: still not due at 4 ms");
	gAppsUptimeMs += 1u;
	ok(RF_ServiceDue(RF_SERVICE_SERIAL), "serial service: due at the requested 5 ms");
	ok(RF_Session(false) && !RF_SessionActive(), "session off: the loop budget is released");
	s_prog = true;
	ok(!RF_Session(true) && !strcmp(RF_Why(), "CORE HAS RADIO"), "session on during programming: refused");
	s_prog = false;
	ok(RF_Why() != 0, "every refusal has a reason");

	/* CW: RF_MODE_CW keys the radio's own CW path (radio.h), with no second gap on top of its 4 + 1 + 5 ms. */
	open_a();
	ok(!RF_Request(14500000u, 0, 2, 1000u) && !strcmp(RF_Why(), "MODE UNDECIDED"), "another mode: refused");
	s_cw_refuses = true;
	ok(!RF_Request(14550000u, 0, RF_MODE_CW, 5000u) && !strcmp(RF_Why(), "NO CW: CALIB FF"),
	   "CW where the radio refuses a carrier: refused, with the core's own words (the endpoint it names)");
	s_cw_refuses = false;
	gAppsUptimeMs += 200u;
	h = RF_Request(14550000u, 0, RF_MODE_CW, 5000u);
	ok(h, "CW: granted a handle");
	ok(RF_Prepare(h) && s_cw_prep == 1 && RADIO_State() == RADIO_TX &&
	   gVfo.freq == 43350000u && gVfo.tx_freq == 14550000u,
	   "CW prepare: the request selects the PA-off TX path and keeps the original RX frequency");
	ok(RF_Sidetone(700u, 20u) && s_beep >= 1,
	   "CW prepared: the sidetone is allowed before the first mark (the keyer asks for it first)");
	{
		unsigned voice = s_start;
		ok(RF_Key(h, true) && s_cw_on == 1 && s_start == voice,
		   "CW key: the CW path, not the voice transmitter");
	}
	ok(RF_Sidetone(700u, 20u) && s_beep >= 1, "CW keyed: the local sidetone is allowed");
	ok(RF_Key(h, false) && s_cw_off == 1 && RADIO_State() == RADIO_RX, "CW unkey: the ramp and its settle, back in receive");
	ok(!RF_Key(h, true) && !strcmp(RF_Why(), "NOT PREPARED"), "after a mark: prepare again before the next one");
	ok(RF_Prepare(h) && RF_Key(h, true), "the next mark, prepared in the gap");
	RF_Release(h);
	ok(!s_cw_active && RADIO_State() == RADIO_RX && !strcmp(RF_Why(), "OK") &&
	   gVfo.freq == 43350000u && gVfo.tx_freq == 14400000u,
	   "CW release: the core's session ends (RADIO_EndTx), both VFO fields back");
	gAppsUptimeMs += 200u;
	h = RF_Request(14550000u, 0, RF_MODE_CW, 5000u);
	ok(h && RF_Prepare(h), "a session that is prepared but never keyed");
	RF_Release(h);
	ok(!s_cw_active && RADIO_State() == RADIO_RX,
	   "CW release before any mark: the prepared session ends too");
	gAppsUptimeMs += 200u;
	h = RF_Request(14550000u, 0, RF_MODE_CW, 5000u);
	ok(h && RF_Prepare(h) && RF_Key(h, true), "a CW session for the deadline case");
	gAppsUptimeMs += 6000u;
	RF_Tick();
	ok(s_end >= 1 && RADIO_State() == RADIO_RX && !strcmp(RF_Why(), "TIMEOUT") && gVfo.freq == 43350000u,
	   "CW deadline: the session ends in receive, frequency back");
	gAppsUptimeMs += 200u;
	h = RF_Request(14550000u, 0, RF_MODE_CW, 5000u);
	ok(h && RF_Prepare(h) && RF_Key(h, true), "a CW session for the leave case");
	RF_Reset(&app_a);
	ok(s_end >= 2 && RADIO_State() == RADIO_RX && !s_cw_active && gVfo.freq == 43350000u && gVfo.tx_freq == 14400000u,
	   "CW leave: RADIO_EndTx, both VFO fields back");
	gAppsUptimeMs += 200u;
	open_a();
	s_blocked = APP_TX_SERIAL;
	ok(!RF_Request(14550000u, 0, RF_MODE_CW, 5000u) && !strcmp(RF_Why(), "SERIAL WAIT"),
	   "bytes not yet a session: the app waits them out");
	s_blocked = APP_TX_OK;
	h = RF_Request(14550000u, 0, RF_MODE_CW, 5000u);
	s_cw_ok = false;
	ok(h && !RF_Prepare(h) && !strcmp(RF_Why(), "CW NOT ALLOWED"),
	   "a CW path that cannot be set up: prepare refused, nothing keyed");
	s_cw_ok = true;
	s_state = RADIO_RX;

	printf("%s: %d failed\n", fails ? "FAIL" : "ok", fails);
	return fails ? 1 : 0;
}
