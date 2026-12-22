// MEMORY 999: saves, reads and removes the last memory channel, through the memory feature.
//
// MENU saves 145.500 MHz as TEST in channel 999, or removes it if the slot is taken. A slot with another name is
// left alone. EXIT leaves.
#include <stddef.h>
#include "app/userapp.h"

#define APP_VERSION "1.0"   // raise it when you change the app
#define SLOT        998     // channel 999: slots count from 0

static const MemoryFeature_t *s_mem;   // 0 on a system without it
static const char *s_said;

static void enter(void)
{
	const MemoryFeature_t *f = (const MemoryFeature_t *)SYS_Feature(SYS_FEATURE_MEMORY, MEMORY_FEATURE_REV);

	s_mem = f && f->size >= offsetof(MemoryFeature_t, remove) + sizeof(f->remove) ? f : 0;
	s_said = "";
}

static AppsResult_t key(KEY_Code_t k)
{
	Channel_t c;

	if (k == KEY_ACT_EXIT)
		return APPS_EXIT;
	if (k == KEY_MENU && s_mem) {
		if (!CHANNEL_Load(SLOT, &c)) {
			memset(&c, 0, sizeof c);
			c.rx = c.tx = 14550000u;       // 10 Hz units
			c.low_power = true;
			Put(c.name, "TEST");
			s_said = s_mem->save(SLOT, &c) ? "SAVED" : "REFUSED";
		} else if (c.name[0] == 'T' && c.name[1] == 'E' && c.name[2] == 'S' && c.name[3] == 'T' && !c.name[4]) {
			s_said = s_mem->remove(SLOT) ? "REMOVED" : "REFUSED";
		} else {
			s_said = "SLOT IN USE";
		}
	}
	return APPS_STAY;
}

static AppsResult_t tick(bool full)
{
	Channel_t c;
	char b[22];

	if (full)
		Clear("MEMORY 999", s_mem ? "" : "NO FEATURE");
	if (CHANNEL_Load(SLOT, &c))
		PutInt(Put(Put(b, c.name), " "), (int)(c.rx / 100u));   // kHz
	else
		Put(b, "EMPTY");
	Print(4, b, COLOR_TEXT);
	Print(5, s_said, COLOR_ACCENT);
	Print(7, "MENU   SAVE/REMOVE", COLOR_DIM);
	return APPS_STAY;
}

USER_APP("MEMORY 999", enter, key, tick, 0, "SAVES CHANNEL 999\nMENU   SAVE/REMOVE\nEXIT   LEAVE");
