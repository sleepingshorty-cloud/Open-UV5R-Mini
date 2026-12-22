/* Open 1.0.25 user app. One shared FM receive profile.
 * Only REG_2B[10:8] (RX filters) and REG_48[11:4] (RX gain and mute).
 * Neither the shared compander nor the squelch thresholds are changed. */
#ifndef FILTERTEST_HOST
#include "app/userapp.h"
#include "driver/bk4819.h"
#endif
#include "app/appdata.h"
#include "module/loader.h"
#include "module/shelf.h"
#include "driver/extflash.h"

#define APP_MODES "FM+FILTER"
#define APP_VERSION "1.4"
#define APP_SYSTEM "1.0.25"
#define APP_NEEDS "BK4819_WriteRegister"
#define APP_WARN "Experimental FM receive filters. Start at low volume. 5 saves one profile. FM+FILTER pauses dual watch. PC tests only."

#define LP 0x0200u
#define HP 0x0400u
#define DE 0x0100u
#define GAIN 0x0C00u
#define VOLUME 0x03F0u
#define END_BIT 0x08u  /* spare bit between the three filters and four gain options */
enum { SPEECH, HISS, HUM, TREBLE, SOFT, PAUSE, NOISY, TAIL, HARD, COUNT };
static const struct {
	const char *label, *hint;
	unsigned mask;
} menu[COUNT] = {
	{ "SPRACHFILTER",     "300 BIS 3000 HZ", LP | HP },
	{ "ZISCHEN DAEMPFEN", "UEBER 3 KHZ LEISER", LP },
	{ "BRUMMEN DAEMPFEN", "UNTER 300 HZ LEISER", HP },
	{ "HOEHEN ABSENKEN",  "HOHE TOENE LEISER", DE },
	{ "LEISES DAEMPFEN",  "LEISE STELLEN -6 DB", 0 },
	{ "PAUSEN LEISER",    "BEI PAUSEN -12 DB", 0 },
	{ "RAUSCHEN LEISER",  "BEI RAUSCHEN -6 DB", 0 },
	{ "ENDE DAEMPFEN",    "BEI FUNKENDE -18 DB", 0 },
	{ "ENDE STUMM",       "FRUEH STUMM AB SQL 1", 0 }
};

typedef struct {
	uint8_t reg;
	uint16_t start, value, dirty;
} Control;
typedef struct { uint16_t ms, rss; uint8_t noise, vol; } Point;
static struct {
	Point history[8];
	uint16_t prev, current_sq, current_noise;
	uint8_t head, count;
	bool tracking, review;
	bool announced, reported, cutting, heard;
	uint8_t profile;
	uint32_t quiet_at, started;
	Control af, gain;
	uint16_t chip, peak, saved;
	uint8_t vol;
	struct {
		uint16_t signal8, noise8;
		uint8_t samples, bad;
		bool seen, closed;
		uint32_t since;
	} end;
	uint32_t hint_at;
	bool hint;
	uint32_t freq, last, gain_check;
	uint8_t item, options, soft, pause, noisy, tail, threshold;
	bool redraw, mode, ready;
	const char *error, *notice;
} s;

static bool fm(void)
{
	return !gVfo.wfm && (gVfo.mod == MOD_FM ||
		(gVfo.mod == MOD_AUTO && (gVfo.freq < 10800000u || gVfo.freq >= 13600000u)));
}

static bool sample(uint8_t reg, uint16_t *value)
{
	if (BK4819_ReadRegister(0) != s.chip)
		return false;
	*value = BK4819_ReadRegister(reg);
	return *value != 0xFFFFu && *value == BK4819_ReadRegister(reg);
}

static bool capture(Control *c, uint8_t reg)
{
	c->reg = reg;
	if (!sample(reg, &c->start))
		return false;
	c->value = c->start;
	return true;
}

/* Merge with a fresh read. Remember even an unconfirmed write for rollback. */
static bool change(Control *c, uint16_t mask, uint16_t bits)
{
	uint16_t now, next, check;
	if (!mask)
		return true;
	if (!sample(c->reg, &now))
		return false;
	next = (uint16_t)((now & ~mask) | (bits & mask));
	if (next != now) {
		c->dirty |= (now ^ next) & mask;
		BK4819_WriteRegister(c->reg, next);
		if (!sample(c->reg, &check) || check != next)
			return false;
	}
	c->value = next;
	c->dirty = (c->dirty & ~mask) | ((c->start ^ next) & mask);
	return true;
}

