// Small exact LP solver (dense two-phase simplex, Bland's rule) for ground truth.
//   minimise c·x   subject to   A x <= b,  x >= 0
// Returns { status: 'optimal' | 'infeasible' | 'unbounded', x, obj, farkas }
// `farkas` (infeasible only): lambda >= 0 with lambda·A >= 0 (per column) and lambda·b < 0 —
// a certificate that can be re-checked with plain arithmetic, independent of the pivoting.
'use strict';
const EPS = 1e-9;

function lp(c, A, b) {
  const m = A.length, n = c.length;
  const sgn = b.map((v) => (v < 0 ? -1 : 1));
  const artRows = [];
  for (let i = 0; i < m; i++) if (sgn[i] < 0) artRows.push(i);
  const N = n + m + artRows.length;
  const T = [];
  const basis = new Array(m);
  let ai = 0;
  for (let i = 0; i < m; i++) {
    const row = new Float64Array(N + 1);
    for (let j = 0; j < n; j++) row[j] = sgn[i] * A[i][j];
    row[n + i] = sgn[i];
    row[N] = sgn[i] * b[i];
    if (sgn[i] < 0) { row[n + m + ai] = 1; basis[i] = n + m + ai; ai++; } else basis[i] = n + i;
    T.push(row);
  }
  function pivot(r, col) {
    const pr = T[r], pv = pr[col];
    for (let j = 0; j <= N; j++) pr[j] /= pv;
    for (let i = 0; i < m; i++) {
      if (i === r) continue;
      const f = T[i][col];
      if (f === 0) continue;
      const ri = T[i];
      for (let j = 0; j <= N; j++) ri[j] -= f * pr[j];
    }
    basis[r] = col;
  }
  function reduced(cost) {
    const d = new Float64Array(N);
    for (let j = 0; j < N; j++) {
      let z = cost[j];
      for (let i = 0; i < m; i++) { const cb = cost[basis[i]]; if (cb !== 0) z -= cb * T[i][j]; }
      d[j] = z;
    }
    return d;
  }
  function run(cost, maxCol) {
    for (let it = 0; it < 20000; it++) {
      const d = reduced(cost);
      let col = -1;
      for (let j = 0; j < maxCol; j++) if (d[j] < -EPS) { col = j; break; } // Bland
      if (col === -1) return 'optimal';
      let r = -1, best = Infinity;
      for (let i = 0; i < m; i++) {
        if (T[i][col] > EPS) {
          const q = T[i][N] / T[i][col];
          if (q < best - 1e-12 || (Math.abs(q - best) <= 1e-12 && (r === -1 || basis[i] < basis[r]))) { best = q; r = i; }
        }
      }
      if (r === -1) return 'unbounded';
      pivot(r, col);
    }
    throw new Error('simplex: iteration limit');
  }
  // Phase 1
  if (artRows.length) {
    const cost1 = new Float64Array(N);
    for (let j = n + m; j < N; j++) cost1[j] = 1;
    run(cost1, N);
    let w = 0;
    for (let i = 0; i < m; i++) if (basis[i] >= n + m) w += T[i][N];
    if (w > 1e-7) {
      const d = reduced(cost1);
      const lambda = [];
      for (let i = 0; i < m; i++) lambda.push(Math.max(0, d[n + i]));
      return { status: 'infeasible', farkas: lambda };
    }
    for (let i = 0; i < m; i++) {
      if (basis[i] >= n + m) {
        for (let j = 0; j < n + m; j++) if (Math.abs(T[i][j]) > 1e-7) { pivot(i, j); break; }
      }
    }
  }
  const cost2 = new Float64Array(N);
  for (let j = 0; j < n; j++) cost2[j] = c[j];
  const st = run(cost2, n + m);
  if (st === 'unbounded') return { status: 'unbounded' };
  const x = new Array(n).fill(0);
  for (let i = 0; i < m; i++) if (basis[i] < n) x[basis[i]] = T[i][N];
  let obj = 0;
  for (let j = 0; j < n; j++) obj += c[j] * x[j];
  return { status: 'optimal', x, obj };
}

