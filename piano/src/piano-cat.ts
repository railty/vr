import {
  AnimationAction,
  AnimationMixer,
  Box3,
  Group,
  LoopOnce,
  LoopRepeat,
  Scene,
  Vector3,
} from '@iwsdk/core';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

type CatState = 'hidden' | 'jumping' | 'idle' | 'grooming' | 'meowing';

const CAT_MODEL_URL = './models/tabby_cat.glb';
const TRIGGER_NOTE_COUNT = 20;
const MIDI_C4 = 60;
const MIDI_E4 = 64;

// Cat size in meters (standing ear-tip height)
const CAT_TARGET_HEIGHT = 0.28;
const BACK_RAIL_TOP_OFFSET = 0.073; // backRail y (0.018) + half height (0.055)
const LAND_X = 0.28; // right side of the piano, out of the way of playing hands
const START_X = LAND_X; // hides directly behind the right side of the piano back board
const START_Z_OFFSET = -0.26; // tucked behind the solid back board before jumping
const JUMP_DURATION = 1.4; // matches 42 frames @ 30fps
const JUMP_ARC_CLEARANCE = -0.1; // subtle low leap peaking slightly below landPos.y before settling

function shortestAngleDiff(current: number, target: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export class PianoCatController {
  private readonly root = new Group();
  private model: Group | null = null;
  private mixer: AnimationMixer | null = null;
  private readonly actions = new Map<string, AnimationAction>();
  private activeAction: AnimationAction | null = null;

  private loaded = false;
  private loading = false;
  private state: CatState = 'hidden';
  private userNotesPlayed = 0;
  private jumpQueued = false;

  private jumpTimer = 0;
  private landingX = LAND_X;
  private landingZ = -0.568;
  private pianoSurfaceY = 0.9;
  private currentYaw = Math.PI;
  private meowAudioCtx: AudioContext | null = null;

  private readonly startPos = new Vector3();
  private readonly landPos = new Vector3();
  private readonly tmpTarget = new Vector3();

  constructor(
    private readonly scene: Scene,
    private readonly backRailZ: number,
    initialPianoSurfaceY: number,
  ) {
    this.pianoSurfaceY = initialPianoSurfaceY;
    this.landingZ = backRailZ;
    this.root.name = 'surprise-tabby-cat';
    this.root.visible = false;
    this.scene.add(this.root);
    this.updateEndpoints();
  }

  private updateEndpoints(): void {
    this.landPos.set(this.landingX, this.pianoSurfaceY + BACK_RAIL_TOP_OFFSET, this.landingZ);
    this.startPos.set(START_X, 0, this.backRailZ + START_Z_OFFSET);
  }

  /** Preload the GLB silently in the background so the surprise jump has zero stutter. */
  preload(): void {
    if (this.loaded || this.loading) return;
    this.loading = true;

    const loader = new GLTFLoader();
    loader.load(
      CAT_MODEL_URL,
      (gltf) => {
        this.loading = false;
        const model = gltf.scene;

        // Compute rest bounds and scale uniformly to realistic cat height
        model.updateMatrixWorld(true);
        const box = new Box3().setFromObject(model);
        const size = new Vector3();
        box.getSize(size);
        const scale = size.y > 0.001 ? CAT_TARGET_HEIGHT / size.y : 1;
        model.scale.setScalar(scale);

        // Seat paws precisely at root y = 0
        model.updateMatrixWorld(true);
        const scaledBox = new Box3().setFromObject(model);
        model.position.y -= scaledBox.min.y;

        model.traverse((obj) => {
          obj.frustumCulled = false;
        });

        this.root.add(model);
        this.model = model;

        // Prepare animation mixer and clips
        const mixer = new AnimationMixer(model);
        this.mixer = mixer;
        for (const clip of gltf.animations) {
          const action = mixer.clipAction(clip);
          if (clip.name === 'Jump' || clip.name === 'Meow') {
            action.setLoop(LoopOnce, 1);
            action.clampWhenFinished = true;
          } else {
            action.setLoop(LoopRepeat, Infinity);
          }
          this.actions.set(clip.name, action);
        }

        mixer.addEventListener('finished', (e) => {
          const finishedName = e.action.getClip().name;
          if (finishedName === 'Meow' && this.state === 'meowing') {
            this.playClip('StandIdle', 0.25);
            this.state = 'idle';
          }
        });

        this.loaded = true;

        if (this.jumpQueued) {
          this.jumpQueued = false;
          this.startSurpriseJump();
        }
      },
      undefined,
      (err) => {
        this.loading = false;
        console.warn('[PianoCat] Failed to load tabby_cat.glb:', err);
      },
    );
  }

  /** Keep the cat seated on the piano rail if the player raises or lowers the piano. */
  setPianoSurfaceY(y: number): void {
    this.pianoSurfaceY = y;
    this.updateEndpoints();
    if (this.state === 'idle' || this.state === 'grooming' || this.state === 'meowing') {
      this.root.position.y = this.landPos.y;
    }
  }

  /** Notify the controller when the USER plays a piano key (not auto-play demo songs). */
  onUserNotePlayed(midi: number): void {
    this.userNotesPlayed++;

    if (this.state === 'hidden') {
      if (this.userNotesPlayed >= TRIGGER_NOTE_COUNT) {
        if (this.loaded) {
          this.startSurpriseJump();
        } else {
          this.jumpQueued = true;
        }
      }
      return;
    }

    if (this.state === 'jumping') return;

    if (midi === MIDI_C4) {
      this.state = 'grooming';
      this.playClip('Take 001', 0.35);
    } else if (midi === MIDI_E4) {
      this.triggerMeow();
    }
  }

  private startSurpriseJump(): void {
    this.updateEndpoints();
    this.state = 'jumping';
    this.jumpTimer = 0;

    // Place on floor to the right of the piano, facing the landing rail
    this.root.position.copy(this.startPos);
    const dx = this.landPos.x - this.startPos.x;
    const dz = this.landPos.z - this.startPos.z;
    this.currentYaw = Math.atan2(-dz, dx);
    this.root.rotation.y = this.currentYaw;
    this.root.visible = true;

    this.playClip('Jump', 0.05, true);
  }

  /** Trigger a single meow animation + sound if the cat is already perched on the piano. */
  meow(): void {
    if (!this.loaded || this.state === 'hidden' || this.state === 'jumping') return;
    this.triggerMeow();
  }

  private triggerMeow(): void {
    this.state = 'meowing';
    this.playClip('Meow', 0.15, true);
    this.playSynthMeow();
  }

  private playClip(name: string, fadeSec = 0.25, restart = false): void {
    const next = this.actions.get(name);
    if (!next) return;

    if (this.activeAction === next && !restart) return;

    if (restart) {
      next.reset();
    }
    next.enabled = true;
    next.setEffectiveTimeScale(1);
    next.setEffectiveWeight(1);
    next.play();

    if (this.activeAction && this.activeAction !== next) {
      this.activeAction.crossFadeTo(next, fadeSec, false);
    }
    this.activeAction = next;
  }

  /** Soft Web Audio synthesized cat meow synced to the Meow clip. */
  private playSynthMeow(): void {
    try {
      const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      if (!this.meowAudioCtx) {
        this.meowAudioCtx = new AudioCtor();
      }
      const ctx = this.meowAudioCtx;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      const now = ctx.currentTime + 0.08;
      const dur = 0.68;

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(810, now + 0.18);
      osc.frequency.exponentialRampToValueAtTime(640, now + 0.42);
      osc.frequency.exponentialRampToValueAtTime(470, now + dur);

      // Gentle formant bandpass so it sounds warm and vocal rather than buzzy
      const formant = ctx.createBiquadFilter();
      formant.type = 'bandpass';
      formant.Q.setValueAtTime(4.2, now);
      formant.frequency.setValueAtTime(1100, now);
      formant.frequency.exponentialRampToValueAtTime(1950, now + 0.18);
      formant.frequency.exponentialRampToValueAtTime(980, now + dur);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.14, now + 0.09);
      gain.gain.setValueAtTime(0.12, now + 0.34);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      osc.connect(formant);
      formant.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.04);
    } catch {
      // Ignore audio errors if blocked before user gesture
    }
  }

  update(delta: number, viewerWorldPos?: Vector3): void {
    if (!this.loaded || !this.mixer || this.state === 'hidden') return;

    this.mixer.update(delta);

    if (this.state === 'jumping') {
      this.jumpTimer += delta;
      const t = Math.min(1, this.jumpTimer / JUMP_DURATION);

      // Map Jump clip timing: 0..0.24 crouch on floor, 0.24..0.76 airborne arc, 0.76..1.0 land absorb
      if (t < 0.24) {
        this.root.position.copy(this.startPos);
      } else if (t < 0.76) {
        const u = (t - 0.24) / (0.76 - 0.24);
        const x = this.startPos.x + (this.landPos.x - this.startPos.x) * u;
        const z = this.startPos.z + (this.landPos.z - this.startPos.z) * u;
        // Precision cat hop: rises quickly to just clear the back rail by ~6 cm at u = 0.72,
        // then settles softly down onto the landing spot (no high cartoon arc or big drop).
        const peakY = Math.max(this.startPos.y, this.landPos.y) + JUMP_ARC_CLEARANCE;
        const peakU = 0.72;
        let y: number;
        if (u <= peakU) {
          const s = u / peakU;
          y = this.startPos.y + (peakY - this.startPos.y) * (1 - (1 - s) * (1 - s));
        } else {
          const s = (u - peakU) / (1 - peakU);
          y = peakY + (this.landPos.y - peakY) * (s * s);
        }
        this.root.position.set(x, y, z);

        // Begin turning smoothly toward the viewer during the second half of the leap
        if (viewerWorldPos && u > 0.55) {
          this.tmpTarget.copy(viewerWorldPos);
          const targetYaw = Math.atan2(-(this.tmpTarget.z - z), this.tmpTarget.x - x);
          this.currentYaw += shortestAngleDiff(this.currentYaw, targetYaw) * Math.min(1, delta * 6);
          this.root.rotation.y = this.currentYaw;
        }
      } else {
        this.root.position.copy(this.landPos);
        if (viewerWorldPos) {
          const targetYaw = Math.atan2(
            -(viewerWorldPos.z - this.landPos.z),
            viewerWorldPos.x - this.landPos.x,
          );
          this.currentYaw += shortestAngleDiff(this.currentYaw, targetYaw) * Math.min(1, delta * 8);
          this.root.rotation.y = this.currentYaw;
        }
      }

      if (t >= 1) {
        this.root.position.copy(this.landPos);
        this.state = 'idle';
        this.playClip('StandIdle', 0.25);
      }
      return;
    }

    // While perched on the piano, gently keep facing the player (yaw only)
    if (viewerWorldPos) {
      const targetYaw = Math.atan2(
        -(viewerWorldPos.z - this.root.position.z),
        viewerWorldPos.x - this.root.position.x,
      );
      this.currentYaw += shortestAngleDiff(this.currentYaw, targetYaw) * Math.min(1, delta * 3.5);
      this.root.rotation.y = this.currentYaw;
    }
  }
}