/* BK4819 v3 register list p.8: REG_48[9:4] (AF Rx Gain2) = 0
 * mutes RX. Never reopen the core's AF path (REG_47). Restore only a
 * nonzero volume we actually replaced, with the user's current setting
 * taking precedence. Open reapplies volume when returning from TX. */
static bool quiet(bool mute)
{
	uint16_t now, next, back;
	if (RADIO_State() == RADIO_TX) {
		s.saved = 0;
		return true;
	}
	if (!mute && !s.saved)
		return true;
	if (!sample(0x48, &now))
		return false;
	if (s.saved && ((now & VOLUME) || s.vol != gVfo.volume))
		s.saved = 0;
	if (mute) {
		if (!(now & VOLUME) || !gVfo.volume)
			return true;
		s.saved = now & VOLUME;
		s.vol = gVfo.volume;
		next = now & ~VOLUME;
	} else {
		if (!s.saved)
			return true;
		next = now | s.saved;
	}
	BK4819_WriteRegister(0x48, next);
	if (!sample(0x48, &back) || back != next)
		return false;
	if (!mute)
		s.saved = 0;
	return true;
}

static void reset_end(void)
{
	memset(&s.end, 0, sizeof s.end);
}

/* Learn the current carrier, not the voice level. A hardware close
 * after an open carrier acts immediately. For an earlier decision require
 * both a drop and a simultaneous noise rise on successive readings.
 * Keep the reference frozen through a noisy tail. Give the user a weaker
 * but clean signal back immediately, and never latch onto an old level. */
static bool at_end(uint16_t sq, uint16_t noise)
{
	if (!(s.options & END_BIT) || !gVfo.squelch || sq == 0xFFFFu) {
		reset_end();
		return false;
	}
	if (!(sq & 2u)) {
		if (!s.end.seen)
			return false;
		if (!s.end.closed) {
			s.end.closed = true;
			s.end.since = gAppsUptimeMs;
		}
		return gAppsUptimeMs - s.end.since < 150u;
	}
	if (s.end.closed)
		reset_end();
	s.end.seen = true;
	uint16_t r = RADIO_Rssi(), n = noise & 127u;
	if (r >= 511u || noise == 0xFFFFu || !s.threshold) {
		s.end.samples = s.end.bad = 0;
		return false;
	}
	unsigned base = s.end.signal8 / 8u, floor = s.end.noise8 / 8u;
	bool loss = r + 16u <= base && n >= floor + 8u &&
	            (n >= s.threshold || (n + 6u >= s.threshold && n >= floor + 18u));
	bool rush = r + 4u <= base && n >= s.threshold + 14u && n >= floor + 24u;
	if (s.end.bad >= 3u) {
		if (gAppsUptimeMs - s.end.since >= 480u) {
			s.end.samples = 0;
		} else if (r + 3u <= base && n + 9u >= s.threshold && n >= floor + 6u) {
			return true;
		}
	} else if (s.end.samples >= 5u && (loss || rush)) {
		if (!s.end.bad)
			s.end.since = gAppsUptimeMs;
		if (++s.end.bad < (loss ? 2u : 3u))
			return false;
		s.end.bad = 3;
		return true;
	}
	s.end.bad = 0;
	if (!s.end.samples) {
		s.end.signal8 = 8u * r;
		s.end.noise8 = 8u * n;
	} else {
		s.end.signal8 = s.end.signal8 - s.end.signal8 / 8u + r;
		s.end.noise8 = s.end.noise8 - s.end.noise8 / 8u + n;
	}
	if (s.end.samples < 5u)
		s.end.samples++;
	return false;
}

static void clear_levels(void)
{
	if (s.tracking) {
		s.tracking = false;
		s.count = 0;
	}
	reset_end();
	s.peak = 0;
	s.soft = s.pause = s.noisy = s.tail = 0;
}

