// Value lists shared by the schema, input validation and the UI. Kept apart
// from the Drizzle schema so the client bundle doesn't pull in table code.

export const MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack"] as const;
export type MealType = (typeof MEAL_TYPES)[number];

export const DISH_SOURCES = ["home", "out"] as const;
export type DishSource = (typeof DISH_SOURCES)[number];

export const HOUSEHOLD_ROLES = ["owner", "member"] as const;
export type HouseholdRole = (typeof HOUSEHOLD_ROLES)[number];

export const MEAL_TYPE_LABELS: Record<MealType, string> = {
	breakfast: "Breakfast",
	lunch: "Lunch",
	dinner: "Dinner",
	snack: "Snack",
};

/** Most dishes one meal can hold. Keeps the save batch small. */
export const MAX_DISHES_PER_MEAL = 20;
/** Longest dish or restaurant name, after trimming. */
export const MAX_NAME_LENGTH = 80;
/** How many autocomplete matches to return. */
export const SEARCH_LIMIT = 8;
