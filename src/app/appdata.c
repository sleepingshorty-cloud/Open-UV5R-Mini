/* Open-UV5R-Mini: an app's own settings in the external flash. See app/appdata.h and docs/APP-API-DECISIONS.md
 * sections 1 and 10.
 *
 * What is there: two sectors after the app's image. Each holds a head (a magic, a sequence number, the app's key, a
 * CRC of the bytes and their length) and then the bytes. A save writes the sector that does not hold the newest
 * valid record, so a power cut in the middle leaves the other one as it was; the newest valid record is the one an
 * app gets. The sectors are erased with the app (module/shelf.c). Each app's 5 s is a place in .ram2 keyed by its id,
 * cleared when the power goes: one app's save cannot spend another's, and leaving and opening it again does not reset
 * its own. */
#include "app/appdata.h"
#include "app/txprofiles.h"
#include "app/apps.h"
#include "driver/extflash.h"
#include "module/shelf.h"
#include "patch/patch.h"

#define DATA_MAGIC 0x31414441u          /* "ADA1" */
#define DATA_HEAD  20u                  /* the head before the bytes: magic, seq, key, crc, len, spare */

typedef struct {
	uint32_t magic, seq, key, crc;      /* seq 0: never written; crc from 0 over len bytes */
	uint16_t len, spare;
} DataHead_t;

_Static_assert(sizeof(DataHead_t) == DATA_HEAD, "the record's head changed");
_Static_assert(APPDATA_CAPACITY + DATA_HEAD == 4096u, "app data must fit one sector");

enum { F_OPEN = 1u, F_FG = 2u, F_HAVE = 4u };

/* .ram2 is not cleared at power-on: APPDATA_Init puts this back. 276 bytes, beside the RF session's. The 5 s is a
 * table with a place for every app of the shelf (SHELF_MAX), keyed by its id: one app's save cannot spend another's,
 * leaving and opening it again reads the same place, and the power going clears them (the session's own rule). */
#define SAVE_SLOTS SHELF_MAX
static struct {
	const void *owner;
	uint32_t    lo, hi;                  /* the two sectors, while the app has them */
	uint32_t    seq;                     /* the newest sequence number seen */
	uint32_t    save_at[SAVE_SLOTS];     /* id in the top byte, its 5 s deadline in seconds in the low 24; 0: free */
	uint8_t     id;                      /* the open app's id, what save_at is keyed by */
	uint8_t     flags;
} s_data __attribute__((section(".ram2.appdata")));

/* whole seconds, so a 5 s deadline fits in 24 bits (194 days: longer than a session) */
static uint32_t sec24(uint32_t ms) { return (ms / 1000u) & 0xFFFFFFu; }
static uint32_t until24(uint32_t ms) { return ((ms + APPDATA_GAP_MS + 999u) / 1000u) & 0xFFFFFFu; }

static uint32_t at_of(unsigned i) { return i ? s_data.hi : s_data.lo; }

static uint32_t crc_of(uint32_t at, uint32_t len)
{
	uint8_t b[64];
	uint32_t crc = 0, o = 0;

	while (o < len) {
		uint32_t n = len - o < sizeof b ? len - o : sizeof b;
		EXTFLASH_Read(at + DATA_HEAD + o, b, n);
		crc = PATCH_Crc32(crc, b, n);
		o += n;
	}
	return crc;
}

/* a record as it is there: the magic, a length, and the CRC of its bytes */
static bool valid_at(uint32_t at, const DataHead_t *h)
{
	return h->magic == DATA_MAGIC && h->seq && h->len && h->len <= APPDATA_CAPACITY && h->crc == crc_of(at, h->len);
}

static bool valid(unsigned i, DataHead_t *h)
{
	if (!(s_data.flags & F_HAVE))
		return false;
	EXTFLASH_Read(at_of(i), (uint8_t *)h, sizeof *h);
	return valid_at(at_of(i), h);
}

