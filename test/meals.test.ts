import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "#/db/schema";
import type { LogMealInput } from "#/lib/meal-input";
import {
	deleteMealIn,
	getLogMealContextIn,
	MealInputError,
	saveMeal,
	searchDishesIn,
	searchRestaurantsIn,
} from "#/server/meals.server";
import { addHousehold, DAY, testDb } from "./helpers";

const db = testDb();

function meal(
	ctx: { memberIds: string[] },
	patch: Partial<LogMealInput> = {},
): LogMealInput {
	return {
		type: "dinner",
		eatenAt: Date.now() - DAY,
		dishes: [{ name: "Ramen", source: "home" }],
		eaterIds: ctx.memberIds,
		...patch,
	};
}

async function rowsFor(householdId: string) {
	const [dishes, restaurants, meals] = await Promise.all([
		db
			.select()
			.from(schema.dishes)
			.where(eq(schema.dishes.householdId, householdId)),
		db
			.select()
			.from(schema.restaurants)
			.where(eq(schema.restaurants.householdId, householdId)),
		db
			.select()
			.from(schema.meals)
			.where(eq(schema.meals.householdId, householdId)),
	]);
	return { dishes, restaurants, meals };
}

describe("saveMeal", () => {
	it("saves the meal, its dishes, restaurant and eaters", async () => {
		const ctx = await addHousehold(db, 1);
		const { mealId } = await saveMeal(
			db,
			ctx,
			meal(ctx, {
				dishes: [
					{ name: "Tonkotsu ramen", source: "out", restaurantName: "Ippudo" },
					{ name: "Gyoza", source: "out", restaurantName: "ippudo " },
					{ name: "Pickles", source: "home" },
				],
			}),
		);

		const { dishes, restaurants, meals } = await rowsFor(ctx.householdId);
		expect(meals).toHaveLength(1);
		expect(meals[0]).toMatchObject({
			id: mealId,
			type: "dinner",
			loggedBy: ctx.userId,
		});
		expect(dishes.map((d) => d.name).sort()).toEqual([
			"Gyoza",
			"Pickles",
			"Tonkotsu ramen",
		]);
		expect(restaurants).toHaveLength(1);
		expect(restaurants[0].name).toBe("Ippudo");

		const md = await db
			.select()
			.from(schema.mealDishes)
			.where(eq(schema.mealDishes.mealId, mealId));
		expect(md).toHaveLength(3);
		const pickles = dishes.find((d) => d.name === "Pickles");
		for (const row of md) {
			if (row.dishId === pickles?.id) {
				expect(row).toMatchObject({ source: "home", restaurantId: null });
			} else {
				expect(row).toMatchObject({
					source: "out",
					restaurantId: restaurants[0].id,
				});
			}
		}

		const eaters = await db
			.select()
			.from(schema.mealEaters)
			.where(eq(schema.mealEaters.mealId, mealId));
		expect(eaters.map((e) => e.userId).sort()).toEqual(
			[...ctx.memberIds].sort(),
		);
	});

	it("reuses a dish typed with different case or spacing", async () => {
		const ctx = await addHousehold(db);
		await saveMeal(
			db,
			ctx,
			meal(ctx, { dishes: [{ name: "Pad Thai", source: "home" }] }),
		);
		await saveMeal(
			db,
			ctx,
			meal(ctx, { dishes: [{ name: "  pad   thai ", source: "out" }] }),
		);
		const { dishes, meals } = await rowsFor(ctx.householdId);
		expect(dishes).toHaveLength(1);
		expect(dishes[0].name).toBe("Pad Thai");
		expect(meals).toHaveLength(2);
	});

	it("counts a dish once when it appears twice in one meal", async () => {
		const ctx = await addHousehold(db);
		await saveMeal(
			db,
			ctx,
			meal(ctx, { dishes: [{ name: "Curry", source: "home" }] }),
		);
		const [curry] = (await rowsFor(ctx.householdId)).dishes;
		const { mealId } = await saveMeal(
			db,
			ctx,
			meal(ctx, {
				dishes: [
					{ dishId: curry.id, source: "home" },
					{ name: "CURRY", source: "home" },
					{ name: "Rice", source: "home" },
					{ name: "rice", source: "home" },
				],
			}),
		);
		const md = await db
			.select()
			.from(schema.mealDishes)
			.where(eq(schema.mealDishes.mealId, mealId));
		expect(md).toHaveLength(2);
		expect((await rowsFor(ctx.householdId)).dishes).toHaveLength(2);
	});

	it("keeps households apart: same name, separate dishes", async () => {
		const a = await addHousehold(db);
		const b = await addHousehold(db);
		await saveMeal(db, a, meal(a));
		await saveMeal(db, b, meal(b));
		const da = (await rowsFor(a.householdId)).dishes;
		const dbb = (await rowsFor(b.householdId)).dishes;
		expect(da).toHaveLength(1);
		expect(dbb).toHaveLength(1);
		expect(da[0].id).not.toBe(dbb[0].id);
	});

	it("rejects another household's dish, restaurant or members", async () => {
		const a = await addHousehold(db);
		const b = await addHousehold(db);
		await saveMeal(
			db,
			b,
			meal(b, {
				dishes: [{ name: "Pho", source: "out", restaurantName: "Pho 99" }],
			}),
		);
		const theirs = await rowsFor(b.householdId);

		await expect(
			saveMeal(
				db,
				a,
				meal(a, { dishes: [{ dishId: theirs.dishes[0].id, source: "home" }] }),
			),
		).rejects.toThrow(MealInputError);
		await expect(
			saveMeal(
				db,
				a,
				meal(a, {
					dishes: [
						{
							name: "Pho",
							source: "out",
							restaurantId: theirs.restaurants[0].id,
						},
					],
				}),
			),
		).rejects.toThrow(MealInputError);
		await expect(
			saveMeal(db, a, meal(a, { eaterIds: [b.userId] })),
		).rejects.toThrow(MealInputError);

		expect((await rowsFor(a.householdId)).meals).toHaveLength(0);
	});

	it("rejects a meal with no eaters or a restaurant on a home dish", async () => {
		const ctx = await addHousehold(db);
		await expect(
			saveMeal(db, ctx, meal(ctx, { eaterIds: [] })),
		).rejects.toThrow("Tick at least one person who ate");
		await expect(
			saveMeal(
				db,
				ctx,
				meal(ctx, {
					dishes: [{ name: "Toast", source: "home", restaurantName: "Cafe" }],
				}),
			),
		).rejects.toThrow(MealInputError);
		const rows = await rowsFor(ctx.householdId);
		expect(rows.meals).toHaveLength(0);
		expect(rows.dishes).toHaveLength(0);
	});

	it("writes nothing when a statement in the batch fails", async () => {
		const ctx = await addHousehold(db);
		// A trigger makes the eater insert, the last statement, fail.
		await db.run(
			sql.raw(
				`CREATE TRIGGER fail_eaters BEFORE INSERT ON meal_eaters BEGIN SELECT RAISE(ABORT, 'boom'); END`,
			),
		);
		try {
			await expect(
				saveMeal(
					db,
					ctx,
					meal(ctx, { dishes: [{ name: "Soup", source: "home" }] }),
				),
			).rejects.toThrow();
		} finally {
			await db.run(sql.raw("DROP TRIGGER fail_eaters"));
		}
		const rows = await rowsFor(ctx.householdId);
		expect(rows.meals).toHaveLength(0);
		expect(rows.dishes).toHaveLength(0);
	});
});

