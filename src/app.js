import { PhotoMesh } from './mesh.js';

const W = 720;
const H = 820;

const LANDMARKS = {
  front: {
    headPivot: { x: 360, y: 398 },
    headCenter: { x: 358, y: 295 },
    leftEar: { x: 244, y: 122 },
    rightEar: { x: 484, y: 122 },
    leftEye: { x: 302, y: 298 },
    rightEye: { x: 412, y: 301 },
    leftPaw: { x: 260, y: 672 },
    rightPaw: { x: 462, y: 694 }
  },
  happy: {
    headPivot: { x: 360, y: 520 },
    headCenter: { x: 365, y: 340 },
    leftEye: { x: 316, y: 256 },
    rightEye: { x: 438, y: 274 }
  }
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function gauss(x, y, cx, cy, rx, ry) {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return Math.exp(-0.5 * (dx * dx + dy * dy));
}

class Spring {
  constructor(value = 0, stiffness = 85, damping = 13.5) {
    this.value = value;
    this.target = value;
    this.velocity = 0;
    this.stiffness = stiffness;
    this.damping = damping;
  }

  step(dt) {
    const force = (this.target - this.value) * this.stiffness;
    const damp = this.velocity * this.damping;
    this.velocity += (force - damp) * dt;
    this.value += this.velocity * dt;
    return this.value;
  }
}

class PuppyApp {
  constructor() {
    this.canvas = document.getElementById('petCanvas');
    this.ctx = this.canvas.getContext('2d');
    this.stage = document.getElementById('petStage');
    this.feedbackEl = document.getElementById('petFeedback');
    this.hintText = document.getElementById('hintText');

    this.meshes = {
      front: new PhotoMesh(W, H, 28, 32),
      happy: new PhotoMesh(W, H, 28, 32)
    };
    this.assets = {};
    this.loaded = false;

    this.happyBlendVal = 0;
    this.audioCtx = null;
    this.barkBuffer = null;
    this.barkRawBytes = null;
    this.barkAudioEl = new Audio('./assets/audio/maomao_bark.mp3');
    this.barkAudioEl.preload = 'auto';
    this.preloadBarkAudio();
    this.springs = {
      headTilt: new Spring(0, 74, 12),
      headNodY: new Spring(0, 88, 12.5),
      headShiftX: new Spring(0, 62, 11.5),
      leanScale: new Spring(1, 70, 12.5),
      barkOpen: new Spring(0, 260, 18),
      lookX: new Spring(0, 48, 10),
      lookY: new Spring(0, 48, 10),
      leftEar: new Spring(0, 175, 12.5),
      rightEar: new Spring(0, 175, 12.5),
      earRelax: new Spring(0, 72, 12),
      squint: new Spring(0, 105, 14),
      leftPawLift: new Spring(0, 135, 13),
      rightPawLift: new Spring(0, 135, 13),
      petPress: new Spring(0, 115, 14)
    };

    this.time = 0;
    this.lastTs = 0;

    // Auto blink
    this.blinkValue = 0;
    this.blinkTimer = 0;
    this.nextBlinkIn = 3.0;
    this.isBlinking = false;

    // Auto subtle ear twitch
    this.nextEarTwitch = 4.6;

    // Interactive state
    this.isHappyView = false;
    this.isPetting = false;
    this.lastPointer = null;
    this.modeTimers = {};
    this.pawToggle = false;
    this.tiltDir = 1;
    this.sparkCooldown = 0;

    this.themeShadow = {
      oat: 'rgba(104, 92, 76, ',
      slate: 'rgba(66, 82, 100, ',
      sage: 'rgba(70, 88, 68, '
    };
    this.currentTheme = 'oat';

    this.bindUI();
    this.bindPointer();
    this.loadAssets();
  }

  loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  async loadAssets() {
    this.setHint('正在呼唤毛毛过来…');
    try {
      // Load main front photo first so Maomao appears immediately on mobile!
      const front = await this.loadImage('./assets/processed/puppy_front.png?v=4');
      this.assets = { front, happy: null };
      this.loaded = true;
      this.setHint('轻抚毛毛的头顶或脸颊，它会回应你');
      this.resize();
      window.addEventListener('resize', () => this.resize());
      window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 180));
      this.lastTs = performance.now();
      requestAnimationFrame((ts) => this.loop(ts));

      // Preload happy smile photo in background without blocking initial render
      this.loadImage('./assets/processed/puppy_happy.png?v=4')
        .then((happy) => { this.assets.happy = happy; })
        .catch(() => {});
    } catch (err) {
      console.error('Failed to load puppy assets:', err);
      this.setHint('毛毛图片加载慢或失败，请刷新重试');
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = rect.width > 40 ? rect.width : Math.min(window.innerWidth - 20, 660);
    const h = rect.height > 40 ? rect.height : Math.max(260, window.innerHeight - 210);
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
  }

  clientToPhoto(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const cx = clientX - rect.left;
    const cy = clientY - rect.top;
    const scale = Math.min(rect.width / W, rect.height / H);
    const ox = (rect.width - W * scale) * 0.5;
    const oy = (rect.height - H * scale) * 0.52;
    return { x: (cx - ox) / scale, y: (cy - oy) / scale };
  }

  isOnPuppy(px, py) {
    const dx = (px - 360) / 250;
    const dy = (py - 410) / 300;
    return dx * dx + dy * dy <= 1.0;
  }

  spawnSoftSpark(clientX, clientY) {
    if (this.sparkCooldown > 0) return;
    this.sparkCooldown = 0.25;
    const rect = this.stage.getBoundingClientRect();
    const el = document.createElement('span');
    el.className = 'soft-spark';
    el.style.left = `${clientX - rect.left + (Math.random() - 0.5) * 18}px`;
    el.style.top = `${clientY - rect.top + (Math.random() - 0.5) * 12}px`;
    this.feedbackEl.appendChild(el);
    setTimeout(() => el.remove(), 900);
  }

  spawnBarkBubble(text, offsetX = 0, offsetY = 0) {
    const rect = this.stage.getBoundingClientRect();
    const el = document.createElement('span');
    el.className = 'bark-bubble';
    el.textContent = text;
    el.style.left = `${rect.width * 0.68 + offsetX}px`;
    el.style.top = `${rect.height * 0.27 + offsetY}px`;
    this.feedbackEl.appendChild(el);
    setTimeout(() => el.remove(), 1000);
  }

  async preloadBarkAudio() {
    try {
      const res = await fetch('./assets/audio/maomao_bark.mp3');
      if (res.ok) {
        this.barkRawBytes = await res.arrayBuffer();
      }
    } catch {
      // Fallback to HTMLAudioElement
    }
  }

  // Play real small-dog double bark recording tuned bright, crisp & cheerful
  async playRealPuppyDoubleBark() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC && this.barkRawBytes) {
        if (!this.audioCtx) this.audioCtx = new AC();
        if (this.audioCtx.state === 'suspended') await this.audioCtx.resume();
        if (!this.barkBuffer) {
          this.barkBuffer = await this.audioCtx.decodeAudioData(this.barkRawBytes.slice(0));
        }
        const src = this.audioCtx.createBufferSource();
        src.buffer = this.barkBuffer;
        // 1.38x makes the real double bark crisp, bright & cheerfully upbeat
        src.playbackRate.value = 1.38;

        // Light EQ: cut boxy lows (<220Hz) and gently brighten highs (>2.2kHz) for crispness
        const hp = this.audioCtx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 220;

        const bright = this.audioCtx.createBiquadFilter();
        bright.type = 'highshelf';
        bright.frequency.value = 2200;
        bright.gain.value = 3.8;

        const gain = this.audioCtx.createGain();
        gain.gain.value = 0.92;

        src.connect(hp);
        hp.connect(bright);
        bright.connect(gain);
        gain.connect(this.audioCtx.destination);
        src.start(0);
        return;
      }
    } catch {
      // Fallback below
    }
    try {
      this.barkAudioEl.currentTime = 0;
      this.barkAudioEl.playbackRate = 1.38;
      this.barkAudioEl.volume = 0.92;
      this.barkAudioEl.play();
    } catch {
      // Ignore autoplay errors
    }
  }

  setHint(text) {
    if (this.hintText && this.hintText.textContent !== text) {
      this.hintText.textContent = text;
    }
  }

  setHappyView(on) {
    this.isHappyView = on;
    const btn = document.querySelector('.pill-btn[data-action="happy"]');
    if (btn) btn.classList.toggle('is-active', on);
  }

  bindPointer() {
    this.stage.addEventListener('pointerdown', (e) => {
      if (!this.loaded) return;
      const p = this.clientToPhoto(e.clientX, e.clientY);
      if (this.isOnPuppy(p.x, p.y)) {
        this.isPetting = true;
        this.stage.classList.add('is-petting');
        this.stage.setPointerCapture(e.pointerId);
        this.lastPointer = p;
        this.springs.squint.target = 0.85;
        this.springs.earRelax.target = 0.65;
        this.springs.petPress.target = 0.72;
        this.springs.headTilt.target = clamp((p.x - 360) / 220, -1, 1) * 0.11;
        this.spawnSoftSpark(e.clientX, e.clientY);
        this.setHint('毛毛正在享受你的抚摸…');
      }
    });

    this.stage.addEventListener('pointermove', (e) => {
      if (!this.loaded) return;
      const p = this.clientToPhoto(e.clientX, e.clientY);

      this.springs.lookX.target = clamp((p.x - 360) / 340, -1, 1);
      this.springs.lookY.target = clamp((p.y - 310) / 340, -1, 1);

      if (this.isPetting && this.lastPointer) {
        const dist = Math.hypot(p.x - this.lastPointer.x, p.y - this.lastPointer.y);
        this.lastPointer = p;

        this.springs.headTilt.target = clamp((p.x - 360) / 210, -1, 1) * 0.12;
        this.springs.squint.target = 0.9;
        this.springs.earRelax.target = 0.72;
        this.springs.petPress.target = 0.78;
        if (dist > 4) this.spawnSoftSpark(e.clientX, e.clientY);
      }
    });

    const endPet = () => {
      if (!this.isPetting) return;
      this.isPetting = false;
      this.stage.classList.remove('is-petting');
      this.lastPointer = null;

      this.springs.squint.target = 0;
      this.springs.earRelax.target = 0;
      this.springs.petPress.target = 0;
      this.springs.headTilt.target = 0;
      this.setHint(this.isHappyView ? '毛毛开心大笑中（再点「开心笑脸」回到正面）' : '轻抚毛毛的头顶或脸颊，它会回应你');
    };

    this.stage.addEventListener('pointerup', endPet);
    this.stage.addEventListener('pointercancel', endPet);
    this.stage.addEventListener('pointerleave', () => {
      if (!this.isPetting) {
        this.springs.lookX.target = 0;
        this.springs.lookY.target = 0;
      }
    });
  }

  bindUI() {
    document.querySelectorAll('.pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => this.triggerAction(btn.dataset.action, btn));
    });

    document.querySelectorAll('.theme-dot').forEach((dot) => {
      dot.addEventListener('click', () => {
        const theme = dot.dataset.themePick;
        this.currentTheme = theme;
        document.body.dataset.theme = theme;
        document.querySelectorAll('.theme-dot').forEach((d) => d.classList.toggle('is-active', d === dot));
      });
    });
  }

  flashButton(btn, duration = 1400) {
    btn.classList.add('is-active');
    setTimeout(() => btn.classList.remove('is-active'), duration);
  }

  triggerAction(action, btn) {
    if (!this.loaded) return;

    if (action === 'pet') {
      if (this.isHappyView) this.setHappyView(false);
      this.flashButton(btn, 1800);
      this.springs.squint.target = 0.88;
      this.springs.headTilt.target = 0.1;
      this.springs.earRelax.target = 0.68;
      this.springs.petPress.target = 0.72;
      this.setHint('毛毛眯起眼睛轻轻歪头蹭了蹭你');
      clearTimeout(this.modeTimers.petBtn);
      this.modeTimers.petBtn = setTimeout(() => {
        if (!this.isPetting) {
          this.springs.squint.target = 0;
          this.springs.headTilt.target = 0;
          this.springs.earRelax.target = 0;
          this.springs.petPress.target = 0;
          this.setHint('轻抚毛毛的头顶或脸颊，它会回应你');
        }
      }, 1800);
    }

    if (action === 'nuzzle') {
      if (this.isHappyView) this.setHappyView(false);
      this.flashButton(btn, 2150);
      this.setHint('毛毛凑过来用毛茸茸的小脑袋蹭蹭你');
      // Clear any previous nuzzle timers
      (this.modeTimers.nuzzleSeq || []).forEach((id) => clearTimeout(id));
      const seq = [];

      // Lean closer with warm smile-eyes & affectionate airplane ears
      this.springs.leanScale.target = 1.075;
      this.springs.squint.target = 0.92;
      this.springs.earRelax.target = 0.78;
      this.springs.petPress.target = 0.9;
      this.springs.headTilt.target = 0.135;
      this.springs.headShiftX.target = 16;
      this.springs.headNodY.target = -6;

      // Gently nuzzle to the left side
      seq.push(setTimeout(() => {
        if (this.isPetting) return;
        this.springs.headTilt.target = -0.135;
        this.springs.headShiftX.target = -16;
        this.springs.headNodY.target = -9;
        const rect = this.stage.getBoundingClientRect();
        this.spawnSoftSpark(rect.left + rect.width * 0.48, rect.top + rect.height * 0.36);
      }, 620));

      // Second cozy rub back to right
      seq.push(setTimeout(() => {
        if (this.isPetting) return;
        this.springs.headTilt.target = 0.11;
        this.springs.headShiftX.target = 12;
        this.springs.headNodY.target = -5;
        const rect = this.stage.getBoundingClientRect();
        this.spawnSoftSpark(rect.left + rect.width * 0.54, rect.top + rect.height * 0.38);
      }, 1260));

      // Return gently to rest
      seq.push(setTimeout(() => {
        if (this.isPetting) return;
        this.springs.leanScale.target = 1.0;
        this.springs.squint.target = 0;
        this.springs.earRelax.target = 0;
        this.springs.petPress.target = 0;
        this.springs.headTilt.target = 0;
        this.springs.headShiftX.target = 0;
        this.springs.headNodY.target = 0;
        this.setHint('轻抚它的头顶或脸颊，它会回应你');
      }, 2050));

      this.modeTimers.nuzzleSeq = seq;
    }

    if (action === 'bark') {
      if (this.isHappyView) this.setHappyView(false);
      this.flashButton(btn, 1300);
      this.setHint('毛毛清脆地冲你叫了两声：汪！汪！');
      (this.modeTimers.barkSeq || []).forEach((id) => clearTimeout(id));
      const seq = [];

      // Play the real double-bark audio clip right away
      this.playRealPuppyDoubleBark();

      const animateOneBark = (label, ox, oy) => {
        this.spawnBarkBubble(label, ox, oy);
        this.springs.headNodY.velocity -= 185;
        this.springs.leanScale.velocity += 0.36;
        this.springs.leftEar.velocity += 10.5;
        this.springs.rightEar.velocity += 10.5;
        this.springs.barkOpen.target = 1.0;
        seq.push(setTimeout(() => {
          this.springs.barkOpen.target = 0;
        }, 145));
      };

      // Sync with the two cheerful barks in maomao_bark.mp3 (at 1.38x playbackRate)
      this.springs.squint.target = 0.46; // subtle happy eyes & smile corners while barking
      seq.push(setTimeout(() => animateOneBark('汪！', 14, -6), 125));
      seq.push(setTimeout(() => animateOneBark('汪！', 44, -26), 555));

      seq.push(setTimeout(() => {
        if (!this.isPetting) {
          this.springs.squint.target = 0;
          if (!this.isHappyView) {
            this.setHint('轻抚毛毛的头顶或脸颊，它会回应你');
          }
        }
      }, 1280));

      this.modeTimers.barkSeq = seq;
    }

    if (action === 'tilt') {
      // Stays 100% on the front puppy — tilts its own head gently and returns!
      if (this.isHappyView) this.setHappyView(false);
      this.flashButton(btn, 1600);
      this.tiltDir = -this.tiltDir;
      this.springs.headTilt.target = this.tiltDir * 0.155;
      this.springs.headShiftX.target = this.tiltDir * 9;
      if (this.tiltDir < 0) {
        this.springs.leftEar.velocity += 6.5;
      } else {
        this.springs.rightEar.velocity += 6.5;
      }
      this.setHint('毛毛好奇地歪着小脑袋看你');
      clearTimeout(this.modeTimers.tiltBtn);
      this.modeTimers.tiltBtn = setTimeout(() => {
        if (!this.isPetting) {
          this.springs.headTilt.target = 0;
          this.springs.headShiftX.target = 0;
          this.setHint('轻抚毛毛的头顶或脸颊，它会回应你');
        }
      }, 1650);
    }

    if (action === 'blink') {
      this.flashButton(btn, 600);
      this.isBlinking = true;
      this.blinkTimer = 0;
      this.springs.leftEar.velocity += 4.2;
      this.springs.rightEar.velocity += 4.2;
      this.setHint('乖巧地冲你眨了眨眼');
      clearTimeout(this.modeTimers.blinkBtn);
      this.modeTimers.blinkBtn = setTimeout(() => {
        if (!this.isPetting && !this.isHappyView) {
          this.setHint('轻抚毛毛的头顶或脸颊，它会回应你');
        }
      }, 1100);
    }

    if (action === 'paw') {
      if (this.isHappyView) this.setHappyView(false);
      this.flashButton(btn, 1050);
      this.pawToggle = !this.pawToggle;
      const pawSpring = this.pawToggle ? this.springs.rightPawLift : this.springs.leftPawLift;
      pawSpring.target = 1.0;
      this.springs.headTilt.target = this.pawToggle ? -0.055 : 0.055;
      this.setHint('毛毛轻轻抬起小爪子跟你打招呼');
      clearTimeout(this.modeTimers.pawBtn);
      this.modeTimers.pawBtn = setTimeout(() => {
        pawSpring.target = 0;
        if (!this.isPetting) {
          this.springs.headTilt.target = 0;
          this.setHint('轻抚毛毛的头顶或脸颊，它会回应你');
        }
      }, 950);
    }

    if (action === 'happy') {
      const next = !this.isHappyView;
      this.setHappyView(next);
      this.springs.headNodY.velocity += next ? -26 : 14;
      this.setHint(next ? '毛毛开心大笑中（再点「开心笑脸」回到正面）' : '轻抚毛毛的头顶或脸颊，它会回应你');
    }
  }

  stepSchedulers(dt) {
    if (this.sparkCooldown > 0) this.sparkCooldown -= dt;

    if (!this.isBlinking) {
      this.nextBlinkIn -= dt;
      if (this.nextBlinkIn <= 0) {
        this.isBlinking = true;
        this.blinkTimer = 0;
        this.nextBlinkIn = 3.2 + Math.random() * 3.5;
      }
    } else {
      this.blinkTimer += dt;
      const dur = 0.18;
      if (this.blinkTimer >= dur) {
        this.isBlinking = false;
        this.blinkValue = 0;
      } else {
        const u = this.blinkTimer / dur;
        this.blinkValue = u < 0.42 ? smoothstep(0, 0.42, u) : 1 - smoothstep(0.42, 1, u);
      }
    }

    this.nextEarTwitch -= dt;
    if (this.nextEarTwitch <= 0) {
      this.nextEarTwitch = 4.4 + Math.random() * 4.8;
      if (Math.random() < 0.5) {
        this.springs.leftEar.velocity += 5.0;
      } else {
        this.springs.rightEar.velocity += 5.0;
      }
    }
  }

  // Quick natural blink (top-down close)
  applyRealBlink(x, y, eye, amount) {
    if (amount < 0.01) return [x, y];
    const w = gauss(x, y, eye.x, eye.y, 24, 20);
    const dy = y - eye.y;
    return [x, y - dy * amount * 0.72 * w];
  }

  // Happy petting smile-eyes: pushes lower eyelid UP into a warm crescent (instead of grumpy flat squint!)
  applyHappySmileEye(x, y, eye, amount) {
    if (amount < 0.01) return [x, y];
    const dx = x - eye.x;
    const dy = y - eye.y;
    // Focus lift on the lower eyelid & under-eye cheek, highest in the center to form a cheerful ^ arch
    const arch = Math.exp(-0.5 * (dx / 18) * (dx / 18));
    const lowerW = gauss(x, y, eye.x, eye.y + 12, 26, 18);
    const lift = amount * (9.5 * arch + 3.5) * lowerW;
    // Slight outer-corner gentle upward crinkle
    return [x, y - lift];
  }

  // Subtle upward smile lift at both mouth corners when being petted
  applyHappyMouthLift(x, y, amount) {
    if (amount < 0.01) return [x, y];
    const lCorner = gauss(x, y, 326, 412, 26, 20);
    const rCorner = gauss(x, y, 390, 412, 26, 20);
    const nx = x + amount * 3.8 * (rCorner - lCorner);
    const ny = y - amount * 7.8 * (lCorner + rCorner);
    return [nx, ny];
  }

  // Brief subtle jaw drop during a crisp "woof!"
  applyBarkJaw(x, y, amount) {
    if (amount < 0.01) return [x, y];
    const chinW = gauss(x, y, 358, 424, 30, 22);
    return [x, y + amount * 11.5 * chinW];
  }

  deformFront(x, y, s) {
    let nx = x, ny = y;
    const lm = LANDMARKS.front;

    // 1. Subtle natural breathing (paws anchored)
    const groundPin = 1 - smoothstep(615, 705, y);
    const chestW = gauss(x, y, 360, 490, 210, 175) * groundPin;
    nx += (x - 360) * s.breath * 0.010 * chestW;
    ny -= s.breath * 3.8 * chestW;

    // 2. Natural blink, happy smile-eyes, subtle smiling mouth corners & crisp bark jaw
    [nx, ny] = this.applyRealBlink(nx, ny, lm.leftEye, this.blinkValue);
    [nx, ny] = this.applyRealBlink(nx, ny, lm.rightEye, this.blinkValue);
    [nx, ny] = this.applyHappySmileEye(nx, ny, lm.leftEye, s.squint);
    [nx, ny] = this.applyHappySmileEye(nx, ny, lm.rightEye, s.squint);
    [nx, ny] = this.applyHappyMouthLift(nx, ny, s.squint);
    [nx, ny] = this.applyBarkJaw(nx, ny, s.barkOpen);

    // 3. Smooth head tilt & gentle nuzzle toward hand (slight happy lift instead of squashing down!)
    const headW = (1 - smoothstep(330, 520, y)) * (0.45 + 0.55 * gauss(x, y, 360, 290, 250, 220));
    const angle = s.headTilt * headW + s.lookX * 0.028 * headW;
    if (Math.abs(angle) > 1e-4) {
      const dx = nx - lm.headPivot.x;
      const dy = ny - lm.headPivot.y;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      nx = lm.headPivot.x + dx * cos - dy * sin;
      ny = lm.headPivot.y + dx * sin + dy * cos;
    }
    nx += (s.headShiftX + s.lookX * 5.5) * headW;
    ny += (s.headNodY + s.lookY * 4.0 - s.petPress * 3.5 - s.breath * 2.0) * headW;

    // 4. Subtle ear twitches & affectionate airplane-ears spread when petted
    const lEarW = gauss(x, y, lm.leftEar.x, lm.leftEar.y, 70, 72);
    const rEarW = gauss(x, y, lm.rightEar.x, lm.rightEar.y, 70, 72);
    nx += (-s.leftEar * 4.8 - s.earRelax * 13.0) * lEarW;
    ny += (-Math.abs(s.leftEar) * 3.2 + s.earRelax * 6.0) * lEarW;
    nx += (s.rightEar * 4.8 + s.earRelax * 13.0) * rEarW;
    ny += (-Math.abs(s.rightEar) * 3.2 + s.earRelax * 6.0) * rEarW;

    // 5. Left & right paw lift
    if (s.leftPawLift > 0.005) {
      const lpW = gauss(x, y, lm.leftPaw.x, lm.leftPaw.y, 70, 58);
      ny -= s.leftPawLift * 30 * lpW;
      nx -= s.leftPawLift * 10 * lpW;
    }
    if (s.rightPawLift > 0.005) {
      const rpW = gauss(x, y, lm.rightPaw.x, lm.rightPaw.y, 74, 60);
      ny -= s.rightPawLift * 32 * rpW;
      nx += s.rightPawLift * 11 * rpW;
    }
    return [nx, ny];
  }

  deformHappy(x, y, s) {
    let nx = x, ny = y;
    const lm = LANDMARKS.happy;

    const pant = Math.sin(this.time * 5.6) * 0.45 + s.breath * 0.55;
    const bodyW = gauss(x, y, 360, 470, 260, 240);
    nx += (x - 360) * pant * 0.008 * bodyW;
    ny -= pant * 4.2 * bodyW;

    [nx, ny] = this.applyRealBlink(nx, ny, lm.leftEye, this.blinkValue * 0.85);
    [nx, ny] = this.applyRealBlink(nx, ny, lm.rightEye, this.blinkValue * 0.85);
    [nx, ny] = this.applyHappySmileEye(nx, ny, lm.leftEye, s.squint * 0.65);
    [nx, ny] = this.applyHappySmileEye(nx, ny, lm.rightEye, s.squint * 0.65);

    const sway = Math.sin(this.time * 2.2) * 0.016 + s.lookX * 0.028 + s.headTilt * 0.55;
    const dx = nx - lm.headPivot.x;
    const dy = ny - lm.headPivot.y;
    const cos = Math.cos(sway), sin = Math.sin(sway);
    nx = lm.headPivot.x + dx * cos - dy * sin;
    ny = lm.headPivot.y + dx * sin + dy * cos + s.headNodY * 0.4;
    return [nx, ny];
  }

  drawContactShadow(ctx, state, frontAlpha) {
    if (frontAlpha < 0.02) return;
    const tint = this.themeShadow[this.currentTheme] || this.themeShadow.oat;

    // Ultra-soft diffused ground shadow tucked right beneath both paws (never looks like a hard grey disc)
    ctx.save();
    ctx.globalAlpha = frontAlpha;

    const drawSoftFoot = (x, y, rx, ry, alpha) => {
      const g = ctx.createRadialGradient(x, y, 2, x, y, rx);
      g.addColorStop(0, `${tint}${alpha.toFixed(3)})`);
      g.addColorStop(0.55, `${tint}${(alpha * 0.4).toFixed(3)})`);
      g.addColorStop(1, `${tint}0)`);
      ctx.fillStyle = g;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, ry / rx);
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    // Broad ultra-soft ambient floor glow
    drawSoftFoot(362, 686, 185, 34, 0.11);
    // Subtle grounding right under each paw
    drawSoftFoot(262, 682, 46, 13, 0.16 * (1 - state.leftPawLift * 0.7));
    drawSoftFoot(460, 704, 52, 15, 0.18 * (1 - state.rightPawLift * 0.7));
    ctx.restore();
  }

  loop(ts) {
    const dt = Math.min((ts - this.lastTs) / 1000, 0.05);
    this.lastTs = ts;
    this.time += dt;

    this.stepSchedulers(dt);

    const sp = this.springs;
    const targetHappy = this.isHappyView ? 1 : 0;
    const stepAmt = dt / 0.26;
    if (this.happyBlendVal < targetHappy) {
      this.happyBlendVal = Math.min(targetHappy, this.happyBlendVal + stepAmt);
    } else if (this.happyBlendVal > targetHappy) {
      this.happyBlendVal = Math.max(targetHappy, this.happyBlendVal - stepAmt);
    }
    const happyB = smoothstep(0, 1, this.happyBlendVal);
    const frontB = 1 - happyB;

    const state = {
      breath: Math.sin(this.time * 1.85),
      headTilt: sp.headTilt.step(dt),
      headNodY: sp.headNodY.step(dt),
      headShiftX: sp.headShiftX.step(dt),
      leanScale: sp.leanScale.step(dt),
      barkOpen: clamp(sp.barkOpen.step(dt), 0, 1.2),
      lookX: sp.lookX.step(dt),
      lookY: sp.lookY.step(dt),
      leftEar: sp.leftEar.step(dt),
      rightEar: sp.rightEar.step(dt),
      earRelax: sp.earRelax.step(dt),
      squint: sp.squint.step(dt),
      leftPawLift: sp.leftPawLift.step(dt),
      rightPawLift: sp.rightPawLift.step(dt),
      petPress: sp.petPress.step(dt)
    };

    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    ctx.clearRect(0, 0, cw, ch);

    const scale = Math.min(cw / W, ch / H);
    const ox = (cw - W * scale) * 0.5;
    const oy = (ch - H * scale) * 0.52;

    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    // Subtle lean-in zoom around chest center when nuzzling or barking
    if (Math.abs(state.leanScale - 1) > 0.001) {
      ctx.translate(360, 480);
      ctx.scale(state.leanScale, state.leanScale);
      ctx.translate(-360, -480);
    }

    this.drawContactShadow(ctx, state, frontB);

    if (frontB > 0.01) {
      this.meshes.front.deform((x, y) => this.deformFront(x, y, state));
      ctx.save();
      ctx.globalAlpha = frontB;
      this.meshes.front.draw(ctx, this.assets.front);

      // Subtle dark mouth-opening accent only during the 120ms crisp bark moment
      if (state.barkOpen > 0.06) {
        const [mx, my] = this.deformFront(358, 417, state);
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(state.headTilt * 0.9);
        const rx = 11 * state.barkOpen;
        const ry = 7.5 * state.barkOpen;
        const mg = ctx.createRadialGradient(0, 0, 1, 0, 0, rx);
        mg.addColorStop(0, `rgba(42, 26, 26, ${(0.72 * state.barkOpen).toFixed(2)})`);
        mg.addColorStop(0.65, `rgba(68, 42, 42, ${(0.42 * state.barkOpen).toFixed(2)})`);
        mg.addColorStop(1, 'rgba(68, 42, 42, 0)');
        ctx.fillStyle = mg;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    if (happyB > 0.01 && this.assets.happy) {
      this.meshes.happy.deform((x, y) => this.deformHappy(x, y, state));
      ctx.save();
      ctx.globalAlpha = happyB;
      this.meshes.happy.draw(ctx, this.assets.happy);
      ctx.restore();
    }

    ctx.restore();

    requestAnimationFrame((nextTs) => this.loop(nextTs));
  }
}

window.puppyApp = new PuppyApp();
