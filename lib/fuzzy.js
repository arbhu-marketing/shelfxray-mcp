// Tiny dependency-free fuzzy matcher used to turn bad inputs into "did you mean" hints.
const normStr = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const stem = (w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
const tokens = (s) => normStr(s).split(" ").filter(Boolean).map(stem);

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Closest canonical values to a user string.
 * @param {string} value user input
 * @param {string[]} candidates canonical values
 * @param {Record<string,string>} aliases normalized alias -> normalized canonical (also searched)
 * @param {number} max how many suggestions
 * @returns {string[]} canonical values, best first (empty when nothing is reasonably close)
 */
export function suggest(value, candidates, aliases = {}, max = 3) {
  const q = normStr(value).slice(0, 80);
  if (!q) return [];
  const qt = tokens(q);
  const byNorm = new Map(candidates.map((c) => [normStr(c), c]));
  const scored = new Map();
  const consider = (label, canonical) => {
    const n = normStr(label);
    if (!n) return;
    const lev = levenshtein(q, n);
    const limit = Math.max(2, Math.floor(0.34 * Math.max(q.length, n.length)));
    const nt = tokens(n);
    const overlap = qt.filter((t) => nt.includes(t)).length;
    const prefix = q.length >= 3 && (n.startsWith(q) || q.startsWith(n) || nt.some((t) => t.startsWith(q)) || qt.some((t) => t.length >= 3 && n.startsWith(t)));
    if (lev > limit && !overlap && !prefix) return;
    const score = overlap * 10 + (prefix ? 5 : 0) - lev;
    if (!scored.has(canonical) || scored.get(canonical) < score) scored.set(canonical, score);
  };
  for (const c of candidates) consider(c, c);
  for (const [alias, target] of Object.entries(aliases)) {
    const canonical = byNorm.get(normStr(target));
    if (canonical) consider(alias, canonical);
  }
  return [...scored.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max).map(([c]) => c);
}