describe("search", () => {
	it("ranks by times eaten, then most recent, then name", async () => {
		const ctx = await addHousehold(db);
		const log = (name: string, daysAgo: number) =>
			saveMeal(
				db,
				ctx,
				meal(ctx, {
					eatenAt: Date.now() - daysAgo * DAY,
					dishes: [{ name, source: "home" }],
				}),
			);
		await log("Ramen", 10);
		await log("Ramen", 9);
		await log("Rava dosa", 1);
		await log("Risotto", 5);
		await log("Rajma", 5);
		await log("Udon", 1);

		const names = (await searchDishesIn(db, ctx, "R")).map((m) => m.name);
		// Rajma and Risotto tie on count and date, so name decides.
		expect(names).toEqual(["Ramen", "Rava dosa", "Rajma", "Risotto"]);

		const ra = await searchDishesIn(db, ctx, " ra ");
		expect(ra.map((m) => m.name)).toEqual(["Ramen", "Rava dosa", "Rajma"]);
		expect(ra[0]).toMatchObject({ count: 2 });
	});

	it("returns the most eaten for an empty prefix, at most 8", async () => {
		const ctx = await addHousehold(db);
		for (let i = 0; i < 10; i++) {
			await saveMeal(
				db,
				ctx,
				meal(ctx, { dishes: [{ name: `Dish ${i}`, source: "home" }] }),
			);
		}
		await saveMeal(
			db,
			ctx,
			meal(ctx, { dishes: [{ name: "Dish 7", source: "home" }] }),
		);
		const all = await searchDishesIn(db, ctx, "");
		expect(all).toHaveLength(8);
		expect(all[0]).toMatchObject({ name: "Dish 7", count: 2 });
	});

	it("matches names with emoji after the prefix", async () => {
		const ctx = await addHousehold(db);
		await saveMeal(
			db,
			ctx,
			meal(ctx, { dishes: [{ name: "Ramen 🍜", source: "home" }] }),
		);
		const found = await searchDishesIn(db, ctx, "ramen ");
		expect(found.map((m) => m.name)).toEqual(["Ramen 🍜"]);
	});

	it("never returns another household's dishes or restaurants", async () => {
		const a = await addHousehold(db);
		const b = await addHousehold(db);
		await saveMeal(
			db,
			b,
			meal(b, {
				dishes: [
					{ name: "Secret stew", source: "out", restaurantName: "Secret spot" },
				],
			}),
		);
		expect(await searchDishesIn(db, a, "se")).toEqual([]);
		expect(await searchRestaurantsIn(db, a, "se")).toEqual([]);
		expect(await searchRestaurantsIn(db, b, "se")).toHaveLength(1);
	});

	it("counts restaurant visits as meals eaten there", async () => {
		const ctx = await addHousehold(db);
		const out = (restaurantName: string, dishes: string[]) =>
			saveMeal(
				db,
				ctx,
				meal(ctx, {
					dishes: dishes.map((name) => ({
						name,
						source: "out" as const,
						restaurantName,
					})),
				}),
			);
		await out("Ippudo", ["Ramen", "Gyoza", "Bun"]);
		await out("Ichiran", ["Ramen"]);
		await out("Ichiran", ["Ramen"]);
		const found = await searchRestaurantsIn(db, ctx, "i");
		expect(found.map((r) => [r.name, r.count])).toEqual([
			["Ichiran", 2],
			["Ippudo", 1],
		]);
	});
});

