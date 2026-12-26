/**
 * Ryme/UI/Points/Cubes.metal, line by line: Ryme's three cubes as a real object, lit by a lamp that moves, then drawn with four colors and an
 * ordered dither. One pixel here is one dot, so nothing is worked out twice. The light does not lean with the phone.
 */
export const corners = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0), 0.0, 1.0);
}`;

export const cubes = `#version 300 es
precision highp float;
precision highp int;

uniform vec2 size;
uniform float rows, time, yaw, spin, count, pull, flash, ring;
out vec4 color;

const float dotSize = 3.0, apart = 1.1;
const int order[64] = int[64](
   0, 32,  8, 40,  2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26,
  12, 44,  4, 36, 14, 46,  6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
   3, 35, 11, 43,  1, 33,  9, 41, 51, 19, 59, 27, 49, 17, 57, 25,
  15, 47,  7, 39, 13, 45,  5, 37, 63, 31, 55, 23, 61, 29, 53, 21
);

mat3 turn;

float square(float x) { return x * x; }

mat3 around(vec3 a, float angle) {
  float s = sin(angle), c = cos(angle), k = 1.0 - c;
  return mat3(
    vec3(a.x * a.x * k + c, a.x * a.y * k + a.z * s, a.x * a.z * k - a.y * s),
    vec3(a.x * a.y * k - a.z * s, a.y * a.y * k + c, a.y * a.z * k + a.x * s),
    vec3(a.x * a.z * k + a.y * s, a.y * a.z * k - a.x * s, a.z * a.z * k + c)
  );
}

// Distance to a box in the middle of its own space, and the side that was hit.
float box(vec3 from, vec3 along, float half_, out vec3 normal) {
  vec3 m = 1.0 / along, k = abs(m) * half_, a = -m * from - k, b = -m * from + k;
  float near = max(max(a.x, a.y), a.z), far = min(min(b.x, b.y), b.z);
  normal = -sign(along) * step(a.yzx, a.xyz) * step(a.zxy, a.xyz);
  return near > far || near < 0.0 ? 1e6 : near;
}

// The three big ones, turning together around their middle.
float bigCubes(vec3 from, vec3 along, out vec3 normal) {
  mat3 back = transpose(turn);
  vec3 o = back * from + apart / 3.0, d = back * along;
  float best = 1e6;
  normal = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    vec3 place = vec3(i == 0, i == 1, i == 2) * apart, n;
    float t = box(o - place, d, 0.5, n);
    if (t < best) { best = t; normal = turn * n; }
  }
  return best;
}

// One small cube for points that wait. Claiming pulls them all into the middle.
float smallCubes(vec3 from, vec3 along, out vec3 normal) {
  float best = 1e6;
  normal = vec3(0.0);
  for (float i = 0.0; i < count; i++) {
    float angle = i * 2.399 + time * (0.22 + 0.03 * fract(i * 0.618)) + pull * 4.0;
    float wide = (2.15 + 0.4 * fract(i * 0.618)) * (1.0 - pull);
    vec3 place = vec3(cos(angle) * wide, (sin(time * 0.7 + i * 1.7) * 0.28 + (fract(i * 0.382) - 0.5) * 1.9) * (1.0 - pull), sin(angle) * wide);
    // Most dots are nowhere near it.
    vec3 off = place - from;
    if (dot(off, off) - square(dot(off, along)) > 0.075) continue;
    mat3 tumble = around(normalize(vec3(0.4, 1.0, 0.2 + fract(i * 0.37))), time * 0.6 + i + pull * 6.0);
    vec3 n;
    float t = box(transpose(tumble) * (from - place), transpose(tumble) * along, 0.15 * (1.0 - pull * 0.5), n);
    if (t < best) { best = t; normal = tumble * n; }
  }
  return best;
}

vec4 pick(vec3 colors[4], float light, float t) {
  float x = clamp(light, 0.0, 1.0) * 3.0;
  return vec4(colors[min(int(x) + (fract(x) > t ? 1 : 0), 3)], 1.0);
}

void main() {
  vec2 cell = vec2(floor(gl_FragCoord.x), rows - 1.0 - floor(gl_FragCoord.y)), position = (cell + 0.5) * dotSize;
  vec2 at = (position - size * vec2(0.5, 0.58)) / (size.y / 5.9);
  float t = (float(order[(int(cell.y) & 7) * 8 + (int(cell.x) & 7)]) + 0.5) / 64.0;

  vec3 right = normalize(vec3(1, 0, -1)), up = normalize(vec3(-1, 2, -1)), eye = normalize(vec3(1));
  vec3 from = right * at.x - up * at.y + eye * 12.0, along = -eye + 1e-4;
  turn = around(eye, spin) * around(vec3(0, 1, 0), yaw);

  float lamp = time * 0.55 + 0.6;
  vec3 light = right * 2.9 * sin(lamp) + up * (2.3 + 0.7 * cos(lamp * 0.8)) + eye * 3.1;

  vec3 n, n2, nowhere;
  float hit = bigCubes(from, along, n), small = count > 0.0 ? smallCubes(from, along, n2) : 1e6;
  bool isSmall = small < hit;
  if (isSmall) { hit = small; n = n2; }

  if (hit < 1e5) {
    vec3 p = from + along * hit, way = light - p;
    float far = length(way), facing = max(0.0, dot(n, way / far));
    float shade = bigCubes(p + n * 0.01, way / far, nowhere) < far ? 0.25 : 1.0;
    float shine = pow(max(0.0, dot(n, normalize(way / far + eye))), 60.0) * shade;
    float lit = 0.13 + facing * shade * 11.0 / (far * far + 4.0) + shine * 0.75 + flash * 0.8;
    // Each side keeps a tone of its own, as in the mark.
    lit *= 0.8 + 0.28 * n.y;
    color = pick(vec3[4](vec3(0.17, 0.10, 0.0), vec3(0.78, 0.50, 0.0), vec3(1.0, 0.83, 0.17), vec3(1.0, 0.98, 0.86)), isSmall ? lit + 0.12 : lit, t);
    return;
  }

  // The ground they float over, with their shadow on it and the ring that a claim sends out.
  float down = (from.y + 2.35) / -along.y;
  vec3 ground = from + along * down, way = light - ground;
  float far = length(way), shade = bigCubes(ground, way / far, nowhere) < far ? 0.12 : 1.0;
  vec2 off = ground.xz - light.xz * 0.35;
  float lit = 0.62 * exp(-dot(off, off) * 0.075) * shade;
  if (ring > 0.0 && ring < 1.0) lit += 1.1 * (1.0 - ring) * exp(-square((length(ground.xz) - ring * 7.5) * 2.2));
  // Quiet at the edges, where the words are.
  float share = position.y / size.y;
  lit *= smoothstep(0.1, 0.4, share) * (1.0 - smoothstep(0.6, 0.99, share));
  color = pick(vec3[4](vec3(11, 11, 12) / 255.0, vec3(0.20, 0.20, 0.215), vec3(0.44, 0.44, 0.46), vec3(0.80, 0.80, 0.82)), lit, t);
}`;
