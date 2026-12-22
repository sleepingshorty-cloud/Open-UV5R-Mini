/* Open-UV5R-Mini: an app's own settings, kept in the external flash (app/appdata.c).
 *
 * An app may keep settings or a compact dataset in its existing two 4 KB sectors after its image, a record in each with a
 * sequence number and a CRC, the newest valid one winning, at most one save every 5 s for each app, and no write from a
 * background tick. The sectors go when the app is taken off the shelf.
 *
 * It is a feature table behind SYS_Feature(SYS_FEATURE_STORE, APPDATA_FEATURE_REV), so an app reaches it without a
 * new entry in the 209-function table: an app that calls SYS_Feature is stamped 209 either way, and a system without
 * this feature answers NULL and the app runs with storage off. Only an app of the shelf has sectors to keep it in; one
 * built into the system gets 0 from both calls.
 *
 * APP_Load/APP_Save are per app: the core knows which app is open (APPDATA_Open from app.c), and a background app's
 * tick sees nothing. The key is the app's own tag for the bytes (a version, a magic); a record written under another
 * key is not returned, so an app that changes its layout can start again. */
#ifndef APP_APPDATA_H
#define APP_APPDATA_H

#include <stdbool.h>
#include <stdint.h>
#include "module/feature.h"

#define APPDATA_MAX        256u        /* revision 1 guarantee; kept for existing app sources */
#define APPDATA_CAPACITY   4076u       /* one 4 KB sector less its 20-byte record header */
#define APPDATA_GAP_MS     5000u       /* at most one save in this long */
#define APPDATA_FEATURE_REV 2u
#define APPDATA_FEATURE_MEMBERS 3u     /* load, save, capacity */

/* SYS_Feature(SYS_FEATURE_STORE, APPDATA_FEATURE_REV). Size first, then the revision; members are only added at the end.
 * Load and save return the number of bytes read or written; 0 is "nothing there" or a refusal, and saves no bytes. */
typedef struct {
	uint16_t size;
	uint16_t rev;
	uint32_t (*load)(uint32_t key, void *buf, uint32_t len);
	uint32_t (*save)(uint32_t key, const void *buf, uint32_t len);
	/* Revision 2: usable bytes for the open foreground app, or 0 without storage.
	 * Ask for revision 1 to support older firmware; check rev and size before
	 * calling this member, and use APPDATA_MAX on revision 1. Saves are synchronous. */
	uint32_t (*capacity)(void);
} StorageFeature_t;

#ifdef __cplusplus
static_assert(APPDATA_FEATURE_REV != 2u || APPDATA_FEATURE_MEMBERS == 3u,
              "a member added at the end: raise APPDATA_FEATURE_REV");
static_assert(sizeof(void *) != 4 || sizeof(StorageFeature_t) == 4 + 4 * APPDATA_FEATURE_MEMBERS,
              "StorageFeature_t: the table's size and its member count do not agree");
#else
_Static_assert(APPDATA_FEATURE_REV != 2u || APPDATA_FEATURE_MEMBERS == 3u,
               "a member added at the end: raise APPDATA_FEATURE_REV");
_Static_assert(sizeof(void *) != 4 || sizeof(StorageFeature_t) == 4 + 4 * APPDATA_FEATURE_MEMBERS,
               "StorageFeature_t: the table's size and its member count do not agree");
#endif

/* The core's side: app.c opens the feature with the app that opens, resets it where the input claim and the serial
 * session are reset (leave, eviction, sleep, a call, the power switch), and says when a background app's tick runs. */
/* 1 for a matching row, 0 for none, -1 for damaged TX POWER+ data. */
int      APPDATA_TxLevels(const void *owner, uint32_t point, uint16_t levels[3]);
void     APPDATA_Init(void);                  /* at power-on: .ram2 is not cleared */
void     APPDATA_Open(const void *owner);
void     APPDATA_Reset(const void *owner);
void     APPDATA_Foreground(bool fg);

/* System-only, read an exact record without opening the editor or changing its session. */
bool     APPDATA_Record(const void *owner, uint32_t key, void *out, uint32_t len);

/* The calls an app reaches through the table (appdata.c). */
uint32_t APP_Capacity(void);
uint32_t APP_Load(uint32_t key, void *buf, uint32_t len);
uint32_t APP_Save(uint32_t key, const void *buf, uint32_t len);

#endif