static void restore(void)
{
	s.options = 0;
	clear_levels();
	bool audio_ok = quiet(false);
	if (RADIO_State() == RADIO_TX)
		s.gain.dirty = 0;
	bool gain_ok = change(&s.gain, s.gain.dirty, s.gain.start);
	bool af_ok = change(&s.af, s.af.dirty, s.af.start);
	if (!gain_ok || !af_ok || !audio_ok)
		s.error = "RESET FEHLGESCHLAGEN";
	s.redraw = true;
}

static void stop(const char *error)
{
	s.error = error;
	restore();
}

/* The normal editor saves one byte through Open's app storage. */
#define FILTER_KEY 0x31465446u
#define AF_MASK (LP | HP | DE)
static const StorageFeature_t *storage(void)
{
	const StorageFeature_t *p = (const StorageFeature_t *)SYS_Feature(SYS_FEATURE_STORE, APPDATA_FEATURE_REV);
	return p && p->size >= sizeof(*p) && p->load && p->save ? p : 0;
}

/* Open 1.0.25 mode_tick() enters a mode without APPDATA_Open(). Only for
 * that path, locate this running app by its definition, then read its own
 * saved byte. No direct writes. Layout 4, shelf.c and appdata.c formats.
 * Remove the fallback when the system opens storage for modes too. */
extern const AppDef_t APP_USER;
static uint32_t checksum(const void *src, unsigned len)
{
	const uint8_t *p = (const uint8_t *)src;
	uint32_t n = 0xFFFFFFFFu;
	while (len--) {
		n ^= *p++;
		for (unsigned i = 0; i < 8; i++)
			n = (n >> 1) ^ ((n & 1u) ? 0xEDB88320u : 0u);
	}
	return ~n;
}

static uint32_t stored_byte(uint32_t addr, uint8_t *out)
{
	struct {
		uint32_t magic, seq, key, crc;
		uint16_t length, spare;
	} h = {0};
	_Static_assert(sizeof h == 20, "app data record");
	EXTFLASH_Read(addr, (uint8_t *)&h, sizeof h);
	if (h.magic != 0x31414441u || !h.seq || h.length != 1 || h.key != FILTER_KEY)
		return 0;
	*out = 0xFF;
	EXTFLASH_Read(addr + sizeof h, out, 1);
	return checksum(out, 1) == h.crc ? h.seq : 0;
}

static bool mode_profile(uint8_t *out)
{
	ModRow_t me;
	if (!gAppsFlashOk || MAP_LAYOUT != 4u || MAP_SECTOR != 4096u ||
	    SHELF_DATA != 2u || EXTFLASH_APPS_LO + (SHELF_SECTORS + 1u) * MAP_SECTOR > EXTFLASH_APPS_HI)
		return false;
	for (int k = 0; ; k++) {
		if (k >= MODULES_MAX || !MODULES_Row(k, &me))
			return false;
		if (me.def == &APP_USER)
			break;
	}
	if (!me.shelf || !(me.flags & MOD_F_MODE) || !me.id)
		return false;
	for (unsigned i = 1; i <= SHELF_SECTORS; ) {
		ShelfHead_t h = {0};
		uint32_t at = EXTFLASH_APPS_LO + i * MAP_SECTOR;
		EXTFLASH_Read(at, (uint8_t *)&h, sizeof h);
		if (h.magic != SHELF_MAGIC || h.size < sizeof(ModHead_t) || h.size > MAP_BIG_LEN ||
		    h.check != checksum(&h, sizeof h - 4u) || !h.name[0] || h.name[12]) {
			i++;
			continue;
		}
		unsigned pages = (256u + h.size + MAP_SECTOR - 1u) / MAP_SECTOR;
		if (i + h.sectors > SHELF_SECTORS + 1u || (h.sectors != pages && h.sectors != pages + 2u))
			return false;
		if (h.id != me.id) {
			i += h.sectors;
			continue;
		}
		if (h.layout != 4u || !(h.flags & MOD_F_MODE) || h.size != me.size ||
		    h.ver != me.ver || h.sectors != pages + 2u)
			return false;
		for (unsigned j = 0; j < sizeof "FILTERTEST+"; j++)
			if (h.name[j] != "FILTERTEST+"[j])
				return false;
		uint8_t a = 0, b = 0;
		uint32_t first = stored_byte(at + pages * MAP_SECTOR, &a);
		uint32_t second = stored_byte(at + (pages + 1u) * MAP_SECTOR, &b);
		if (!first && !second)
			return false;
		*out = first && (!second || (int32_t)(first - second) >= 0) ? a : b;
		return true;
	}
	return false;
}

