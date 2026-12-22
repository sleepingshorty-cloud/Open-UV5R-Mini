/* Open-UV5R-Mini: the screen's backlight. See driver/backlight.h.
 *
 * Dimmed, Timer 0's PWM output runs in hardware and reaches PB7 through output channel 0. Facts and sources (JieLi's
 * BR23 SDK is Apache-2.0, fw-AC63_BT_SDK):
 * - Timer 0 at 0x1E0400: CON +0, CNT +4, PRD +8, PWM +0xC (br23.h, JL_TIMER_TypeDef).
 * - CON: bits 1:0 mode (1 = count), bits 3:2 clock source (2 = 24 MHz crystal), bits 7:4 prescaler (1 = /4),
 *   bit 8 PWM_EN (replaces the timer's own pin with PWM; left 0 so PA5, which is wired, stays untouched; the SDK's
 *   output-channel path does not set it), bit 9 PWM_INV (0 = high time = PWM register) (cpu/br23/mcpwm.c
 *   timer_pwm_init; AC692N/AC695N manual, Tx_CON). PRD = 24 MHz / (4 * 400 Hz) and PWM = PRD * percent / 100
 *   (same SDK function; duty polarity from JieLi's AC695N TIMER notes).
 * - IOMAP CON1 at 0x1E511C, bits 11:8 = output channel 0 source; 2 = TMR0_PWM_OUT (BR23 io map, and
 *   CH0_T0_PWM_OUT = 2 in the SDK's gpio.h). Output channel 0 is free: UART uses channel 1 (driver/uart.c).
 * - Pin mux to output channel 0: PB7 both pulls on, DIE = 0, OUT = 0, DIR = 0 (BR23 SDK gpio_output_channle in
 *   cpu.a member gpio.c.o; channel 0 sets PU = 1, PD = 1, OUT = 0, DIE = 0, DIR = 0; the pin notes say both pulls
 *   set enables the special mux selected by DIE and OUT).
 * Full and off stop the timer, clear the channel select and return PB7 to plain GPIO.
 */
#include "driver/backlight.h"
#include "board.h"
#include "bsp/ac695n.h"
#include "driver/crash.h"
#include "driver/gpio.h"

#define T0_CON REG32(0x001E0400u)
#define T0_CNT REG32(0x001E0404u)
#define T0_PRD REG32(0x001E0408u)
#define T0_PWM REG32(0x001E040Cu)
#define IOMAP_CON1 REG32(0x001E511Cu)
#define T0_CON_RUN ((1u << 0) | (2u << 2) | (1u << 4))  /* count, 24 MHz crystal, /4; no PWM_EN (bit 8) */
#define CH0_SEL_MASK (0xFu << 8)
#define CH0_TMR0_PWM (2u << 8)
#define PWM_HZ 400u
#define PERIOD (24000000u / (4u * PWM_HZ))  /* 15000 counts; about 400 Hz, above what the eye sees */
static const uint8_t PERCENT[BACKLIGHT_LEVELS] = { 100, 50, 25, 10 };

uint8_t gBacklightLevel;

#define NO_APP 0xFFu
static uint8_t s_app = NO_APP;           /* the open app's level, or the setting's */
static uint8_t s_tx_limit;
static bool s_requested;                 /* the timer or app can switch off even while TX has blanked PB7 */

static uint32_t percent(void) { return s_app != NO_APP ? s_app : PERCENT[gBacklightLevel & 3u]; }
static uint32_t duty_ticks(void) { return PERIOD * percent() / 100u; }

#define FADE_MS 750u
static uint16_t s_fade;                  /* ms left, 0 = not fading */
static uint32_t s_fade_from;             /* PWM counts at the start */

static bool muxed(void)
{
	GPIO_Port_t *p = GPIO_PIN_TO_PORT(PIN_LCD_BACKLIGHT);
	uint32_t b = GPIO_PIN_TO_BIT(PIN_LCD_BACKLIGHT);

	return (p->PU & b) && (p->PD & b);
}

