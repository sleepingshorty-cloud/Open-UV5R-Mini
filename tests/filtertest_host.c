/* PC tests with simulated registers. No serial or radio access. */
#include <assert.h>
#include <stdio.h>
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include "driver/keyboard.h"
#include "app/keys.h"
#include "radio/radio.h"
#define FILTERTEST_HOST
#define USER_APP_RX(...)
enum { COLOR_TEXT, COLOR_INFO, COLOR_DIM, COLOR_RX, COLOR_WARN };
#include "app/appdata.h"
#include "module/shelf.h"
#include "module/loader.h"
#include "driver/extflash.h"
#include "patch/patch.h"
#include "driver/flash.h"

/* This test may only access the simulated external shelf. */
uint32_t FLASH_Unprotect(void) { assert(0); return 1; }
uint32_t FLASH_Read(uint32_t addr, uint8_t *buf, uint32_t len) { assert(0); return 1; }
uint32_t FLASH_Erase4K(uint32_t addr) { assert(0); return 1; }
uint32_t FLASH_Program(uint32_t addr, const uint8_t *buf, uint32_t len) { assert(0); return 1; }
void FLASH_DropCache(uint32_t xip, uint32_t len) { assert(0); }

uint32_t gAppMode;
bool gAppsFlashOk = true;
static bool have_storage, allow_bg=true, installing;
static uint8_t flash[EXTFLASH_APPS_HI - EXTFLASH_APPS_LO];
static unsigned erased, wrote;
static uint32_t first_data, second_data;
static void (*bg)(bool);
static char last_msg[22];
const AppDef_t APP_USER = {.name="FILTERTEST+"};
const void *SYS_Feature(uint16_t id, uint16_t rev) {
	static const StorageFeature_t storage={sizeof(StorageFeature_t),APPDATA_FEATURE_REV,APP_Load,APP_Save};
	assert(id==SYS_FEATURE_STORE && rev==APPDATA_FEATURE_REV);
	return have_storage ? &storage : NULL;
}
bool APP_Background(void (*f)(bool)) {
	assert(gAppMode && !bg);
	if (!allow_bg) return false;
	bg=f;
	return true;
}
void APP_ModeSay(const char *msg,uint16_t color) {
	assert(strlen(msg)<=21 && (color==COLOR_WARN || color==COLOR_INFO));
	strcpy(last_msg,msg);
}
void SYSTEM_WatchdogClear(void) {}
void MODULES_Evict(void) {}
void MODULES_Reshelve(void) { SHELF_Init(); }
uint32_t EXTFLASH_ReadId(void) { return EXTFLASH_ID; }
static __attribute__((noinline)) uint8_t *sector_buf(uint32_t addr,uint32_t len) {
	assert(addr>=EXTFLASH_APPS_LO && addr<EXTFLASH_APPS_HI && len<=EXTFLASH_APPS_HI-addr);
	return &flash[addr-EXTFLASH_APPS_LO];
}
void EXTFLASH_Read(uint32_t addr,uint8_t *buf,uint32_t len) {
	memcpy(buf,sector_buf(addr,len),len);
}
static void check_write(uint32_t addr) {
	assert(installing || (!gAppMode && !bg && ((addr&~4095u)==first_data || (addr&~4095u)==second_data)));
}
int EXTFLASH_Erase4K(uint32_t addr) {
	check_write(addr); assert(!(addr%4096)); erased++;
	memset(sector_buf(addr,4096),0xff,4096);
	return 0;
}
int EXTFLASH_Program(uint32_t addr,const uint8_t *buf,uint32_t len) {
	check_write(addr); wrote++;
	memcpy(sector_buf(addr,len),buf,len);
	return 0;
}
bool MODULES_Row(int k,ModRow_t *r) {
	const ShelfApp_t *a=SHELF_App(k);
	if(!a) return false;
	*r=(ModRow_t){!strcmp(a->name,APP_USER.name)?&APP_USER:NULL,a->name,a->ver,a->size,a->id,a->flags,true};
	return true;
}
bool MODULES_RowOf(const AppDef_t *def,ModRow_t *r) {
	for(int k=0;MODULES_Row(k,r);k++) if(r->def==def) return true;
	return false;
}


