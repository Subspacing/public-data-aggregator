// Small statistics helpers for paired data. Exposed as window.Stats.
(function () {
  function mean(a) { let s = 0; for (const v of a) s += v; return s / a.length; }

  function pearson(x, y) {
    const n = x.length; if (n < 3) return NaN;
    const mx = mean(x), my = mean(y);
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
    return sxx && syy ? sxy / Math.sqrt(sxx * syy) : NaN;
  }

  function ranks(a) {
    const idx = a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]);
    const r = new Array(a.length);
    for (let i = 0; i < idx.length;) {
      let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
      const avg = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k][1]] = avg;
      i = j + 1;
    }
    return r;
  }

  function spearman(x, y) { return pearson(ranks(x), ranks(y)); }

  function ols(x, y) {
    const mx = mean(x), my = mean(y);
    let sxy = 0, sxx = 0;
    for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; }
    const slope = sxx ? sxy / sxx : 0;
    return { slope, intercept: my - slope * mx };
  }

  function residuals(y, z) {
    const f = ols(z, y);
    return y.map((v, i) => v - (f.intercept + f.slope * z[i]));
  }

  // Correlation of x and y after removing the linear effect of z from both.
  function partial(x, y, z) { return pearson(residuals(x, z), residuals(y, z)); }

  // Two-sided p-value for r with n points (t distribution, normal approx for large n).
  function pValue(r, n) {
    if (!isFinite(r) || n < 4) return NaN;
    const t = Math.abs(r) * Math.sqrt((n - 2) / Math.max(1e-12, 1 - r * r));
    const df = n - 2;
    // regularized incomplete beta via continued fraction
    const x = df / (df + t * t);
    return ibeta(x, df / 2, 0.5);
  }
  function ibeta(x, a, b) {
    if (x <= 0) return 0; if (x >= 1) return 1;
    const lbeta = lgamma(a + b) - lgamma(a) - lgamma(b);
    const front = Math.exp(Math.log(x) * a + Math.log(1 - x) * b + lbeta);
    if (x < (a + 1) / (a + b + 2)) return front * cf(x, a, b) / a;
    return 1 - front * cf(1 - x, b, a) / b;
  }
  function cf(x, a, b) {
    let c = 1, d = 1 - (a + b) * x / (a + 1); if (Math.abs(d) < 1e-30) d = 1e-30; d = 1 / d; let h = d;
    for (let m = 1; m <= 200; m++) {
      const m2 = 2 * m;
      let aa = m * (b - m) * x / ((a + m2 - 1) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; h *= d * c;
      aa = -(a + m) * (a + b + m) * x / ((a + m2) * (a + m2 + 1));
      d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d;
      const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-10) break;
    }
    return h;
  }
  function lgamma(z) {
    const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    let x = z, y = z, tmp = x + 5.5; tmp -= (x + 0.5) * Math.log(tmp); let ser = 1.000000000190015;
    for (const c of g) ser += c / ++y;
    return -tmp + Math.log(2.5066282746310005 * ser / x);
  }

  function strength(r) {
    const a = Math.abs(r);
    if (!isFinite(a)) return "no";
    if (a < 0.1) return "almost no";
    if (a < 0.3) return "a weak";
    if (a < 0.5) return "a moderate";
    if (a < 0.7) return "a strong";
    return "a very strong";
  }

  window.Stats = { mean, pearson, spearman, ols, partial, residuals, pValue, strength };
})();