static void save_profile(void)
{
	const StorageFeature_t *p = storage();
	uint8_t now = (uint8_t)(((s.af.value & AF_MASK) >> 8) | s.options);
	uint8_t back = 0;
	if (!p || gAppMode || s.mode) {
		s.notice = "KEIN SPEICHER";
		return;
	}
	if (p->load(FILTER_KEY, &back, 1) == 1 && back == now)
		s.notice = "BEREITS GESPEICHERT";
	else if (p->save(FILTER_KEY, &now, 1) == 1 && p->load(FILTER_KEY, &back, 1) == 1 && now == back)
		s.notice = "GESPEICHERT";
	else {
		s.notice = "NICHT GESP. 6S WARTEN";
		return;
	}
	/* Check the same path the mode uses, including its shelf identity. */
	if (!mode_profile(&back) || back != now)
		s.notice = "MODUS LESEFEHLER";
}

static unsigned option(unsigned i) { return i == HARD ? END_BIT : 1u << i; }

static void toggle(void);
static void begin_filter(bool resume)
{
	uint8_t value = resume ? s.profile : 0;
	memset(&s, 0, sizeof s);
	s.redraw = true;
	s.mode = resume || gAppMode != 0;
	s.started = gAppsUptimeMs;
	if (!s.mode && RADIO_State() != RADIO_TX)
		APP_OwnSide();
	s.freq = gVfo.freq;
	if (!fm() || RADIO_State() == RADIO_TX) {
		s.error = "FM EMPFANG WAEHLEN";
		return;
	}
	s.chip = BK4819_ReadRegister(0);
	if ((s.chip != 0x4819u && s.chip != 0x4829u) || !capture(&s.af, 0x2B)) {
		s.error = "CHIP NICHT ERKANNT";
		return;
	}
	const StorageFeature_t *p = storage();
	bool have = resume || (p && p->load(FILTER_KEY, &value, 1) == 1);
	if (!have && s.mode && p)
		have = mode_profile(&value);
	if (!have) {
		if (s.mode)
			s.error = "5 IN FILTERTEST+";
		return;
	}
	s.profile = value;
	if (!change(&s.af, AF_MASK, (uint16_t)value << 8)) {
		stop("FILTER PRUEFEN");
		return;
	}
	for (s.item = SOFT; !s.error && s.item < COUNT; s.item++)
		if (value & option(s.item))
			toggle();
	s.item = 0;
	s.ready = !s.error;
	/* If a stored level option is unavailable here, allow the user to
	 * edit and save a replacement after a successful rollback. */
	if (!s.mode && s.error && !s.af.dirty && !s.gain.dirty && !s.saved) {
		s.notice = "PROFIL NICHT GELADEN";
		s.error = 0;
	}
}



static void enter(void) { begin_filter(false); }

static const char *state(unsigned i)
{
	unsigned mask = menu[i].mask;
	if (!mask)
		return (s.options & option(i)) ? "EIN" : "AUS";
	unsigned off = s.af.value & mask;  /* RX filter bits are active low */
	return !off ? "EIN" : off == mask ? "AUS" : "1/2";
}

static void toggle(void)
{
	uint16_t mask = menu[s.item].mask;
	if (mask) {
		/* The combined shortcut has no separate stored state. */
		if (!change(&s.af, mask, (s.af.value & mask) ? 0 : mask))
			stop("FILTER PRUEFEN");
		return;
	}
	if (!s.options && !capture(&s.gain, 0x48)) {
		stop("PEGEL NICHT LESBAR");
		return;
	}
	if ((s.item == NOISY || s.item == HARD) && !(s.options & option(s.item))) {
		uint16_t thresholds;
		if (!sample(0x4F, &thresholds) || !(thresholds & 0x7F00)) {
			if (s.item == NOISY) {
				stop("SCHWELLE PRUEFEN");
				return;
			}
			thresholds = 0; /* hardware close still works */
		}
		s.threshold = (thresholds >> 8) & 127u;
	}
	s.options ^= option(s.item);
	if (s.item == HARD) {
		s.count = 0;
		s.tracking = false;
		reset_end();
		if (!quiet(false)) {
			stop("TON PRUEFEN");
			return;
		}
	}
	if (!(s.options & (option(SOFT) | option(PAUSE))))
		s.peak = s.soft = s.pause = 0;
	if (!(s.options & option(NOISY)))
		s.noisy = 0;
	if (!(s.options & option(TAIL)))
		s.tail = 0;
	if (!s.options) {
		clear_levels();
		if (!change(&s.gain, s.gain.dirty, s.gain.start))
			stop("PEGEL PRUEFEN");
	}
}

