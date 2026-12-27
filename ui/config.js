// config.json: parse and check. A bad value is dropped with a message, so a typo can't keep the shell from starting
// (xterm throws on values it doesn't accept).
const NUMBERS = { fontSize: 1, lineHeight: 1, columns: 1, rows: 1, scrollSensitivity: 0.01 }; // key -> smallest value
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const CHECKS = { // key -> [whether a value is fine, what it should be]
  theme: [(v) => typeof v === 'string' || isObject(v), 'a theme name or an object of colors'],
  fontFamily: [(v) => typeof v === 'string', 'a string'],
  nvimImages: [(v) => typeof v === 'boolean', 'true or false'],
  renderer: [(v) => typeof v === 'string', '"webgl" or "dom"'],
  autoDetectIgnore: [(v) => Array.isArray(v) && v.every((s) => typeof s === 'string'), 'a list of patterns, like ["*.tex"]'],
};

// { cfg, errors }: the usable part of the config, and a message for everything else.
function parseConfig(text) {
  let raw;
  try {
    raw = JSON.parse(text || '{}');
  } catch (e) {
    return { cfg: {}, errors: [`config.json: ${e.message}`] };
  }
  if (!isObject(raw)) return { cfg: {}, errors: ['config.json: should be an object, { ... }'] };
  const cfg = {}, errors = [];
  for (let [key, v] of Object.entries(raw)) {
    let ok = true, want = '';
    if (key in NUMBERS) {
      if (typeof v === 'string' && v.trim()) v = Number(v);
      ok = Number.isFinite(v) && v >= NUMBERS[key];
      want = `a number, at least ${NUMBERS[key]}`;
    } else if (key in CHECKS) {
      ok = CHECKS[key][0](v);
      want = CHECKS[key][1];
    }
    if (ok) cfg[key] = v; else errors.push(`config.json: ${key} should be ${want}`);
  }
  return { cfg, errors };
}
