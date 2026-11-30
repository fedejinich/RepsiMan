const width = 320;
const height = 240;

function context(canvas: HTMLCanvasElement) {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Title raster unavailable');
  return ctx;
}

export function drawTitleRoad(canvas: HTMLCanvasElement) {
  const ctx = context(canvas);
  const frame = ctx.createImageData(width, height);
  let seed = 7717;
  const grain = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  for (let y = 0; y < height; y++) {
    const depth = (y - 128) / 112;
    const halfRoad = 5 + depth * 189;
    for (let x = 0; x < width; x++) {
      const offset = x - 160;
      const across = Math.abs(offset) / halfRoad;
      const i = 4 * (y * width + x);
      let light = 9 + 3 * Math.cos(y / 80) + 2 * Math.sin(x / 39 + y / 19) + grain() * 2;
      let g = 3,
        b = 10;
      if (depth >= 0 && Math.abs(offset) < halfRoad + grain() * 1.2) {
        const distance = Math.max(0.025, depth);
        const gravel = grain() * (8 + depth * 9) + 2 * Math.sin((x * 0.38) / distance + y * 0.91);
        const shoulder = Math.max(0, (across - 0.92) * 4);
        const shade = 46 * Math.exp(-(((depth - 0.48) / 0.063) ** 4));
        light = 40 + 125 * (1 - Math.exp(-depth * 9)) - shoulder * 57 - shade + gravel;
        if (Math.abs(offset) < Math.max(0.34, depth * 2.5) && (1.42 / distance) % 1 < 0.66) light += 58;
        g = 5;
        b = 2;
      }
      frame.data[i] = light;
      frame.data[i + 1] = light + g;
      frame.data[i + 2] = light + b;
      frame.data[i + 3] = 255;
    }
  }
  ctx.putImageData(frame, 0, 0);
}
