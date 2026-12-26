#include <metal_stdlib>
#include <SwiftUI/SwiftUI_Metal.h>
using namespace metal;

// Ryme's three cubes as a real object: lit by a lamp that moves, then drawn with four colors and an ordered dither.

constant uchar order[64] = {
     0, 32,  8, 40,  2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26,
    12, 44,  4, 36, 14, 46,  6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
     3, 35, 11, 43,  1, 33,  9, 41, 51, 19, 59, 27, 49, 17, 57, 25,
    15, 47,  7, 39, 13, 45,  5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
};

static float threshold(float2 dot) {
    uint2 p = uint2(dot) & 7;
    return (float(order[p.y * 8 + p.x]) + 0.5) / 64.0;
}

static float3x3 around(float3 axis, float angle) {
    float s = sin(angle), c = cos(angle), k = 1 - c;
    float3 a = axis;
    return float3x3(
        float3(a.x * a.x * k + c, a.x * a.y * k + a.z * s, a.x * a.z * k - a.y * s),
        float3(a.x * a.y * k - a.z * s, a.y * a.y * k + c, a.y * a.z * k + a.x * s),
        float3(a.x * a.z * k + a.y * s, a.y * a.z * k - a.x * s, a.z * a.z * k + c)
    );
}

/// Distance to a box in the middle of its own space, and the side that was hit.
static float box(float3 from, float3 along, float half_, thread float3 &normal) {
    float3 m = 1 / along, k = abs(m) * half_, a = -m * from - k, b = -m * from + k;
    float near = max(max(a.x, a.y), a.z), far = min(min(b.x, b.y), b.z);
    if (near > far || near < 0) return 1e6;
    normal = -sign(along) * step(a.yzx, a.xyz) * step(a.zxy, a.xyz);
    return near;
}

constant float apart = 1.1;

struct Stage {
    float3x3 turn;
    float time, count, pull;
};

/// The three big ones, turning together around their middle.
static float bigCubes(Stage stage, float3 from, float3 along, thread float3 &normal) {
    float3x3 back = transpose(stage.turn);
    float3 o = back * from + apart / 3, d = back * along;
    float best = 1e6;
    for (int i = 0; i < 3; i++) {
        float3 place = float3(i == 0, i == 1, i == 2) * apart, n;
        float t = box(o - place, d, 0.5, n);
        if (t < best) { best = t; normal = stage.turn * n; }
    }
    return best;
}

/// One small cube for points that wait. Claiming pulls them all into the middle.
static float smallCubes(Stage stage, float3 from, float3 along, thread float3 &normal) {
    float best = 1e6;
    for (float i = 0; i < stage.count; i++) {
        float angle = i * 2.399 + stage.time * (0.22 + 0.03 * fract(i * 0.618)) + stage.pull * 4;
        float wide = (2.15 + 0.4 * fract(i * 0.618)) * (1 - stage.pull);
        float3 place = float3(cos(angle) * wide, (sin(stage.time * 0.7 + i * 1.7) * 0.28 + (fract(i * 0.382) - 0.5) * 1.9) * (1 - stage.pull), sin(angle) * wide);
        // Most dots are nowhere near it.
        float3 off = place - from;
        if (dot(off, off) - pow(dot(off, along), 2.0) > 0.075) continue;
        float3x3 tumble = around(normalize(float3(0.4, 1, 0.2 + fract(i * 0.37))), stage.time * 0.6 + i + stage.pull * 6);
        float3 n;
        float t = box(transpose(tumble) * (from - place), transpose(tumble) * along, 0.15 * (1 - stage.pull * 0.5), n);
        if (t < best) { best = t; normal = tumble * n; }
    }
    return best;
}

static half3 pick(thread const half3 *colors, int last, float light, float t) {
    float x = clamp(light, 0.0, 1.0) * last;
    return colors[min(int(x) + (fract(x) > t ? 1 : 0), last)];
}

