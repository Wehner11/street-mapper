// An iPhone's motion sensors, from how it really moves (checked in WebKit's source, WebCoreMotionManager.mm): turning about
// the phone's x, y and z axes; acceleration with the opposite sign to the web standard; and tilt angles that lean toward the
// push whenever the car speeds up, brakes or takes a bend for some seconds (lean: seconds until it has gone most of the way).
// (On a real road the lean changes from moment to moment (roll in the truth), and the turning rates and the acceleration are the measured ones: imu {rot [°/s], acc [m/s2]} about the phone's axes.)
// PHONE({roll, lean, noise}) gives a function (t, truth) -> what the page would be told. truth: hd = way the camera looks,
// ch = way the car goes, down = down-tilt, rate = turning to the right, dip = rate of down-tilt (all radians), v, a = speed and its change.
const PHONE = ({roll = 0, lean = 15, noise = () => 0, turn0 = 2.6}) => {
  const D = Math.PI/180, norm = v => { const l = Math.hypot(...v); return v.map(x => x/l); }, dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2], cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
  let lx = 0, ly = 0, tl = null;
  return (t, {hd, ch, down, rate, dip, v, a, roll: now = roll, imu}) => { const cr = Math.cos(now), sr = Math.sin(now), still = v < 0.1, dt = tl == null ? 0 : Math.min(0.1, t - tl); if (tl != null && dt <= 0) return null; tl = t;
    // the phone's axes in the world (x east, y north, z up): its x to the right, y up the phone, z back at the driver
    const s = Math.sin(hd), c = Math.cos(hd), fwd = [s*Math.cos(down), c*Math.cos(down), -Math.sin(down)], r0 = [c, -s, 0], u0 = cross(r0, fwd), X = r0.map((q, i) => q*cr - u0[i]*sr), Y = u0.map((q, i) => q*cr + r0[i]*sr), Z = fwd.map(q => -q);
    const to = q => [dot(q, X), dot(q, Y), dot(q, Z)], sh = Math.sin(ch), co = Math.cos(ch), acc = [a*sh + v*rate*co, a*co - v*rate*sh, 0]; lx += (acc[0]/9.81 - lx)*dt/lean; ly += (acc[1]/9.81 - ly)*dt/lean;
    const Up = to(norm([lx, ly, 1])), beta = Math.asin(Up[1])/D, gamma = Math.atan2(-Up[0], Up[2])/D, cg = Math.cos(gamma*D), sg = Math.sin(gamma*D), sb = Math.sin(beta*D), look = hd + t*0.012*D + turn0;      // which way it looks: zero is wherever it was when the page opened, and that drifts a little
    const alpha = Math.atan2(-sg*Math.cos(look) - sb*cg*Math.sin(look), sb*cg*Math.cos(look) - sg*Math.sin(look))/D, n = () => noise()*0.03;
    if (imu) return {alpha: ((alpha + n()) % 360 + 360) % 360, beta: beta + n(), gamma: gamma + n(), user: imu.acc.map((q, i) => Up[i]*9.81 - q), total: imu.acc.map(q => -q), rot: imu.rot};
    const real = to(acc).map((q, i) => q + noise()*(i === 1 ? (still ? 0.05 : 0.5) : still ? 0.03 : 0.2) + (i === 2 ? 0.05 : 0)), g = to([0, 0, 9.81]), total = real.map((q, i) => q + g[i]), user = total.map((q, i) => q - Up[i]*9.81);
    const W = [X, Y, Z].map(q => dot([0, 0, -rate], q) - dip*dot(r0, q));
    return {alpha: ((alpha + n()) % 360 + 360) % 360, beta: beta + n(), gamma: gamma + n(), user: user.map(q => -q), total: total.map(q => -q), rot: W.map((q, i) => q/D + noise()*0.15 + [0.03, -0.02, 0.01][i])}; }; };
if (typeof module !== 'undefined') module.exports = PHONE;
