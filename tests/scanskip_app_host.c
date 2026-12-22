#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "radio/scanskip.h"
#include "driver/backlight.h"
#include "radio/scan.h"
#include "radio/radio.h"
#include "store/settings.h"
#include "store/calib.h"
#include "app/keys.h"
#include "ui/theme.h"
#define APP_TICK_MS 10u
#define EQ_DOUBLE_MS 300u
#define EQ_HOLD_MS 500u
#define KA_APP_MAX 127u
#define MODE_REC 0u
#define SCREEN_MAIN 0
#define M_POWER 0
#define M_DW 1

Vfo_t gVfo;
StockSettings_t gStock;
static ScanSkip_t s_skip;
static uint16_t s_vfo_mode[2], s_mode[2];
static uint8_t s_display[2];
static bool store_fail;
static uint8_t s_zone[2], s_skip_time, s_active, s_entry_len, s_tx_light;
static bool s_one, s_mr, gAppsFlashOk = true, s_wait_release;
static int s_ch, s_screen;
static char s_ch_name[17], message[32];
static KEY_Code_t s_key_held = KEY_INVALID;
static uint32_t now;
static RadioState_t state = RADIO_RX;
static unsigned writes, hops;
static uint8_t record[32];
typedef struct { unsigned dummy; } AppDef_t;
static const AppDef_t *MODULES_Find(unsigned id) { (void)id; return 0; }
static bool MODULES_RfAllowed(const AppDef_t *app) { (void)app; return false; }
static void LAUNCH_Shortcut(uint8_t id, uint8_t shortcut) { (void)id; (void)shortcut; }
static void app_open(const AppDef_t *app) { (void)app; }
static unsigned key6(uint8_t a) { return a + 1u <= 63u ? a + 1u : 0u; }
static void key_codes(uint8_t *codes) { memcpy(codes, record + 6, 7); }
static void keys_load(const uint8_t *codes);
static void EXTFLASH_Read(uint32_t addr, void *out, unsigned len) {
    assert(addr + len <= sizeof record); memcpy(out, record + addr, len);
}
int STORE_Put(uint32_t addr, const uint8_t in[CHANNEL_SIZE]) {
    assert(addr == MODE_REC); if (store_fail) return -1; memcpy(record, in, 32); writes++; return 0;
}
uint32_t SYSTEM_Ms(void) { return now; }
RadioState_t RADIO_State(void) { return state; }
void RADIO_Monitor(bool on) { (void)on; }
bool RADIO_MonitorOn(void) { return false; }
void RADIO_Apply(void) { }
void RADIO_Beep(uint16_t hz, uint16_t ms) { (void)hz; (void)ms; }
static void scan_start(int dir) { SCAN_Start(dir, SCAN_RESUME_CARRIER, APP_TICK_MS); }
static void scan_hop(void) { hops++; }
static void key_main(KEY_Code_t k) { (void)k; }
static void lamp_step(void) { }
static const char *profile;
static const char *power_shortcut(void) { return profile; }
static void menu_change(int menu, int dir) { (void)menu; (void)dir; }
static void channel_keep(void) { }
static void light_wake(void) { }
static void changed(void) { }
static void note(const char *s, uint16_t color) { (void)color; snprintf(message, sizeof message, "%s", s); }
#include "app_scanskip.inc"