static AppsResult_t key(KEY_Code_t k)
{
	if (!s.error && (k == KEY_9 || (s.review && k == KEY_ACT_EXIT))) {
		if (!s.review && (!s.count || s.tracking || !(s.options & END_BIT))) {
			s.notice = !(s.options & END_BIT) ? "ENDE STUMM AUF EIN" : "AUF FUNKENDE WARTEN";
		} else {
			s.review = !s.review;
			s.notice = 0;
		}
		s.redraw = true;
		return APPS_STAY;
	}
	if (k == KEY_ACT_EXIT)
		return APPS_EXIT;
	if (s.review)
		return APPS_STAY;
	if (s.error || RADIO_State() == RADIO_TX || !fm() || gVfo.freq != s.freq)
		return APPS_STAY;
	s.notice = 0;
	s.hint = k == KEY_ACT_UP || k == KEY_ACT_DOWN || k == KEY_ACT_MENU;
	s.hint_at = gAppsUptimeMs;
	if (k == KEY_ACT_MENU)
		toggle();
	else if (k == KEY_5)
		save_profile();
	else if (k == KEY_0)
		restore();
	else if (k == KEY_ACT_UP || k == KEY_ACT_DOWN)
		s.item = (s.item + (k == KEY_ACT_DOWN ? 1u : COUNT - 1u)) % COUNT;
	else
		return APPS_STAY;
	s.redraw = true;
	return APPS_STAY;
}

static uint8_t hold(bool low, uint8_t n, unsigned limit)
{
	return !low ? 0 : n < limit ? n + 1u : n;
}

/* Extra attenuation only. The strongest request wins. REG_64 may be
 * constant on receive. Require a real drop from a recent peak to act. */
static unsigned attenuation(bool *mute)
{
	*mute = false;
	unsigned steps = 0;
	if (RADIO_State() != RADIO_RX_OPEN) {
		clear_levels();
		return 0;
	}
	if (s.options & (option(SOFT) | option(PAUSE))) {
		uint16_t level = BK4819_ReadRegister(0x64);
		if (level >= 0x7FFFu) {
			s.peak = s.soft = s.pause = 0;
		} else {
			s.peak -= (s.peak + 255u) >> 8;
			if (level > s.peak)
				s.peak = level;
			s.soft = hold(s.peak >= 32 && 4u * level < s.peak, s.soft, 8);
			s.pause = hold(s.peak >= 32 && 10u * level < s.peak, s.pause, 20);
			if ((s.options & option(SOFT)) && s.soft == 8)
				steps = 1;
			if ((s.options & option(PAUSE)) && s.pause == 20)
				steps = 2;
		}
	}
	uint16_t noise = (s.options & (option(NOISY) | END_BIT)) ? BK4819_ReadRegister(0x65) : 0xFFFFu;
	if (s.options & option(NOISY)) {
		s.noisy = hold(noise != 0xFFFFu && (noise & 127u) >= s.threshold, s.noisy, 6);
		if (!steps && s.noisy == 6)
			steps = 1;
	}
	uint16_t sq = (s.options & (option(TAIL) | END_BIT)) && gVfo.squelch ?
	              BK4819_ReadRegister(0x0C) : 0xFFFFu;
	s.current_sq = sq;
	s.current_noise = noise;
	*mute = at_end(sq, noise);
	/* Soften the leading edge before confirming a full mute. */
	if (s.end.bad && !*mute && !s.end.closed)
		steps = 3;
	if ((s.options & option(TAIL)) && gVfo.squelch) {
		if (sq == 0xFFFFu || (sq & 2u))
			s.tail = 0;
		else {
			s.tail = hold(true, s.tail, 16);
			if (s.tail < 16)
				steps = 3;
		}
	}
	return steps;
}

