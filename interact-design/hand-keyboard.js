/*
  HandKeyboard: Minimal pinch-to-type demo using MediaPipe Hands landmarks.
  - Each thumb+finger pinch emits a configured letter for that hand.
  - Draws fingertip labels next to current landmark positions.

  Configuration:
    const hk = new HandKeyboard({
      onKey: (ch) => console.log(ch),
      mapping: {
        Left: { index: ['A','E','F'], middle: ['B','S'], ring: ['C','G','K','M'], pinky: ['D','H','L','P'] },
        Right:{ index: ['U','Y'], middle: ['Q','W','@'], ring: ['I','O'], pinky: ['J','T','X','Z'] }
      }
    })

  Notes:
  - For the MVP we use the first letter of each finger's array when pinched.
  - You can later change to cycle within an array per sustained pinch.
*/

(function (global) {
  // MediaPipe landmark indices for joints we will use per finger to map 4 levels
  // Thumb (we use tip only for pinch detection)
  const FINGER_TIPS = { index: 8, middle: 12, ring: 16, pinky: 20, thumb: 4 };
  const THUMB_IP = 3; // thumb interphalangeal joint (just before tip)
  // Order joints from TIP -> DIP -> PIP -> MCP so level 0 is always the top (fingertip)
  const FINGER_JOINTS = {
    index: [8,7,6,5],
    middle:[12,11,10,9],
    ring:  [16,15,14,13],
    pinky: [20,19,18,17]
  };
  const WRIST = 0;

  function lerp(a, b, t) { return a + (b - a) * t; }
  function sub(a,b){ return { x:a.x-b.x, y:a.y-b.y, z:(a.z||0)-(b.z||0) }; }
  function len(v){ return Math.sqrt(v.x*v.x+v.y*v.y+v.z*v.z); }
  function norm(v){ const l=len(v)||1e-6; return { x:v.x/l, y:v.y/l, z:v.z/l }; }
  function dot(a,b){ return a.x*b.x + a.y*b.y + (a.z||0)*(b.z||0); }

  class HandKeyboard {
    constructor({ canvas, onKey, mapping }) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.onKey = typeof onKey === 'function' ? onKey : () => {};
      this.mapping = mapping || defaultMapping();
      // Pinch state per hand+finger to avoid repeats
      this.pinchActive = { Left: {}, Right: {} };
      this.hysteresis = { on: 0.045, off: 0.065 }; // normalized distances
      this.lastDrawSize = { w: 0, h: 0 };
      // Added latch & cooldown to prevent multi-finger simultaneous triggers
      this.handLatch = { Left: null, Right: null }; // which finger currently latched per hand
      this.cooldownMs = 160; // cooldown after release before next finger can fire
      this.lastReleaseTs = { Left: 0, Right: 0 };
      this.separationMargin = 0.012; // distance margin so winner is clearly closer than runner-up
      // Facing gating: thumb tip must point toward joint (front / near-front of nail region)
      this.minFacingDot = 0.55;      // tighten if still accidental (range 0..1)
      this.releaseFacingDot = 0.40;  // allow release even when angle drifts a bit
      // Finger raised detection thresholds
      this.extendDotThresh = 0.70;        // finger straightness
      this.extendDistanceMargin = 0.03;   // tip should be this much farther from wrist vs MCP
    }

    resizeTo(videoEl) {
      const w = videoEl.videoWidth || videoEl.clientWidth || 640;
      const h = videoEl.videoHeight || videoEl.clientHeight || 480;
      if (w && h && (w !== this.canvas.width || h !== this.canvas.height)) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
    }

    process(results) {
      const ctx = this.ctx;
      const { width: W, height: H } = this.canvas;
      ctx.clearRect(0, 0, W, H);

      if (!results.multiHandLandmarks || results.multiHandLandmarks.length === 0)
        return;

      for (let i = 0; i < results.multiHandLandmarks.length; i++) {
        const landmarks = results.multiHandLandmarks[i];
        const handedness = (results.multiHandedness && results.multiHandedness[i] && results.multiHandedness[i].label) || 'Right';
        this.drawHand(landmarks, handedness);
        this.detectPinches(landmarks, handedness);
      }
    }

    // Draw 4-level labels per finger using specified mapping arrays (top/mid/bottom/end)
    drawHand(landmarks, handedness) {
      const ctx = this.ctx;
      const { width: W, height: H } = this.canvas;

      ctx.save();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(253, 250, 250, 0.7)';
      ctx.fillStyle = 'rgba(255,255,255,0.8)';

      // Draw connections (optional lightweight)
      if (global.drawConnectors && global.HAND_CONNECTIONS) {
        global.drawConnectors(ctx, landmarks.map(l => ({ x: l.x * W, y: l.y * H })), global.HAND_CONNECTIONS, { color: '#00A1FF', lineWidth: 2 });
      }

      const fingers = ['index','middle','ring','pinky'];
      const extended = this.getExtendedFingers(landmarks);
      const fingerColors = { index: '#FF6B6B', middle: '#FFD166', ring: '#06D6A0', pinky: '#118AB2' };
      const map = this.mapping[handedness] || {};
      for (const f of fingers) {
        if (!extended[f]) continue; // only show keys for raised finger
        const joints = FINGER_JOINTS[f];
        if (!joints) continue;
        const letters = map[f] || [];
        // Expect exactly 4 letters per finger (top, mid, bottom, end)
        for (let lvl = 0; lvl < joints.length; lvl++) {
          const lmIndex = joints[lvl];
          const lm = landmarks[lmIndex];
          if (!lm) continue;
          const x = lm.x * W;
          const y = lm.y * H;
          const r = 14;
          ctx.beginPath();
          ctx.fillStyle = `${fingerColors[f]}${lvl===0?'DD':lvl===1?'CC':lvl===2?'BB':'AA'}`;
          ctx.strokeStyle = fingerColors[f];
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          const letter = letters[lvl] || '';
          ctx.fillStyle = '#000';
          ctx.font = '600 12px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(letter, x, y);
        }
      }

      // Draw thumb cursor as pointer
      const thumb = landmarks[FINGER_TIPS.thumb];
      if (thumb) {
        const x = thumb.x * W; const y = thumb.y * H;
        ctx.beginPath();
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#ffffff';
        ctx.fillStyle = '#ffffff33';
        ctx.arc(x, y, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      ctx.restore();
    }

    // Enhanced pinch detection with latch: only one finger can be active until released.
    detectPinches(landmarks, handedness) {
      const thumb = landmarks[FINGER_TIPS.thumb];
      if (!thumb) return;
      const thumbIp = landmarks[THUMB_IP] || thumb;
      const thumbDir = norm(sub(thumb, thumbIp)); // approximate forward vector of thumb tip
  const fingers = ['index','middle','ring','pinky'];
  const extended = this.getExtendedFingers(landmarks);
      const map = this.mapping[handedness] || {};

      const latched = this.handLatch[handedness];
      if (latched) {
        // Track release for the latched finger only
        const joints = FINGER_JOINTS[latched];
        let closestDist = Infinity; let bestFacing = -1;
        for (let lvl = 0; lvl < joints.length; lvl++) {
          const lm = landmarks[joints[lvl]];
          if (!lm) continue;
          const d = this.distN(thumb, lm);
          if (d < closestDist) closestDist = d;
          const v = norm(sub(lm, thumb));
            const dp = dot(thumbDir, v);
            if (dp > bestFacing) bestFacing = dp;
        }
        if (closestDist > this.hysteresis.off || bestFacing < this.releaseFacingDot) {
          this.pinchActive[handedness][latched] = false;
          this.handLatch[handedness] = null;
          this.lastReleaseTs[handedness] = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        }
        return; // do not evaluate other fingers while latched
      }

      // Cooldown to avoid immediate neighbor triggering after release
      const nowTs = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      if (nowTs - this.lastReleaseTs[handedness] < this.cooldownMs) return;

      // Gather candidates across all fingers
      const candidates = [];
      for (const f of fingers) {
        if (!extended[f]) continue; // only consider raised fingers for input
        const joints = FINGER_JOINTS[f];
        if (!joints) continue;
        let bestLvl = -1, bestDist = Infinity, bestDot = -1;
        for (let lvl = 0; lvl < joints.length; lvl++) {
          const lm = landmarks[joints[lvl]];
          if (!lm) continue;
          const v = norm(sub(lm, thumb));
          const dp = dot(thumbDir, v);
          if (dp < this.minFacingDot) continue; // not in frontal cone of thumb
          const d = this.distN(thumb, lm);
          if (d < bestDist) { bestDist = d; bestLvl = lvl; bestDot = dp; }
        }
        if (bestLvl !== -1) candidates.push({ finger: f, level: bestLvl, dist: bestDist, facing: bestDot });
      }
      if (candidates.length === 0) return;
      candidates.sort((a,b)=>a.dist-b.dist);
      const best = candidates[0];
      const second = candidates[1] || { dist: Infinity };

      const clearWinner = (best.dist < this.hysteresis.on) &&
        ((second.dist - best.dist) > this.separationMargin || (second.dist / best.dist) > 1.25);
      if (!clearWinner) return;

      const letters = map[best.finger] || [];
      const letter = letters[best.level] || null;
      if (letter) this.onKey(letter, { finger: best.finger, level: best.level, hand: handedness });
      this.pinchActive[handedness][best.finger] = true;
      this.handLatch[handedness] = best.finger;
    }

    distN(a, b) { // normalized distance in 0..~1 space
      const dx = a.x - b.x; const dy = a.y - b.y; const dz = (a.z || 0) - (b.z || 0);
      return Math.sqrt(dx*dx + dy*dy + dz*dz);
    }

    // Determine which fingers are considered "raised" (extended) using straightness and reach from wrist
    getExtendedFingers(landmarks) {
      const fingers = ['index','middle','ring','pinky'];
      const out = { index:false, middle:false, ring:false, pinky:false };
      const wrist = landmarks[WRIST];
      for (const f of fingers) {
        const j = FINGER_JOINTS[f]; // [TIP, DIP, PIP, MCP]
        const tip = landmarks[j[0]], dip = landmarks[j[1]], pip = landmarks[j[2]], mcp = landmarks[j[3]];
        if (!tip || !dip || !pip || !mcp || !wrist) { out[f] = false; continue; }
        // Straightness: vectors MCP->PIP and PIP->TIP should align
        const v1 = { x: pip.x - mcp.x, y: pip.y - mcp.y, z: (pip.z||0) - (mcp.z||0) };
        const v2 = { x: tip.x - pip.x, y: tip.y - pip.y, z: (tip.z||0) - (pip.z||0) };
        const n1 = this.normV(v1); const n2 = this.normV(v2);
        const straight = (n1.x*n2.x + n1.y*n2.y + n1.z*n2.z) >= this.extendDotThresh;
        // Reach: tip should be farther from wrist than MCP by a margin
        const dTip = this.distN(tip, wrist); const dMcp = this.distN(mcp, wrist);
        const reach = (dTip - dMcp) > this.extendDistanceMargin;
        out[f] = straight && reach;
      }
      return out;
    }

    normV(v){ const l = Math.sqrt(v.x*v.x + v.y*v.y + v.z*v.z) || 1e-6; return { x:v.x/l, y:v.y/l, z:v.z/l }; }
  }

  function defaultMapping() {
    // Provide a 4-level placeholder per finger (can be overridden in main.js)
    return {
      Left: {
        index: ['a','e','i','m'],
        middle:['b','f','j','n'],
        ring:  ['c','g','k','o'],
        pinky: ['d','h','l','p']
      },
      Right: {
        index: ['backspace','y','u','j'],
        middle:['space','z','v','r'],
        ring:  ['.','@','w','s'],
        pinky: [',','!','x','t']
      }
    };
  }

  // UMD-lite export
  global.HandKeyboard = HandKeyboard;
})(window);
