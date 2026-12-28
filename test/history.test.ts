import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "#/db/schema";
import { copyMealDraft, draftToInput } from "#/lib/meal-draft";
import type { LogMealInput } from "#/lib/meal-input";
import {
	decodeCursor,
	encodeCursor,
	getMealIn,
	listMealsIn,
	MealInputError,
	saveMeal,
	updateMealIn,
} from "#/server/meals.server";
import { addHousehold, addUser, DAY, HOUR, testDb } from "./helpers";

const db = testDb();
const T0 = Date.UTC(2026, 11, 1, 19, 0);

function meal(
	ctx: { memberIds: string[] },
	patch: Partial<LogMealInput> = {},
): LogMealInput {
	return {
		type: "dinner",
		eatenAt: T0,
		dishes: [{ name: "Ramen", source: "home" }],
		eaterIds: ctx.memberIds,
		...patch,
	};
}

async function dishId(householdId: string, name: string) {
	const rows = await db
		.select({ id: schema.dishes.id, name: schema.dishes.name })
		.from(schema.dishes)
		.where(eq(schema.dishes.householdId, householdId));
	const row = rows.find((r) => r.name === name);
	if (!row) throw new Error(`no dish ${name}`);
	return row.id;
}

async function allPages(
	ctx: Parameters<typeof listMealsIn>[1],
	input: Parameters<typeof listMealsIn>[2],
	pageSize: number,
) {
	const ids: string[] = [];
	let cursor: string | undefined;
	for (let i = 0; i < 20; i++) {
		const page = await listMealsIn(db, ctx, { ...input, cursor }, pageSize);
		ids.push(...page.meals.map((m) => m.id));
		if (!page.nextCursor) return ids;
		cursor = page.nextCursor;
	}
	throw new Error("too many pages");
}

describe("cursor", () => {
	it("round-trips and rejects junk", () => {
		const c = encodeCursor({ eatenAt: T0, id: "01ABC" });
		expect(decodeCursor(c)).toEqual({ eatenAt: T0, id: "01ABC" });
		for (const bad of ["", "abc", ".x", "12.", "x.y"]) {
			expect(() => decodeCursor(bad)).toThrow(MealInputError);
		}
	});
});

