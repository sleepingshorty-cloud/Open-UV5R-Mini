/* gcc -std=c11 -Isrc tests/txplus_host.c -o build/txplus_host */
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "../tools/txplus.c"

Vfo_t gVfo;
uint16_t gTheme[THEME_COUNT];
static bool patched, writable;
static unsigned bias;
static TxProfiles_t data;
static uint32_t read_data(uint32_t tag, void *b, uint32_t n)
{
	assert(tag == TXPROFILES_V1_TAG && n == sizeof data);
	memcpy(b,data,n);
	return n;
}
static uint32_t write_data(uint32_t tag, const void *b, uint32_t n)
{
	assert(tag == TXPROFILES_V1_TAG && n == sizeof data);
	if (!writable)
		return 0;
	memcpy(data,b,n);
	return n;
}
static uint32_t info(uint32_t *a) { *a = bias; return gVfo.power ? 0x17B4 : 0x3FFA; }
static bool mock_apply(uint32_t f, unsigned v)
{
	assert((!v && !f) || (v && valid(v) && f == current()));
	bias = v;
	return true;
}
const void *SYS_Feature(uint16_t id, uint16_t rev)
{
	static const TxPowerFeature_t power = { sizeof power,1,info,mock_apply };
	static const StorageFeature_t storage = { sizeof storage,APPDATA_FEATURE_REV,read_data,write_data,NULL };
	assert(rev == 1);
	if (id == SYS_FEATURE_TXPOWER)
		return patched ? &power : NULL;
	assert(id == SYS_FEATURE_STORE);
	return &storage;
}
void ST7735S_FillRect(uint8_t x,uint8_t y,uint8_t w,uint8_t h,uint16_t c) {}
void UI_TitleBar(const char *a,const char *b) {}
char *APPS_PutInt(char *b,int v) { return b + sprintf(b,"%d",v); }
uint8_t UI_PrintPadded(const char *t,uint8_t x,uint8_t y,uint16_t a,uint16_t b,uint8_t w)
{
	assert(strlen(t) <= w && y <= 115);
	puts(t);
	return 0;
}
int main(void)
{
	gVfo.freq = 14500000;
	gVfo.power = 1;
	enter(); tick(true); key(KEY_MENU); assert(!api && !bias);
	patched = true;
	enter(); tick(true); key(KEY_1); assert(!bias && !edit);
	key(KEY_5); assert(edit && value == 0x1701);
	key(KEY_2); key(KEY_UP); assert(value == 0x1701);
	key(KEY_DOWN); assert(value == 0x0F01);
	key(KEY_3); key(KEY_DOWN); key(KEY_1); key(KEY_9);
	assert(value == 0x0E0B && !bias);
	key(KEY_0); assert(!saved(0)); tick(true);
	key(KEY_MENU); assert(bias == 0x0E0B);
	key(KEY_0); assert(!saved(0) && edit);
	writable = true;
	key(KEY_0); assert(saved(0) == bias && !edit);
	key(KEY_4); assert(!bias);
	key(KEY_2); key(KEY_5); key(KEY_3);
	for (int i=0;i<10;i++) key(KEY_DOWN);
	assert(value == 0x1001);
	key(KEY_MENU); key(KEY_0); assert(saved(1) == 0x1001);
	key(KEY_3); key(KEY_5); key(KEY_1);
	for (int i=0;i<30;i++) key(KEY_9);
	assert(value == 0x10B4);
	key(KEY_MENU); key(KEY_0); assert(saved(2) == 0x10B4);
	key(KEY_1); assert(bias == 0x0E0B);
	key(KEY_5); key(KEY_UP); key(KEY_EXIT);
	assert(!edit && bias == 0x0E0B);
	assert(key(KEY_EXIT) == APPS_EXIT); leave();
	bias = 0;
	enter(); assert(!active); key(KEY_2); assert(bias == 0x1001);
	key(KEY_4); gVfo.tx_freq = 14550000;
	key(KEY_1); assert(!bias); enter(); assert(!saved(0));
	gVfo.tx_freq = 0; gVfo.power = 0;
	enter(); assert(!saved(0)); key(KEY_1); key(KEY_5);
	assert(value == 0x3F01); key(KEY_2);
	for (int i=0;i<8;i++) key(KEY_DOWN);
	assert(value == 0x0701);
	key(KEY_MENU); key(KEY_0); assert(saved(0) == 0x0701);
	key(KEY_4); gVfo.power = 1; enter(); key(KEY_1);
	assert(bias == 0x0E0B); tick(true);
	/* The original app used 25 ten-byte rows. An existing radio must not
	 * need a calibration or a storage migration after the refactor. */
	assert(sizeof data == 250 && TXPROFILES_V1_TAG == 0x47503131u);
	const uint8_t old_row[10] = {0xE0, 0xC1, 0x97, 0x02, 88, 120, 205, 1, 5, 63};
	memcpy(&data[24], old_row, sizeof old_row);
	gVfo.power = 0;
	gVfo.freq = 43902500;
	gVfo.tx_freq = 43142500;
	enter();
	assert(slot == 24 && point == 43142500u && storage_point() == 43500000u);
	key(KEY_1); assert(bias == 0x0158);
	key(KEY_2); assert(bias == 0x0578);
	key(KEY_3); assert(bias == 0x3FCD);
	key(KEY_4); assert(!bias);
	puts("PASS");
}