Vfo_t gVfo;
uint32_t gAppsUptimeMs;
static RadioState_t mode;
static uint16_t hw[128];
static bool reject;
static uint16_t rssi;
uint16_t RADIO_Rssi(void) { return rssi; }
static int writes;
static char rows[10][22];
void APP_OwnSide(void) {}
RadioState_t RADIO_State(void) { return mode; }
static uint16_t BK4819_ReadRegister(uint8_t r) {
	assert(r == 0 || r == 0x2b || r == 0x48 || r == 0x64 || r == 0x65 || r == 0x4f || r == 0xc);
	return hw[r];
}
static void BK4819_WriteRegister(uint8_t r, uint16_t v) {
	assert(r == 0x2b || (r == 0x48 && mode != RADIO_TX));
	assert(((hw[r] ^ v) & ~(r == 0x2b ? 0x700 : 0xff0)) == 0);
	if (!reject) hw[r] = v;
	writes++;
}
static void Clear(const char *title, const char *right) {
	assert(strlen(title) + strlen(right) <= (99u - 12u - 3u) / 6u);
	memset(rows, 0, sizeof rows);
}
static void Print(int row, const char *t, uint16_t c) {
	assert(row >= 0 && row < 10 && strlen(t) <= 21 && c <= COLOR_WARN);
	for (const char *p=t; *p; p++) assert(*p>=32 && *p<=95);
	strcpy(rows[row],t);
}
static char *Put(char *dst, const char *src) {
	strcpy(dst,src);
	return dst+strlen(src);
}
#include "filtertest.c"

