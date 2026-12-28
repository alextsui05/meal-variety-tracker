// The Log meal form's working state, and the conversions between it, a saved
// meal (for editing) and the input the save functions take. Kept free of
// React so the mapping can be tested on its own.
import type { DishSource, MealType } from "./meal-constants";
import type { DishInput, LogMealInput } from "./meal-input";

/** A dish or restaurant: picked from the list (with id) or typed (no id). */
export type Picked = { id?: string; name: string };

export type DishChip = {
	key: string;
	dishId?: string;
	name: string;
	source: DishSource;
	restaurant: Picked;
};

export type MealDraft = {
	type: MealType;
	eatenAt: number;
	chips: DishChip[];
	/** We ate out: every dish is Out at sharedRestaurant. */
	ateOut: boolean;
	sharedRestaurant: Picked;
	eaterIds: string[];
};

/** The parts of a saved meal the form needs. */
export type SavedMeal = {
	type: MealType;
	eatenAt: number;
	dishes: {
		dishId: string;
		name: string;
		source: DishSource;
		restaurantId: string | null;
		restaurant: string | null;
	}[];
	eaters: { id: string }[];
};

let chipCounter = 0;
export function newChipKey(): string {
	chipCounter += 1;
	return `chip-${chipCounter}`;
}

function savedRestaurant(d: SavedMeal["dishes"][number]): Picked {
	return d.restaurantId && d.restaurant
		? { id: d.restaurantId, name: d.restaurant }
		: { name: "" };
}

/**
 * The form's starting state for editing a meal. When every dish was Out at
 * the same restaurant (or all Out with none named), it opens with We ate out
 * switched on, the way it was most likely logged.
 */
export function mealToDraft(meal: SavedMeal): MealDraft {
	const [first] = meal.dishes;
	const ateOut =
		meal.dishes.length > 0 &&
		meal.dishes.every(
			(d) => d.source === "out" && d.restaurantId === first.restaurantId,
		);
	return {
		type: meal.type,
		eatenAt: meal.eatenAt,
		chips: meal.dishes.map((d) => ({
			key: newChipKey(),
			dishId: d.dishId,
			name: d.name,
			source: d.source,
			restaurant: savedRestaurant(d),
		})),
		ateOut,
		sharedRestaurant: ateOut ? savedRestaurant(first) : { name: "" },
		eaterIds: meal.eaters.map((e) => e.id),
	};
}

function restaurantFields(r: Picked): Partial<DishInput> {
	if (r.id) return { restaurantId: r.id };
	const name = r.name.trim();
	return name ? { restaurantName: name } : {};
}

/** What Save sends, for logging or (with a meal id added) editing. */
export function draftToInput(draft: MealDraft): LogMealInput {
	const dishes: DishInput[] = draft.chips.map((c) => {
		const base = c.dishId ? { dishId: c.dishId } : { name: c.name };
		if (draft.ateOut) {
			return {
				...base,
				source: "out",
				...restaurantFields(draft.sharedRestaurant),
			};
		}
		return c.source === "out"
			? { ...base, source: "out", ...restaurantFields(c.restaurant) }
			: { ...base, source: "home" };
	});
	return {
		type: draft.type,
		eatenAt: draft.eatenAt,
		dishes,
		eaterIds: draft.eaterIds,
	};
}

/**
 * The form's starting state for Log again: the same dishes, Home or Out,
 * restaurants and meal type as a past meal, set to `now`. Eaters who have
 * left the household are dropped; if none are left, everyone currently in
 * the household is ticked, since a meal needs at least one eater.
 */
export function copyMealDraft(
	meal: SavedMeal,
	memberIds: string[],
	now: number,
): MealDraft {
	const draft = mealToDraft(meal);
	const members = new Set(memberIds);
	const eaterIds = draft.eaterIds.filter((id) => members.has(id));
	return {
		...draft,
		eatenAt: now,
		eaterIds: eaterIds.length > 0 ? eaterIds : [...memberIds],
	};
}
