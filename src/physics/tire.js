// Combined-slip tire model based on a normalised Pacejka "magic formula".
// Longitudinal slip (sigma) and slip angle (tan alpha) are normalised by their
// peak values and combined into a single slip magnitude, which gives a
// friction-ellipse behaviour: braking or accelerating hard reduces the
// available cornering grip and vice versa.

const FZ_NOMINAL = 4000; // N

export function prepareTire(p) {
  // B chosen so that the curve peaks exactly at normalised slip = 1
  p.B = Math.tan(Math.PI / (2 * p.shape));
  return p;
}

/**
 * @returns {number} friction coefficient for this load (load sensitivity applied)
 */
export function tireMu(p, Fz, surfaceMu) {
  const mu = p.mu * surfaceMu * (1 - p.loadSens * (Fz / FZ_NOMINAL - 1));
  return Math.max(0.2, mu);
}

/**
 * Computes tire forces in the wheel frame.
 * @param out   array [Fx, Fy, combinedSlip]
 * @param p     tire params (prepared)
 * @param Fz    normal load (N)
 * @param sigma longitudinal slip ratio
 * @param tanA  tangent of slip angle (positive = contact patch sliding left)
 * @param surfaceMu surface grip multiplier
 */
export function tireForces(out, p, Fz, sigma, tanA, surfaceMu) {
  out[0] = 0; out[1] = 0; out[2] = 0;
  if (Fz <= 0) return out;
  const s = sigma / p.peakSlip;
  // cornering stiffness grows sub-linearly with load (≈ Fz^0.6), so the peak
  // slip angle moves out as the tyre is loaded
  const a = tanA / (p.peakAngle * Math.pow(Math.max(Fz, 400) / FZ_NOMINAL, 0.4));
  const rho = Math.sqrt(s * s + a * a);
  out[2] = rho;
  if (rho < 1e-7) return out;
  const D = tireMu(p, Fz, surfaceMu) * Fz;
  const Br = p.B * rho;
  const f = Math.sin(p.shape * Math.atan(Br));
  const F = D * f;
  out[0] = F * s / rho;
  out[1] = -F * a / rho * 0.96; // lateral peak slightly lower than longitudinal
  return out;
}

/** Initial slope dFx/dsigma — used for the implicit wheel-spin integration */
export function tireLongStiffness(p, Fz, surfaceMu) {
  if (Fz <= 0) return 0;
  return tireMu(p, Fz, surfaceMu) * Fz * p.B * p.shape / p.peakSlip;
}
