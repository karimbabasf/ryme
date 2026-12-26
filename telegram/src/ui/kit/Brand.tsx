import { Cubes } from "./Cubes";
import { Wordmark } from "./Wordmark";

/**
 * The cubes and the name. On the way in from the first page they fly up to the corner they live in. The cubes are narrower
 * than their square, so they are pulled left by what is empty there.
 */
export function Brand({ size, className, isWorking }: { size: number; className?: string; isWorking?: boolean }) {
  return (
    <>
      <span className="brand-cubes" data-glide="brand-cubes" data-glide-as="size" data-enter="fade" data-leave="" style={{ width: size, height: size, marginLeft: size * -0.07 }}>
        <Cubes size={size} className={className} isWorking={isWorking} />
      </span>
      <span className="brand-name" data-glide="brand-name" data-glide-as="size" data-enter="fade" data-leave="">
        <Wordmark />
      </span>
    </>
  );
}
