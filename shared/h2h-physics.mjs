// Shared deterministic 3D Air-Blower Lottery Sphere Physics ("Lồng cầu thổi khí")
// Right-handed coordinates (Three.js):
//   Sphere center = (0, 0, 0), radius = H2H_GLOBE_R (1.0)
//   Gravity along -Y
//   Smooth toroidal fountain convection from bottom vent (0, -1, 0):
//     - Center upward air column launches balls cleanly to the top dome
//     - Slowly precessing jet axis adds organic front/back/left/right variation
//     - Top dome spreads balls radially outward in smooth parabolic arcs
//     - Gravity + curved bottom bowl slide falling balls right back into the jet
//     - Zero white-noise frame jitter -> silky, weighty real-life ping-pong motion!

export const H2H_FIXED_DT = 1 / 60;
export const H2H_GLOBE_R = 1.0;
export const H2H_BALL_R = 0.145;
export const H2H_MIN_SPIN_MS = 15000;
export const H2H_STOP_DURATION_MS = 2800;
export const H2H_MAX_SIM_STEPS = 5400; // 90s cap

const GRAVITY = 10.6;
const WALL_RESTITUTION = 0.78;
const WALL_FRICTION = 0.06;
const BALL_RESTITUTION = 0.82;
const BALL_FRICTION = 0.12;
const AIR_DRAG = 0.994;
const SETTLE_DRAG = 0.982;
const ANG_DRAG = 0.978;
const MAX_SPEED = 8.6;
const FAN_RAMP_UP_STEPS = 32;   // ~0.53s smooth blower spool-up
const FAN_RAMP_DOWN_STEPS = 54; // ~0.9s realistic blower wind-down -> balls cascade to bottom
const PRE_SETTLE_STEPS = 300;   // ~5.0s gravity settle -> 100% grounded pile

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quatNormalize(b) {
  const len = Math.hypot(b.qx, b.qy, b.qz, b.qw);
  if (len > 1e-8) {
    b.qx /= len;
    b.qy /= len;
    b.qz /= len;
    b.qw /= len;
  } else {
    b.qx = 0;
    b.qy = 0;
    b.qz = 0;
    b.qw = 1;
  }
}

function integrateQuat(b, dt) {
  const wx = b.wx;
  const wy = b.wy;
  const wz = b.wz;
  const qx = b.qx;
  const qy = b.qy;
  const qz = b.qz;
  const qw = b.qw;
  const halfDt = 0.5 * dt;

  b.qx += halfDt * (wx * qw + wy * qz - wz * qy);
  b.qy += halfDt * (wy * qw + wz * qx - wx * qz);
  b.qz += halfDt * (wz * qw + wx * qy - wy * qx);
  b.qw += halfDt * (-wx * qx - wy * qy - wz * qz);
  quatNormalize(b);
}

function applySpinTorque(b, rx, ry, rz, jx, jy, jz, invI) {
  b.wx += (ry * jz - rz * jy) * invI;
  b.wy += (rz * jx - rx * jz) * invI;
  b.wz += (rx * jy - ry * jx) * invI;
}

