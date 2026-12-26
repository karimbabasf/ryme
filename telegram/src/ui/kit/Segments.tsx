import { useId } from "react";
import { glide } from "../glide";
import { pick } from "../shell";

interface Props<Option extends string | number> {
  label: string;
  options: readonly Option[];
  value: Option;
  onPick: (option: Option) => void;
  show?: (option: Option) => string;
  spoken?: (option: Option) => string;
  className?: string;
}

/** A few choices with one white tile that travels to the one you pick. */
export function Segments<Option extends string | number>({ label, options, value, onPick, show = String, spoken, className = "segments" }: Props<Option>) {
  const id = useId();
  return (
    <div className={className} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <label key={option} className="segment" data-on={option === value || undefined}>
          {option === value && <span className="segment-tile" data-glide={`tile-${id}`} />}
          <input
            type="radio"
            name={id}
            checked={option === value}
            aria-label={spoken?.(option)}
            onChange={() => {
              pick();
              glide(() => onPick(option));
            }}
          />
          <span className="segment-name">{show(option)}</span>
        </label>
      ))}
    </div>
  );
}
