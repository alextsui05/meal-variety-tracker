import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "#/db/schema";
import { lastHadLine } from "#/lib/last-had";
import type { MealType } from "#/lib/meal-constants";
import type { DishInput } from "#/lib/meal-input";
import {
	type DishStats,
	rankSuggestions,
	scoreDish,
	seededRandom,
} from "#/lib/suggest";
import { MealInputError, saveMeal } from "#/server/meals.server";
import {
	getDishPrefillIn,
	getRecommendationsIn,
} from "#/server/suggest.server";
import { addHousehold, DAY, testDb } from "./helpers";

const NOW = Date.UTC(2026, 11, 27, 18);

function stats(
	name: string,
	daysAgo: number,
	typeCount: number,
	totalCount = typeCount,
): DishStats {
	return {
		dishId: `id-${name}`,
		name,
		lastAt: NOW - daysAgo * DAY,
		typeCount,
		totalCount,
	};
}

const rank = (rows: DishStats[], seed = 1, skipDays = 7) =>
	rankSuggestions(rows, { now: NOW, skipDays, rng: seededRandom(seed) });

const names = (r: { picks: { name: string }[] }) => r.picks.map((p) => p.name);

describe("rankSuggestions", () => {
	it("skips dishes eaten within the skip window, at any meal type", () => {
		const r = rank([
			stats("Curry", 3, 4),
			stats("Pho", 8, 1),
			stats("Soup", 7, 1),
		]);
		expect(names(r)).toEqual(["Pho", "Soup"]);
		expect(r.skippedRecent).toBe(1);
	});

	it("uses the household's skip setting", () => {
		const r = rank([stats("Curry", 3, 4), stats("Pho", 8, 1)], 1, 2);
		// Curry: 3 days x (1 + ln 5) = 7.8. Pho: 8 days x (1 + ln 2) = 13.5.
		expect(names(r)).toEqual(["Pho", "Curry"]);
		expect(r.skippedRecent).toBe(0);
	});

	it("puts a forgotten favorite ahead of a one-off of similar age", () => {
		expect(scoreDish(NOW - 30 * DAY, 6, NOW)).toBeGreaterThan(
			scoreDish(NOW - 40 * DAY, 1, NOW),
		);
		const r = rank([stats("One-off", 40, 1), stats("Curry", 30, 6)]);
		expect(names(r)).toEqual(["Curry", "One-off"]);
	});

	it("fills from other meal types when fewer than 5 fit, after the real ones", () => {
		const r = rank([
			stats("Toast", 20, 0, 3),
			stats("Curry", 10, 2),
			stats("Salad", 30, 0, 1),
		]);
		// Salad: 30 days x (1 + ln 2) = 50.8. Toast: 20 days x (1 + ln 4) = 47.7.
		expect(names(r)).toEqual(["Curry", "Salad", "Toast"]);
		expect(r.picks.map((p) => p.fromOtherMeals)).toEqual([false, true, true]);
	});

	it("returns every dish, with nothing to shuffle, when there are 5 or fewer", () => {
		const rows = [1, 2, 3].map((i) => stats(`Dish ${i}`, 10 + i, 1));
		const r = rank(rows);
		expect(r.picks).toHaveLength(3);
		expect(r.poolSize).toBe(3);
	});

	it("draws 5 from the top 10, the same for a seed and different across seeds", () => {
		const rows = Array.from({ length: 15 }, (_, i) =>
			stats(`Dish ${String(i).padStart(2, "0")}`, 10 + i, 1),
		);
		const top10 = new Set(
			[...rows]
				.sort((a, b) => a.lastAt - b.lastAt)
				.slice(0, 10)
				.map((r) => r.name),
		);
		const a = rank(rows, 42);
		expect(a.picks).toHaveLength(5);
		expect(a.poolSize).toBe(10);
		for (const n of names(a)) expect(top10.has(n)).toBe(true);
		// Shown best first.
		const scores = a.picks.map((p) => p.score);
		expect([...scores].sort((x, y) => y - x)).toEqual(scores);
		expect(names(rank(rows, 42))).toEqual(names(a));
		const seen = new Set(
			[1, 2, 3, 4, 5, 6, 7, 8].map((s) => names(rank(rows, s)).join()),
		);
		expect(seen.size).toBeGreaterThan(1);
	});
});

describe("lastHadLine", () => {
	const now = new Date(2026, 11, 27);
	const at = new Date(2026, 11, 3).getTime();
	it("names the restaurant for an eat-out dish", () => {
		expect(
			lastHadLine(
				{ lastAt: at, lastSource: "out", lastRestaurant: "Ippudo" },
				now,
			),
		).toMatch(/^Last had at Ippudo, /);
	});
	it("says home-cooked for a home dish", () => {
		expect(
			lastHadLine(
				{ lastAt: at, lastSource: "home", lastRestaurant: null },
				now,
			),
		).toMatch(/, home-cooked$/);
	});
});

const db = testDb();

async function logMeal(
	ctx: { householdId: string; userId: string },
	type: MealType,
	daysAgo: number,
	dishes: DishInput[],
	eaterIds: string[],
) {
	return saveMeal(
		db,
		ctx,
		{ type, eatenAt: NOW - daysAgo * DAY, dishes, eaterIds },
		new Date(NOW),
	);
}

const home = (name: string): DishInput => ({ name, source: "home" });