describe("listMealsIn", () => {
	it("lists newest first with dishes in saved order and restaurant names", async () => {
		const ctx = await addHousehold(db);
		await saveMeal(db, ctx, meal(ctx, { eatenAt: T0 - DAY }));
		const { mealId } = await saveMeal(
			db,
			ctx,
			meal(ctx, {
				dishes: [
					{ name: "Tonkotsu ramen", source: "out", restaurantName: "Ippudo" },
					{ name: "Gyoza", source: "home" },
				],
			}),
		);
		const page = await listMealsIn(db, ctx, {});
		expect(page.meals.map((m) => m.id)[0]).toBe(mealId);
		expect(page.meals).toHaveLength(2);
		expect(page.nextCursor).toBeNull();
		expect(page.memberIds).toEqual(ctx.memberIds);
		expect(page.meals[0].dishes).toMatchObject([
			{ name: "Tonkotsu ramen", source: "out", restaurant: "Ippudo" },
			{ name: "Gyoza", source: "home", restaurant: null },
		]);
		expect(page.meals[0].eaters.map((e) => e.id)).toEqual(ctx.memberIds);
	});

	it("pages with no repeats or gaps, including meals at the same time", async () => {
		const ctx = await addHousehold(db);
		const saved: string[] = [];
		for (let i = 0; i < 7; i++) {
			// Pairs of meals share a time, so the id has to break the tie.
			const at = T0 - Math.floor(i / 2) * HOUR;
			saved.push((await saveMeal(db, ctx, meal(ctx, { eatenAt: at }))).mealId);
		}
		const ids = await allPages(ctx, {}, 3);
		expect(ids).toHaveLength(7);
		expect(new Set(ids).size).toBe(7);
		expect(new Set(ids)).toEqual(new Set(saved));

		const first = await listMealsIn(db, ctx, {}, 3);
		expect(first.meals).toHaveLength(3);
		expect(first.nextCursor).not.toBeNull();
	});

	it("filters by meal type, dish and Just me, alone and together", async () => {
		const ctx = await addHousehold(db, 1);
		const [me, other] = ctx.memberIds;
		const a = await saveMeal(db, ctx, meal(ctx, { type: "lunch" }));
		const b = await saveMeal(
			db,
			ctx,
			meal(ctx, {
				eatenAt: T0 - HOUR,
				dishes: [{ name: "Curry", source: "home" }],
				eaterIds: [other],
			}),
		);
		const c = await saveMeal(
			db,
			ctx,
			meal(ctx, { eatenAt: T0 - 2 * HOUR, eaterIds: [me] }),
		);
		const ramen = await dishId(ctx.householdId, "Ramen");

		const ids = async (input: Parameters<typeof listMealsIn>[2]) =>
			(await listMealsIn(db, ctx, input)).meals.map((m) => m.id);

		expect(await ids({ type: "dinner" })).toEqual([b.mealId, c.mealId]);
		expect(await ids({ dishId: ramen })).toEqual([a.mealId, c.mealId]);
		expect(await ids({ mine: true })).toEqual([a.mealId, c.mealId]);
		expect(await ids({ type: "dinner", dishId: ramen, mine: true })).toEqual([
			c.mealId,
		]);
		const page = await listMealsIn(db, ctx, { dishId: ramen });
		expect(page.dish).toEqual({ id: ramen, name: "Ramen" });
	});

	it("filters Home or Out per dish, so a mixed meal shows under both", async () => {
		const ctx = await addHousehold(db);
		const home = await saveMeal(db, ctx, meal(ctx));
		const out = await saveMeal(
			db,
			ctx,
			meal(ctx, {
				eatenAt: T0 - HOUR,
				dishes: [{ name: "Pho", source: "out", restaurantName: "Pho Hoa" }],
			}),
		);
		const mixed = await saveMeal(
			db,
			ctx,
			meal(ctx, {
				eatenAt: T0 - 2 * HOUR,
				dishes: [
					{ name: "Ramen", source: "home" },
					{ name: "Banh mi", source: "out" },
				],
			}),
		);
		const ids = async (input: Parameters<typeof listMealsIn>[2]) =>
			(await listMealsIn(db, ctx, input)).meals.map((m) => m.id);

		expect(await ids({ source: "home" })).toEqual([home.mealId, mixed.mealId]);
		expect(await ids({ source: "out" })).toEqual([out.mealId, mixed.mealId]);
		// Ramen was only ever eaten at home, so "Ramen, out" matches nothing,
		// even though the mixed meal had Ramen and an eat-out dish.
		const ramen = await dishId(ctx.householdId, "Ramen");
		expect(await ids({ dishId: ramen, source: "out" })).toEqual([]);
		expect(await ids({ dishId: ramen, source: "home" })).toEqual([
			home.mealId,
			mixed.mealId,
		]);
	});

	it("filters by restaurant and names it", async () => {
		const ctx = await addHousehold(db);
		const a = await saveMeal(
			db,
			ctx,
			meal(ctx, {
				dishes: [
					{ name: "Pho", source: "out", restaurantName: "Pho Hoa" },
					{ name: "Spring rolls", source: "out", restaurantName: "Saigon" },
				],
			}),
		);
		await saveMeal(
			db,
			ctx,
			meal(ctx, {
				eatenAt: T0 - HOUR,
				dishes: [{ name: "Banh mi", source: "out", restaurantName: "Saigon" }],
			}),
		);
		const c = await saveMeal(
			db,
			ctx,
			meal(ctx, {
				eatenAt: T0 - 2 * HOUR,
				dishes: [{ name: "Pho", source: "out", restaurantName: "pho hoa" }],
			}),
		);
		const [phoHoa] = await db
			.select({ id: schema.restaurants.id })
			.from(schema.restaurants)
			.where(
				and(
					eq(schema.restaurants.householdId, ctx.householdId),
					eq(schema.restaurants.normalizedName, "pho hoa"),
				),
			);

		const page = await listMealsIn(db, ctx, { restaurantId: phoHoa.id });
		expect(page.meals.map((m) => m.id)).toEqual([a.mealId, c.mealId]);
		expect(page.restaurant).toEqual({ id: phoHoa.id, name: "Pho Hoa" });
		expect((await listMealsIn(db, ctx, {})).restaurant).toBeNull();

		// Restaurant and dish match the same dish of the meal.
		const springRolls = await dishId(ctx.householdId, "Spring rolls");
		expect(
			(
				await listMealsIn(db, ctx, {
					restaurantId: phoHoa.id,
					dishId: springRolls,
				})
			).meals,
		).toEqual([]);
		// Home and a restaurant together can never match.
		expect(
			(await listMealsIn(db, ctx, { restaurantId: phoHoa.id, source: "home" }))
				.meals,
		).toEqual([]);
	});

	it("starts at a time with before and pages on from there", async () => {
		const ctx = await addHousehold(db);
		const saved: string[] = [];
		for (let i = 0; i < 6; i++) {
			saved.push(
				(await saveMeal(db, ctx, meal(ctx, { eatenAt: T0 - i * DAY }))).mealId,
			);
		}
		// Before the start of day 2 means days 2 back to 5.
		const before = T0 - DAY - HOUR;
		const ids = await allPages(ctx, { before }, 2);
		expect(ids).toEqual(saved.slice(2));
		// A meal exactly at the bound is left out.
		const at = await listMealsIn(db, ctx, { before: T0 - 2 * DAY });
		expect(at.meals.map((m) => m.id)).toEqual(saved.slice(3));
		// Combines with the other filters.
		const page = await listMealsIn(db, ctx, { before, type: "lunch" });
		expect(page.meals).toEqual([]);
	});

	it("rejects junk Home or Out and before values", async () => {
		const ctx = await addHousehold(db);
		await expect(
			// @ts-expect-error testing a bad value
			listMealsIn(db, ctx, { source: "takeout" }),
		).rejects.toThrow(MealInputError);
		await expect(listMealsIn(db, ctx, { before: 1.5 })).rejects.toThrow(
			MealInputError,
		);
	});

	it("never shows another household's meals or accepts its dish", async () => {
		const mine = await addHousehold(db);
		const theirs = await addHousehold(db);
		await saveMeal(db, theirs, meal(theirs));
		const page = await listMealsIn(db, mine, {});
		expect(page.meals).toEqual([]);
		const theirDish = await dishId(theirs.householdId, "Ramen");
		await expect(listMealsIn(db, mine, { dishId: theirDish })).rejects.toThrow(
			"isn't in your household",
		);
	});

	it("doesn't accept another household's restaurant", async () => {
		const mine = await addHousehold(db);
		const theirs = await addHousehold(db);
		await saveMeal(
			db,
			theirs,
			meal(theirs, {
				dishes: [{ name: "Pho", source: "out", restaurantName: "Their place" }],
			}),
		);
		const [r] = await db
			.select({ id: schema.restaurants.id })
			.from(schema.restaurants)
			.where(eq(schema.restaurants.householdId, theirs.householdId));
		await expect(listMealsIn(db, mine, { restaurantId: r.id })).rejects.toThrow(
			"isn't in your household",
		);
		await expect(
			listMealsIn(db, mine, { restaurantId: "nope" }),
		).rejects.toThrow("isn't in your household");
	});
});