/* 0 or 1: the newest valid record; -1: neither */
static int newest(const DataHead_t *a, bool va, const DataHead_t *b, bool vb)
{
	if (va && vb)                        /* the sequence's own order, wrap included */
		return (int32_t)(a->seq - b->seq) >= 0 ? 0 : 1;
	return va ? 0 : vb ? 1 : -1;
}

/* System only. The v1 tag identifies an editor regardless of its display
 * name. Skip unrelated payloads. If one header matches, validate both so
 * that a newer record under a different key supersedes the old one. */
int APPDATA_TxLevels(const void *owner, uint32_t point, uint16_t levels[3])
{
	uint32_t lo, hi;
	uint8_t id;
	DataHead_t a, b;
	TxProfileRow_t row;

	if (!point || !SHELF_DataOf(owner, &lo, &hi, &id))
		return 0;
	EXTFLASH_Read(lo, (uint8_t *)&a, sizeof a);
	EXTFLASH_Read(hi, (uint8_t *)&b, sizeof b);
	if (a.key != TXPROFILES_V1_TAG && b.key != TXPROFILES_V1_TAG)
		return 0;
	int n = newest(&a, valid_at(lo, &a), &b, valid_at(hi, &b));
	const DataHead_t *h = n ? &b : &a;
	if (n < 0)
		return -1;
	if (h->key != TXPROFILES_V1_TAG)
		return 0;
	if (h->len != sizeof(TxProfiles_t))
		return -1;
	for (unsigned i = 0; i < TXPROFILES_COUNT; i++) {
		EXTFLASH_Read((n ? hi : lo) + DATA_HEAD + i * sizeof row, (uint8_t *)&row, sizeof row);
		if (TXPROFILES_Point(&row) == point) {
			for (unsigned j = 0; j < 3; j++)
				levels[j] = TXPROFILES_Get(&row, j);
			return 1;
		}
	}
	return 0;
}

void APPDATA_Init(void)
{
	s_data.owner = 0;
	s_data.lo = s_data.hi = 0;
	s_data.seq = 0;
	s_data.id = 0;
	s_data.flags = 0;
	for (unsigned i = 0; i < SAVE_SLOTS; i++)
		s_data.save_at[i] = 0;      /* a save's 5 s does not cross the power going */
}

void APPDATA_Open(const void *owner)
{
	s_data.owner = owner;
	s_data.lo = s_data.hi = 0;
	s_data.seq = 0;
	s_data.id = 0;
	s_data.flags = owner ? (uint8_t)(F_OPEN | F_FG) : 0;
	/* save_at is not touched here: the 5 s belongs to each app and outlives a close */
	if (owner && SHELF_DataOf(owner, &s_data.lo, &s_data.hi, &s_data.id))
		s_data.flags |= F_HAVE;
}

void APPDATA_Reset(const void *owner)
{
	if (!(s_data.flags & F_OPEN) || owner != s_data.owner)
		return;                      /* not the app it is open for: another app's record stays its own */
	s_data.flags = 0;
	s_data.owner = 0;
}

void APPDATA_Foreground(bool fg)
{
	if (fg)
		s_data.flags |= F_FG;
	else
		s_data.flags &= (uint8_t)~F_FG;   /* whose tick it is: not the storage's (those are the owner's, APPDATA_Reset) */
}

uint32_t APP_Capacity(void)
{
	return (s_data.flags & (F_OPEN | F_FG | F_HAVE)) == (F_OPEN | F_FG | F_HAVE)
	       ? APPDATA_CAPACITY : 0;
}

uint32_t APP_Load(uint32_t key, void *buf, uint32_t len)
{
	DataHead_t a, b;
	bool va, vb;
	int n;
	uint32_t c;

	if ((s_data.flags & (F_OPEN | F_FG)) != (F_OPEN | F_FG) || !(s_data.flags & F_HAVE) || !buf || !len)
		return 0;
	va = valid(0, &a);
	vb = valid(1, &b);
	n = newest(&a, va, &b, vb);
	if (n < 0)
		return 0;
	const DataHead_t *h = n ? &b : &a;


	if ((int32_t)(h->seq - s_data.seq) > 0)
		s_data.seq = h->seq;         /* what a save follows, even if the key is not this app's */
	if (h->key != key)
		return 0;
	c = h->len < len ? h->len : len;
	EXTFLASH_Read(at_of((unsigned)n) + DATA_HEAD, (uint8_t *)buf, c);
	return c;
}