// Re-check a Farkas certificate with plain arithmetic.
function checkFarkas(A, b, lambda) {
  const n = A[0].length;
  let lb = 0;
  for (let i = 0; i < A.length; i++) { if (lambda[i] < -1e-12) return false; lb += lambda[i] * b[i]; }
  if (!(lb < -1e-9)) return false;
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (let i = 0; i < A.length; i++) s += lambda[i] * A[i][j];
    if (s < -1e-7) return false;
  }
  return true;
}

module.exports = { lp, checkFarkas };

// ---- self-test: random small LPs against brute-force vertex enumeration ----
if (require.main === module) {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  function det(M) { // gaussian elimination
    const n = M.length; const a = M.map((r) => r.slice()); let d = 1;
    for (let i = 0; i < n; i++) {
      let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
      if (Math.abs(a[p][i]) < 1e-12) return 0;
      if (p !== i) { [a[p], a[i]] = [a[i], a[p]]; d = -d; }
      d *= a[i][i];
      for (let r = i + 1; r < n; r++) { const f = a[r][i] / a[i][i]; for (let k = i; k < n; k++) a[r][k] -= f * a[i][k]; }
    }
    return d;
  }
  function solveSq(M, v) {
    const n = M.length; const a = M.map((r, i) => r.concat([v[i]]));
    for (let i = 0; i < n; i++) {
      let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
      if (Math.abs(a[p][i]) < 1e-11) return null;
      [a[p], a[i]] = [a[i], a[p]];
      for (let r = 0; r < n; r++) if (r !== i) { const f = a[r][i] / a[i][i]; for (let k = i; k <= n; k++) a[r][k] -= f * a[i][k]; }
    }
    return a.map((r, i) => r[n] / r[i]);
  }
  function brute(c, A, b) { // enumerate vertices of {Ax<=b, x>=0}: choose n active among m+n constraints
    const m = A.length, n = c.length;
    const rows = A.map((r, i) => ({ a: r, b: b[i] }));
    for (let j = 0; j < n; j++) { const a = new Array(n).fill(0); a[j] = -1; rows.push({ a, b: 0 }); }
    let best = null;
    const idx = [];
    (function rec(start) {
      if (idx.length === n) {
        const x = solveSq(idx.map((i) => rows[i].a), idx.map((i) => rows[i].b));
        if (!x) return;
        for (const r of rows) { let s = 0; for (let j = 0; j < n; j++) s += r.a[j] * x[j]; if (s > r.b + 1e-7) return; }
        let o = 0; for (let j = 0; j < n; j++) o += c[j] * x[j];
        if (best === null || o < best) best = o;
        return;
      }
      for (let i = start; i < rows.length; i++) { idx.push(i); rec(i + 1); idx.pop(); }
    })(0);
    return best;
  }
  let ok = 0, bad = 0, infeas = 0;
  for (let t = 0; t < 4000; t++) {
    const n = 2 + Math.floor(rnd() * 3), m = 2 + Math.floor(rnd() * 5);
    const A = [], b = [];
    for (let i = 0; i < m; i++) { A.push(Array.from({ length: n }, () => Math.round((rnd() * 10 - 4) * 10) / 10)); b.push(Math.round((rnd() * 20 - 5) * 10) / 10); }
    for (let j = 0; j < n; j++) { const a = new Array(n).fill(0); a[j] = 1; A.push(a); b.push(5 + Math.floor(rnd() * 5)); } // box, keeps it bounded
    const c = Array.from({ length: n }, () => Math.round((rnd() * 10 - 5) * 10) / 10);
    const r = lp(c, A, b);
    const bf = brute(c, A, b);
    if (r.status === 'infeasible') {
      infeas++;
      if (bf === null && checkFarkas(A, b, r.farkas)) ok++; else { bad++; if (bad < 5) console.log('MISMATCH infeasible', { bf, cert: checkFarkas(A, b, r.farkas) }); }
    } else if (r.status === 'optimal') {
      if (bf !== null && Math.abs(bf - r.obj) < 1e-6) ok++; else { bad++; if (bad < 5) console.log('MISMATCH optimal', r.obj, bf); }
    } else { bad++; console.log('unexpected', r.status); }
  }
  console.log(`self-test: ${ok} agree, ${bad} disagree (${infeas} infeasible cases, each with a verified certificate)`);
}