/* Only while the editor is open. Keep eight readings in RAM, ending
 * on the chip's falling squelch edge. No recording of audio or channels.
 * VOL is read back from REG_48, not inferred from the requested state. */
static void record_end(uint16_t sq, uint16_t noise)
{
	if (s.mode || s.review || !(s.options & END_BIT) || !gVfo.squelch ||
	    RADIO_State() != RADIO_RX_OPEN || sq == 0xFFFFu)
		return;
	bool open = (sq & 2u) != 0;
	uint16_t now = (uint16_t)gAppsUptimeMs;
	if (open && !s.tracking) {
		s.tracking = true;
		s.count = s.head = 0;
	} else if (!s.tracking || (open && (uint16_t)(now - s.prev) < 60u))
		return;
	uint16_t v = BK4819_ReadRegister(0x48);
	s.history[s.head] = (Point){ now, RADIO_Rssi(), noise == 0xFFFFu ? 255u : noise & 127u,
	                            v == 0xFFFFu ? 255u : (v & VOLUME) >> 4 };
	s.head = (s.head + 1u) % 8u;
	if (s.count < 8u)
		s.count++;
	s.prev = now;
	s.tracking = open;
}

static void number3(char *p, unsigned n, bool valid)
{
	for (int k = 2; k >= 0; k--) {
		p[k] = valid ? (k == 2 || n ? (char)('0' + n % 10u) : ' ') : '-';
		n /= 10u;
	}
}

static void show_end(void)
{
	Clear("RX ENDE", "1.4");
	Print(0, "  MS  RSSI  NOISE VOL", COLOR_INFO);
	if (!s.count || s.tracking)
		Print(3, "KEIN ENDE ERFASST", COLOR_WARN);
	else for (unsigned i = 0; i < s.count; i++) {
		const Point *p = &s.history[(s.head + 8u - s.count + i) % 8u];
		char line[22] = "                     ";
		unsigned dt = (uint16_t)(s.prev - p->ms);
		number3(line + 1, dt, dt <= 999u);
		if (dt && dt <= 999u)
			line[dt < 10u ? 2 : dt < 100u ? 1 : 0] = '-';
		number3(line + 7, p->rss, p->rss < 511u);
		number3(line + 14, p->noise, p->noise < 128u);
		number3(line + 18, p->vol, p->vol < 64u);
		Print((int)i + 1, line, !p->vol ? COLOR_INFO : COLOR_TEXT);
	}
	Print(9, "9 ZURUECK", COLOR_DIM);
}

static void draw(void)
{
	if (s.review && !s.error) {
		show_end();
		return;
	}
	Clear("FILTERTEST+", "FM");
	if (s.error) {
		Print(1, s.error, COLOR_WARN);
		Print(4, s.af.dirty || s.gain.dirty || s.saved ? "GERAET NEU STARTEN" : "EXIT  ZURUECK", COLOR_TEXT);
		return;
	}
	for (unsigned i = 0; i < COUNT; i++) {
		char line[22];
		line[0] = i == s.item ? '>' : ' ';
		char *p = Put(line + 1, menu[i].label);
		while (p < line + 18)
			*p++ = ' ';
		const char *v = state(i);
		Put(p, v);
		Print(i, line, i == s.item ? COLOR_INFO : v[0] == 'A' ? COLOR_DIM : COLOR_TEXT);
	}
	const char *hint = s.notice ? s.notice : s.hint ? menu[s.item].hint : 0;
	Print(9, hint ? hint : "5 SPEICHERN   0 RESET", hint ? COLOR_WARN : COLOR_DIM);
}

/* One report per activation. The time is relative to the chip's
 * squelch closure, not to the distant transmitter's pushbutton. */
