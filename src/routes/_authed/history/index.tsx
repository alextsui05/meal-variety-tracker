import {
	useInfiniteQuery,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { AppNav } from "#/components/AppNav";
import { Combobox } from "#/components/Combobox";
import { invalidateMealQueries } from "#/components/LogMealForm";
import { useNameSearch } from "#/components/name-search";
import { takeFlash } from "#/lib/flash";
import { dayLabel, eatersLine, groupByDay } from "#/lib/history-format";
import {
	type DishSource,
	MEAL_TYPE_LABELS,
	MEAL_TYPES,
	type MealType,
} from "#/lib/meal-constants";
import {
	endOfLocalDate,
	type HistorySearch,
	historySearch,
	parseLocalDate,
	toLocalDate,
} from "#/lib/meal-input";
import { deleteMeal, listMeals } from "#/server/meals";
import type { HistoryDish, HistoryMeal } from "#/server/meals.server";

export const Route = createFileRoute("/_authed/history/")({
	validateSearch: historySearch,
	component: HistoryPage,
});

function describeDish(d: HistoryDish): string {
	if (d.source === "home") return d.name;
	return d.restaurant ? `${d.name} (${d.restaurant})` : `${d.name} (out)`;
}

function HistoryPage() {
	const { session } = Route.useRouteContext();
	const search = Route.useSearch();
	const navigate = useNavigate({ from: Route.fullPath });
	const householdId = session.household?.id;
	const [notice, setNotice] = useState(takeFlash);

	const filters = {
		type: search.type,
		dishId: search.dish,
		source: search.source,
		restaurantId: search.restaurant,
		mine: search.mine ?? false,
		before: search.date ? endOfLocalDate(search.date) : undefined,
	};
	const filtered = Boolean(
		search.type ||
			search.dish ||
			search.source ||
			search.restaurant ||
			search.mine ||
			search.date,
	);

	const history = useInfiniteQuery({
		queryKey: ["history", householdId, filters],
		queryFn: ({ pageParam }) =>
			listMeals({ data: { ...filters, cursor: pageParam } }),
		initialPageParam: undefined as string | undefined,
		getNextPageParam: (last) => last.nextCursor ?? undefined,
		enabled: Boolean(householdId),
		retry: false,
	});
	const firstPage = history.data?.pages[0];
	const memberIds = firstPage?.memberIds ?? [];
	const meals = history.data?.pages.flatMap((p) => p.meals) ?? [];

	function setFilters(patch: Partial<HistorySearch>) {
		setNotice(null);
		navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
	}

	return (
		<main className="mx-auto max-w-md p-4 pb-16">
			<AppNav />
			<header>
				<h1 className="text-2xl font-semibold">History</h1>
			</header>

			{!householdId ? (
				<p className="mt-6">
					You aren't in a household yet. Sign out and back in to set one up.
				</p>
			) : (
				<>
					<Filters
						householdId={householdId}
						search={search}
						dishName={firstPage?.dish?.name}
						restaurantName={firstPage?.restaurant?.name}
						showMine={memberIds.length > 1 || Boolean(search.mine)}
						onChange={setFilters}
					/>

					{notice && (
						<output className="mt-4 block rounded bg-green-50 p-2 text-sm">
							{notice}
						</output>
					)}

					{history.isPending ? (
						<p className="mt-6 text-gray-600">Loading…</p>
					) : history.isError ? (
						<div className="mt-6 space-y-2">
							<p className="text-red-700">
								{history.error instanceof Error
									? history.error.message
									: "Couldn't load your meals."}
							</p>
							{filtered && <ClearFilters onClick={() => clearAll()} />}
						</div>
					) : meals.length === 0 ? (
						filtered ? (
							<div className="mt-6 space-y-2">
								<p className="text-gray-600">
									{search.date
										? "No meals match these filters on or before that date."
										: "No meals match these filters."}
								</p>
								<ClearFilters onClick={() => clearAll()} />
							</div>
						) : (
							<p className="mt-6 text-gray-600">
								No meals yet.{" "}
								<Link to="/" search={{}} className="underline">
									Log your first meal
								</Link>
								.
							</p>
						)
					) : (
						<>
							{search.date && (
								<DateNote
									date={search.date}
									firstMealAt={meals[0].eatenAt}
									onNewest={() => setFilters({ date: undefined })}
								/>
							)}
							<MealList
								householdId={householdId}
								meals={meals}
								memberIds={memberIds}
								search={search}
								onDeleted={() => setNotice("Meal deleted.")}
							/>
							{history.hasNextPage && (
								<button
									type="button"
									className="mt-4 w-full rounded border px-3 py-2 text-sm disabled:opacity-40"
									disabled={history.isFetchingNextPage}
									onClick={() => history.fetchNextPage()}
								>
									{history.isFetchingNextPage ? "Loading…" : "Show more"}
								</button>
							)}
						</>
					)}
				</>
			)}
		</main>
	);

	function clearAll() {
		setFilters({
			type: undefined,
			dish: undefined,
			source: undefined,
			restaurant: undefined,
			mine: undefined,
			date: undefined,
		});
	}
}

/**
 * Above a list that starts at a jumped-to date: says when that day had no
 * meals, and offers the way back to the newest.
 */
function DateNote({
	date,
	firstMealAt,
	onNewest,
}: {
	date: string;
	firstMealAt: number;
	onNewest: () => void;
}) {
	const day = parseLocalDate(date);
	const landed = toLocalDate(firstMealAt) === date;
	return (
		<div className="mt-4 flex items-center justify-between gap-2 text-sm">
			<p className="text-gray-600">
				{landed || !day
					? "Showing meals from this day back."
					: `Nothing logged on ${dayLabel(day.getTime())}. Showing earlier meals.`}
			</p>
			<button type="button" className="shrink-0 underline" onClick={onNewest}>
				Back to newest
			</button>
		</div>
	);
}

function ClearFilters({ onClick }: { onClick: () => void }) {
	return (
		<button
			type="button"
			className="rounded border px-3 py-1 text-sm"
			onClick={onClick}
		>
			Clear filters
		</button>
	);
}

function Filters({
	householdId,
	search,
	dishName,
	restaurantName,
	showMine,
	onChange,
}: {
	householdId: string;
	search: HistorySearch;
	dishName?: string;
	restaurantName?: string;
	showMine: boolean;
	onChange: (patch: Partial<HistorySearch>) => void;
}) {
	const [dishText, setDishText] = useState("");
	const dishSearch = useNameSearch("dish", householdId, dishText, !search.dish);
	const [restaurantText, setRestaurantText] = useState("");
	const showRestaurant = search.source !== "home";
	const restaurantSearch = useNameSearch(
		"restaurant",
		householdId,
		restaurantText,
		showRestaurant && !search.restaurant,
	);
	const chip = (active: boolean) =>
		`rounded border px-2 py-1 text-sm ${
			active ? "border-gray-900 bg-gray-900 text-white" : ""
		}`;
	const typeOptions: (MealType | undefined)[] = [undefined, ...MEAL_TYPES];
	const sourceOptions: { label: string; source?: DishSource }[] = [
		{ label: "Home or out" },
		{ label: "Home", source: "home" },
		{ label: "Out", source: "out" },
	];

	return (
		<section aria-label="Filters" className="mt-4 space-y-3">
			<div className="flex flex-wrap gap-1">
				{typeOptions.map((t) => (
					<button
						key={t ?? "all"}
						type="button"
						aria-pressed={search.type === t}
						className={chip(search.type === t)}
						onClick={() => onChange({ type: t })}
					>
						{t ? MEAL_TYPE_LABELS[t] : "All"}
					</button>
				))}
			</div>

			<div className="flex flex-wrap gap-1">
				{sourceOptions.map((o) => (
					<button
						key={o.label}
						type="button"
						aria-pressed={search.source === o.source}
						className={chip(search.source === o.source)}
						onClick={() =>
							onChange(
								// A restaurant only goes with eat-out dishes.
								o.source === "home"
									? { source: o.source, restaurant: undefined }
									: { source: o.source },
							)
						}
					>
						{o.label}
					</button>
				))}
			</div>

			{search.dish ? (
				<div className="flex items-center gap-2 text-sm">
					<span className="text-gray-600">Dish:</span>
					<span className="rounded bg-gray-100 px-2 py-1 font-medium">
						{dishName ?? "…"}
					</span>
					<button
						type="button"
						aria-label="Clear dish filter"
						className="px-1 text-gray-500"
						onClick={() => onChange({ dish: undefined })}
					>
						×
					</button>
				</div>
			) : (
				<Combobox
					label="Dish"
					placeholder="Any dish"
					value={dishText}
					onValueChange={setDishText}
					options={dishSearch.options}
					loading={dishSearch.loading}
					onPick={(p) => {
						if (!p.id) return;
						setDishText("");
						onChange({ dish: p.id });
					}}
				/>
			)}

			{showRestaurant &&
				(search.restaurant ? (
					<div className="flex items-center gap-2 text-sm">
						<span className="text-gray-600">Restaurant:</span>
						<span className="rounded bg-gray-100 px-2 py-1 font-medium">
							{restaurantName ?? "…"}
						</span>
						<button
							type="button"
							aria-label="Clear restaurant filter"
							className="px-1 text-gray-500"
							onClick={() => onChange({ restaurant: undefined })}
						>
							×
						</button>
					</div>
				) : (
					<Combobox
						label="Restaurant"
						placeholder="Any restaurant"
						value={restaurantText}
						onValueChange={setRestaurantText}
						options={restaurantSearch.options}
						loading={restaurantSearch.loading}
						onPick={(p) => {
							if (!p.id) return;
							setRestaurantText("");
							onChange({ restaurant: p.id, source: "out" });
						}}
					/>
				))}

			<label className="flex items-center gap-2 text-sm">
				<span className="text-gray-600">Jump to date</span>
				<input
					type="date"
					className="rounded border px-2 py-1"
					value={search.date ?? ""}
					max={toLocalDate(Date.now())}
					onChange={(e) => {
						const value = e.currentTarget.value;
						if (!value) onChange({ date: undefined });
						else if (parseLocalDate(value)) onChange({ date: value });
					}}
				/>
			</label>

			{showMine && (
				<div className="flex overflow-hidden rounded border text-sm w-fit">
					{[
						{ label: "Everyone", mine: undefined },
						{ label: "Just me", mine: true as const },
					].map((o) => (
						<button
							key={o.label}
							type="button"
							aria-pressed={search.mine === o.mine}
							className={`px-3 py-1 ${
								search.mine === o.mine ? "bg-gray-900 text-white" : ""
							}`}
							onClick={() => onChange({ mine: o.mine })}
						>
							{o.label}
						</button>
					))}
				</div>
			)}
		</section>
	);
}

function MealList({
	householdId,
	meals,
	memberIds,
	search,
	onDeleted,
}: {
	householdId: string;
	meals: HistoryMeal[];
	memberIds: string[];
	search: HistorySearch;
	onDeleted: () => void;
}) {
	const queryClient = useQueryClient();
	const remove = useMutation({
		mutationFn: (mealId: string) => deleteMeal({ data: { mealId } }),
		onSuccess: onDeleted,
		onSettled: () => invalidateMealQueries(queryClient, householdId),
	});

	return (
		<div className="mt-6 space-y-6">
			{remove.isError && (
				<p role="alert" className="text-sm text-red-700">
					{remove.error instanceof Error
						? remove.error.message
						: "Couldn't delete that meal."}
				</p>
			)}
			{groupByDay(meals).map((day) => (
				<section key={day.key}>
					<h2 className="text-sm font-semibold text-gray-600">{day.label}</h2>
					<ul className="mt-1 divide-y">
						{day.meals.map((m) => {
							const who = eatersLine(m.eaters, memberIds);
							return (
								<li
									key={m.id}
									className="flex items-start justify-between gap-2 py-2"
								>
									<div>
										<p className="text-sm font-medium">
											{MEAL_TYPE_LABELS[m.type]} ·{" "}
											{new Date(m.eatenAt).toLocaleTimeString(undefined, {
												hour: "numeric",
												minute: "2-digit",
											})}
										</p>
										<p className="text-sm text-gray-700">
											{m.dishes.map(describeDish).join(", ")}
										</p>
										{who && <p className="text-xs text-gray-500">{who}</p>}
									</div>
									<div className="flex shrink-0 gap-3">
										<Link
											to="/"
											search={{ again: m.id }}
											className="text-sm text-gray-600 underline"
										>
											Log again
										</Link>
										<Link
											to="/history/$mealId"
											params={{ mealId: m.id }}
											search={search}
											className="text-sm text-gray-600 underline"
										>
											Edit
										</Link>
										<button
											type="button"
											className="text-sm text-gray-600 underline disabled:opacity-40"
											disabled={remove.isPending && remove.variables === m.id}
											onClick={() => {
												if (window.confirm("Delete this meal?")) {
													remove.mutate(m.id);
												}
											}}
										>
											Delete
										</button>
									</div>
								</li>
							);
						})}
					</ul>
				</section>
			))}
		</div>
	);
}
