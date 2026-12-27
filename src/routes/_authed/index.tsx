import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	useNavigate,
	useRouter,
} from "@tanstack/react-router";
import { useState } from "react";
import { AppNav } from "#/components/AppNav";
import {
	invalidateMealQueries,
	LogMealForm,
	type LogMealPrefill,
} from "#/components/LogMealForm";
import { authClient } from "#/lib/auth-client";
import { MEAL_TYPE_LABELS, type MealType } from "#/lib/meal-constants";
import { logMealSearch } from "#/lib/suggest-input";
import { deleteMeal, getLogMealContext } from "#/server/meals";
import type { RecentMeal } from "#/server/meals.server";
import { getDishPrefill } from "#/server/suggest";

export const Route = createFileRoute("/_authed/")({
	validateSearch: logMealSearch,
	component: LogMealPage,
});

function LogMealPage() {
	const { session } = Route.useRouteContext();
	const search = Route.useSearch();
	const navigate = useNavigate({ from: "/" });
	const router = useRouter();
	const householdId = session.household?.id;
	const [notice, setNotice] = useState<string | null>(null);

	const context = useQuery({
		queryKey: ["log-meal-context", householdId],
		queryFn: () => getLogMealContext(),
		enabled: Boolean(householdId),
	});

	// Log this on the Suggest page links here with ?dish=<id>&type=<meal type>.
	const prefillQuery = useQuery({
		queryKey: ["dish-prefill", householdId, search.dish],
		queryFn: () => getDishPrefill({ data: { dishId: search.dish ?? "" } }),
		enabled: Boolean(householdId && search.dish),
		retry: false,
	});
	const prefillPending = Boolean(search.dish) && prefillQuery.isPending;
	const prefill: LogMealPrefill | undefined =
		search.dish || search.type
			? { type: search.type, dish: prefillQuery.data }
			: undefined;

	return (
		<main className="mx-auto max-w-md p-4 pb-16">
			<AppNav />
			<header className="flex items-baseline justify-between gap-2">
				<div>
					<h1 className="text-2xl font-semibold">Log a meal</h1>
					{session.household && (
						<p className="text-sm text-gray-600">{session.household.name}</p>
					)}
				</div>
				<button
					type="button"
					className="text-sm text-gray-600 underline"
					onClick={async () => {
						await authClient.signOut();
						await router.invalidate();
					}}
				>
					Sign out
				</button>
			</header>

			{!householdId ? (
				<p className="mt-6">
					You aren't in a household yet. Sign out and back in to set one up.
				</p>
			) : context.isPending || prefillPending ? (
				<p className="mt-6 text-gray-600">Loading…</p>
			) : context.isError ? (
				<p className="mt-6 text-red-700">Couldn't load your household.</p>
			) : (
				<>
					{prefillQuery.isError && (
						<p className="mt-4 text-sm text-gray-600">
							That dish isn't in this household, so the form starts empty.
						</p>
					)}
					{notice && (
						<output className="mt-4 block rounded bg-green-50 p-2 text-sm">
							{notice}
						</output>
					)}
					<div className="mt-4">
						<LogMealForm
							key={`${householdId}:${search.dish ?? ""}:${search.type ?? ""}`}
							householdId={householdId}
							members={context.data.members}
							prefill={prefill}
							onLogged={(type: MealType) => {
								setNotice(`${MEAL_TYPE_LABELS[type]} logged.`);
								// Drop the Log this params so the next meal starts empty.
								if (search.dish || search.type) {
									navigate({ search: {}, replace: true });
								}
							}}
						/>
					</div>
					<RecentMeals
						householdId={householdId}
						meals={context.data.recentMeals}
					/>
				</>
			)}
		</main>
	);
}

function describeDish(d: RecentMeal["dishes"][number]): string {
	if (d.source === "home") return d.name;
	return d.restaurant ? `${d.name} (${d.restaurant})` : `${d.name} (out)`;
}

function RecentMeals({
	householdId,
	meals,
}: {
	householdId: string;
	meals: RecentMeal[];
}) {
	const queryClient = useQueryClient();
	const remove = useMutation({
		mutationFn: (mealId: string) => deleteMeal({ data: { mealId } }),
		onSettled: () => invalidateMealQueries(queryClient, householdId),
	});

	if (meals.length === 0) return null;
	return (
		<section className="mt-10">
			<div className="flex items-baseline justify-between">
				<h2 className="text-lg font-semibold">Recent meals</h2>
				<Link to="/history" className="text-sm text-gray-600 underline">
					All meals
				</Link>
			</div>
			<ul className="mt-2 divide-y">
				{meals.map((m) => (
					<li
						key={m.id}
						className="flex items-start justify-between gap-2 py-2"
					>
						<div>
							<p className="text-sm font-medium">
								{MEAL_TYPE_LABELS[m.type]} ·{" "}
								{new Date(m.eatenAt).toLocaleString(undefined, {
									weekday: "short",
									month: "short",
									day: "numeric",
									hour: "numeric",
									minute: "2-digit",
								})}
							</p>
							<p className="text-sm text-gray-700">
								{m.dishes.map(describeDish).join(", ")}
							</p>
						</div>
						<div className="flex shrink-0 gap-3">
							<Link
								to="/history/$mealId"
								params={{ mealId: m.id }}
								className="text-sm text-gray-600 underline"
							>
								Edit
							</Link>
							<button
								type="button"
								className="text-sm text-gray-600 underline disabled:opacity-40"
								disabled={remove.isPending && remove.variables === m.id}
								onClick={() => {
									if (window.confirm("Delete this meal?")) remove.mutate(m.id);
								}}
							>
								Delete
							</button>
						</div>
					</li>
				))}
			</ul>
		</section>
	);
}
