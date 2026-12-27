import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "#/db/schema";
import type { LogMealInput } from "#/lib/meal-input";
import { HouseholdError } from "#/server/households.server";
import {
	listMealsIn,
	saveMeal,
	searchDishesIn,
	updateMealIn,
} from "#/server/meals.server";
import {
	listNamesIn,
	mergeIn,
	NameError,
	type NamesCtx,
	previewMergeIn,
	renameIn,
} from "#/server/names.server";
import { addHousehold, DAY, testDb } from "./helpers";

const db = testDb();

/** A household whose first member is the owner and second a member. */
async function setup() {
	const h = await addHousehold(db, 1);
	const owner: NamesCtx = {
		householdId: h.householdId,
		userId: h.memberIds[0],
		role: "owner",
	};
	const member: NamesCtx = {
		householdId: h.householdId,
		userId: h.memberIds[1],
		role: "member",
	};
	return { h, owner, member };
}

function meal(
	ctx: { memberIds: string[] },
	dishes: LogMealInput["dishes"],
	daysAgo = 1,
): LogMealInput {
	return {
		type: "dinner",
		eatenAt: Date.now() - daysAgo * DAY,
		dishes,
		eaterIds: ctx.memberIds,
	};
}

const home = (name: string) => ({ name, source: "home" as const });
const out = (name: string, restaurantName: string) => ({
	name,
	source: "out" as const,
	restaurantName,
});

async function dishId(householdId: string, name: string) {
	const [row] = await db
		.select({ id: schema.dishes.id })
		.from(schema.dishes)
		.where(
			and(
				eq(schema.dishes.householdId, householdId),
				eq(schema.dishes.name, name),
			),
		);
	return row?.id as string;
}

async function restaurantId(householdId: string, name: string) {
	const [row] = await db
		.select({ id: schema.restaurants.id })
		.from(schema.restaurants)
		.where(
			and(
				eq(schema.restaurants.householdId, householdId),
				eq(schema.restaurants.name, name),
			),
		);
	return row?.id as string;
}

describe("listNamesIn", () => {
	it("lists dishes A to Z with counts and last eaten", async () => {
		const { h, member } = await setup();
		await saveMeal(db, h, meal(h, [home("ramen"), home("Gyoza")], 3));
		const { mealId } = await saveMeal(db, h, meal(h, [home("Ramen")], 1));
		await saveMeal(db, h, meal(h, [home("Udon")], 2));

		const rows = await listNamesIn(db, member, { kind: "dish" });
		expect(rows.map((r) => [r.name, r.count])).toEqual([
			["Gyoza", 1],
			["ramen", 2],
			["Udon", 1],
		]);
		const [last] = await db
			.select({ eatenAt: schema.meals.eatenAt })
			.from(schema.meals)
			.where(eq(schema.meals.id, mealId));
		expect(rows[1].lastAt).toBe(last.eatenAt.getTime());
	});

	it("sorts by most eaten and filters by prefix", async () => {
		const { h, member } = await setup();
		await saveMeal(db, h, meal(h, [home("Pad thai"), home("Pho")], 3));
		await saveMeal(db, h, meal(h, [home("Pho")], 2));
		await saveMeal(db, h, meal(h, [home("Curry")], 1));

		const byCount = await listNamesIn(db, member, {
			kind: "dish",
			sort: "count",
		});
		expect(byCount[0].name).toBe("Pho");
		const ps = await listNamesIn(db, member, { kind: "dish", prefix: " P" });
		expect(ps.map((r) => r.name)).toEqual(["Pad thai", "Pho"]);
	});

	it("lists restaurants with meals eaten there", async () => {
		const { h, member } = await setup();
		await saveMeal(
			db,
			h,
			meal(h, [out("Ramen", "Ippudo"), out("Gyoza", "Ippudo")]),
		);
		await saveMeal(db, h, meal(h, [out("Ramen", "Ippudo")], 2));
		const rows = await listNamesIn(db, member, { kind: "restaurant" });
		expect(rows.map((r) => [r.name, r.count])).toEqual([["Ippudo", 2]]);
	});

	it("never shows another household's names", async () => {
		const { member } = await setup();
		const theirs = await addHousehold(db);
		await saveMeal(db, theirs, meal(theirs, [out("Secret", "Hidden")]));
		expect(await listNamesIn(db, member, { kind: "dish" })).toEqual([]);
		expect(await listNamesIn(db, member, { kind: "restaurant" })).toEqual([]);
	});
});

