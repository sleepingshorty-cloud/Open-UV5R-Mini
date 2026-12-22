/* Open-UV5R-Mini: the screen's backlight (PB7), full or dimmed. Dimmed, Timer 0's PWM runs in hardware and reaches
 * PB7 through output channel 0 (no interrupt, so a busy CPU cannot make it blink). Full and off stop the timer,
 * disconnect the channel and drive PB7 as plain GPIO. The system only: the core's screen is always full. */
#ifndef DRIVER_BACKLIGHT_H
#define DRIVER_BACKLIGHT_H

#include <stdbool.h>
#include <stdint.h>

#define BACKLIGHT_LEVELS 4
extern uint8_t gBacklightLevel;          /* 0 = 100 %, 1 = 50 %, 2 = 25 %, 3 = 10 % */

void BACKLIGHT_Set(bool on);
/* 0 follows the normal level, 1..3 limit it to 50/25/10%, 4 blanks it. */
void BACKLIGHT_TxLimit(uint8_t level);
/* An open app's own level, 0-100, in place of the setting until BACKLIGHT_AppEnd. */
void BACKLIGHT_App(uint8_t percent);
void BACKLIGHT_AppEnd(void);
/* Dims from the level now to off over 3/4 s, stepped by BACKLIGHT_Refresh; any BACKLIGHT_Set ends it. */
void BACKLIGHT_FadeOut(void);
bool BACKLIGHT_Fading(void);
/* Call every tick with the tick's length: steps a fade, applies a changed level, and restores the PWM if anything
 * disturbed it. */
void BACKLIGHT_Refresh(uint16_t ms);

#endif