static void report_end(bool mute)
{
	if (!s.mode || !(s.options & END_BIT) || s.reported || !gVfo.squelch)
		return;
	if (RADIO_State() != RADIO_RX_OPEN) {
		s.cutting = false;
		if (s.heard) {
			APP_ModeSay("RX ENDE OHNE FLANKE", COLOR_WARN);
			s.reported = true;
		}
		return;
	}
	if (s.current_sq == 0xFFFFu)
		return;
	if (mute && s.saved) {
		if (!s.cutting)
			s.quiet_at = gAppsUptimeMs;
		s.cutting = true;
	} else
		s.cutting = false;
	if (s.current_sq & 2u)
		s.heard = true;
	else if (s.heard) {
		if (s.cutting) {
			char line[] = "STUMM   0 MS VOR SQL";
			unsigned ms = gAppsUptimeMs - s.quiet_at;
			number3(line + 6, ms, ms <= 999u);
			APP_ModeSay(line, COLOR_INFO);
		} else
			APP_ModeSay("RX OHNE APP MUTE", COLOR_WARN);
		s.reported = true;
	}
}

static void receive(void)
{
	if (!s.error && (!fm() || gVfo.freq != s.freq || RADIO_State() == RADIO_TX))
		stop("EMPFANG GEWECHSELT");
	if (!s.error && s.options && gAppsUptimeMs - s.last >= 10u) {
		bool mute;
		if (gAppsUptimeMs - s.last > 50u)
			reset_end();
		s.last = gAppsUptimeMs;
		unsigned gain = ((s.gain.start & GAIN) >> 10) + attenuation(&mute);
		if (!quiet(mute)) {
			stop("TON PRUEFEN");
			return;
		}
		report_end(mute);
		record_end(s.current_sq, s.current_noise);
		uint16_t bits = (gain < 3u ? gain : 3u) << 10;
		/* Open writes REG_48 again on a volume change. Check sustained
		 * attenuation as well as transitions. Keep the new volume bits. */
		bool refresh = (bits != (s.gain.start & GAIN)) && gAppsUptimeMs - s.gain_check >= 250u;
		if (refresh || (s.gain.value & GAIN) != bits) {
			s.gain_check = gAppsUptimeMs;
			if (!change(&s.gain, GAIN, bits))
				stop("PEGEL PRUEFEN");
		}
	}
}

/* Open stops the mode when leaving this VFO, changing modes or opening
 * another app. Hand back only the RX bits that we changed. SetVolume
 * restores the gain on leaving transmit, so don't touch TX monitoring. */
static void background(bool run)
{
	if (!run) {
		if (RADIO_State() == RADIO_TX)
			s.gain.dirty = 0;
		restore();
		s.ready = false;
		if (s.af.dirty || s.gain.dirty || s.saved)
			APP_ModeSay("GERAET NEU STARTEN", COLOR_WARN);
	} else {
		/* A suspended background tick can resume without a new enter().
		 * Reapply its verified profile, never access a foreground app's data. */
		if (!s.ready && !s.error && RADIO_State() != RADIO_TX && s.freq == gVfo.freq)
			begin_filter(true);
		if (s.ready && !s.error) {
			receive();
			if (s.error)
				s.announced = false;
		}
		if (!s.announced && (s.error || (!s.reported && s.ready && gAppsUptimeMs - s.started >= 600u))) {
			const char *msg = s.error ? s.error : !(s.options & END_BIT) ? "ENDE STUMM AUS" :
			                  !gVfo.squelch ? "ENDE STUMM SQL 0" : "ENDE STUMM AKTIV";
			APP_ModeSay(msg, s.error ? COLOR_WARN : COLOR_INFO);
			s.announced = true;
		}
	}
}

static void leave(void)
{
	if (s.mode && APP_Background(background))
		return;
	restore();
}

static AppsResult_t tick(bool full)
{
	receive();
	if (s.hint && gAppsUptimeMs - s.hint_at >= 1800u) {
		s.hint = false;
		s.redraw = true;
	}
	if (full || s.redraw) {
		s.redraw = false;
		draw();
	}
	return APPS_STAY;
}

USER_APP_RX("FILTERTEST+", enter, key, tick, leave,
            "FM  LEISE STARTEN\nUP/DN  AUSWAHL\nMENU   EIN/AUS\n5  SPEICHERN\n0  STARTWERTE\n9  RX ENDE\nMODULATION FM+FILTER");
