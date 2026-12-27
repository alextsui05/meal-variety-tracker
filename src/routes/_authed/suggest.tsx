import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AppNav } from "#/components/AppNav";
import { lastHadLine } from "#/lib/last-had";
import {
	MEAL_TYPE_LABELS,
	MEAL_TYPES,
	type MealType,
} from "#/lib/meal-constants";
import { defaultMealType } from "#/lib/meal-type";
import type { SuggestScope } from "#/lib/suggest";
import { getRecommendations } from "#/server/suggest";

export const Route = createFileRoute("/_authed/suggest")({
	component: SuggestPage,
});

const newSeed = () => Math.floor(Math.random() * 0x100000000);

function SuggestPage() {
	const { session } = Route.useRouteContext();
	const householdId = session.household?.id;
	// The meal type comes from the device's clock, so it is set after mount
	// rather than during server rendering.
	const [mealType, setMealType] = useState<MealType | null>(null);
	const [scope, setScope] = useState<SuggestScope>("household");
	const [seed, setSeed] = useState(newSeed);

	useEffect(() => {
		setMealType((t) => t ?? defaultMealType(new Date()));
	}, []);

	const suggestions = useQuery({
		queryKey: ["suggestions", householdId, scope, mealType, seed],
		queryFn: () =>
			getRecommendations({
				data: { mealType: mealType as MealType, scope, seed },
			}),
		enabled: Boolean(householdId && mealType),
		placeholderData: keepPreviousData,
	});
	const data = suggestions.data;

	return (
		<main className="mx-auto max-w-md p-4 pb-16">
			<AppNav />
			<header>
				<h1 className="text-2xl font-semibold">Suggest a dish</h1>
				{session.household && (
					<p className="text-sm text-gray-600">{session.household.name}</p>
				)}
			</header>

			{!householdId ? (
				<p className="mt-6">
					You aren't in a household yet. Sign out and back in to set one up.
				</p>
			) : (
				<>
					<div
						role="tablist"
						aria-label="Meal"
						className="mt-4 grid grid-cols-4 gap-1"
					>
						{MEAL_TYPES.map((t) => (
							<button
								key={t}
								type="button"
								role="tab"
								aria-selected={mealType === t}
								className={`rounded border px-2 py-2 text-sm ${
									mealType === t ? "border-gray-900 bg-gray-900 text-white" : ""
								}`}
								onClick={() => setMealType(t)}
							>
								{MEAL_TYPE_LABELS[t]}
							</button>
						))}
					</div>

					{data && data.memberCount > 1 && (
						<fieldset className="mt-3">
							<legend className="sr-only">Suggest for</legend>
							<div className="inline-flex overflow-hidden rounded border text-sm">
								{(
									[
										["household", "Household"],
										["me", "Just me"],
									] as const
								).map(([value, label]) => (
									<button
										key={value}
										type="button"
										aria-pressed={scope === value}
										className={`px-3 py-1 ${
											scope === value ? "bg-gray-900 text-white" : ""
										}`}
										onClick={() => setScope(value)}
									>
										{label}
									</button>
								))}
							</div>
						</fieldset>
					)}

					{!mealType || (suggestions.isPending && !data) ? (
						<p className="mt-6 text-gray-600">Loading…</p>
					) : suggestions.isError ? (
						<p className="mt-6 text-red-700">Couldn't load suggestions.</p>
					) : data && data.picks.length === 0 ? (
						<EmptyState
							skippedRecent={data.skippedRecent}
							skipDays={data.skipDays}
						/>
					) : data ? (
						<>
							<ul className="mt-4 space-y-2" aria-busy={suggestions.isFetching}>
								{data.picks.map((p) => (
									<li
										key={p.dishId}
										className="flex items-start justify-between gap-2 rounded border p-3"
									>
										<div>
											<p className="font-medium">
												{p.name}
												{p.fromOtherMeals && (
													<span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs font-normal text-gray-600">
														from other meals
													</span>
												)}
											</p>
											<p className="text-sm text-gray-700">{lastHadLine(p)}</p>
										</div>
										<Link
											to="/"
											search={{ dish: p.dishId, type: data.mealType }}
											className="shrink-0 rounded border px-2 py-1 text-sm"
										>
											Log this
										</Link>
									</li>
								))}
							</ul>
							{data.canShuffle && (
								<button
									type="button"
									className="mt-4 w-full rounded border px-3 py-2 disabled:opacity-40"
									disabled={suggestions.isFetching}
									onClick={() => setSeed(newSeed())}
								>
									Shuffle
								</button>
							)}
						</>
					) : null}
				</>
			)}
		</main>
	);
}

function EmptyState({
	skippedRecent,
	skipDays,
}: {
	skippedRecent: number;
	skipDays: number;
}) {
	if (skippedRecent > 0) {
		return (
			<p className="mt-6 text-gray-700">
				Everything logged here was eaten in the last {skipDays} days. Check back
				in a few days.
			</p>
		);
	}
	return (
		<p className="mt-6 text-gray-700">
			Nothing logged yet.{" "}
			<Link to="/" search={{}} className="underline">
				Log a few meals
			</Link>{" "}
			and suggestions show up here.
		</p>
	);
}
