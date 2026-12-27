import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { AppNav } from "#/components/AppNav";
import { invalidateMealQueries, LogMealForm } from "#/components/LogMealForm";
import { setFlash } from "#/lib/flash";
import { MEAL_TYPE_LABELS } from "#/lib/meal-constants";
import { mealToDraft } from "#/lib/meal-draft";
import { historySearch } from "#/lib/meal-input";
import { deleteMeal, getMeal } from "#/server/meals";
import type { MealForEdit } from "#/server/meals.server";

export const Route = createFileRoute("/_authed/history/$mealId")({
	validateSearch: historySearch,
	component: EditMealPage,
});

function EditMealPage() {
	const { session } = Route.useRouteContext();
	const { mealId } = Route.useParams();
	const search = Route.useSearch();
	const householdId = session.household?.id;

	const query = useQuery({
		queryKey: ["meal", householdId, mealId],
		queryFn: () => getMeal({ data: { mealId } }),
		enabled: Boolean(householdId),
		retry: false,
	});

	return (
		<main className="mx-auto max-w-md p-4 pb-16">
			<AppNav />
			<header className="flex items-baseline justify-between gap-2">
				<h1 className="text-2xl font-semibold">Edit meal</h1>
				<Link
					to="/history"
					search={search}
					className="text-sm text-gray-600 underline"
				>
					Back to History
				</Link>
			</header>

			{!householdId ? (
				<p className="mt-6">
					You aren't in a household yet. Sign out and back in to set one up.
				</p>
			) : query.isPending ? (
				<p className="mt-6 text-gray-600">Loading…</p>
			) : query.isError ? (
				<p className="mt-6 text-red-700">
					{query.error instanceof Error
						? query.error.message
						: "Couldn't load that meal."}
				</p>
			) : (
				<EditForm householdId={householdId} data={query.data} />
			)}
		</main>
	);
}

function EditForm({
	householdId,
	data,
}: {
	householdId: string;
	data: MealForEdit;
}) {
	const search = Route.useSearch();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	// Built once: the form only reads its starting state when it mounts.
	const [initial] = useState(() => mealToDraft(data.meal));

	function backToHistory(message: string) {
		setFlash(message);
		navigate({ to: "/history", search });
	}

	const remove = useMutation({
		mutationFn: () => deleteMeal({ data: { mealId: data.meal.id } }),
		onSuccess: () => {
			invalidateMealQueries(queryClient, householdId);
			backToHistory("Meal deleted.");
		},
	});

	return (
		<>
			<div className="mt-4">
				<LogMealForm
					householdId={householdId}
					members={data.people}
					mealId={data.meal.id}
					initial={initial}
					onLogged={(type) =>
						backToHistory(`${MEAL_TYPE_LABELS[type]} updated.`)
					}
				/>
			</div>
			<div className="mt-6 flex items-center justify-between">
				<Link
					to="/history"
					search={search}
					className="text-sm text-gray-600 underline"
				>
					Cancel
				</Link>
				<button
					type="button"
					className="text-sm text-red-700 underline disabled:opacity-40"
					disabled={remove.isPending}
					onClick={() => {
						if (window.confirm("Delete this meal?")) remove.mutate();
					}}
				>
					Delete meal
				</button>
			</div>
			{remove.isError && (
				<p role="alert" className="mt-2 text-sm text-red-700">
					{remove.error instanceof Error
						? remove.error.message
						: "Couldn't delete that meal."}
				</p>
			)}
		</>
	);
}
