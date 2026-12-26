import NumberFlow, { type Format } from "@number-flow/react";
import { useEffect, useState } from "react";
import { intl } from "../i18n";
import { springSpan } from "../motion";

const spin = { duration: springSpan * 1000, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
const fade = { duration: 180, easing: "ease-out" };
const cents: Format = { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol" };
const tiny: Format = { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", minimumSignificantDigits: 2, maximumSignificantDigits: 4 };

/** One per format and language: a page of rows draws many at once. */
const made = new WeakMap<Format, Map<string, Intl.NumberFormat>>();
function written(format: Format, value: number): string {
  let byLocale = made.get(format);
  if (!byLocale) made.set(format, (byLocale = new Map()));
  let found = byLocale.get(intl());
  if (!found) byLocale.set(intl(), (found = new Intl.NumberFormat(intl(), format as Intl.NumberFormatOptions)));
  return found.format(value);
}

/**
 * Digits roll to a new value. Until there is one this is plain text: the rolling element is heavy to build, and most
 * numbers on this page come and go without changing.
 */
function Rolling({ value, format, isStill }: { value: number; format: Format; isStill: boolean }) {
  const [first] = useState(value);
  const [shown, setShown] = useState<number | null>(null);
  // The rolling element is built on the old value, and gets the new one right after.
  useEffect(() => {
    if (shown !== null || value !== first) setShown(value);
  }, [value, first, shown]);
  const rolls = shown !== null || value !== first;
  return (
    <span className="roll">
      {rolls ? (
        <NumberFlow value={shown ?? first} animated={!isStill} locales={intl()} format={format} spinTiming={spin} transformTiming={spin} opacityTiming={fade} willChange={false} />
      ) : (
        written(format, value)
      )}
    </span>
  );
}

/** `isStill` while the number follows a finger. */
export function RollingDollars({ value, isStill = false }: { value: number; isStill?: boolean }) {
  const size = Math.abs(value);
  return <Rolling value={value} isStill={isStill} format={size > 0 && size < 1 ? tiny : cents} />;
}

const decimals = new Map<string, Format>();
/** `least` decimals are written in any case: "785.80". */
export function RollingNumber({ value, places, least = 0 }: { value: number; places: number; least?: number }) {
  const key = `${least} ${places}`;
  let format = decimals.get(key);
  if (!format) decimals.set(key, (format = { minimumFractionDigits: least, maximumFractionDigits: places }));
  return <Rolling value={value} isStill={false} format={format} />;
}
