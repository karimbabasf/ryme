/** The app's shader (telegram/src/ui/points/shader.ts) with words built from small cubes of the same material. */
export const repo = new URL("../../../", import.meta.url);
const app = await import(new URL("telegram/src/ui/points/shader.ts", repo));

function swap(text, from, to) {
  if (text.split(from).length !== 2) throw new Error(`The app's shader changed: ${from}`);
  return text.replace(from, () => to);
}

let text = app.cubes;
// The object can stand anywhere, and a word is seen from the side while its front stays upright and whole on the grid.
text = swap(text, "uniform float rows,", `uniform int kind;
uniform vec2 middle, slant;
uniform vec3 lamp;
uniform vec4 quiet;
uniform float scale, block, deep, fat, bright, floorLight, shadow;
uniform bool isFloorOnly;
uniform sampler2D letters;
int part = 0;
uniform float rows,`);
text = swap(text, "vec2 at = (position - size * vec2(0.5, 0.58)) / (size.y / 5.9);", "vec2 at = (cell + 0.5 - middle) / scale;");
text = swap(text, "vec3 from = right * at.x - up * at.y + eye * 12.0, along = -eye + 1e-4;", `vec3 along = kind == 0 ? -eye + 1e-4 : normalize(right * slant.x + up * slant.y - eye) + 1e-4;
  vec3 from = right * at.x - up * at.y + (kind == 0 ? eye * 12.0 : eye * deep - along * 12.0);`);
text = swap(text, "float down = (from.y + 2.35) / -along.y;", `from = right * at.x - up * at.y + eye * 12.0; along = -eye + 1e-4;
  light = right * lamp.x + up * 2.7 + eye * 3.1;
  float down = (from.y + 2.35) / -along.y;`);
text = swap(text, "lit *= 0.8 + 0.28 * n.y;", "if (kind == 0) lit *= 0.8 + 0.28 * n.y; else if (dot(n, eye) > 0.9) lit = max(lit, 0.38); else lit *= 0.75; // the front of a word has no holes");
text = swap(text, "if (t < best) { best = t; normal = turn * n; }", "if (t < best) { best = t; normal = turn * n; part = i + 1; }");
text = swap(text, "float lamp = time * 0.55 + 0.6;", "");
text = swap(text, "right * 2.9 * sin(lamp) + up * (2.3 + 0.7 * cos(lamp * 0.8)) + eye * 3.1", "right * lamp.x + up * lamp.y + eye * lamp.z");
text = swap(text, "facing * shade * 11.0", "facing * shade * bright");
text = swap(text, "< far ? 0.12 : 1.0;", "< far ? 1.0 - 0.88 * shadow : 1.0;");
text = swap(text, "float share = position.y / size.y;", "float share = (cell.y + 0.5) / rows; lit *= floorLight * smoothstep(1.0, 15.0, length(max(abs(cell - quiet.xy) - quiet.zw, 0.0) * vec2(1.0, 1.4)));");
text = swap(text, "float bigCubes(", "float threeCubes(");
text = swap(text, "// One small cube for points", `// Distance to a word: one cube for every block of its letters, front towards the eye.
float plate(vec3 p) {
  const vec3 right = vec3(0.70710678, 0, -0.70710678), up = vec3(-0.40824829, 0.81649658, -0.40824829), eye = vec3(0.57735027);
  ivec2 many = textureSize(letters, 0);
  vec2 q = vec2(dot(p, right), -dot(p, up)) / block + vec2(many) * 0.5;
  float near = 1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 at = ivec2(floor(q)) + ivec2(x, y);
    if (at.x < 0 || at.y < 0 || at.x >= many.x || at.y >= many.y || texelFetch(letters, at, 0).r < 0.5) continue;
    vec2 d = abs(q - vec2(at) - 0.5) - 0.5;
    near = min(near, length(max(d, 0.0)) + min(max(d.x, d.y), 0.0));
  }
  vec2 d = vec2(near * block - fat, abs(dot(p, eye)) - deep);
  return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

float bigCubes(vec3 from, vec3 along, out vec3 normal) {
  if (kind == 0) return threeCubes(from, along, normal);
  normal = vec3(0.0);
  // Only the slab that the letters stand in is worth a walk.
  float away = dot(from, vec3(0.57735027)), slope = dot(along, vec3(0.57735027)) + 1e-5, one = (deep + 0.01 - away) / slope, two = (-deep - 0.01 - away) / slope;
  float t = max(0.0, min(one, two)), end = max(one, two);
  if (end < 0.0 || length(from + along * t) > 7.0) return 1e6;
  for (int i = 0; i < 96 && t < end; i++) {
    float d = plate(from + along * t);
    if (d < 0.0015) {
      vec3 p = from + along * t;
      vec2 e = vec2(0.004, 0);
      normal = normalize(vec3(plate(p + e.xyy) - plate(p - e.xyy), plate(p + e.yxy) - plate(p - e.yxy), plate(p + e.yyx) - plate(p - e.yyx)));
      return t;
    }
    t += max(d * 0.9, 0.002);
  }
  return 1e6;
}

// One small cube for points`);
text = swap(text, "color = pick(vec3[4](vec3(11,", "part = 0;\n  color = pick(vec3[4](vec3(11,");
text = swap(text, "void main() {", "void paint() {");
text = swap(text, "if (hit < 1e5) {", "if (isFloorOnly) hit = 1e6;\n  part = hit < 1e5 ? max(part, 1) : 0;\n  int seen = part;\n  if (hit < 1e5) {");
text = swap(text, "isSmall ? lit + 0.12 : lit, t);", "isSmall ? lit + 0.12 : lit, t);\n    part = seen;");
text += `
void main() { paint(); color.a = float(part) / 255.0; }`;

export const vertex = app.corners, fragment = text;
/** The dither's matrix, 8 by 8. */
export const order = app.cubes.match(/int\[64\]\(([^)]+)\)/)[1].split(",").map(Number);

