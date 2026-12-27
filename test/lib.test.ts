import { describe, expect, it } from "vitest";
import { logMealInput, searchInput } from "#/lib/meal-input";
import { defaultMealType } from "#/lib/meal-type";
import { normalizeName } from "#/lib/normalize";

const at = (h: number, m: number) => new Date(2026, 11, 27, h, m);

describe("defaultMealType", () => {
	it.each([
		[0, 0, "breakfast"],
		[10, 29, "breakfast"],
		[10, 30, "lunch"],
		[14, 59, "lunch"],
		[15, 0, "snack"],
		[16, 59, "snack"],
		[17, 0, "dinner"],
		[23, 59, "dinner"],
	])("%i:%i is %s", (h, m, expected) => {
		expect(defaultMealType(at(h, m))).toBe(expected);
	});
});

describe("normalizeName", () => {
	it("trims, lowercases and collapses spaces", () => {
		expect(normalizeName("  Tonkotsu   RAMEN ")).toBe("tonkotsu ramen");
	});
});

describe("logMealInput", () => {
	const base = {
		type: "lunch",
		eatenAt: Date.now(),
		dishes: [{ name: "Ramen", source: "home" }],
		eaterIds: ["u1"],
	} as const;

	it("accepts a plain meal", () => {
		expect(logMealInput.safeParse(base).success).toBe(true);
	});

	it("requires at least one eater", () => {
		const r = logMealInput.safeParse({ ...base, eaterIds: [] });
		expect(r.success).toBe(false);
		expect(r.error?.issues[0]?.message).toBe(
			"Tick at least one person who ate",
		);
	});

	it("requires at least one dish and at most 20", () => {
		expect(logMealInput.safeParse({ ...base, dishes: [] }).success).toBe(false);
		const many = Array.from({ length: 21 }, (_, i) => ({
			name: `Dish ${i}`,
			source: "home" as const,
		}));
		expect(logMealInput.safeParse({ ...base, dishes: many }).success).toBe(
			false,
		);
	});

	it("rejects a restaurant on a home dish", () => {
		const r = logMealInput.safeParse({
			...base,
			dishes: [{ name: "Ramen", source: "home", restaurantName: "Ippudo" }],
		});
		expect(r.success).toBe(false);
	});

	it("rejects a dish with no name or id, and blank or long names", () => {
		for (const dish of [
			{ source: "home" },
			{ name: "   ", source: "home" },
			{ name: "x".repeat(81), source: "home" },
		]) {
			expect(logMealInput.safeParse({ ...base, dishes: [dish] }).success).toBe(
				false,
			);
		}
	});

	it("rejects times before 2000 or more than a day ahead", () => {
		expect(
			logMealInput.safeParse({ ...base, eatenAt: Date.UTC(1999, 11, 31) })
				.success,
		).toBe(false);
		expect(
			logMealInput.safeParse({ ...base, eatenAt: Date.now() + 2 * 86_400_000 })
				.success,
		).toBe(false);
	});

	it("search prefix defaults to empty", () => {
		expect(searchInput.parse({})).toEqual({ prefix: "" });
	});
});
