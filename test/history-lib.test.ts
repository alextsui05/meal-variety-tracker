import { describe, expect, it } from "vitest";
import { dayLabel, eatersLine, groupByDay } from "#/lib/history-format";
import {
	copyMealDraft,
	draftToInput,
	mealToDraft,
	type SavedMeal,
} from "#/lib/meal-draft";
import {
	endOfLocalDate,
	historySearch,
	parseLocalDate,
	toLocalDate,
} from "#/lib/meal-input";
import { logMealSearch } from "#/lib/suggest-input";

const T0 = new Date(2026, 11, 20, 19, 0).getTime();

function saved(dishes: SavedMeal["dishes"]): SavedMeal {
	return { type: "dinner", eatenAt: T0, dishes, eaters: [{ id: "u1" }] };
}

const ramenOut = {
	dishId: "d1",
	name: "Ramen",
	source: "out" as const,
	restaurantId: "r1",
	restaurant: "Ippudo",
};

describe("mealToDraft and draftToInput", () => {
	it("opens with We ate out when every dish was Out at one restaurant", () => {
		const draft = mealToDraft(
			saved([ramenOut, { ...ramenOut, dishId: "d2", name: "Gyoza" }]),
		);
		expect(draft.ateOut).toBe(true);
		expect(draft.sharedRestaurant).toEqual({ id: "r1", name: "Ippudo" });
		expect(draftToInput(draft)).toEqual({
			type: "dinner",
			eatenAt: T0,
			dishes: [
				{ dishId: "d1", source: "out", restaurantId: "r1" },
				{ dishId: "d2", source: "out", restaurantId: "r1" },
			],
			eaterIds: ["u1"],
		});
	});

	it("keeps each dish's own source and restaurant when they differ", () => {
		const draft = mealToDraft(
			saved([
				ramenOut,
				{
					dishId: "d2",
					name: "Rice",
					source: "home",
					restaurantId: null,
					restaurant: null,
				},
			]),
		);
		expect(draft.ateOut).toBe(false);
		expect(draft.chips.map((c) => c.source)).toEqual(["out", "home"]);
		expect(draftToInput(draft).dishes).toEqual([
			{ dishId: "d1", source: "out", restaurantId: "r1" },
			{ dishId: "d2", source: "home" },
		]);
	});

	it("sends a typed dish and restaurant by name", () => {
		const input = draftToInput({
			type: "lunch",
			eatenAt: T0,
			chips: [
				{
					key: "k",
					name: "Pho",
					source: "out",
					restaurant: { name: " Pho 99 " },
				},
			],
			ateOut: false,
			sharedRestaurant: { name: "" },
			eaterIds: ["u1"],
		});
		expect(input.dishes).toEqual([
			{ name: "Pho", source: "out", restaurantName: "Pho 99" },
		]);
	});
});

describe("history formatting", () => {
	const now = new Date(2026, 11, 27, 12, 0);

	it("labels today, yesterday and older days", () => {
		expect(dayLabel(new Date(2026, 11, 27, 8).getTime(), now)).toBe("Today");
		expect(dayLabel(new Date(2026, 11, 26, 23).getTime(), now)).toBe(
			"Yesterday",
		);
		expect(dayLabel(new Date(2026, 11, 20).getTime(), now)).toMatch(/20/);
		expect(dayLabel(new Date(2025, 11, 20).getTime(), now)).toMatch(/2025/);
	});

	it("groups meals by local day in order", () => {
		const meals = [
			{ eatenAt: new Date(2026, 11, 27, 19).getTime() },
			{ eatenAt: new Date(2026, 11, 27, 8).getTime() },
			{ eatenAt: new Date(2026, 11, 25, 19).getTime() },
		];
		const groups = groupByDay(meals, now);
		expect(groups.map((g) => g.meals.length)).toEqual([2, 1]);
		expect(groups[0].label).toBe("Today");
	});

	it("names who ate only when it wasn't everyone", () => {
		const alex = { id: "a", name: "Alex" };
		const sam = { id: "s", name: "Sam" };
		const kim = { id: "k", name: "Kim" };
		expect(eatersLine([alex, sam], ["a", "s"])).toBeNull();
		expect(eatersLine([alex], ["a", "s"])).toBe("Alex ate");
		expect(eatersLine([alex, sam], ["a", "s", "k"])).toBe("Alex and Sam ate");
		expect(eatersLine([alex, sam, kim], ["a"])).toBe("Alex, Sam and Kim ate");
	});
});