[[ stitchable ]] half4 cubes(
    float2 position, half4 color, float2 size, float dot_, float scale, float time, float yaw, float spin, float2 lean,
    float count, float pull, float flash, float ring
) {
    float2 cell = floor(position / dot_);
    float2 at = ((cell + 0.5) * dot_ - size * float2(0.5, 0.58)) / scale;
    float t = threshold(cell);

    const float3 right = normalize(float3(1, 0, -1)), up = normalize(float3(-1, 2, -1)), eye = normalize(float3(1, 1, 1));
    float3 from = right * at.x - up * at.y + eye * 12, along = -eye + 1e-4;

    Stage stage;
    stage.turn = around(eye, spin) * around(float3(0, 1, 0), yaw);
    stage.time = time;
    stage.count = count;
    stage.pull = pull;

    float lamp = time * 0.55 + 0.6;
    float3 light = right * (2.9 * sin(lamp) + lean.x * 3) + up * (2.3 + 0.7 * cos(lamp * 0.8) - lean.y * 3) + eye * 3.1;

    float3 n, n2;
    float hit = bigCubes(stage, from, along, n), small = count > 0 ? smallCubes(stage, from, along, n2) : 1e6;
    bool isSmall = small < hit;
    if (isSmall) { hit = small; n = n2; }

    if (hit < 1e5) {
        float3 p = from + along * hit, way = light - p;
        float far = length(way), facing = max(0.0, dot(n, way / far));
        float3 nowhere;
        float shade = bigCubes(stage, p + n * 0.01, way / far, nowhere) < far ? 0.25 : 1.0;
        float shine = pow(max(0.0, dot(n, normalize(way / far + eye))), 60.0) * shade;
        float lit = 0.13 + facing * shade * 11.0 / (far * far + 4.0) + shine * 0.75 + flash * 0.8;
        // Each side keeps a tone of its own, as in the mark.
        lit *= 0.8 + 0.28 * n.y;
        const half3 gold[4] = { half3(0.17, 0.10, 0.0), half3(0.78, 0.50, 0.0), half3(1.0, 0.83, 0.17), half3(1.0, 0.98, 0.86) };
        return half4(pick(gold, 3, isSmall ? lit + 0.12 : lit, t), 1);
    }

    // The ground they float over, with their shadow on it and the ring that a claim sends out.
    float down = (from.y + 2.35) / -along.y;
    float3 ground = from + along * down, way = light - ground;
    float far = length(way);
    float3 nowhere;
    float shade = bigCubes(stage, ground, way / far, nowhere) < far ? 0.12 : 1.0;
    float2 flat = ground.xz;
    float wide = length(flat);
    float lit = 0.62 * exp(-dot(flat - light.xz * 0.35, flat - light.xz * 0.35) * 0.075) * shade;
    if (ring > 0 && ring < 1) lit += 1.1 * (1 - ring) * exp(-pow((wide - ring * 7.5) * 2.2, 2.0));
    // Quiet at the edges, where the words are.
    float2 share = position / size;
    lit *= smoothstep(0.1, 0.4, share.y) * smoothstep(0.99, 0.6, share.y);
    const half3 grey[4] = { half3(color.rgb), half3(0.20, 0.20, 0.215), half3(0.44, 0.44, 0.46), half3(0.80, 0.80, 0.82) };
    return half4(pick(grey, 3, lit, t), 1);
}

/// A dithered band of yellow that crosses the number once.
[[ stitchable ]] half4 sweep(float2 position, half4 color, float2 size, float dot_, float share) {
    if (color.a < 0.01) return color;
    float2 cell = floor(position / dot_);
    float along = (position.x + position.y * 0.6) / (size.x + size.y * 0.6);
    float near = 1 - abs(along - mix(-0.35, 1.35, share)) / 0.35;
    return near > threshold(cell) ? half4(half3(1.0, 0.85, 0.24) * color.a, color.a) : color;
}
