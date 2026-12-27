// App tables from the meal variety tracker spec. Every row belongs to a
// household, and every query is scoped by the active household's id.
import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth-schema";

export * from "./auth-schema";

const ts = (name: string) => integer(name, { mode: "timestamp_ms" });

export const MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack"] as const;
export type MealType = (typeof MEAL_TYPES)[number];

export const DISH_SOURCES = ["home", "out"] as const;
export type DishSource = (typeof DISH_SOURCES)[number];

export const HOUSEHOLD_ROLES = ["owner", "member"] as const;
export type HouseholdRole = (typeof HOUSEHOLD_ROLES)[number];

export const households = sqliteTable("households", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	// Days a dish is skipped by recommendations after it was eaten.
	recentSkipDays: integer("recent_skip_days").notNull().default(7),
	createdAt: ts("created_at").notNull(),
});

export const householdMembers = sqliteTable(
	"household_members",
	{
		householdId: text("household_id")
			.notNull()
			.references(() => households.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		role: text("role", { enum: HOUSEHOLD_ROLES }).notNull(),
		joinedAt: ts("joined_at").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.householdId, t.userId] }),
		index("hm_user").on(t.userId),
	],
);

export const householdInvites = sqliteTable(
	"household_invites",
	{
		id: text("id").primaryKey(),
		householdId: text("household_id")
			.notNull()
			.references(() => households.id, { onDelete: "cascade" }),
		token: text("token").notNull().unique(),
		createdBy: text("created_by")
			.notNull()
			.references(() => user.id),
		expiresAt: ts("expires_at").notNull(),
		acceptedBy: text("accepted_by").references(() => user.id),
		acceptedAt: ts("accepted_at"),
	},
	(t) => [index("hi_household").on(t.householdId)],
);

export const dishes = sqliteTable(
	"dishes",
	{
		id: text("id").primaryKey(),
		householdId: text("household_id")
			.notNull()
			.references(() => households.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		normalizedName: text("normalized_name").notNull(),
		createdAt: ts("created_at").notNull(),
	},
	(t) => [uniqueIndex("dishes_hh_name").on(t.householdId, t.normalizedName)],
);

export const restaurants = sqliteTable(
	"restaurants",
	{
		id: text("id").primaryKey(),
		householdId: text("household_id")
			.notNull()
			.references(() => households.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		normalizedName: text("normalized_name").notNull(),
		createdAt: ts("created_at").notNull(),
	},
	(t) => [
		uniqueIndex("restaurants_hh_name").on(t.householdId, t.normalizedName),
	],
);

export const meals = sqliteTable(
	"meals",
	{
		id: text("id").primaryKey(),
		householdId: text("household_id")
			.notNull()
			.references(() => households.id, { onDelete: "cascade" }),
		type: text("type", { enum: MEAL_TYPES }).notNull(),
		// The time the person says they ate, not the save time.
		eatenAt: ts("eaten_at").notNull(),
		loggedBy: text("logged_by")
			.notNull()
			.references(() => user.id),
		createdAt: ts("created_at").notNull(),
	},
	(t) => [index("meals_hh_type_time").on(t.householdId, t.type, t.eatenAt)],
);

export const mealDishes = sqliteTable(
	"meal_dishes",
	{
		id: text("id").primaryKey(),
		mealId: text("meal_id")
			.notNull()
			.references(() => meals.id, { onDelete: "cascade" }),
		dishId: text("dish_id")
			.notNull()
			.references(() => dishes.id),
		source: text("source", { enum: DISH_SOURCES }).notNull(),
		restaurantId: text("restaurant_id").references(() => restaurants.id),
	},
	(t) => [
		index("md_meal").on(t.mealId),
		index("md_dish").on(t.dishId),
		index("md_rest").on(t.restaurantId),
		// A restaurant is only recorded for eat-out dishes.
		check(
			"md_restaurant_only_when_out",
			sql`${t.restaurantId} IS NULL OR ${t.source} = 'out'`,
		),
	],
);

export const mealEaters = sqliteTable(
	"meal_eaters",
	{
		mealId: text("meal_id")
			.notNull()
			.references(() => meals.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
	},
	(t) => [
		primaryKey({ columns: [t.mealId, t.userId] }),
		index("me_user").on(t.userId),
	],
);
