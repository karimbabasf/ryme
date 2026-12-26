import { useLayoutEffect, useRef } from "react";

const dot = 3, span = 1000;
const yellow = [255, 217, 61, 255] as const;
/** The same order as in the cubes, worked out instead of written down. */
const threshold = (x: number, y: number) => {
  let order = 0;
  for (const [bit, weight] of [[1, 16], [2, 4], [4, 1]] as const) order += weight * ((((x ^ y) & bit) / bit) * 2 + (y & bit) / bit);
  return (order + 0.5) / 64;
};
const eased = (t: number) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));

/** A dithered band of yellow that crosses the number once, from left to right. It is multiplied with what is under it, so only the white digits take it. */
export function Sweep() {
  const canvas = useRef<HTMLCanvasElement>(null);
  // Before the first paint, or an empty canvas could show.
  useLayoutEffect(() => {
    const view = canvas.current!, pen = view.getContext("2d"), { clientWidth: width, clientHeight: height } = view;
    if (!pen || width === 0) return;
    [view.width, view.height] = [Math.ceil(width / dot), Math.ceil(height / dot)];
    const start = performance.now();
    let frame = 0;
    const draw = () => {
      const t = (performance.now() - start) / span, middle = -0.35 + 1.7 * eased(Math.min(1, t)), image = pen.createImageData(view.width, view.height);
      if (t < 1) {
        for (let y = 0; y < view.height; y++) {
          for (let x = 0; x < view.width; x++) {
            const along = ((x + 0.5 + (y + 0.5) * 0.6) * dot) / (width + height * 0.6);
            if (1 - Math.abs(along - middle) / 0.35 > threshold(x & 7, y & 7)) image.data.set(yellow, (y * view.width + x) * 4);
          }
        }
        frame = requestAnimationFrame(draw);
      }
      pen.putImageData(image, 0, 0);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, []);
  return <canvas ref={canvas} className="points-sweep" aria-hidden="true" />;
}
