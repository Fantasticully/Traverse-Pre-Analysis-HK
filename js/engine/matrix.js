/**
 * Pure-JS Linear Algebra Utilities for 2D Geodetic Least Squares Adjustment
 * Includes symmetric positive-definite Cholesky solver, block/general matrix ops,
 * condition/rank diagnostics, and exact 2x2 covariance eigendecomposition.
 */

export function zeros(rows, cols) {
  const out = new Array(rows);
  for (let r = 0; r < rows; r++) {
    out[r] = new Float64Array(cols);
  }
  return out;
}

export function identity(n) {
  const I = zeros(n, n);
  for (let i = 0; i < n; i++) I[i][i] = 1.0;
  return I;
}

export function transpose(A) {
  const rows = A.length;
  const cols = rows > 0 ? A[0].length : 0;
  const AT = zeros(cols, rows);
  for (let r = 0; r < rows; r++) {
    const row = A[r];
    for (let c = 0; c < cols; c++) {
      AT[c][r] = row[c];
    }
  }
  return AT;
}

export function matMul(A, B) {
  const rA = A.length;
  const cA = rA > 0 ? A[0].length : 0;
  const cB = B.length > 0 ? B[0].length : 0;
  const C = zeros(rA, cB);
  for (let i = 0; i < rA; i++) {
    const rowA = A[i];
    const rowC = C[i];
    for (let k = 0; k < cA; k++) {
      const aik = rowA[k];
      if (aik === 0) continue;
      const rowB = B[k];
      for (let j = 0; j < cB; j++) {
        rowC[j] += aik * rowB[j];
      }
    }
  }
  return C;
}

/**
 * Computes A^T * P * A where P is symmetric (n x n) and A is (n x u).
 */
export function computeNormalMatrix(A, P) {
  const AT = transpose(A);
  const ATP = matMul(AT, P);
  const N = matMul(ATP, A);
  // Enforce exact symmetry
  const u = N.length;
  for (let i = 0; i < u; i++) {
    for (let j = i + 1; j < u; j++) {
      const avg = 0.5 * (N[i][j] + N[j][i]);
      N[i][j] = avg;
      N[j][i] = avg;
    }
  }
  return { N, AT, ATP };
}

/**
 * Inverts a symmetric positive-definite matrix using Cholesky decomposition (N = L * L^T),
 * with diagonal scaling for numerical stability when mixing coordinate (m) and orientation (rad) unknowns.
 * Returns { inv, ok, deficientIndex, conditionEstimate }
 */
export function invertSymmetricPD(M) {
  const n = M.length;
  if (n === 0) {
    return { inv: [], ok: true, deficientIndex: -1, conditionEstimate: 1 };
  }

  // Diagonal pre-scaling D = diag(1 / sqrt(M_ii)) so meters & radians are balanced
  const scale = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const diag = M[i][i];
    if (!(diag > 1e-18) || !Number.isFinite(diag)) {
      return { inv: null, ok: false, deficientIndex: i, conditionEstimate: Infinity };
    }
    scale[i] = 1.0 / Math.sqrt(diag);
  }

  const S = zeros(n, n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      const v = M[i][j] * scale[i] * scale[j];
      S[i][j] = v;
      S[j][i] = v;
    }
  }

  // Cholesky factorization S = L * L^T
  const L = zeros(n, n);
  let minPivot = Infinity;
  let maxPivot = 0;

  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = S[i][j];
      for (let k = 0; k < j; k++) {
        sum -= L[i][k] * L[j][k];
      }
      if (i === j) {
        if (!(sum > 1e-11) || !Number.isFinite(sum)) {
          return { inv: null, ok: false, deficientIndex: i, conditionEstimate: Infinity };
        }
        const root = Math.sqrt(sum);
        L[i][i] = root;
        if (root < minPivot) minPivot = root;
        if (root > maxPivot) maxPivot = root;
      } else {
        L[i][j] = sum / L[j][j];
      }
    }
  }

  const conditionEstimate = (maxPivot / minPivot) ** 2;
  if (conditionEstimate > 1e13) {
    return { inv: null, ok: false, deficientIndex: -1, conditionEstimate };
  }

  // Invert lower triangular L -> Linv
  const Linv = zeros(n, n);
  for (let i = 0; i < n; i++) {
    Linv[i][i] = 1.0 / L[i][i];
    for (let j = 0; j < i; j++) {
      let sum = 0;
      for (let k = j; k < i; k++) {
        sum -= L[i][k] * Linv[k][j];
      }
      Linv[i][j] = sum / L[i][i];
    }
  }

  // S^-1 = Linv^T * Linv, then unscale: M^-1_ij = scale[i] * S^-1_ij * scale[j]
  const inv = zeros(n, n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = 0;
      const startK = Math.max(i, j);
      for (let k = startK; k < n; k++) {
        sum += Linv[k][i] * Linv[k][j];
      }
      const val = sum * scale[i] * scale[j];
      inv[i][j] = val;
      inv[j][i] = val;
    }
  }

  return { inv, ok: true, deficientIndex: -1, conditionEstimate };
}

/**
 * Inverts a block-diagonal symmetric covariance matrix C_l given an array of blocks:
 * Each block is { indices: number[], matrix: number[][] } or diagonal entries.
 */
export function invertBlockSymmetric(C) {
  return invertSymmetricPD(C);
}

/**
 * Exact 2D Error Ellipse from a 2x2 Easting-Northing covariance submatrix:
 * [ varE,  covEN ]
 * [ covEN, varN  ]
 *
 * Returns semi-major axis `a` (1-sigma, same units as sqrt(var)),
 * semi-minor axis `b` (1-sigma), and `bearingRad` (Whole Circle Bearing of semi-major axis,
 * clockwise from North in [0, pi)).
 */
export function eigen2x2Ellipse(varE, varN, covEN) {
  const safeVarE = Math.max(0, varE);
  const safeVarN = Math.max(0, varN);
  const mean = 0.5 * (safeVarE + safeVarN);
  const diff = 0.5 * (safeVarN - safeVarE); // note: N - E for North-up bearing formula
  const radius = Math.hypot(diff, covEN);

  const lambdaMax = Math.max(0, mean + radius);
  const lambdaMin = Math.max(0, mean - radius);

  const a = Math.sqrt(lambdaMax);
  const b = Math.sqrt(lambdaMin);

  // Bearing theta clockwise from North satisfies: tan(2*theta) = 2*covEN / (varN - varE)
  let bearingRad = 0.5 * Math.atan2(2 * covEN, safeVarN - safeVarE);
  if (bearingRad < 0) bearingRad += Math.PI;

  // Unit vector along semi-major axis in (E, N)
  const uE = Math.sin(bearingRad);
  const uN = Math.cos(bearingRad);

  return {
    a,
    b,
    bearingRad,
    bearingDeg: (bearingRad * 180) / Math.PI,
    sigmaE: Math.sqrt(safeVarE),
    sigmaN: Math.sqrt(safeVarN),
    sigma2D: Math.sqrt(safeVarE + safeVarN),
    uE,
    uN
  };
}
