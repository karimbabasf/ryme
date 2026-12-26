import { inFours } from "../format";

/** The whole address, in fours, so two of them can be compared by eye. Short names stay as they are. */
export function Address({ text, id }: { text: string; id?: string }) {
  const parts = text.length > 14 && !text.includes(".") ? inFours(text) : [text];
  return (
    <span className="address" data-testid={id} data-address={text}>
      {parts.map((part, i) => (
        <span key={i}>{part}</span>
      ))}
    </span>
  );
}
