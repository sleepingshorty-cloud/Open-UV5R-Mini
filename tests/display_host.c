/* Real app.c display functions, extracted by display_host.py; peripheral state is simulated. */
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "ui/screen_main.h"
#include "radio/radio.h"
#include "radio/txpower.h"
#include "radio/tones.h"
#include "store/calib.h"
#include "store/settings.h"
#include "store/zones.h"
#include "app/bcast.h"

StockSettings_t gStock;
static uint8_t s_entry_len, s_display[2];
static bool s_sql_dirty;
static bool scanning, holding;
static RadioState_t state = RADIO_RX;
static bool SCAN_Active(void) { return scanning; }
static bool SCAN_Holding(void) { return holding; }
RadioState_t RADIO_State(void) { return state; }
TxPowerResult_t RADIO_PowerState(const Vfo_t *vfo) { (void)vfo; return TXPOWER_CHANNEL; }
static uint8_t s_active, zones[2], s_key_act[1], s_key_sub[1];
static uint16_t s_mode[2];
static const uint8_t KA_IDS[] = {0};
#define KA_N 1
#define KA_APP0 23
#define KA_NONE 0
static int ka_walk(int w, uint8_t a, uint8_t s, uint8_t *ao, uint8_t *so, char *l)
{ (void)w; (void)a; (void)s; (void)ao; (void)so; (void)l; return -1; }
static unsigned zone_of(uint8_t n) { return zones[n]; }
void ZONES_Name(unsigned z, char name[ZONES_NAME_LEN + 1u]) { (void)z; strcpy(name, "LOCAL"); }
static const char *mode_name(uint16_t m) { (void)m; return 0; }
static void since_text(UiSide_t *u, uint32_t f, int ch) { (void)f; (void)ch; u->since[0] = 0; }
#include "app_display.inc"

int main(void)
{
    const char *const expected[] = {"NAME", "CH #", "FREQ", "NAME + FREQ"};
    const uint8_t logical[] = {0, 2, 1, 3}, stored[] = {0, 2, 1, 0};
    Vfo_t vf = {.freq = 44600625u};
    UiSide_t u = {0};
    for (unsigned n = 0; n < 2; n++) {
        SetItem_t it = {.var = &s_display[n], .list = L_DISP,
                        .count = 4, .style = SET_CHOICES};
        for (unsigned k = 0; k < 4; k++) {
            set_to(&it, k);
            assert(*it.var == logical[k]);
            assert(gStock.raw[n ? SET_DISP_B : SET_DISP_A] == stored[k]);
            assert(set_index(&it) == (int)k);
            assert(!strcmp(L_DISP[set_index(&it)], expected[k]));
            side_view(&u, n, &vf, true, 998, "NORTH COUNTY");
            assert(u.freq == 44600625u);
            assert(u.name_freq == (k == 3));
            assert(u.channel_name == (k == 0 || k == 3));
            assert(!strcmp(u.big, k == 1 ? "CH-999" : k == 2 ? "" : "NORTH COUNTY"));
        }
        /* A preference saved by earlier firmware selects the corresponding new menu position. */
        for (unsigned k = 0; k < 4; k++) {
            display_set(n, logical[k]);
            assert(set_index(&it) == (int)k);
        }
        side_view(&u, n, &vf, true, 0, "ABCDEFGHIJKL");
        assert(!strcmp(u.big, "ABCDEFGHIJKL"));
        *it.var = 0;
        side_view(&u, n, &vf, true, 0, "ABCDEFGHIJKL");
        assert(!strcmp(u.big, "ABCDEFGHIJKL"));
#if CHANNEL_NAMES16
        for (unsigned mode = 0; mode < 4; mode++) {
            *it.var = mode;
            side_view(&u, n, &vf, true, 0, "ABCDEFGHIJKLMNOP");
            assert(u.channel_name == (mode == 0 || mode == 3));
            if (u.channel_name) assert(!strcmp(u.big, "ABCDEFGHIJKLMNOP"));
        }
#endif
        *it.var = 3;
        zones[n] = 1;
        side_view(&u, n, &vf, true, 0, "NORTH COUNTY");
        assert(u.name_freq && !strcmp(u.big, "NORTH COUNTY") && !strcmp(u.label, "001 LOCAL"));
        assert(u.freq == 44600625u);
        s_active = n; scanning = true;
        side_view(&u, n, &vf, true, 0, "NORTH COUNTY"); assert(!strcmp(u.label, "LOCAL"));
        for (unsigned guard = 0; guard < 3; guard++) {
            holding = guard == 0; state = guard == 1 ? RADIO_RX_OPEN : RADIO_RX; s_entry_len = guard == 2;
            side_view(&u, n, &vf, true, 0, "NORTH COUNTY"); assert(!strcmp(u.label, "001 LOCAL"));
        }
        scanning = holding = false; state = RADIO_RX; s_entry_len = 0;
        side_view(&u, n, &vf, true, 0, "");
        assert(u.name_freq && !u.channel_name && !strcmp(u.big, "CH-001"));
        side_view(&u, n, &vf, false, -1, "");
        assert(!u.name_freq && !u.channel_name && !u.big[0] && !u.label[0]);
        side_view(&u, n, &vf, true, -1, "");
        assert(!u.name_freq && !u.big[0]);
        *it.var = 0xFF;
        assert(set_index(&it) == 0);
        zones[n] = 0;
    }
    puts("display_host: menu mapping, legacy values, both sides, zones, unnamed channels and VFO fallback passed");
    return 0;
}