describe("getMealIn", () => {
	it("returns the meal and the household's members", async () => {
		const ctx = await addHousehold(db, 1);
		const { mealId } = await saveMeal(db, ctx, meal(ctx));
		const { meal: m, people } = await getMealIn(db, ctx, mealId);
		expect(m).toMatchObject({ id: mealId, type: "dinner", eatenAt: T0 });
		expect(m.dishes.map((d) => d.name)).toEqual(["Ramen"]);
		expect(people.map((p) => p.id)).toEqual(ctx.memberIds);
	});

	it("includes someone who ate the meal but has left the household", async () => {
		const ctx = await addHousehold(db, 1);
		const [, leaver] = ctx.memberIds;
		const { mealId } = await saveMeal(db, ctx, meal(ctx));
		await db
			.delete(schema.householdMembers)
			.where(eq(schema.householdMembers.userId, leaver));
		const { people } = await getMealIn(db, ctx, mealId);
		expect(people.map((p) => p.id)).toEqual(ctx.memberIds);
	});

	it("rejects a meal from another household", async () => {
		const mine = await addHousehold(db);
		const theirs = await addHousehold(db);
		const { mealId } = await saveMeal(db, theirs, meal(theirs));
		await expect(getMealIn(db, mine, mealId)).rejects.toThrow(
			"isn't in this household",
		);
	});
});

