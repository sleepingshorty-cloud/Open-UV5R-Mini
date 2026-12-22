// BALL: C++ in three files. A ball and a box that bounce; UP makes them faster. No objects at the top level that need a constructor
// to run, no new, no std::.
#include "shape.hpp"

#define APP_VERSION "1.0"

struct Scene { Ball ball; Box box; };
alignas(Scene) static unsigned char s_room[sizeof(Scene)];     // the app's variables are 0 when it opens: made in enter
static Scene   *s;
static uint32_t s_next;

inline void *operator new(__SIZE_TYPE__, void *at) noexcept { return at; }

static void enter(void)
{
	s = new (s_room) Scene;
	s->ball.x = 80;  s->ball.y = 200; s->ball.vx = 9; s->ball.vy = 7; s->ball.size = 18;
	s->box.x = 500;  s->box.y = 400;  s->box.vx = -6; s->box.vy = 8;  s->box.size = 12;
}

static void leave(void) { }

static AppsResult_t key(KEY_Code_t k)
{
	Shape *const all[] = { &s->ball, &s->box };

	if (k == KEY_ACT_EXIT)
		return APPS_EXIT;
	for (Shape *one : all)
		if (k == KEY_ACT_UP)
			one->faster(4);
	return APPS_STAY;
}

static AppsResult_t tick(bool full)
{
	struct { Shape *shape; uint16_t color; } const all[] = { { &s->ball, COLOR_ACCENT }, { &s->box, COLOR_RX } };

	if (full) {
		Clear("BALL", "C++");
		Print(9, "UP FASTER  EXIT", COLOR_DIM);
	}
	if (!full && gAppsUptimeMs < s_next)
		return APPS_STAY;
	s_next = gAppsUptimeMs + 30;
	for (auto &one : all) {
		one.shape->draw(COLOR_BG);
		one.shape->step();
		one.shape->draw(one.color);
	}
	return APPS_STAY;
}

USER_APP("BALL", enter, key, tick, leave, "UP     FASTER\nEXIT   LEAVE");
