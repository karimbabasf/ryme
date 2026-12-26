import { encode } from "uqr";

/** Square modules with rounded eyes, drawn as one path. The white tile around it is its quiet zone. */
export function QRCode({ text, label }: { text: string; label: string }) {
  const { data, size } = encode(text, { ecc: "M", border: 0 });
  const isEye = (x: number, y: number) => (x < 7 && (y < 7 || y >= size - 7)) || (x >= size - 7 && y < 7);
  let path = "";
  data.forEach((row, y) => {
    for (let x = 0; x < size; x++) {
      if (!row[x] || isEye(x, y)) continue;
      let end = x;
      while (end + 1 < size && row[end + 1] && !isEye(end + 1, y)) end++;
      path += `M${x} ${y}h${end - x + 1}v1h-${end - x + 1}z`;
      x = end;
    }
  });
  const eyes = [
    [0, 0],
    [size - 7, 0],
    [0, size - 7],
  ] as const;
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} data-testid="qr" data-text={text}>
      <path d={path} fill="currentColor" shapeRendering="crispEdges" />
      {eyes.map(([x, y]) => (
        <g key={`${x}-${y}`}>
          <rect x={x + 0.5} y={y + 0.5} width={6} height={6} rx={1.6} fill="none" stroke="currentColor" />
          <rect x={x + 2} y={y + 2} width={3} height={3} rx={0.8} fill="currentColor" />
        </g>
      ))}
    </svg>
  );
}
