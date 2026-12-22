#include "shape.hpp"

template <class T> static T within(T v, T lo, T hi) { return v < lo ? lo : v > hi ? hi : v; }

void Shape::step()
{
	x += vx;
	y += vy;
	if (x < 0 || x > (LCD_WIDTH - size) * 8)
		vx = -vx;
	if (y < 12 * 8 || y > (112 - size) * 8)
		vy = -vy;
	x = within(x, 0, (LCD_WIDTH - size) * 8);
	y = within(y, 12 * 8, (112 - size) * 8);
}

void Box::draw(uint16_t color) const
{
	ST7735S_FillRect((uint8_t)(x / 8), (uint8_t)(y / 8), (uint8_t)size, (uint8_t)size, color);
}

void Ball::draw(uint16_t color) const
{
	int r = size / 2;

	for (int dy = 0; dy < size; dy++) {
		int w = r;
		while (w * w + (dy - r) * (dy - r) > r * r)
			w--;
		ST7735S_FillRect((uint8_t)(x / 8 + r - w), (uint8_t)(y / 8 + dy), (uint8_t)(2 * w), 1, color);
	}
}