describe("Log again", () => {
	it("saves a copy of a past meal as a new meal, reusing its dishes and restaurant", async () => {
		const ctx = await addHousehold(db, 1);
		const { mealId } = await saveMeal(
			db,
			ctx,
			meal(ctx, {
				dishes: [
					{ name: "Ramen", source: "out", restaurantName: "Ippudo" },
					{ name: "Rice", source: "home" },
				],
			}),
		);
		const { meal: past } = await getMealIn(db, ctx, mealId);
		const later = T0 + 3 * DAY;
		const copy = copyMealDraft(past, ctx.memberIds, later);
		const { mealId: copyId } = await saveMeal(db, ctx, draftToInput(copy));
		expect(copyId).not.toBe(mealId);

		const { meal: again } = await getMealIn(db, ctx, copyId);
		expect(again).toMatchObject({ type: "dinner", eatenAt: later });
		expect(
			again.dishes.map((d) => [d.dishId, d.source, d.restaurantId]),
		).toEqual(past.dishes.map((d) => [d.dishId, d.source, d.restaurantId]));
		expect(again.eaters.map((e) => e.id).sort()).toEqual(
			[...ctx.memberIds].sort(),
		);

		const dishRows = await db
			.select({ id: schema.dishes.id })
			.from(schema.dishes)
			.where(eq(schema.dishes.householdId, ctx.householdId));
		expect(dishRows).toHaveLength(2);
		const restaurantRows = await db
			.select({ id: schema.restaurants.id })
			.from(schema.restaurants)
			.where(eq(schema.restaurants.householdId, ctx.householdId));
		expect(restaurantRows).toHaveLength(1);
	});
});

