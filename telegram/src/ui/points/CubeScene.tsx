import { type PointerEvent, useEffect, useRef, useState } from "react";
import { reducedMotion } from "../glide";
import { Cubes } from "../kit/Cubes";
import { sight } from "../shell";
import { corners, cubes } from "./shader";

/** From the tap until the small cubes have gone in, in seconds. */
export const landing = 0.6;
const dot = 3;

const share = (now: number, span: number) => Math.min(1, Math.max(0, now / span));

/** The iPhone's spring of 0.9 s and 0.35 bounce, from one place to rest. */
function springBack(from: number, seconds: number): number {
  const pace = (2 * Math.PI) / 0.9, damping = 0.65 * pace, swing = Math.sqrt(pace * pace - damping * damping);
  return from * Math.exp(-damping * seconds) * (Math.cos(swing * seconds) + (damping / swing) * Math.sin(swing * seconds));
}

interface Props {
  waiting: number;
  /** When the claim was tapped, by `performance.now()`. The scene plays it from there. */
  claimedAt: number | null;
}

const options: WebGLContextAttributes = { alpha: false, antialias: false, depth: false, powerPreference: "low-power" };

/** A canvas whose program was made before Points opened: building the cubes' program is most of its first frame. The first scene takes it. */
let made: { canvas: HTMLCanvasElement; gl: WebGL2RenderingContext; program: WebGLProgram } | null = null;

/** Once the wallet is on screen. The program is linked in the background, and nothing waits for it here. */
export function prepareCubes(): void {
  if (made) return;
  const canvas = document.createElement("canvas"), gl = canvas.getContext("webgl2", options);
  if (gl) made = { canvas, gl, program: programOf(gl) };
}