describe("deleteMealIn", () => {
	it("removes the meal's rows and keeps dishes and restaurants", async () => {
		const ctx = await addHousehold(db);
		const { mealId } = await saveMeal(
			db,
			ctx,
			meal(ctx, {
				dishes: [{ name: "Taco", source: "out", restaurantName: "Truck" }],
			}),
		);
		await deleteMealIn(db, ctx, mealId);
		const rows = await rowsFor(ctx.householdId);
		expect(rows.meals).toHaveLength(0);
		expect(rows.dishes).toHaveLength(1);
		expect(rows.restaurants).toHaveLength(1);
		const left = await db
			.select()
			.from(schema.mealDishes)
			.where(eq(schema.mealDishes.mealId, mealId));
		expect(left).toHaveLength(0);
		const eaters = await db
			.select()
			.from(schema.mealEaters)
			.where(eq(schema.mealEaters.mealId, mealId));
		expect(eaters).toHaveLength(0);
	});

	it("rejects a meal from another household", async () => {
		const a = await addHousehold(db);
		const b = await addHousehold(db);
		const { mealId } = await saveMeal(db, b, meal(b));
		await expect(deleteMealIn(db, a, mealId)).rejects.toThrow(MealInputError);
		expect((await rowsFor(b.householdId)).meals).toHaveLength(1);
	});
});

describe("getLogMealContextIn", () => {
	it("lists members and the 5 newest meals with their dishes", async () => {
		const ctx = await addHousehold(db, 2);
		for (let i = 0; i < 7; i++) {
			await saveMeal(
				db,
				ctx,
				meal(ctx, {
					eatenAt: Date.now() - (7 - i) * DAY,
					dishes: [
						{ name: `Main ${i}`, source: "home" },
						{ name: "Salad", source: "out", restaurantName: "Sweetgreen" },
					],
				}),
			);
		}
		const { members, recentMeals } = await getLogMealContextIn(db, ctx);
		expect(members.map((m) => m.id)).toEqual(ctx.memberIds);
		expect(recentMeals).toHaveLength(5);
		expect(recentMeals[0].dishes).toEqual([
			{ name: "Main 6", source: "home", restaurant: null },
			{ name: "Salad", source: "out", restaurant: "Sweetgreen" },
		]);
		expect(recentMeals.map((m) => m.eatenAt)).toEqual(
			[...recentMeals.map((m) => m.eatenAt)].sort((x, y) => y - x),
		);
	});
});
