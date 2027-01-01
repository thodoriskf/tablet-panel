// Light colours and scenes, for the panel and for the small Lights window on the PC
const BULB_SVG = SVG(
  '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>',
);
const COLORS = [
  '#ff2a2a',
  '#ff7a00',
  '#ffd400',
  '#3ddc52',
  '#00c8ff',
  '#2a5bff',
  '#8a2be2',
  '#ff3fa4',
];
const hex2int = (h) => parseInt(h.slice(1), 16);
// a hue (0-359) as a full colour number, and back (null: too grey to have a hue)
const hsvInt = (h) => {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (1 - Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return (f(5) << 16) | (f(3) << 8) | f(1);
};
function rgbHue(v) {
  const r = ((v >> 16) & 255) / 255,
    g = ((v >> 8) & 255) / 255,
    b = (v & 255) / 255,
    mx = Math.max(r, g, b),
    mn = Math.min(r, g, b),
    d = mx - mn;
  if (d < 0.08) return null;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round((h * 60 + 360) % 360);
}
function kelvinRgb(k) {
  // approximate colour of white light, to show on the screen
  const t = k / 100;
  const r = t <= 66 ? 255 : 329.7 * Math.pow(t - 60, -0.1332);
  const g = t <= 66 ? 99.47 * Math.log(t) - 161.1 : 288.1 * Math.pow(t - 60, -0.0755);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5 * Math.log(t - 10) - 305;
  return [r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))));
}
// the colour a light shows: mode 1 is a colour, the others are white
const lightRgb = (b) =>
  b.mode === 1 ? [(b.rgb >> 16) & 255, (b.rgb >> 8) & 255, b.rgb & 255] : kelvinRgb(b.ct || 2700);

// the four white scenes: [brightness %, kelvin], the same as SCENES in yeelight.py. Settings can change them
const SCENE_VALUES = {
  bright: [100, 5000],
  relax: [60, 2700],
  movie: [15, 2200],
  night: [1, 1700],
};