/** Compiled and linked, without asking how it went: asking makes the page wait until the GPU is done. */
function programOf(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram()!;
  for (const [kind, text] of [[gl.VERTEX_SHADER, corners], [gl.FRAGMENT_SHADER, cubes]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return program;
}

/** The three cubes as an object you can turn. Small ones float around them while points wait to be claimed. */
export function CubeScene({ waiting, claimedAt }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene>(null);
  const drag = useRef<{ id: number; x: number; y: number; isTurning: boolean } | null>(null);
  const [isFlat, setFlat] = useState(false);

  useEffect(() => {
    try {
      const one = (scene.current = new Scene(host.current!));
      return () => one.close();
    } catch {
      setFlat(true);
    }
  }, []);
  useEffect(() => scene.current?.show(waiting, claimedAt), [waiting, claimedAt]);

  if (isFlat) return <div className="points-scene"><Cubes size={200} /></div>;

  const move = (event: PointerEvent) => {
    const now = drag.current;
    if (now?.id !== event.pointerId) return;
    const x = event.clientX - now.x, y = event.clientY - now.y;
    if (!now.isTurning) {
      if (Math.hypot(x, y) < 8) return;
      if (Math.abs(x) <= Math.abs(y) * 1.2) return void (drag.current = null);
      now.isTurning = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    scene.current?.turn(x / 90);
  };
  const end = () => {
    if (drag.current?.isTurning) scene.current?.letGo();
    drag.current = null;
  };
  return (
    <div
      ref={host}
      className="points-scene"
      data-pulls=""
      aria-hidden="true"
      onPointerDown={(event) => event.isPrimary && (drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, isTurning: false })}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
    </div>
  );
}

const names = ["size", "rows", "time", "yaw", "spin", "count", "pull", "flash", "ring"] as const;

/** Draws while somebody can see it. Under Reduce Motion it draws only what changed. */
class Scene {
  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly isStill = reducedMotion();
  private readonly stops: (() => void)[] = [];
  private at = {} as Record<(typeof names)[number], WebGLUniformLocation | null>;
  private width = 0;
  private height = 0;
  private frame = 0;
  private isInView = true;
  /** Goes on from where it was when the page comes back. */
  private time = 0;
  private last: number | null = null;
  private yaw = 0;
  private back: { from: number; since: number } | null = null;
  private waiting = 0;
  private claimedAt: number | null = null;

  constructor(host: HTMLDivElement) {
    // One that lost its context while it waited would never get it back: nobody listened for that yet.
    const ready = made && !made.gl.isContextLost() ? made : null;
    made = null;
    const canvas = ready?.canvas ?? document.createElement("canvas"), gl = ready?.gl ?? canvas.getContext("webgl2", options);
    if (!gl) throw new Error("No WebGL");
    [this.canvas, this.gl] = [canvas, gl];
    host.append(canvas);
    this.stops.push(() => canvas.remove());
    this.build(ready?.program);
    const listen = (name: string, run: (event: Event) => void) => {
      canvas.addEventListener(name, run);
      this.stops.push(() => canvas.removeEventListener(name, run));
    };
    // An iPhone takes the context away from a page that was put aside.
    listen("webglcontextlost", (event) => event.preventDefault());
    listen("webglcontextrestored", () => {
      this.build();
      this.wake();
    });
    const seen = new IntersectionObserver(([entry]) => {
      this.isInView = entry!.isIntersecting;
      this.wake();
    });
    const sized = new ResizeObserver(() => this.fit());
    seen.observe(canvas.parentElement!);
    sized.observe(canvas.parentElement!);
    this.stops.push(() => seen.disconnect(), () => sized.disconnect(), sight.subscribe(() => this.wake()));
    this.fit();
  }

  show(waiting: number, claimedAt: number | null): void {
    [this.waiting, this.claimedAt] = [waiting, this.isStill ? null : claimedAt];
    this.wake();
  }
  turn(yaw: number): void {
    [this.yaw, this.back] = [yaw, null];
    this.wake();
  }
  /** It always comes back to the mark. */
  letGo(): void {
    if (this.isStill) return this.turn(0);
    this.back = { from: this.yaw, since: performance.now() };
  }

  close(): void {
    cancelAnimationFrame(this.frame);
    for (const stop of this.stops) stop();
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  private build(ready?: WebGLProgram): void {
    const { gl } = this, program = ready ?? programOf(gl);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error("The cubes did not compile");
    gl.useProgram(program);
    for (const name of names) this.at[name] = gl.getUniformLocation(program, name);
  }

  private fit(): void {
    const { canvas } = this, { clientWidth: width, clientHeight: height } = canvas.parentElement!;
    if (width === 0 || height === 0 || (width === this.width && height === this.height)) return;
    [this.width, this.height] = [width, height];
    [canvas.width, canvas.height] = [Math.ceil(width / dot), Math.ceil(height / dot)];
    [canvas.style.width, canvas.style.height] = [`${canvas.width * dot}px`, `${canvas.height * dot}px`];
    // Setting a size clears it, and the next frame may be far off.
    this.draw();
  }

  private wake(): void {
    const isOn = this.isInView && !sight.state.isAway;
    cancelAnimationFrame(this.frame);
    this.last = null;
    if (isOn) this.frame = requestAnimationFrame(this.step);
  }
  private readonly step = (now: number) => {
    if (this.last !== null) this.time += (now - this.last) / 1000;
    this.last = now;
    this.draw();
    if (!this.isStill) this.frame = requestAnimationFrame(this.step);
  };

  private draw(): void {
    const { gl, at, canvas, time, back, claimedAt } = this, now = performance.now();
    if (back) {
      this.yaw = springBack(back.from, (now - back.since) / 1000);
      if (now - back.since > 2000) [this.yaw, this.back] = [0, null];
    }
    const since = claimedAt === null ? null : (now - claimedAt) / 1000, after = since === null ? -1 : since - landing;
    const pull = since === null ? 0 : share(since, landing), turned = since === null ? 0 : share(since, 1.7);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(at.size, this.width, this.height);
    gl.uniform1f(at.rows, canvas.height);
    gl.uniform1f(at.time, time);
    // Never still, and never so far that it stops being the mark.
    gl.uniform1f(at.yaw, this.yaw + Math.sin(time * 0.5) * 0.3);
    gl.uniform1f(at.spin, ((1 - (1 - turned) ** 4) * 4 * Math.PI) / 3);
    gl.uniform1f(at.count, pull >= 1 ? 0 : this.waiting);
    gl.uniform1f(at.pull, pull ** 3);
    gl.uniform1f(at.flash, after > 0 ? Math.exp(-after * 3.5) : 0);
    gl.uniform1f(at.ring, after > 0 ? Math.min(1, after / 1.1) : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