function resolveBallCollisions3D(bodies, iterations, isSettle) {
  const minDist = H2H_BALL_R * 2;
  const minDistSq = minDist * minDist;
  const n = bodies.length;
  const invI = 2.5 / (H2H_BALL_R * H2H_BALL_R);
  const restitution = isSettle ? 0.18 : BALL_RESTITUTION;

  for (let iter = 0; iter < iterations; iter += 1) {
    for (let i = 0; i < n; i += 1) {
      const a = bodies[i];
      for (let j = i + 1; j < n; j += 1) {
        const b = bodies[j];
        const dx = b.x - a.x;
        if (dx >= minDist || dx <= -minDist) continue;
        const dy = b.y - a.y;
        if (dy >= minDist || dy <= -minDist) continue;
        const dz = b.z - a.z;
        if (dz >= minDist || dz <= -minDist) continue;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq >= minDistSq || dSq < 1e-10) continue;

        const d = Math.sqrt(dSq);
        const invD = 1 / d;
        const nx = dx * invD;
        const ny = dy * invD;
        const nz = dz * invD;
        const overlap = (minDist - d) * 0.5;

        a.x -= nx * overlap;
        a.y -= ny * overlap;
        a.z -= nz * overlap;
        b.x += nx * overlap;
        b.y += ny * overlap;
        b.z += nz * overlap;

        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const rvz = b.vz - a.vz;
        const relNorm = rvx * nx + rvy * ny + rvz * nz;

        if (relNorm < 0) {
          const jImp = -(1 + restitution) * relNorm * 0.5;
          a.vx -= jImp * nx;
          a.vy -= jImp * ny;
          a.vz -= jImp * nz;
          b.vx += jImp * nx;
          b.vy += jImp * ny;
          b.vz += jImp * nz;

          // Realistic tangential contact friction -> organic rolling spin on impact
          const tvx = rvx - relNorm * nx;
          const tvy = rvy - relNorm * ny;
          const tvz = rvz - relNorm * nz;
          const tLen = Math.hypot(tvx, tvy, tvz);
          if (tLen > 1e-5) {
            const tx = tvx / tLen;
            const ty = tvy / tLen;
            const tz = tvz / tLen;
            const jt = Math.min(tLen * 0.4, Math.abs(jImp) * BALL_FRICTION);
            const jx = -tx * jt;
            const jy = -ty * jt;
            const jz = -tz * jt;

            a.vx -= jx;
            a.vy -= jy;
            a.vz -= jz;
            b.vx += jx;
            b.vy += jy;
            b.vz += jz;

            applySpinTorque(a, nx * H2H_BALL_R, ny * H2H_BALL_R, nz * H2H_BALL_R, -jx, -jy, -jz, invI * 0.14);
            applySpinTorque(b, -nx * H2H_BALL_R, -ny * H2H_BALL_R, -nz * H2H_BALL_R, jx, jy, jz, invI * 0.14);
          }
        }
      }
    }
  }
}

export function createPhysicsWorld(balls, seed) {
  const list = Array.isArray(balls) ? balls : [];
  const count = list.length;
  const rng = mulberry32((seed || 1) >>> 0);
  const bodies = [];
  const maxR = H2H_GLOBE_R - H2H_BALL_R - 0.03;

  for (let i = 0; i < count; i += 1) {
    const b = list[i];
    const angle = i * 2.39996 + rng() * 0.25;
    const layer = Math.floor(i / 8);
    const radXZ = (0.14 + (i % 8) * 0.068) * (1 - layer * 0.12);
    let x = Math.cos(angle) * radXZ;
    let z = Math.sin(angle) * radXZ;
    let y = -0.78 + layer * (H2H_BALL_R * 2.08) + rng() * 0.04;

    const r = Math.hypot(x, y, z);
    if (r > maxR && r > 0) {
      x = (x / r) * maxR;
      y = (y / r) * maxR;
      z = (z / r) * maxR;
    }

    // Gentle upright-biased random orientation so numbers stay inviting while idle
    const ax = rng() - 0.5;
    const ay = rng() - 0.5;
    const az = rng() - 0.5;
    const al = Math.hypot(ax, ay, az) || 1;
    const tilt = (rng() - 0.5) * 0.72;
    const s = Math.sin(tilt * 0.5);

    bodies.push({
      id: b.id,
      value: b.value,
      // Smooth per-ball phase & aerodynamic lift variance (no frame-to-frame white noise!)
      phase: rng() * Math.PI * 2,
      freq: 0.035 + rng() * 0.04,
      liftBias: 0.88 + rng() * 0.28,
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      wx: 0,
      wy: 0,
      wz: 0,
      qx: (ax / al) * s,
      qy: (ay / al) * s,
      qz: (az / al) * s,
      qw: Math.cos(tilt * 0.5),
    });
  }

  const world = {
    bodies,
    fanPower: 0,
    stepCount: 0,
    rng,
  };

  for (let s = 0; s < PRE_SETTLE_STEPS; s += 1) {
    stepPhysicsWorld(world, 'idle', 0, 0, true);
  }

  world.stepCount = 0;
  world.fanPower = 0;
  for (let i = 0; i < world.bodies.length; i += 1) {
    const b = world.bodies[i];
    b.vx = 0;
    b.vy = 0;
    b.vz = 0;
    b.wx = 0;
    b.wy = 0;
    b.wz = 0;
  }

  return world;
}

export function clonePhysicsSnapshot(world) {
  const bodies = world.bodies;
  const snap = new Array(bodies.length);
  for (let i = 0; i < bodies.length; i += 1) {
    const b = bodies[i];
    snap[i] = {
      id: b.id,
      value: b.value,
      x: b.x,
      y: b.y,
      z: b.z,
      qx: b.qx,
      qy: b.qy,
      qz: b.qz,
      qw: b.qw,
    };
  }
  return snap;
}

