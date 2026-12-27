// Ranking for the Suggest page. Pure functions over per-dish stats, so the
// rules can be tested without a database. The server function gathers the
// stats and calls rankSuggestions.

/** How many picks the Suggest page shows. */
export const SUGGESTION_COUNT = 5;
/** Picks are drawn at random from this many of the best-scored dishes. */
export const SUGGESTION_POOL = 10;

const DAY_MS = 24 * 60 * 60 * 1000;

export const SUGGEST_SCOPES = ["household", "me"] as const;
export type SuggestScope = (typeof SUGGEST_SCOPES)[number];

/** One dish's history within the chosen scope (household or me). */
export type DishStats = {
	dishId: string;
	name: string;
	/** Most recent meal of any type with this dish, in ms. */
	lastAt: number;
	/** Meals of the chosen type with this dish. */
	typeCount: number;
	/** Meals of any type with this dish. */
	totalCount: number;
};

export type RankedDish = DishStats & {
	score: number;
	/** True when the dish was never eaten at the chosen meal type. */
	fromOtherMeals: boolean;
};

export type RankResult = {
	picks: RankedDish[];
	/** Dishes the picks were drawn from; Shuffle helps only when above picks. */
	poolSize: number;
	/** Dishes left out because they were eaten within the skip window. */
	skippedRecent: number;
};

/**
 * Days since last eaten × (1 + ln(1 + times eaten)), so a forgotten favorite
 * beats a one-off of the same age.
 */
export function scoreDish(lastAt: number, timesEaten: number, now: number) {
	const days = Math.max(0, now - lastAt) / DAY_MS;
	return days * (1 + Math.log(1 + timesEaten));
}

/** A small seeded random generator (mulberry32), returning [0, 1). */
export function seededRandom(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function byScore(a: RankedDish, b: RankedDish) {
	return (
		b.score - a.score ||
		a.lastAt - b.lastAt ||
		a.name.localeCompare(b.name) ||
		a.dishId.localeCompare(b.dishId)
	);
}

/** Picks `n` items at random, kept in their original order. */
function draw<T>(items: T[], n: number, rng: () => number): T[] {
	if (items.length <= n) return items;
	const idx = items.map((_, i) => i);
	for (let i = 0; i < n; i++) {
		const j = i + Math.floor(rng() * (idx.length - i));
		[idx[i], idx[j]] = [idx[j], idx[i]];
	}
	return idx
		.slice(0, n)
		.sort((a, b) => a - b)
		.map((i) => items[i]);
}

/**
 * Skips dishes eaten in the last `skipDays` days (at any meal type), scores
 * the rest, and draws `count` picks from the top `pool`. When fewer than
 * `count` dishes were ever eaten at the chosen type, the rest are filled from
 * dishes eaten only at other types, marked fromOtherMeals.
 */
export function rankSuggestions(
	rows: DishStats[],
	opts: {
		now: number;
		skipDays: number;
		rng: () => number;
		count?: number;
		pool?: number;
	},
): RankResult {
	const count = opts.count ?? SUGGESTION_COUNT;
	const pool = Math.max(count, opts.pool ?? SUGGESTION_POOL);
	const cutoff = opts.now - opts.skipDays * DAY_MS;

	const fresh = rows.filter((r) => r.lastAt <= cutoff);
	const skippedRecent = rows.length - fresh.length;

	const main: RankedDish[] = [];
	const other: RankedDish[] = [];
	for (const r of fresh) {
		if (r.typeCount > 0) {
			main.push({
				...r,
				score: scoreDish(r.lastAt, r.typeCount, opts.now),
				fromOtherMeals: false,
			});
		} else {
			other.push({
				...r,
				score: scoreDish(r.lastAt, r.totalCount, opts.now),
				fromOtherMeals: true,
			});
		}
	}
	main.sort(byScore);
	other.sort(byScore);

	if (main.length >= count) {
		const top = main.slice(0, pool);
		return {
			picks: draw(top, count, opts.rng),
			poolSize: top.length,
			skippedRecent,
		};
	}
	const otherTop = other.slice(0, pool - main.length);
	return {
		picks: [...main, ...draw(otherTop, count - main.length, opts.rng)],
		poolSize: main.length + otherTop.length,
		skippedRecent,
	};
}