static bool has(unsigned ch) { return !!(s_skip.map[ch >> 3] & (1u << (ch & 7))); }
static void hold_on(unsigned ch) {
    s_mr = true; s_ch = (int)ch;
    SCAN_Start(1, SCAN_RESUME_CARRIER, APP_TICK_MS);
    SCAN_Tick(true);
    assert(SCAN_Holding());
}
static void keys(KEY_Code_t k, unsigned ms, bool ptt) {
    s_key_held = k;
    for (unsigned i = 0; i < ms; i += APP_TICK_MS) { now += APP_TICK_MS; eq_tick(ptt); }
}
int main(void) {
    /* Display persistence, migration, legacy edits, corrupt and absent records. */
    for (unsigned fill = 0; fill < 2; fill++) {
        memset(record, fill ? 0xff : 0, sizeof record);
        gStock.raw[SET_DISP_A] = 1; gStock.raw[SET_DISP_B] = 2;
        assert(!display_load() && s_display[0] == 1 && s_display[1] == 2);
    }
    gStock.raw[SET_DISP_A] = gStock.raw[SET_DISP_B] = 3;
    assert(display_load() && s_display[0] == 3 && s_display[1] == 3);
    assert(gStock.raw[SET_DISP_A] == 0 && gStock.raw[SET_DISP_B] == 0);
    store_fail = true; assert(!mode_save()); store_fail = false;
    assert(mode_save() && record[29] == 3 && record[30] == 252 && record[31] == 'D');
    s_display[0] = s_display[1] = 0;
    assert(!display_load() && s_display[0] == 3 && s_display[1] == 3);
    gStock.raw[SET_DISP_A] = 1;
    assert(display_load() && s_display[0] == 1 && s_display[1] == 3);
    assert(mode_save());
    gStock.raw[SET_DISP_A] = 0;
    assert(!display_load() && s_display[0] == 0 && s_display[1] == 3);
    record[30] ^= 1;
    assert(!display_load() && s_display[1] == 0);
    gStock.raw[SET_DISP_B] = 255;
    assert(display_load() && s_display[1] == 0 && gStock.raw[SET_DISP_B] == 0);

    /* A profile can cancel its own key save, never a pending settings change. */
    profile = "POWER L";
    s_save_due = SAVE_KEY;
    key_action(KA_POWER); assert(s_save_due == SAVE_NONE);
    save_soon();
    key_action(KA_POWER); assert(s_save_due == SAVE_DUE);
    profile = NULL;
    s_save_due = SAVE_KEY;
    key_action(KA_POWER); assert(s_save_due == SAVE_DUE);
    /* Unset and invalid old records default to session. */
    memset(record, 0xff, sizeof record);
    s_skip_time = 3; mode_load(); assert(s_skip_time == 0);
    memset(record, 0, sizeof record);
    s_skip_time = 3; mode_load(); assert(s_skip_time == 0);
    s_zone[0] = 3; s_zone[1] = 7; s_one = true;
    s_key_act[K_EQ] = KA_TEMP_SKIP; s_key_act[K_EQ2] = KA_TEMP_SKIP;
    for (unsigned i = 0; i < 4; i++) {
        s_tx_light = (uint8_t)(i + 1);
        s_skip_time = (uint8_t)i; mode_save();
        unsigned count = writes; mode_save(); assert(writes == count);
        s_skip_time = 255; s_key_act[K_EQ] = s_key_act[K_EQ2] = KA_NONE;
        s_tx_light = 0;
        mode_load();
        assert(s_tx_light == i + 1);
        assert(s_skip_time == i && s_one && s_zone[0] == 3 && s_zone[1] == 7);
        assert(s_key_act[K_EQ] == KA_TEMP_SKIP && s_key_act[K_EQ2] == KA_TEMP_SKIP);
    }
    record[29] = 4; record[30] = 'L'; mode_load(); assert(s_tx_light == 4);
    s_display[0] = 3; s_display[1] = 3;
    gStock.raw[SET_DISP_A] = gStock.raw[SET_DISP_B] = 0;
    assert(mode_save());
    s_tx_light = 0; s_display[0] = s_display[1] = 0;
    mode_load();
    assert(!display_load() && s_display[0] == 3 && s_display[1] == 3 && s_tx_light == 4);
    record[29] = 5; mode_load(); assert(s_tx_light == 0);
    record[29] = 4; record[30] = '?'; mode_load(); assert(s_tx_light == 0);
    record[27] = 4; mode_load(); assert(s_skip_time == 0);
    record[27] = 1; record[28] = '?'; mode_load(); assert(s_skip_time == 0);
    unsigned saved = writes;
    skip_clear(); s_skip_time = 1;
    s_key_act[K_EQ] = KA_TEMP_SKIP; s_key_act[K_EQ2] = KA_NONE;
    hold_on(1); keys(KEY_EQUALS, 70, false); keys(KEY_INVALID, 50, false);
    assert(has(1) && hops == 1 && SCAN_Active() && !SCAN_Holding());
    assert(!strcmp(message, "SKIPPED (1 UNDOES)"));
    /* Double-click only: first click does not skip, second skips exactly once. */
    s_key_act[K_EQ] = KA_NONE; s_key_act[K_EQ2] = KA_TEMP_SKIP;
    hold_on(2); keys(KEY_EQUALS, 70, false); keys(KEY_INVALID, 100, false);
    assert(!has(2));
    keys(KEY_EQUALS, 70, false); keys(KEY_INVALID, 400, false);
    assert(has(2) && hops == 2);
    /* A single click with a double action configured waits for the window. */
    s_key_act[K_EQ] = KA_TEMP_SKIP;
    hold_on(3); keys(KEY_EQUALS, 70, false); keys(KEY_INVALID, 100, false);
    assert(!has(3)); keys(KEY_INVALID, 250, false); assert(has(3) && hops == 3);
    /* Existing guards: locked, transmitting, PTT, menu and typing do not skip. */
    for (unsigned guard = 0; guard < 5; guard++) {
        hold_on(4);
        gStock.raw[SET_KEY_LOCK] = guard == 0;
        state = guard == 1 ? RADIO_TX : RADIO_RX;
        s_screen = guard == 3 ? 1 : SCREEN_MAIN; s_entry_len = guard == 4;
        keys(KEY_EQUALS, 70, guard == 2); keys(KEY_INVALID, 400, guard == 2);
        assert(!has(4));
        gStock.raw[SET_KEY_LOCK] = 0; state = RADIO_RX; s_screen = SCREEN_MAIN; s_entry_len = 0;
    }
    SCAN_Stop(); temp_skip(); assert(!strcmp(message, "SCAN NOT HOLDING"));
    scan_start(1); temp_skip(); assert(hops == 3); /* sweeping is not a held signal */
    SCANSKIP_Tick(&s_skip, now + 902000); assert(!has(1) && !has(2) && !has(3));
    assert(writes == saved); /* adding, expiring and clearing skips do not write flash */
    skip_clear();
    for (unsigned i = 0; i < SKIP_F; i++) assert(SCANSKIP_Channel(&s_skip, i, 5, now));
    hold_on(99); temp_skip(); assert(!has(99) && !strcmp(message, "SKIP LIST FULL"));
    assert(SCAN_Holding() && hops == 3);
    skip_clear(); assert(!has(0));
    puts("scanskip app: duration persistence, old records, no redundant writes, single/double clicks, guards, full list passed");
}