describe("getRecommendationsIn", () => {
	const now = new Date(NOW);

	it("counts every household meal and skips anything from the last 7 days", async () => {
		const ctx = await addHousehold(db, 1);
		const all = ctx.memberIds;
		await logMeal(ctx, "dinner", 30, [home("Curry")], all);
		await logMeal(ctx, "dinner", 20, [home("Pasta")], [all[1]]);
		await logMeal(ctx, "dinner", 25, [home("Tacos")], all);
		// Tacos had at lunch two days ago, so they're skipped for dinner too.
		await logMeal(ctx, "lunch", 2, [home("Tacos")], all);

		const r = await getRecommendationsIn(
			db,
			ctx,
			{ mealType: "dinner", scope: "household", seed: 1 },
			now,
		);
		expect(r.picks.map((p) => p.name)).toEqual(["Curry", "Pasta"]);
		expect(r.skippedRecent).toBe(1);
		expect(r.skipDays).toBe(7);
		expect(r.memberCount).toBe(2);
	});

	it("for me, ignores meals I didn't eat, for the skip and the score", async () => {
		const ctx = await addHousehold(db, 1);
		const [me, other] = ctx.memberIds;
		await logMeal(ctx, "dinner", 30, [home("Curry")], [me]);
		await logMeal(ctx, "dinner", 2, [home("Curry")], [other]);
		await logMeal(ctx, "dinner", 10, [home("Pasta")], [other]);

		const forMe = await getRecommendationsIn(
			db,
			ctx,
			{ mealType: "dinner", scope: "me", seed: 1 },
			now,
		);
		expect(forMe.picks.map((p) => p.name)).toEqual(["Curry"]);
		expect(forMe.picks[0].lastAt).toBe(NOW - 30 * DAY);
		expect(forMe.skippedRecent).toBe(0);

		const household = await getRecommendationsIn(
			db,
			ctx,
			{ mealType: "dinner", scope: "household", seed: 1 },
			now,
		);
		expect(household.picks.map((p) => p.name)).toEqual(["Pasta"]);
	});

	it("labels dishes from other meal types", async () => {
		const ctx = await addHousehold(db);
		await logMeal(ctx, "breakfast", 15, [home("Pancakes")], ctx.memberIds);
		await logMeal(ctx, "dinner", 12, [home("Curry")], ctx.memberIds);
		const r = await getRecommendationsIn(
			db,
			ctx,
			{ mealType: "dinner", scope: "household", seed: 1 },
			now,
		);
		expect(r.picks.map((p) => [p.name, p.fromOtherMeals])).toEqual([
			["Curry", false],
			["Pancakes", true],
		]);
	});

	it("shows where and when an eat-out dish was last had", async () => {
		const ctx = await addHousehold(db);
		await logMeal(
			ctx,
			"lunch",
			40,
			[{ name: "Ramen", source: "home" }],
			ctx.memberIds,
		);
		await logMeal(
			ctx,
			"dinner",
			20,
			[{ name: "Ramen", source: "out", restaurantName: "Ippudo" }],
			ctx.memberIds,
		);
		const r = await getRecommendationsIn(
			db,
			ctx,
			{ mealType: "dinner", scope: "household", seed: 1 },
			now,
		);
		expect(r.picks).toHaveLength(1);
		expect(r.picks[0]).toMatchObject({
			name: "Ramen",
			lastAt: NOW - 20 * DAY,
			lastSource: "out",
			lastRestaurant: "Ippudo",
			timesEaten: 1,
		});
	});

	it("never returns another household's dishes", async () => {
		const mine = await addHousehold(db);
		const theirs = await addHousehold(db);
		await logMeal(
			theirs,
			"dinner",
			30,
			[home("Their curry")],
			theirs.memberIds,
		);
		const r = await getRecommendationsIn(
			db,
			mine,
			{ mealType: "dinner", scope: "household", seed: 1 },
			now,
		);
		expect(r.picks).toEqual([]);
		expect(r.skippedRecent).toBe(0);
	});

	it("reads the household's own skip setting", async () => {
		const ctx = await addHousehold(db);
		await db
			.update(schema.households)
			.set({ recentSkipDays: 2 })
			.where(eq(schema.households.id, ctx.householdId));
		await logMeal(ctx, "dinner", 3, [home("Curry")], ctx.memberIds);
		const r = await getRecommendationsIn(
			db,
			ctx,
			{ mealType: "dinner", scope: "household", seed: 1 },
			now,
		);
		expect(r.picks.map((p) => p.name)).toEqual(["Curry"]);
		expect(r.skipDays).toBe(2);
	});
});

describe("getDishPrefillIn", () => {
	it("returns the dish with last time's Out and restaurant", async () => {
		const ctx = await addHousehold(db);
		await logMeal(ctx, "dinner", 5, [home("Ramen")], ctx.memberIds);
		await logMeal(
			ctx,
			"dinner",
			1,
			[{ name: "Ramen", source: "out", restaurantName: "Ippudo" }],
			ctx.memberIds,
		);
		const [dish] = await db
			.select()
			.from(schema.dishes)
			.where(eq(schema.dishes.householdId, ctx.householdId));
		const p = await getDishPrefillIn(db, ctx, dish.id);
		expect(p).toMatchObject({
			dishId: dish.id,
			name: "Ramen",
			source: "out",
			restaurant: { name: "Ippudo" },
		});
	});

	it("rejects a dish from another household", async () => {
		const mine = await addHousehold(db);
		const theirs = await addHousehold(db);
		await logMeal(theirs, "dinner", 5, [home("Secret")], theirs.memberIds);
		const [dish] = await db
			.select()
			.from(schema.dishes)
			.where(eq(schema.dishes.householdId, theirs.householdId));
		await expect(getDishPrefillIn(db, mine, dish.id)).rejects.toBeInstanceOf(
			MealInputError,
		);
	});
});
