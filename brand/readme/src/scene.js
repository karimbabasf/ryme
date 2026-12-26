/** Runs in the page. Draws the cubes and the words with the app's own shader, one pixel for one dot. */
/** Words in Geist Pixel at its own size, where a block of the font is one pixel: lines of # and dots. */
export async function spell(texts, font, spacing) {
  document.fonts.add(await new FontFace("Pixel", `url(data:font/ttf;base64,${font})`).load());
  const size = 1000 / 38, wide = 128, high = 32; // the font has 1000 units, and 38 to a block
  return texts.map((text) => {
    const pen = new OffscreenCanvas(wide, high).getContext("2d");
    pen.font = `${size}px Pixel`;
    pen.letterSpacing = `${spacing}px`;
    pen.fillText(text, 0, 24);
    const alpha = pen.getImageData(0, 0, wide, high).data, isOn = (x, y) => alpha[(y * wide + x) * 4 + 3] > 127;
    const all = (n) => Array.from({ length: n }, (_, i) => i), xs = all(wide).filter((x) => all(high).some((y) => isOn(x, y))), ys = all(high).filter((y) => all(wide).some((x) => isOn(x, y)));
    return all(ys.at(-1) - ys[0] + 1).map((y) => all(xs.at(-1) - xs[0] + 1).map((x) => (isOn(x + xs[0], y + ys[0]) ? "#" : ".")).join(""));
  });
}

export function stage({ vertex, fragment, words, cols, rows }) {
  const canvas = new OffscreenCanvas(cols, rows), gl = canvas.getContext("webgl2", { antialias: false });
  const program = gl.createProgram();
  for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, text); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program); gl.useProgram(program);
  const target = gl.createTexture();
  gl.activeTexture(gl.TEXTURE7);
  gl.bindTexture(gl.TEXTURE_2D, target);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, cols, rows);
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
  // One texture for each word: a dot of it is a block.
  words.forEach((lines, i) => {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, lines[0].length, lines.length);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, lines[0].length, lines.length, gl.RED, gl.UNSIGNED_BYTE, Uint8Array.from(lines.join(""), (c) => (c === "#" ? 255 : 0)));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  });
  const at = (name) => gl.getUniformLocation(program, name);
  gl.uniform1f(at("rows"), rows);
  gl.viewport(0, 0, cols, rows);
  /** RGBA of every dot, first row on top. The alpha says which part of the object it is: 1 to 3, 0 for the ground. */
  return (look) => {
    for (const [name, v] of Object.entries(look)) {
      const u = at(name);
      if (name === "kind" || name === "isFloorOnly") gl.uniform1i(u, +v); else Array.isArray(v) ? gl[`uniform${v.length}f`](u, ...v) : gl.uniform1f(u, v);
    }
    if (look.kind) gl.uniform1i(at("letters"), look.kind - 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const raw = new Uint8Array(cols * rows * 4), out = new Uint8Array(raw.length);
    gl.readPixels(0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    for (let y = 0; y < rows; y++) out.set(raw.subarray((rows - 1 - y) * cols * 4, (rows - y) * cols * 4), y * cols * 4);
    return out;
  };
}