static void run(int n) {
	while (n--) {
		gAppsUptimeMs+=10;
		assert(tick(false)==APPS_STAY);
	}
}
static void press(KEY_Code_t k) {
	assert(key(k)==APPS_STAY);
	run(1);
}
static void select_row(unsigned i) {
	for (unsigned j=0; j<COUNT && s.item!=i; j++) press(KEY_ACT_DOWN);
	assert(s.item==i);
}
static void toggle_row(unsigned i) {
	select_row(i);
	press(KEY_ACT_MENU);
}
static void start(uint16_t base) {
	gVfo.freq=14550000;
	gVfo.mod=MOD_AUTO;
	gVfo.wfm=false;
	gVfo.squelch=3; gVfo.volume=14; rssi=145;
	mode=RADIO_RX_OPEN;
	hw[0x2b]=base;
	hw[0x48]=0xb3bf;
	hw[0x4f]=0x2928;
	hw[0xc]=2;
	hw[0x64]=5;
	hw[0x65]=1;
	writes=0; reject=false;
	enter(); tick(true);
	assert(!s.error && writes==0);
}
static unsigned encode(void) {
	uint16_t on=~hw[0x2b];
	return ((on & LP) != 0) | (!!(on & HP)<<1) | (!!(on & DE)<<2) | ((s.options&0xf0)>>1) | ((s.options&8)<<4);
}
static unsigned decode(unsigned set) {
	return 0x8055 | ((set&1)?0:LP) | ((set&2)?0:HP) | ((set&4)?0:DE);
}
static void check_display(unsigned set) {
	for (unsigned i=0;i<COUNT;i++) {
		const char *v=i ? (set & (1u<<(i-1)) ? "EIN":"AUS") :
			(set & 3)==3 ? "EIN" : (set & 3)==0 ? "AUS" : "1/2";
		assert(strlen(rows[i])==21);
		assert(!strcmp(rows[i]+18,v));
		assert(rows[i][0]==(i==s.item?'>':' '));
	}
	assert(!strcmp(rows[9],s.hint?menu[s.item].hint:"5 SPEICHERN   0 RESET"));
}
static void configure(unsigned set) {
	for (unsigned i=1;i<COUNT;i++)
		if ((set ^ encode()) & (1u<<(i-1))) toggle_row(i);
	assert(encode()==set);
	check_display(set);
}
static void verify_states(bool export) {
	if (export) {
		for (unsigned i=0;i<COUNT;i++) printf("%s|%s\n",menu[i].label,menu[i].hint);
		printf("%s\n",rows[9]);
	}
	for (unsigned set=0;set<256;set++) {
		for (unsigned i=0;i<COUNT;i++) {
			unsigned base=decode((set+3)%8);
			start(base);
			configure(set);
			select_row(i);
			assert(encode()==set && !s.error);
			check_display(set);
			press(KEY_ACT_MENU);
			unsigned expected=i ? (set^(1u<<(i-1))) :
				((set&3)==3 ? set&~3u : set|3u);
			assert(encode()==expected && !s.error);
			check_display(expected);
			if (export) printf("%u%c",encode(),i==COUNT-1?'\n':' ');
			press(KEY_1); press(KEY_2); press(KEY_3);
			assert(encode()==expected);
			press(KEY_0);
			assert(!s.options && hw[0x2b]==base && hw[0x48]==0xb3bf);
			configure(set);
			hw[0x2b]^=0x21;
			assert(key(KEY_ACT_EXIT)==APPS_EXIT);
			leave();
			assert(hw[0x2b]==(base^0x21) && hw[0x48]==0xb3bf);
		}
	}
}
static void levels(void) {
	start(0x55);
	press(KEY_ACT_UP); assert(s.item==HARD);
	press(KEY_ACT_DOWN); assert(s.item==SPEECH);
	for (int i=SOFT;i<=TAIL;i++) toggle_row(i);
	run(50); assert(!writes); /* no amplitude variation */
	hw[0x64]=1200; run(2);
	hw[0x64]=180; run(7); assert(hw[0x48]==0xb3bf);
	run(1); assert(hw[0x48]==0xb7bf);
	hw[0x64]=50; run(20); assert(hw[0x48]==0xbbbf);
	hw[0x64]=1100; run(1); assert(hw[0x48]==0xb3bf);
	hw[0x65]=48; run(6); assert(hw[0x48]==0xb7bf);
	hw[0x0c]=0; run(1); assert(hw[0x48]==0xbfbf);
	hw[0x0c]=2; run(1); assert(hw[0x48]==0xb7bf);
	mode=RADIO_RX; run(1); assert(hw[0x48]==0xb3bf);
	mode=RADIO_RX_OPEN; run(6); assert(hw[0x48]==0xb7bf);
	toggle_row(HUM);
	hw[0x48]^=0x20;
	press(KEY_0); assert(hw[0x48]==0xb39f && hw[0x2b]==0x55 && !s.options);
	start(0); hw[0x48]|=0x400;
	toggle_row(TAIL); hw[0x0c]=0; run(1); assert(hw[0x48]==0xbfbf);
	toggle_row(TAIL); assert(hw[0x48]==0xb7bf);
	start(0); toggle_row(PAUSE); hw[0x64]=500; run(2); hw[0x64]=0; run(23);
	assert(hw[0x48]==0xbbbf);
	leave(); assert(hw[0x48]==0xb3bf);
}
static void faults(void) {
	start(0); reject=true; press(KEY_ACT_MENU); assert(s.error && !s.af.dirty && !hw[0x2b]);
	start(0); press(KEY_ACT_MENU); reject=true; press(KEY_0); assert(s.error && s.af.dirty);
	reject=false; leave(); assert(!hw[0x2b]);
	start(0); toggle_row(TAIL); toggle_row(SPEECH); hw[0x0c]=0;
	reject=true; run(1); assert(s.error);
	reject=false; leave(); assert(!hw[0x2b] && hw[0x48]==0xb3bf);
	start(0); configure(120); hw[0x0c]=0; run(1);
	gVfo.freq++; run(1); assert(s.error && !hw[0x2b] && hw[0x48]==0xb3bf);
	start(0); hw[0]=0; press(KEY_ACT_MENU); assert(!writes && s.error);
	enter(); tick(true); assert(s.error && !writes);
	hw[0]=0x4819; hw[0x2b]=0xffff; enter(); tick(true); assert(s.error && !writes);
	hw[0x2b]=0; mode=RADIO_TX; enter(); tick(true); assert(s.error && !writes);
	mode=RADIO_RX; gVfo.mod=MOD_USB; enter(); tick(true); assert(s.error && !writes);
	gVfo.mod=MOD_AM; enter(); tick(true); assert(s.error && !writes);
	gVfo.mod=MOD_AUTO; gVfo.freq=12500000; enter(); tick(true); assert(s.error && !writes);
	gVfo.mod=MOD_FM; gVfo.wfm=true; enter(); tick(true); assert(s.error && !writes);
}
static void hard_start(unsigned sql) {
	start(0x55);
	gVfo.squelch=sql;
	toggle_row(HARD);
	run(10);
	assert(!writes && !s.error && hw[0x48]==0xb3bf);
}
static void endings(void) {
	for(unsigned sql=1;sql<=9;sql++) {
		hard_start(sql);
		hw[0xc]=0; run(1); assert(hw[0x48]==0xb00f);
		run(13); assert(hw[0x48]==0xb00f);
		mode=RADIO_RX; run(1); assert(hw[0x48]==0xb3bf && !s.saved);
		mode=RADIO_RX_OPEN; hw[0xc]=2; run(8); assert(hw[0x48]==0xb3bf);
		rssi=90; hw[0x65]=61; run(1); assert(hw[0x48]==0xbfbf);
		run(1); assert(hw[0x48]==0xb00f);
		hw[0xc]=0; run(10); assert(hw[0x48]==0xb00f);
		rssi=145; hw[0xc]=2; hw[0x65]=1; run(1);
		assert(hw[0x48]==0xb3bf && !s.error);
		leave();
	}
	hard_start(0);
	rssi=50; hw[0x65]=80; hw[0xc]=0; run(30); assert(!writes);
	hard_start(3);
	rssi=90; run(20); assert(!writes); /* fading without noise */
	rssi=145; run(50); hw[0x65]=65; run(20); assert(!writes); /* noise alone */
	hw[0x65]=1; run(50); hw[0x65]=60; rssi=70; run(1);
	rssi=145; hw[0x65]=1; run(1); assert(!s.saved && hw[0x48]==0xb3bf && writes==2); writes=0; /* brief attenuation, never full mute */
	hw[0x65]=0xffff; rssi=50; run(10); assert(!writes);
	hw[0xc]=0xffff; run(5); assert(!writes);
	hard_start(3); rssi=90; hw[0x65]=56; run(2); assert(s.saved);
	run(29); assert(s.saved && hw[0x48]==0xb00f); run(18); assert(!s.saved && hw[0x48]==0xb3bf);
	int done=writes; run(120); assert(writes==done);
	hard_start(2); hw[0xc]=0; run(1); assert(s.saved);
	gVfo.volume=8; hw[0x48]=0xb23f;
	run(1); assert(hw[0x48]==0xb00f); hw[0xc]=2; run(1);
	assert(hw[0x48]==0xb23f && !s.saved);
	hw[0xc]=0; run(1); gVfo.volume=0;
	run(1); hw[0xc]=2; run(1); assert(hw[0x48]==0xb00f && !s.saved);
	hard_start(1); hw[0xc]=0; run(1); hw[0x48]=0xb24f; leave();
	assert(hw[0x48]==0xb24f);
	hard_start(2); hw[0xc]=0; run(1); press(KEY_0); assert(hw[0x48]==0xb3bf);
	hard_start(2); hw[0xc]=0; run(1); gVfo.squelch=0; run(1); assert(hw[0x48]==0xb3bf);
	hard_start(2); hw[0xc]=0; run(1); mode=RADIO_TX; hw[0x48]=0xb8a2;
	leave(); assert(hw[0x48]==0xb8a2);
	hard_start(2); hw[0xc]=0; run(1); toggle_row(HARD); assert(hw[0x48]==0xb3bf);
	hard_start(3); hw[0xc]=0; run(1); reject=true; hw[0xc]=2; run(1);
	assert(s.error && s.saved); reject=false; leave(); assert(hw[0x48]==0xb3bf);
	hard_start(2); hw[0xc]=0; reject=true; run(1); assert(s.error && !s.saved && hw[0x48]==0xb3bf);
	hard_start(3); hw[0xc]=0; run(16); assert(!s.saved && hw[0x48]==0xb3bf);
	hard_start(2); toggle_row(TAIL); hw[0xc]=0; run(1); assert(hw[0x48]==0xbc0f);
	toggle_row(HARD); assert(hw[0x48]==0xbfbf);
	leave(); assert(hw[0x48]==0xb3bf);
	hard_start(2); run(180); assert(!strcmp(rows[9],"5 SPEICHERN   0 RESET"));
	hard_start(2); run(51); hw[0x65]=58; rssi=105; run(30);
	assert(s.saved); hw[0xc]=0; run(1); assert(!s.tracking && s.count==8);
	mode=RADIO_RX; run(1); assert(!s.saved);
	press(KEY_9); assert(s.review && !strcmp(rows[9],"9 ZURUECK"));
	assert(!strcmp(rows[8]+18,"  0") && !strncmp(rows[8],"   0",4));
	for(unsigned i=0;i<10;i++) printf("%s\n",rows[i]);
	press(KEY_9); assert(!s.review); leave();
	puts("OK: hard mute SQL 1..9, SQL0 bypass, volume and gain ownership, TX handoff, isolated fades/noise, recovery, timeout and readback.");
}
static void install_model(void) {
	uint8_t image[16384];
	FILE *f=fopen("build/filtertest.bin","rb");
	assert(f);
	unsigned n=(unsigned)fread(image,1,sizeof image,f);
	assert(feof(f)); fclose(f);
	const ModHead_t *m=(const ModHead_t *)(const void *)image;
	assert(n==m->size && m->layout==4 && m->ver==0x104 && m->api_major==1 && m->api_count>=212);
	assert(!strcmp(m->modes,"FM+FILTER") && (m->flags & MOD_F_MODE));
	memset(flash,0xff,sizeof flash);
	SHELF_Init(); installing=true;
	assert(!SHELF_Put(image,n,PATCH_Crc32(0,image,n)));
	installing=false; SHELF_Init();
	const ShelfApp_t *a=SHELF_App(0);
	assert(a && a->id==m->id && !strcmp(a->name,APP_USER.name));
	uint8_t id;
	assert(SHELF_DataOf(&APP_USER,&first_data,&second_data,&id) && id==a->id);
	assert(first_data+4096==second_data);
	erased=wrote=0;
	have_storage=true;
}
static void open_editor(void) {
	assert(!gAppMode && !bg);
	APPDATA_Open(&APP_USER);
	enter();
	tick(true);
	assert(!s.error);
}
static void close_editor(void) {
	assert(key(KEY_ACT_EXIT)==APPS_EXIT);
	leave();
	APPDATA_Reset(&APP_USER);
	assert(!bg);
}
static void start_mode(void) {
	/* 1.0.25 mode_tick: no APPDATA_Open, all previous RAM lost. */
	memset(&s,0,sizeof s);
	gAppMode=gVfo.freq;
	enter(); leave();
	APPDATA_Reset(&APP_USER);
	gAppMode=0;
}
static void run_mode(bool yes) {
	assert(bg);
	APPDATA_Foreground(false);
	bg(yes);
	APPDATA_Foreground(true);
	if (!yes) bg=NULL;
	gAppsUptimeMs+=10;
}
static void profiles(void) {
	install_model();
	APPDATA_Init();
	start(0x8055); press(KEY_5);
	assert(!erased && !wrote && s.notice);
	leave();
	start_mode();
	assert(bg && s.error && !s.ready && !writes);
	run_mode(false);
	for(unsigned set=0;set<256;set++) {
		uint16_t orig=decode((set+5)%8);
		hw[0x2b]=orig; hw[0x48]=0xb3bf;
		APPDATA_Init(); SHELF_Init();
		open_editor();
		if (set) assert(encode()==set-1);
		configure(set);
		press(KEY_5); assert(!strcmp(rows[9],"GESPEICHERT"));
		press(KEY_5); assert(!strcmp(rows[9],"BEREITS GESPEICHERT"));
		toggle_row(HISS);
		press(KEY_5); assert(!strcmp(rows[9],"NICHT GESP. 6S WARTEN"));
		close_editor();
		assert(hw[0x2b]==orig && hw[0x48]==0xb3bf);
		APPDATA_Init(); SHELF_Init();
		start_mode(); assert(bg && !s.error && s.ready && encode()==set);
		for(int j=0;j<65;j++) run_mode(true);
		assert(!s.error && encode()==set);
		assert(!strcmp(last_msg,(set&128)?"ENDE STUMM AKTIV":"ENDE STUMM AUS"));
		hw[0x2b]^=0x21;
		run_mode(false);
		assert(hw[0x2b]==(orig^0x21) && hw[0x48]==0xb3bf);
		assert(erased==set+1 && wrote==2*(set+1));
	}
	open_editor(); assert(encode()==255);
	press(KEY_0); assert(s.options==0); close_editor();
	start_mode(); assert(encode()==255 && s.ready);
	for(int t=0;t<65;t++) run_mode(true);
	assert(!strcmp(last_msg,"ENDE STUMM AKTIV"));
	bg(false); assert(!s.ready && !s.saved);
	run_mode(true); assert(s.ready && encode()==255);
	for(int t=0;t<8;t++) run_mode(true);
	hw[0x65]=65; rssi=109; for(int t=0;t<30;t++) run_mode(true);
	hw[0xc]=0; run_mode(true); assert(s.saved && (hw[0x48]&VOLUME)==0);
	assert(!strcmp(last_msg,"STUMM 290 MS VOR SQL"));
	printf("Mode resumed and reports: %s\n",last_msg);
	rssi=145; hw[0x65]=1;
	run_mode(false); assert(!s.saved && hw[0x48]==0xb3bf);
	hw[0xc]=2; start_mode(); assert(encode()==255 && s.ready);
	hw[0x65]=50;
	for(int j=0;j<7;j++) run_mode(true);
	assert(hw[0x48]==0xb7bf);
	hw[0x48]=0xb19f; /* Open adjusted the volume, overwriting attenuation */
	for(int j=0;j<26;j++) run_mode(true);
	assert(hw[0x48]==0xb59f);
	hw[0x65]=1; run_mode(false); assert(hw[0x48]==0xb19f);
	gVfo.squelch=0; hw[0xc]=0;
	start_mode(); assert(s.ready);
	for(int j=0;j<2000;j++) run_mode(true);
	assert(hw[0x48]==0xb19f && !s.error && !s.tail);
	run_mode(false);
	hw[0xc]=2; gVfo.squelch=3;
	hw[0x4f]=0;
	open_editor(); assert(!s.ready && s.notice && !s.options);
	close_editor();
	hw[0x4f]=0x2928;
	allow_bg=false;
	uint16_t before=hw[0x2b];
	start_mode(); assert(!bg && hw[0x2b]==before);
	allow_bg=true;
	/* Damage the newer byte, then both. Only a CRC-checked profile may run. */
	uint32_t n1=0,n2=0;
	EXTFLASH_Read(first_data+4,(uint8_t*)&n1,4);
	EXTFLASH_Read(second_data+4,(uint8_t*)&n2,4);
	assert(n1 && n2 && n1!=n2);
	*sector_buf((n1>n2?first_data:second_data)+20,1)^=1;
	start_mode(); assert(s.ready && encode()==254);
	run_mode(false);
	open_editor(); assert(encode()==254); close_editor();
	*sector_buf((n1>n2?second_data:first_data)+20,1)^=1;
	start_mode(); assert(!s.ready && s.error && hw[0x2b]==before);
	run_mode(false);
	open_editor(); press(KEY_0); press(KEY_5);
	assert(!strcmp(rows[9],"GESPEICHERT"));
	close_editor();
	start_mode(); assert(s.ready && hw[0x2b]==before && !s.options);
	run_mode(false);
	gAppsFlashOk=false;
	open_editor(); press(KEY_5); assert(!strcmp(rows[9],"MODUS LESEFEHLER")); close_editor();
	start_mode(); assert(!s.ready && s.error && hw[0x2b]==before);
	run_mode(true); assert(!strcmp(last_msg,"5 IN FILTERTEST+"));
	run_mode(false); gAppsFlashOk=true;
	*sector_buf(EXTFLASH_APPS_LO+4096u*SHELF_App(0)->sector+40,1)^=1;
	start_mode(); assert(!s.ready && s.error && hw[0x2b]==before);
	run_mode(false);
	puts("OK: actual 1.4 image + shelf.c + appdata.c + patch.c in RAM. 256 profiles, relaunch, simulated reboot, mode stop, CRC fallback, rate limit, missing storage, reset.");
}
#include "radio/dualwatch.h"
static void watch_test(void) {
	for(int k=0;k<3;k++) {
		unsigned starts=0,stops=0;
		DW_Reset();
		for(unsigned i=1;i<=1000;i++) {
			DwAction_t what=DW_Tick(k!=1,k==2,false,10);
			if(what==DW_BEGIN){ starts++; assert(i%50==30); }
			if(what==DW_END){ stops++; assert(i%50==0); }
		}
		assert(starts==(k?0:20) && stops==starts);
	}
	puts("OK: dualwatch.c (10 s, no carrier) 20 peeks with dual watch, zero in single VFO or when paused.");
}
int main(int argc, char **argv) {
	(void)argv;
	hw[0]=0x4819;
	start(0);
	if(argc>1) { verify_states(true); return 0; }
	for(int id=0;id<2;id++) {
		hw[0]=id?0x4829:0x4819;
		verify_states(false);
		levels();
		endings();
		faults();
	}
	profiles(); watch_test();
	puts("OK: 2 chip IDs x 256 states x 9 switches. Navigation, display, reset, exit, gain, timing, preserved bits and errors.");
	return 0;
}