describe("History date jump", () => {
	it("reads YYYY-MM-DD as local midnight and rejects anything else", () => {
		expect(parseLocalDate("2026-12-20")?.getTime()).toBe(
			new Date(2026, 11, 20).getTime(),
		);
		for (const bad of [
			"2026-02-30",
			"2026-13-01",
			"26-12-20",
			"",
			"1999-12-31",
			"2026-12-20T00:00",
		]) {
			expect(parseLocalDate(bad)).toBeNull();
		}
	});

	it("turns a date into the start of the next day, and a time back into a date", () => {
		expect(endOfLocalDate("2026-12-31")).toBe(new Date(2027, 0, 1).getTime());
		expect(endOfLocalDate("nope")).toBeUndefined();
		expect(toLocalDate(T0)).toBe("2026-12-20");
		expect(toLocalDate(new Date(2026, 0, 5, 23, 59).getTime())).toBe(
			"2026-01-05",
		);
	});

	it("drops bad History search params instead of failing the page", () => {
		expect(
			historySearch.parse({
				date: "2026-02-30",
				source: "takeout",
				restaurant: "",
			}),
		).toEqual({});
		expect(
			historySearch.parse({
				date: "2026-12-20",
				source: "out",
				restaurant: "r1",
			}),
		).toEqual({ date: "2026-12-20", source: "out", restaurant: "r1" });
	});
});

describe("Log again", () => {
	const NOW = new Date(2026, 11, 27, 18, 30).getTime();
	const homeRice = {
		dishId: "d3",
		name: "Rice",
		source: "home" as const,
		restaurantId: null,
		restaurant: null,
	};

	it("copies dishes, Home or Out, restaurants and type, set to now", () => {
		const meal: SavedMeal = {
			...saved([ramenOut, homeRice]),
			eaters: [{ id: "u1" }, { id: "u2" }],
		};
		const draft = copyMealDraft(meal, ["u1", "u2"], NOW);
		expect(draft.type).toBe("dinner");
		expect(draft.eatenAt).toBe(NOW);
		expect(draft.ateOut).toBe(false);
		expect(draft.eaterIds).toEqual(["u1", "u2"]);
		expect(draftToInput(draft)).toEqual({
			type: "dinner",
			eatenAt: NOW,
			dishes: [
				{ dishId: "d1", source: "out", restaurantId: "r1" },
				{ dishId: "d3", source: "home" },
			],
			eaterIds: ["u1", "u2"],
		});
	});

	it("keeps We ate out for a meal eaten out at one restaurant", () => {
		const draft = copyMealDraft(
			saved([ramenOut, { ...ramenOut, dishId: "d2", name: "Gyoza" }]),
			["u1"],
			NOW,
		);
		expect(draft.ateOut).toBe(true);
		expect(draft.sharedRestaurant).toEqual({ id: "r1", name: "Ippudo" });
	});

	it("gives the copied dishes new chip keys", () => {
		const meal = saved([ramenOut]);
		const a = copyMealDraft(meal, ["u1"], NOW);
		const b = copyMealDraft(meal, ["u1"], NOW);
		expect(a.chips[0].key).not.toBe(b.chips[0].key);
	});

	it("drops eaters who have left the household", () => {
		const meal: SavedMeal = {
			...saved([homeRice]),
			eaters: [{ id: "u1" }, { id: "gone" }],
		};
		expect(copyMealDraft(meal, ["u1", "u2"], NOW).eaterIds).toEqual(["u1"]);
	});

	it("ticks everyone in the household when every eater has left", () => {
		const meal: SavedMeal = {
			...saved([homeRice]),
			eaters: [{ id: "gone" }],
		};
		expect(copyMealDraft(meal, ["u1", "u2"], NOW).eaterIds).toEqual([
			"u1",
			"u2",
		]);
	});

	it("reads the again search param and drops a bad one", () => {
		expect(logMealSearch.parse({ again: "m1" })).toEqual({ again: "m1" });
		expect(logMealSearch.parse({ again: "" })).toEqual({});
	});
});
