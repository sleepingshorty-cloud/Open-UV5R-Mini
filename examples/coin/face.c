#include "app/userapp.h"
#include "face.h"

static void disc(int x, int y, int r, uint16_t color)
{
	for (int dy = -r; dy <= r; dy++) {
		int w = r;
		while (w * w + dy * dy > r * r)
			w--;
		ST7735S_FillRect((uint8_t)(x - w), (uint8_t)(y + dy), (uint8_t)(2 * w + 1), 1, color);
	}
}

void Face(int heads)
{
	disc(64, 56, 34, COLOR_WARN);
	disc(64, 56, 30, COLOR_BG);
	UI_PrintString(heads ? "HEADS" : "TAILS", 49, 52, COLOR_WARN, COLOR_BG, 1);
}