describe("updateMealIn", () => {
	it("changes type and time and replaces dishes and eaters, keeping who logged it", async () => {
		const ctx = await addHousehold(db, 1);
		const [me, other] = ctx.memberIds;
		const { mealId } = await saveMeal(
			db,
			ctx,
			meal(ctx, {
				dishes: [
					{ name: "Ramen", source: "home" },
					{ name: "Gyoza", source: "home" },
				],
			}),
		);
		const [before] = await db
			.select()
			.from(schema.meals)
			.where(eq(schema.meals.id, mealId));
		const ramen = await dishId(ctx.householdId, "Ramen");

		await updateMealIn(
			db,
			{ householdId: ctx.householdId, userId: other },
			{
				mealId,
				type: "lunch",
				eatenAt: T0 - 5 * HOUR,
				dishes: [
					{ name: "Udon", source: "out", restaurantName: "Marugame" },
					{ dishId: ramen, source: "out", restaurantName: "marugame " },
				],
				eaterIds: [me],
			},
		);

		const { meal: after } = await getMealIn(db, ctx, mealId);
		expect(after).toMatchObject({
			type: "lunch",
			eatenAt: T0 - 5 * HOUR,
			loggedBy: me,
		});
		expect(after.dishes).toMatchObject([
			{ name: "Udon", source: "out", restaurant: "Marugame" },
			{ name: "Ramen", source: "out", restaurant: "Marugame" },
		]);
		expect(after.eaters.map((e) => e.id)).toEqual([me]);

		const [row] = await db
			.select()
			.from(schema.meals)
			.where(eq(schema.meals.id, mealId));
		expect(row.createdAt).toEqual(before.createdAt);
		const restaurants = await db
			.select()
			.from(schema.restaurants)
			.where(eq(schema.restaurants.householdId, ctx.householdId));
		expect(restaurants).toHaveLength(1);
		// Gyoza left the meal but stays in the dish list.
		await expect(dishId(ctx.householdId, "Gyoza")).resolves.toBeTruthy();
	});

	it("reuses a dish typed with different case or spacing", async () => {
		const ctx = await addHousehold(db);
		const { mealId } = await saveMeal(db, ctx, meal(ctx));
		await updateMealIn(db, ctx, {
			...meal(ctx),
			mealId,
			dishes: [{ name: "  RAMEN ", source: "home" }],
		});
		const dishes = await db
			.select()
			.from(schema.dishes)
			.where(eq(schema.dishes.householdId, ctx.householdId));
		expect(dishes.map((d) => d.name)).toEqual(["Ramen"]);
	});

	it("keeps a former member who stays ticked, but won't add a stranger", async () => {
		const ctx = await addHousehold(db, 1);
		const [, leaver] = ctx.memberIds;
		const { mealId } = await saveMeal(db, ctx, meal(ctx));
		await db
			.delete(schema.householdMembers)
			.where(eq(schema.householdMembers.userId, leaver));
		await updateMealIn(db, ctx, { ...meal(ctx), mealId, type: "lunch" });
		const { meal: after } = await getMealIn(db, ctx, mealId);
		expect(after.eaters.map((e) => e.id)).toEqual(ctx.memberIds);

		const stranger = await addUser(db);
		await expect(
			updateMealIn(db, ctx, {
				...meal(ctx),
				mealId,
				eaterIds: [ctx.userId, stranger],
			}),
		).rejects.toThrow("member of your household");
	});

	it("rejects another household's meal, dish and restaurant", async () => {
		const mine = await addHousehold(db);
		const theirs = await addHousehold(db);
		const own = await saveMeal(db, mine, meal(mine));
		const their = await saveMeal(
			db,
			theirs,
			meal(theirs, {
				dishes: [{ name: "Pho", source: "out", restaurantName: "Pho 99" }],
			}),
		);
		const [theirRestaurant] = await db
			.select()
			.from(schema.restaurants)
			.where(eq(schema.restaurants.householdId, theirs.householdId));
		const theirDish = await dishId(theirs.householdId, "Pho");

		await expect(
			updateMealIn(db, mine, { ...meal(mine), mealId: their.mealId }),
		).rejects.toThrow("That meal isn't in your household");
		await expect(
			updateMealIn(db, mine, {
				...meal(mine),
				mealId: own.mealId,
				dishes: [{ dishId: theirDish, source: "home" }],
			}),
		).rejects.toThrow("A dish in this meal");
		await expect(
			updateMealIn(db, mine, {
				...meal(mine),
				mealId: own.mealId,
				dishes: [
					{ name: "Pho", source: "out", restaurantId: theirRestaurant.id },
				],
			}),
		).rejects.toThrow("A restaurant in this meal");
	});

	it("rejects zero eaters and leaves the meal as it was", async () => {
		const ctx = await addHousehold(db);
		const { mealId } = await saveMeal(db, ctx, meal(ctx));
		await expect(
			updateMealIn(db, ctx, {
				...meal(ctx),
				mealId,
				type: "lunch",
				eaterIds: [],
			}),
		).rejects.toThrow("Tick at least one person");
		const { meal: after } = await getMealIn(db, ctx, mealId);
		expect(after.type).toBe("dinner");
		expect(after.eaters.map((e) => e.id)).toEqual(ctx.memberIds);
	});
});
