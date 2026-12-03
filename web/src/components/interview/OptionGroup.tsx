import type { Option } from "@/lib/interview-options";
import { cn } from "@/lib/utils";

type Props<T extends string | number> = {
  name: string;
  legend: string;
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
};

/**
 * A row of selectable cards for a small set of choices. It's a real radio
 * group underneath (hidden <input type="radio">), so arrow keys, Tab, screen
 * readers and form semantics all work without custom code. The card styles
 * react to the hidden input through Tailwind's `has-checked:` variant.
 */
export function OptionGroup<T extends string | number>({
  name,
  legend,
  options,
  value,
  onChange,
  className,
}: Props<T>) {
  return (
    <fieldset>
      <legend className="text-sm font-medium">{legend}</legend>
      <div className={cn("mt-3 grid gap-2", className)}>
        {options.map((option) => (
          <label
            key={option.value}
            className="flex cursor-pointer flex-col rounded-xl border bg-card px-4 py-3 transition-colors select-none hover:border-primary/40 has-checked:border-primary has-checked:bg-accent has-checked:text-accent-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            <span className="font-medium">{option.label}</span>
            {option.hint && <span className="mt-0.5 text-xs text-muted-foreground">{option.hint}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
