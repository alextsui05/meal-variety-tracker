// A small ARIA combobox (input with a suggestion list) shared by the dish and
// restaurant fields. Arrow keys move through the list, Enter picks, Escape
// closes. The parent owns the text and fetches the suggestions.
import { useId, useState } from "react";
import { normalizeName } from "#/lib/normalize";

export type ComboOption = { id: string; name: string; detail?: string };

type Props = {
	label: string;
	value: string;
	onValueChange: (text: string) => void;
	options: ComboOption[];
	/** Called with an option from the list, or with typed text (no id). */
	onPick: (pick: { id?: string; name: string }) => void;
	/** Show an Add "…" row when the text matches no option exactly. */
	allowCreate?: boolean;
	placeholder?: string;
	loading?: boolean;
	hideLabel?: boolean;
};

type Row = {
	key: string;
	id?: string;
	name: string;
	text: string;
	detail?: string;
};

export function Combobox({
	label,
	value,
	onValueChange,
	options,
	onPick,
	allowCreate = false,
	placeholder,
	loading = false,
	hideLabel = false,
}: Props) {
	const inputId = useId();
	const listId = useId();
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);

	const typed = value.trim();
	const exact = options.some(
		(o) => normalizeName(o.name) === normalizeName(typed),
	);
	const rows: Row[] = options.map((o) => ({
		key: o.id,
		id: o.id,
		name: o.name,
		text: o.name,
		detail: o.detail,
	}));
	if (allowCreate && typed && !exact) {
		rows.push({ key: "__new", name: typed, text: `Add "${typed}"` });
	}
	const showList = open && rows.length > 0;
	const activeIndex = Math.min(active, rows.length - 1);

	function pick(row: Row | undefined) {
		if (!row) return;
		onPick({ id: row.id, name: row.name });
		setOpen(false);
		setActive(0);
	}

	return (
		<div className="relative">
			<label
				htmlFor={inputId}
				className={hideLabel ? "sr-only" : "block text-sm font-medium"}
			>
				{label}
			</label>
			<input
				id={inputId}
				role="combobox"
				aria-expanded={showList}
				aria-controls={listId}
				aria-autocomplete="list"
				aria-activedescendant={
					showList ? `${listId}-${activeIndex}` : undefined
				}
				autoComplete="off"
				className="mt-1 w-full rounded border px-3 py-2"
				placeholder={placeholder}
				value={value}
				onChange={(e) => {
					onValueChange(e.target.value);
					setOpen(true);
					setActive(0);
				}}
				onFocus={() => setOpen(true)}
				onBlur={() => setOpen(false)}
				onKeyDown={(e) => {
					if (e.key === "ArrowDown") {
						e.preventDefault();
						setOpen(true);
						setActive((i) => Math.min(i + 1, rows.length - 1));
					} else if (e.key === "ArrowUp") {
						e.preventDefault();
						setActive((i) => Math.max(i - 1, 0));
					} else if (e.key === "Enter") {
						if (showList) {
							e.preventDefault();
							pick(rows[activeIndex]);
						} else if (allowCreate && typed) {
							e.preventDefault();
							onPick({ name: typed });
						}
					} else if (e.key === "Escape") {
						setOpen(false);
					}
				}}
			/>
			{showList && (
				<div
					id={listId}
					role="listbox"
					aria-label={label}
					className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded border bg-white shadow"
				>
					{rows.map((row, i) => (
						// biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled on the input, per the ARIA combobox pattern
						<div
							key={row.key}
							id={`${listId}-${i}`}
							role="option"
							// Focus stays in the input; options are reached with the arrow keys.
							tabIndex={-1}
							aria-selected={i === activeIndex}
							className={`flex cursor-pointer justify-between gap-2 px-3 py-2 text-sm ${
								i === activeIndex ? "bg-gray-100" : ""
							}`}
							// Keep focus in the input so blur doesn't close the list first.
							onMouseDown={(e) => e.preventDefault()}
							onMouseEnter={() => setActive(i)}
							onClick={() => pick(row)}
						>
							<span>{row.text}</span>
							{row.detail && (
								<span className="text-gray-500">{row.detail}</span>
							)}
						</div>
					))}
				</div>
			)}
			{loading && open && rows.length === 0 && (
				<p className="mt-1 text-xs text-gray-500">Searching…</p>
			)}
		</div>
	);
}