static bool lit(void)
{
	return muxed() || (GPIO_PIN_TO_PORT(PIN_LCD_BACKLIGHT)->OUT & GPIO_PIN_TO_BIT(PIN_LCD_BACKLIGHT)) != 0;
}

static bool pwm_configured(void)
{
	GPIO_Port_t *p = GPIO_PIN_TO_PORT(PIN_LCD_BACKLIGHT);
	uint32_t b = GPIO_PIN_TO_BIT(PIN_LCD_BACKLIGHT);

	return (T0_CON & 1u) != 0
		&& (IOMAP_CON1 & CH0_SEL_MASK) == CH0_TMR0_PWM
		&& (p->PU & b) && (p->PD & b) && !(p->DIE & b) && !(p->OUT & b) && !(p->DIR & b);
}

static void pwm_stop(void)
{
	T0_CON = 1u << 14;               /* timer off, clear the pending bit */
	T0_CNT = 0;
	T0_PWM = 0;
	IOMAP_CON1 &= ~CH0_SEL_MASK;     /* output channel 0 no longer selects TMR0_PWM_OUT */
}

static void drive(uint32_t ticks)
{
	if (s_tx_limit) {
		uint32_t cap = s_tx_limit == BACKLIGHT_LEVELS ? 0u : PERIOD * PERCENT[s_tx_limit] / 100u;
		if (ticks > cap)
			ticks = cap;
	}
	if (ticks == 0u || ticks >= PERIOD) {
		pwm_stop();
		GPIO_ConfigOutput(PIN_LCD_BACKLIGHT, ticks != 0u);
		return;
	}
	if (pwm_configured()) {
		T0_PWM = ticks;
		return;
	}
	T0_CON = 1u << 14;
	T0_CNT = 0;
	T0_PRD = PERIOD;
	T0_PWM = ticks;
	T0_CON = T0_CON_RUN;
	IOMAP_CON1 = (IOMAP_CON1 & ~CH0_SEL_MASK) | CH0_TMR0_PWM;
	{
		GPIO_Port_t *p = GPIO_PIN_TO_PORT(PIN_LCD_BACKLIGHT);
		uint32_t b = GPIO_PIN_TO_BIT(PIN_LCD_BACKLIGHT);

		p->OUT &= ~b;                /* channel 0 is DIE = 0, OUT = 0; set both before the pulls */
		p->DIE &= ~b;
		p->PU |= b;                  /* PU = PD = 1: special mux, channel picked by DIE and OUT */
		p->PD |= b;
		p->DIR &= ~b;
	}
}

void BACKLIGHT_Set(bool on)
{
	s_requested = on;
	s_fade = 0;
	drive(!on ? 0u : CRASH_Safe() ? PERIOD : duty_ticks());
}

void BACKLIGHT_TxLimit(uint8_t level)
{
	if (level > BACKLIGHT_LEVELS || (level && CRASH_Safe()))
		level = 0;
	if (level == s_tx_limit)
		return;
	s_tx_limit = level;
	if (s_fade)
		drive(s_fade_from * s_fade / FADE_MS);
	else if (s_requested)
		BACKLIGHT_Set(true);
}

void BACKLIGHT_FadeOut(void)
{
	if (s_fade)
		return;
	if (!lit() || CRASH_Safe()) {
		BACKLIGHT_Set(false);
		return;
	}
	s_fade_from = muxed() ? T0_PWM : PERIOD;
	s_fade = FADE_MS;
}

bool BACKLIGHT_Fading(void) { return s_fade != 0u; }

void BACKLIGHT_Refresh(uint16_t ms)
{
	if (s_fade) {
		s_fade = s_fade > ms ? (uint16_t)(s_fade - ms) : 0u;
		if (!s_fade)
			s_requested = false;
		drive(s_fade_from * s_fade / FADE_MS);
	} else if (pwm_configured() || lit())
		BACKLIGHT_Set(true);
}

void BACKLIGHT_App(uint8_t p)
{
	s_app = p > 100u ? 100u : p;
	BACKLIGHT_Set(true);
}

void BACKLIGHT_AppEnd(void) { s_app = NO_APP; }