export function computeFanPowerAtStep(step, phase, stopStep) {
  if (phase === 'idle') return 0;

  if (phase === 'spinning' || step < stopStep) {
    const ramp = Math.min(1, step / FAN_RAMP_UP_STEPS);
    const smooth = ramp * ramp * (3 - 2 * ramp);
    // Smooth organic blower surge (slow pulsing air pressure, never jerky)
    const surge = 1 + 0.16 * Math.sin(step * 0.09) + 0.08 * Math.cos(step * 0.043);
    return smooth * surge;
  }

  const u = Math.max(0, Math.min(1, (step - stopStep) / FAN_RAMP_DOWN_STEPS));
  return Math.pow(1 - u, 2.2);
}

export function stepPhysicsWorld(world, phase, stopStep, _stopSteps, isSettle) {
  const dt = H2H_FIXED_DT;
  const tStep = world.stepCount;
  const fan = isSettle ? 0 : computeFanPowerAtStep(tStep, phase, stopStep);
  world.fanPower = fan;

  const bodies = world.bodies;
  const n = bodies.length;
  const maxR = H2H_GLOBE_R - H2H_BALL_R;
  const invI = 2.5 / (H2H_BALL_R * H2H_BALL_R);
  const wallRest = isSettle ? 0.16 : WALL_RESTITUTION;

  // Smoothly wandering air-jet nozzle focus inside lower center so plume leans naturally in 3D
  const jetCenterX = 0.14 * Math.sin(tStep * 0.031) + 0.06 * Math.cos(tStep * 0.071);
  const jetCenterZ = 0.14 * Math.cos(tStep * 0.027) + 0.06 * Math.sin(tStep * 0.063);

  for (let i = 0; i < n; i += 1) {
    const b = bodies[i];

    // Real continuous downward gravity
    b.vy -= GRAVITY * dt;

    if (fan > 0.01) {
      const dxJet = b.x - jetCenterX;
      const dzJet = b.z - jetCenterZ;
      const dJet = Math.hypot(dxJet, dzJet);
      const rXZ = Math.hypot(b.x, b.z);

      // Smooth per-ball gust factor (continuous in time -> zero jitter!)
      const gust = b.liftBias * (1 + 0.28 * Math.sin(tStep * b.freq + b.phase));

      // 1. Coherent upward air jet column from bottom vent
      const coneR = 0.56 + 0.12 * Math.max(0, b.y + 0.5);
      if (dJet < coneR && b.y < 0.68) {
        const radial = 1 - dJet / coneR;
        const radialSmooth = radial * radial * (3 - 2 * radial);
        const heightFade = Math.max(0.24, (0.76 - b.y) / 1.48);
        const upwardAccel = 56.0 * radialSmooth * heightFade * gust * fan;
        b.vy += upwardAccel * dt;

        // Smooth horizontal drift inside plume so balls fan out gracefully
        const flowAngle = b.phase + tStep * 0.052;
        b.vx += Math.cos(flowAngle) * 2.8 * radialSmooth * fan * dt;
        b.vz += Math.sin(flowAngle) * 2.8 * radialSmooth * fan * dt;

        // Crisp lift off stall directly over bottom nozzle
        if (b.y < -0.52 && b.vy < 1.6) {
          b.vy += 18.0 * radialSmooth * fan * dt;
        }
      }

      // 2. Smooth top-dome fountain spill: rising balls curve gracefully outward over the crown
      if (b.y > 0.24) {
        const dome = Math.min(1, (b.y - 0.24) / 0.56);
        const domeSmooth = dome * dome;
        const pushDirX = rXZ > 0.03 ? b.x / rXZ : Math.cos(b.phase + tStep * 0.08);
        const pushDirZ = rXZ > 0.03 ? b.z / rXZ : Math.sin(b.phase + tStep * 0.08);
        const spreadAccel = 10.2 * domeSmooth * fan;
        b.vx += pushDirX * spreadAccel * dt;
        b.vz += pushDirZ * spreadAccel * dt;

        // Outer top balls naturally peel downward along the glass dome
        if (rXZ > 0.34) {
          b.vy -= 5.2 * domeSmooth * fan * dt;
        }
      }

      // 3. Outer falling shell + curved bottom return bowl draws balls smoothly into the jet
      if (b.y < 0.02 && dJet > 0.26) {
        const bowl = Math.min(1.3, (0.18 - b.y) / 0.72);
        const returnAccel = 15.8 * bowl * fan;
        b.vx -= (dxJet / (dJet || 1)) * returnAccel * dt;
        b.vz -= (dzJet / (dJet || 1)) * returnAccel * dt;
      }

      // 4. Smooth 3D aerodynamic tumble (no frantic random flicker!)
      const speed = Math.hypot(b.vx, b.vy, b.vz);
      if (speed > 0.25) {
        b.wx += (b.vz * 1.15 + Math.sin(tStep * 0.045 + b.phase) * 1.2) * fan * dt;
        b.wz += (-b.vx * 1.15 + Math.cos(tStep * 0.041 + b.phase) * 1.2) * fan * dt;
        b.wy += Math.sin(tStep * 0.031 + b.phase * 1.7) * 0.85 * fan * dt;
      }
    }

    const drag = isSettle ? SETTLE_DRAG : AIR_DRAG;
    b.vx *= drag;
    b.vy *= drag;
    b.vz *= drag;
    b.wx *= ANG_DRAG;
    b.wy *= ANG_DRAG;
    b.wz *= ANG_DRAG;

    const spdSq = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz;
    if (spdSq > MAX_SPEED * MAX_SPEED) {
      const s = MAX_SPEED / Math.sqrt(spdSq);
      b.vx *= s;
      b.vy *= s;
      b.vz *= s;
    }

    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;
    integrateQuat(b, dt);
  }

  // Ball-to-ball collisions
  resolveBallCollisions3D(bodies, isSettle ? 3 : 2, isSettle);

  // Smooth inner glass sphere boundary
  for (let i = 0; i < n; i += 1) {
    const b = bodies[i];
    const r = Math.hypot(b.x, b.y, b.z);
    if (r > maxR && r > 1e-6) {
      const nx = b.x / r;
      const ny = b.y / r;
      const nz = b.z / r;
      b.x = nx * maxR;
      b.y = ny * maxR;
      b.z = nz * maxR;

      const vn = b.vx * nx + b.vy * ny + b.vz * nz;
      if (vn > 0) {
        const oldVx = b.vx;
        const oldVy = b.vy;
        const oldVz = b.vz;
        const tvx = oldVx - vn * nx;
        const tvy = oldVy - vn * ny;
        const tvz = oldVz - vn * nz;

        b.vx = tvx * (1 - WALL_FRICTION) - vn * wallRest * nx;
        b.vy = tvy * (1 - WALL_FRICTION) - vn * wallRest * ny;
        b.vz = tvz * (1 - WALL_FRICTION) - vn * wallRest * nz;

        const jtx = -tvx * WALL_FRICTION;
        const jty = -tvy * WALL_FRICTION;
        const jtz = -tvz * WALL_FRICTION;
        applySpinTorque(b, nx * H2H_BALL_R, ny * H2H_BALL_R, nz * H2H_BALL_R, jtx, jty, jtz, invI * 0.22);
      }
    }
  }

  resolveBallCollisions3D(bodies, 1, isSettle);
  for (let i = 0; i < n; i += 1) {
    const b = bodies[i];
    const r = Math.hypot(b.x, b.y, b.z);
    if (r > maxR && r > 1e-6) {
      const scale = maxR / r;
      b.x *= scale;
      b.y *= scale;
      b.z *= scale;
    }
  }

  world.stepCount += 1;
}

export function pickBallClosestToChute(world, originalBalls) {
  if (!world || !world.bodies.length) return null;
  const outletX = 0;
  const outletY = -(H2H_GLOBE_R - H2H_BALL_R);
  const outletZ = 0;
  let best = world.bodies[0];
  let bestDist = Infinity;

  for (let i = 0; i < world.bodies.length; i += 1) {
    const b = world.bodies[i];
    const d = Math.hypot(b.x - outletX, b.y - outletY, b.z - outletZ);
    if (d < bestDist || (d === bestDist && b.id < best.id)) {
      bestDist = d;
      best = b;
    }
  }

  const found = (originalBalls || []).find((item) => item.id === best.id);
  return found || { id: best.id, value: best.value, colorIndex: 0 };
}