uint32_t APP_Save(uint32_t key, const void *buf, uint32_t len)
{
	DataHead_t a, b, h, back;
	bool va, vb;
	unsigned target;
	uint32_t at, seq, crc, now_s = sec24(gAppsUptimeMs);
	uint32_t *ent = 0, *spare = 0;

	if ((s_data.flags & (F_OPEN | F_FG)) != (F_OPEN | F_FG) || !(s_data.flags & F_HAVE) || !buf || !len
	    || len > APPDATA_CAPACITY)
		return 0;
	for (unsigned i = 0; i < SAVE_SLOTS; i++) {
		uint32_t v = s_data.save_at[i];

		if (!v) {
			if (!spare)
				spare = &s_data.save_at[i];
		} else if ((v >> 24) == s_data.id) {
			ent = &s_data.save_at[i];
			break;
		}
	}
	if (ent && now_s < (*ent & 0xFFFFFFu))
		return 0;                    /* this app's own 5 s: another app's place or a reopen does not spend it */
	va = valid(0, &a);
	vb = valid(1, &b);
	if (va && vb)                        /* the older of the two: the newest stays until this one is whole */
		target = (int32_t)(a.seq - b.seq) >= 0 ? 1u : 0u;
	else
		target = va ? 1u : 0u;
	if (va && (int32_t)(a.seq - s_data.seq) > 0)   /* newer than what is there, even without a load first */
		s_data.seq = a.seq;
	if (vb && (int32_t)(b.seq - s_data.seq) > 0)
		s_data.seq = b.seq;
	seq = s_data.seq + 1u;
	if (!seq)
		seq = 1u;
	crc = PATCH_Crc32(0, (const uint8_t *)buf, len);
	h = (DataHead_t){ DATA_MAGIC, seq, key, crc, (uint16_t)len, 0 };
	at = at_of(target);

	if (EXTFLASH_Erase4K(at))
		return 0;
	if (EXTFLASH_Program(at, (const uint8_t *)&h, sizeof h))
		return 0;
	if (EXTFLASH_Program(at + DATA_HEAD, (const uint8_t *)buf, len))
		return 0;
	if (!valid(target, &back) || back.seq != seq || back.key != key || back.len != (uint16_t)len)
		return 0;                    /* it did not read back: the other sector still has the last good one */
	if (!ent) {                           /* a place of its own, or one whose 5 s is over */
		for (unsigned i = 0; !spare && i < SAVE_SLOTS; i++)
			if (now_s >= (s_data.save_at[i] & 0xFFFFFFu))
				spare = &s_data.save_at[i];
		if (!spare)
			return 0;                /* every place busy: more apps than the shelf holds (never) */
		ent = spare;
	}
	*ent = ((uint32_t)s_data.id << 24) | until24(gAppsUptimeMs);
	s_data.seq = seq;
	return len;
}

bool APPDATA_Record(const void *owner, uint32_t key, void *out, uint32_t len)
{
	uint32_t lo, hi;
	uint8_t id;
	DataHead_t a, b;

	if (!out || !len || !SHELF_DataOf(owner, &lo, &hi, &id))
		return false;
	EXTFLASH_Read(lo, (uint8_t *)&a, sizeof a);
	EXTFLASH_Read(hi, (uint8_t *)&b, sizeof b);
	int n = newest(&a, valid_at(lo, &a), &b, valid_at(hi, &b));
	const DataHead_t *h = n ? &b : &a;
	if (n < 0 || h->key != key || h->len != len)
		return false;
	EXTFLASH_Read((n ? hi : lo) + DATA_HEAD, out, len);
	return true;
}