describe("renameIn", () => {
	it("renames a dish and History shows the new name", async () => {
		const { h, owner } = await setup();
		await saveMeal(db, h, meal(h, [home("Spag bol")]));
		const id = await dishId(h.householdId, "Spag bol");

		expect(
			await renameIn(db, owner, {
				kind: "dish",
				id,
				name: " Spaghetti  bolognese ",
			}),
		).toEqual({ ok: true });
		const page = await listMealsIn(db, h, {});
		expect(page.meals[0].dishes[0].name).toBe("Spaghetti  bolognese");
		const [row] = await db
			.select()
			.from(schema.dishes)
			.where(eq(schema.dishes.id, id));
		expect(row.normalizedName).toBe("spaghetti bolognese");
	});

	it("changes only how the name shows for a case change", async () => {
		const { h, owner } = await setup();
		await saveMeal(db, h, meal(h, [home("pho")]));
		const id = await dishId(h.householdId, "pho");
		await renameIn(db, owner, { kind: "dish", id, name: "Pho" });
		expect(await dishId(h.householdId, "Pho")).toBe(id);
	});

	it("returns the clashing entry and changes nothing", async () => {
		const { h, owner } = await setup();
		await saveMeal(db, h, meal(h, [home("Spag bol"), home("Bolognese")]));
		const spag = await dishId(h.householdId, "Spag bol");
		const bolo = await dishId(h.householdId, "Bolognese");

		expect(
			await renameIn(db, owner, { kind: "dish", id: spag, name: "bolognese" }),
		).toEqual({ ok: false, clash: { id: bolo, name: "Bolognese" } });
		expect(await dishId(h.householdId, "Spag bol")).toBe(spag);
	});

	it("is for owners only", async () => {
		const { h, member } = await setup();
		await saveMeal(db, h, meal(h, [home("Pho")]));
		const id = await dishId(h.householdId, "Pho");
		await expect(
			renameIn(db, member, { kind: "dish", id, name: "Phở" }),
		).rejects.toThrow(HouseholdError);
	});

	it("rejects another household's dish", async () => {
		const { owner } = await setup();
		const theirs = await addHousehold(db);
		await saveMeal(db, theirs, meal(theirs, [home("Pho")]));
		const id = await dishId(theirs.householdId, "Pho");
		await expect(
			renameIn(db, owner, { kind: "dish", id, name: "Mine now" }),
		).rejects.toThrow(NameError);
		expect(await dishId(theirs.householdId, "Pho")).toBe(id);
	});

	it("renames a restaurant and rejects empty names", async () => {
		const { h, owner } = await setup();
		await saveMeal(db, h, meal(h, [out("Ramen", "ippudo")]));
		const id = await restaurantId(h.householdId, "ippudo");
		await renameIn(db, owner, { kind: "restaurant", id, name: "Ippudo NY" });
		expect(await restaurantId(h.householdId, "Ippudo NY")).toBe(id);
		await expect(
			renameIn(db, owner, { kind: "restaurant", id, name: "   " }),
		).rejects.toThrow("Names can't be empty");
	});
});

