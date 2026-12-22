// a thing on the screen that moves and draws itself
#pragma once
#include "app/userapp.h"

class Shape {
public:
	virtual void draw(uint16_t color) const = 0;
	void step();
	void faster(int by) { vx += vx < 0 ? -by : by; vy += vy < 0 ? -by : by; }

	int x, y, vx, vy, size;        // 1/8 pixels, but size
};

class Box : public Shape {
public:
	void draw(uint16_t color) const override;
};

class Ball : public Shape {
public:
	void draw(uint16_t color) const override;
};