describe("mergeIn for dishes", () => {
	it("moves meals to the kept dish and deletes the other", async () => {
		const { h, owner } = await setup();
		await saveMeal(db, h, meal(h, [home("Spag bol"), home("Salad")], 3));
		await saveMeal(db, h, meal(h, [home("Spaghetti bolognese")], 2));
		const from = await dishId(h.householdId, "Spag bol");
		const into = await dishId(h.householdId, "Spaghetti bolognese");

		const preview = await previewMergeIn(db, owner, {
			kind: "dish",
			fromId: from,
			intoId: into,
		});
		expect(preview).toMatchObject({
			from: { id: from, name: "Spag bol", meals: 1 },
			into: { id: into, name: "Spaghetti bolognese", meals: 1 },
			both: 0,
		});

		expect(
			await mergeIn(db, owner, { kind: "dish", fromId: from, intoId: into }),
		).toEqual({ moved: 1 });
		expect(await dishId(h.householdId, "Spag bol")).toBeUndefined();
		const page = await listMealsIn(db, h, { dishId: into });
		expect(page.meals).toHaveLength(2);
		// The older meal keeps its dish order.
		expect(page.meals[1].dishes.map((d) => d.name)).toEqual([
			"Spaghetti bolognese",
			"Salad",
		]);
		const [match] = await searchDishesIn(db, h, "spag");
		expect(match).toMatchObject({ id: into, count: 2 });
	});

	it("keeps the earlier row in a meal that had both", async () => {
		const { h, owner } = await setup();
		const { mealId } = await saveMeal(
			db,
			h,
			meal(h, [out("Bolognese", "Luigi's"), home("Spag bol"), home("Salad")]),
		);
		const from = await dishId(h.householdId, "Spag bol");
		const into = await dishId(h.householdId, "Bolognese");

		const preview = await previewMergeIn(db, owner, {
			kind: "dish",
			fromId: from,
			intoId: into,
		});
		expect(preview.both).toBe(1);
		await mergeIn(db, owner, { kind: "dish", fromId: from, intoId: into });

		const page = await listMealsIn(db, h, {});
		const m = page.meals.find((x) => x.id === mealId);
		expect(m?.dishes.map((d) => [d.name, d.source, d.restaurant])).toEqual([
			["Bolognese", "out", "Luigi's"],
			["Salad", "home", null],
		]);
	});

	it("keeps the earlier row when the merged-away dish came first", async () => {
		const { h, owner } = await setup();
		await saveMeal(db, h, meal(h, [home("Spag bol"), out("Bolognese", "X")]));
		const from = await dishId(h.householdId, "Spag bol");
		const into = await dishId(h.householdId, "Bolognese");
		await mergeIn(db, owner, { kind: "dish", fromId: from, intoId: into });
		const page = await listMealsIn(db, h, {});
		expect(
			page.meals[0].dishes.map((d) => [d.name, d.source, d.restaurant]),
		).toEqual([["Bolognese", "home", null]]);
	});

	it("is for owners only and checks both dishes", async () => {
		const { h, owner, member } = await setup();
		await saveMeal(db, h, meal(h, [home("A"), home("B")]));
		const a = await dishId(h.householdId, "A");
		const b = await dishId(h.householdId, "B");
		await expect(
			mergeIn(db, member, { kind: "dish", fromId: a, intoId: b }),
		).rejects.toThrow(HouseholdError);
		await expect(
			mergeIn(db, owner, { kind: "dish", fromId: a, intoId: a }),
		).rejects.toThrow("Pick a different one");

		const theirs = await addHousehold(db);
		await saveMeal(db, theirs, meal(theirs, [home("C")]));
		const c = await dishId(theirs.householdId, "C");
		await expect(
			mergeIn(db, owner, { kind: "dish", fromId: c, intoId: a }),
		).rejects.toThrow(NameError);
		await expect(
			mergeIn(db, owner, { kind: "dish", fromId: a, intoId: c }),
		).rejects.toThrow(NameError);
		expect(await dishId(theirs.householdId, "C")).toBe(c);
		expect(await dishId(h.householdId, "A")).toBe(a);
	});

	it("gives a clear message when a form still holds the merged dish", async () => {
		const { h, owner } = await setup();
		const { mealId } = await saveMeal(db, h, meal(h, [home("A"), home("B")]));
		const a = await dishId(h.householdId, "A");
		const b = await dishId(h.householdId, "B");
		await mergeIn(db, owner, { kind: "dish", fromId: a, intoId: b });

		await expect(
			saveMeal(db, h, meal(h, [{ dishId: a, source: "home" }])),
		).rejects.toThrow("renamed or merged");
		await expect(
			updateMealIn(db, h, {
				...meal(h, [{ dishId: a, source: "home" }]),
				mealId,
			}),
		).rejects.toThrow("renamed or merged");
		await expect(listMealsIn(db, h, { dishId: a })).rejects.toThrow(
			"merged into another dish",
		);
	});
});

describe("mergeIn for restaurants", () => {
	it("moves meals to the kept restaurant and deletes the other", async () => {
		const { h, owner } = await setup();
		await saveMeal(
			db,
			h,
			meal(h, [out("Ramen", "Ippudo NYC"), out("Gyoza", "Ippudo NYC")], 2),
		);
		await saveMeal(db, h, meal(h, [out("Ramen", "Ippudo")], 1));
		const from = await restaurantId(h.householdId, "Ippudo NYC");
		const into = await restaurantId(h.householdId, "Ippudo");

		const preview = await previewMergeIn(db, owner, {
			kind: "restaurant",
			fromId: from,
			intoId: into,
		});
		expect(preview).toMatchObject({
			from: { meals: 1 },
			into: { meals: 1 },
			both: 0,
		});
		expect(
			await mergeIn(db, owner, {
				kind: "restaurant",
				fromId: from,
				intoId: into,
			}),
		).toEqual({ moved: 1 });

		expect(await restaurantId(h.householdId, "Ippudo NYC")).toBeUndefined();
		const rows = await listNamesIn(db, owner, { kind: "restaurant" });
		expect(rows.map((r) => [r.name, r.count])).toEqual([["Ippudo", 2]]);
		const page = await listMealsIn(db, h, {});
		expect(page.meals[1].dishes.map((d) => d.restaurant)).toEqual([
			"Ippudo",
			"Ippudo",
		]);
	});
});
