import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  createSystem,
  DynamicDrawUsage,
  GridHelper,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  Raycaster,
  SphereGeometry,
  UIKitMLAsset,
  Vector2,
  Vector3,
  VisibilityState,
} from '@iwsdk/core';
import { PianoAudioEngine } from './piano-audio.js';
import { PianoCatController } from './piano-cat.js';

/**
 * All 25 standard WebXR XRHandJoint names (in anatomical order).
 */
export const HAND_JOINTS: readonly XRHandJoint[] = [
  'wrist',
  'thumb-metacarpal',
  'thumb-phalanx-proximal',
  'thumb-phalanx-distal',
  'thumb-tip',
  'index-finger-metacarpal',
  'index-finger-phalanx-proximal',
  'index-finger-phalanx-intermediate',
  'index-finger-phalanx-distal',
  'index-finger-tip',
  'middle-finger-metacarpal',
  'middle-finger-phalanx-proximal',
  'middle-finger-phalanx-intermediate',
  'middle-finger-phalanx-distal',
  'middle-finger-tip',
  'ring-finger-metacarpal',
  'ring-finger-phalanx-proximal',
  'ring-finger-phalanx-intermediate',
  'ring-finger-phalanx-distal',
  'ring-finger-tip',
  'pinky-finger-metacarpal',
  'pinky-finger-phalanx-proximal',
  'pinky-finger-phalanx-intermediate',
  'pinky-finger-phalanx-distal',
  'pinky-finger-tip',
];

const JOINT_COUNT = HAND_JOINTS.length; // 25
const FINGERTIP_LIST: readonly number[] = [4, 9, 14, 19, 24];
const FINGERTIP_INDICES = new Set<number>(FINGERTIP_LIST);
const WRIST_INDEX = 0;

const FINGER_COLORS = {
  wrist: 0xe2e8f0,
  thumb: 0xff6b6b,
  index: 0xffd166,
  middle: 0x06d6a0,
  ring: 0x38bdf8,
  pinky: 0xa78bfa,
} as const;

function getJointColorHex(jointName: XRHandJoint): number {
  if (jointName === 'wrist') return FINGER_COLORS.wrist;
  if (jointName.startsWith('thumb')) return FINGER_COLORS.thumb;
  if (jointName.startsWith('index')) return FINGER_COLORS.index;
  if (jointName.startsWith('middle')) return FINGER_COLORS.middle;
  if (jointName.startsWith('ring')) return FINGER_COLORS.ring;
  return FINGER_COLORS.pinky;
}

const BONE_CONNECTIONS: ReadonlyArray<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8], [8, 9],
  [0, 10], [10, 11], [11, 12], [12, 13], [13, 14],
  [0, 15], [15, 16], [16, 17], [17, 18], [18, 19],
  [0, 20], [20, 21], [21, 22], [22, 23], [23, 24],
];

interface FingerLayout {
  baseX: number;
  baseY: number;
  baseZ: number;
  spreadAngle: number;
  lengths: readonly number[];
  indices: readonly number[];
  radii: readonly number[];
}

const DEMO_FINGERS: readonly FingerLayout[] = [
  {
    baseX: -0.026,
    baseY: 0.018,
    baseZ: -0.008,
    spreadAngle: -0.68,
    lengths: [0.028, 0.032, 0.026],
    indices: [1, 2, 3, 4],
    radii: [0.011, 0.01, 0.0085, 0.008],
  },
  {
    baseX: -0.028,
    baseY: 0.072,
    baseZ: 0.0,
    spreadAngle: -0.14,
    lengths: [0.042, 0.028, 0.022],
    indices: [5, 6, 7, 8, 9],
    radii: [0.01, 0.009, 0.008, 0.007, 0.007],
  },
  {
    baseX: -0.007,
    baseY: 0.078,
    baseZ: 0.0,
    spreadAngle: -0.02,
    lengths: [0.047, 0.032, 0.023],
    indices: [10, 11, 12, 13, 14],
    radii: [0.01, 0.0092, 0.0082, 0.0072, 0.007],
  },
  {
    baseX: 0.015,
    baseY: 0.073,
    baseZ: 0.0,
    spreadAngle: 0.1,
    lengths: [0.043, 0.029, 0.022],
    indices: [15, 16, 17, 18, 19],
    radii: [0.0095, 0.0086, 0.0076, 0.0068, 0.0065],
  },
  {
    baseX: 0.034,
    baseY: 0.064,
    baseZ: 0.002,
    spreadAngle: 0.24,
    lengths: [0.033, 0.023, 0.019],
    indices: [20, 21, 22, 23, 24],
    radii: [0.0088, 0.0078, 0.007, 0.0062, 0.006],
  },
];

interface HandRig {
  side: 'left' | 'right';
  root: Object3D;
  jointMesh: InstancedMesh;
  jointPositions: Vector3[];
  prevJointPositions: Vector3[];
  jointValid: boolean[];
  boneLines: LineSegments;
  bonePositions: Float32Array;
  wristAxes: LineSegments;
  trackedCount: number;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const IS_BLACK_SEMITONE = [false, true, false, true, false, false, true, false, true, false, true, false] as const;

const MIN_MIDI = 48; // C3
const MAX_MIDI = 84; // C6 (37 keys total: 22 white, 15 black)

// Generous VR keyboard dimensions (meters)
const WHITE_PITCH = 0.032;
const WHITE_WIDTH = 0.0295;
const WHITE_HEIGHT = 0.022;
const WHITE_LENGTH = 0.156;

const BLACK_WIDTH = 0.0185;
const BLACK_HEIGHT = 0.018;
const BLACK_LENGTH = 0.098;

const PIANO_POS_Z = -0.46;
const DEFAULT_PIANO_SURFACE_Y = 0.90;
const MIN_PIANO_SURFACE_Y = 0.55;
const MAX_PIANO_SURFACE_Y = 1.60;
const HEIGHT_STEP = 0.05;
const HEIGHT_STORAGE_KEY = 'vr-piano-surface-y';
const EYE_TO_PIANO_OFFSET = 0.42;
const KEY_MAX_ANGLE = 0.115; // ~6.6 degrees downward hinge rotation
const PRESS_COOLDOWN_MS = 85;
const DEFAULT_JOINT_RADIUS = 0.008;

// Computer keyboard bindings (for convenient desktop testing)
const PC_KEY_TO_MIDI: Record<string, number> = {
  // Lower octave (C3 - B3)
  z: 48,
  x: 50,
  c: 52,
  v: 53,
  b: 55,
  n: 57,
  m: 59,
  // Middle octave (C4 - C5)
  a: 60,
  w: 61,
  s: 62,
  e: 63,
  d: 64,
  f: 65,
  t: 66,
  g: 67,
  y: 68,
  h: 69,
  u: 70,
  j: 71,
  k: 72,
  o: 73,
  l: 74,
};

interface SongNote {
  readonly midi: number;
  readonly duration: number; // seconds for Demo playback
  readonly label: string; // short label under the note head
  readonly meowAfter?: boolean; // trigger a cat meow right after this note
}

interface SheetSong {
  readonly title: string;
  readonly subtitle: string;
  readonly notes: readonly SongNote[];
}

const SHEET_SONGS: readonly SheetSong[] = [
  {
    title: "Happy & You Know It",
    subtitle: "If You're Happy and You Know It  |  F Major",
    notes: [
      // "If you're hap-py and you know it, clap your hands!" (meow!)
      { midi: 60, duration: 0.20, label: 'C4' },
      { midi: 60, duration: 0.20, label: 'C4' },
      { midi: 65, duration: 0.36, label: 'F4' },
      { midi: 65, duration: 0.20, label: 'F4' },
      { midi: 65, duration: 0.20, label: 'F4' },
      { midi: 65, duration: 0.36, label: 'F4' },
      { midi: 65, duration: 0.20, label: 'F4' },
      { midi: 65, duration: 0.20, label: 'F4' },
      { midi: 64, duration: 0.24, label: 'E4' },
      { midi: 65, duration: 0.24, label: 'F4' },
      { midi: 67, duration: 0.95, label: 'G4', meowAfter: true },
      // "If you're hap-py and you know it, clap your hands!" (meow!)
      { midi: 60, duration: 0.20, label: 'C4' },
      { midi: 60, duration: 0.20, label: 'C4' },
      { midi: 67, duration: 0.36, label: 'G4' },
      { midi: 67, duration: 0.20, label: 'G4' },
      { midi: 67, duration: 0.20, label: 'G4' },
      { midi: 67, duration: 0.36, label: 'G4' },
      { midi: 67, duration: 0.20, label: 'G4' },
      { midi: 67, duration: 0.20, label: 'G4' },
      { midi: 65, duration: 0.24, label: 'F4' },
      { midi: 67, duration: 0.24, label: 'G4' },
      { midi: 69, duration: 0.95, label: 'A4', meowAfter: true },
      // "If you're hap-py and you know it, then your face will sure-ly show it"
      { midi: 69, duration: 0.20, label: 'A4' },
      { midi: 69, duration: 0.20, label: 'A4' },
      { midi: 70, duration: 0.34, label: 'Bb4' },
      { midi: 70, duration: 0.20, label: 'Bb4' },
      { midi: 70, duration: 0.20, label: 'Bb4' },
      { midi: 70, duration: 0.34, label: 'Bb4' },
      { midi: 70, duration: 0.20, label: 'Bb4' },
      { midi: 70, duration: 0.20, label: 'Bb4' },
      { midi: 69, duration: 0.26, label: 'A4' },
      { midi: 67, duration: 0.26, label: 'G4' },
      { midi: 65, duration: 0.72, label: 'F4' },
    ],
  },
  {
    title: 'Ode to Joy',
    subtitle: 'Beethoven  |  C Major',
    notes: [
      { midi: 64, duration: 0.42, label: 'E4' },
      { midi: 64, duration: 0.42, label: 'E4' },
      { midi: 65, duration: 0.42, label: 'F4' },
      { midi: 67, duration: 0.42, label: 'G4' },
      { midi: 67, duration: 0.42, label: 'G4' },
      { midi: 65, duration: 0.42, label: 'F4' },
      { midi: 64, duration: 0.42, label: 'E4' },
      { midi: 62, duration: 0.42, label: 'D4' },
      { midi: 60, duration: 0.42, label: 'C4' },
      { midi: 60, duration: 0.42, label: 'C4' },
      { midi: 62, duration: 0.42, label: 'D4' },
      { midi: 64, duration: 0.42, label: 'E4' },
      { midi: 64, duration: 0.58, label: 'E4' },
      { midi: 62, duration: 0.28, label: 'D4' },
      { midi: 62, duration: 0.80, label: 'D4' },
    ],
  },
  {
    title: 'Twinkle Twinkle Little Star',
    subtitle: 'Traditional  |  C Major',
    notes: [
      { midi: 60, duration: 0.42, label: 'C4' },
      { midi: 60, duration: 0.42, label: 'C4' },
      { midi: 67, duration: 0.42, label: 'G4' },
      { midi: 67, duration: 0.42, label: 'G4' },
      { midi: 69, duration: 0.42, label: 'A4' },
      { midi: 69, duration: 0.42, label: 'A4' },
      { midi: 67, duration: 0.78, label: 'G4' },
      { midi: 65, duration: 0.42, label: 'F4' },
      { midi: 65, duration: 0.42, label: 'F4' },
      { midi: 64, duration: 0.42, label: 'E4' },
      { midi: 64, duration: 0.42, label: 'E4' },
      { midi: 62, duration: 0.42, label: 'D4' },
      { midi: 62, duration: 0.42, label: 'D4' },
      { midi: 60, duration: 0.82, label: 'C4' },
    ],
  },
  {
    title: 'Happy Birthday',
    subtitle: 'Traditional  |  C Major',
    notes: [
      { midi: 60, duration: 0.30, label: 'C4' },
      { midi: 60, duration: 0.22, label: 'C4' },
      { midi: 62, duration: 0.48, label: 'D4' },
      { midi: 60, duration: 0.48, label: 'C4' },
      { midi: 65, duration: 0.48, label: 'F4' },
      { midi: 64, duration: 0.80, label: 'E4' },
      { midi: 60, duration: 0.30, label: 'C4' },
      { midi: 60, duration: 0.22, label: 'C4' },
      { midi: 62, duration: 0.48, label: 'D4' },
      { midi: 60, duration: 0.48, label: 'C4' },
      { midi: 67, duration: 0.48, label: 'G4' },
      { midi: 65, duration: 0.85, label: 'F4' },
    ],
  },
];

// Diatonic staff step relative to C4 (Middle C = 0, D4 = 1, E4 = 2, F4 = 3, ...)
const SEMITONE_TO_DIATONIC = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6] as const;

function midiToStaffStep(midi: number): number {
  const octave = Math.floor(midi / 12) - 1;
  const semi = midi % 12;
  return (octave - 4) * 7 + SEMITONE_TO_DIATONIC[semi];
}

interface PianoKey {
  midi: number;
  label: string;
  isBlack: boolean;
  pivot: Object3D;
  mesh: Mesh;
  material: MeshStandardMaterial;
  // Local bounds relative to pianoGroup (keybed origin)
  centerX: number;
  halfWidth: number;
  minZ: number;
  maxZ: number;
  topY: number;
  baseColor: number;
  pressedColor: number;
  // Dynamic state
  isPressedByHand: boolean;
  isPressedByPointer: boolean;
  isPressedByPcKey: boolean;
  isPressedByDemo: boolean;
  currentAngle: number;
  targetAngle: number;
  lastTriggerMs: number;
}

function midiToLabel(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[midi % 12]}${octave}`;
}

export class PianoSystem extends createSystem({}) {
  private readonly audio = new PianoAudioEngine();
  private cat: PianoCatController | null = null;
  private readonly tmpCamPos = new Vector3();
  private hands: Record<'left' | 'right', HandRig> | null = null;
  private pianoGroup: Group | null = null;
  private pianoLegs: Mesh[] = [];
  private pianoCrossbar: Mesh | null = null;
  private pianoBackBoard: Mesh | null = null;
  private pianoSurfaceY = DEFAULT_PIANO_SURFACE_Y;
  private keys: PianoKey[] = [];
  private keyByMidi = new Map<number, PianoKey>();
  private keyMeshes: Mesh[] = [];

  private showBones = true;
  private demoSongActive = false;
  private demoStepIndex = 0;
  private demoStepTimer = 0;
  private activeDemoMidi: number | null = null;
  private currentSongIndex = 0;
  private sheetNoteIndex = 0;
  private sheetCanvas: HTMLCanvasElement | null = null;
  private sheetCtx: CanvasRenderingContext2D | null = null;
  private sheetTexture: CanvasTexture | null = null;
  private sheetMesh: Mesh | null = null;
  private lastNoteLabel = '--';
  private elapsed = 0;
  private hudTimer = 0;
  private activeHandsCount = 0;
  private pointerActiveMidi: number | null = null;
  private readonly activePcKeys = new Set<string>();

  // Scratch math objects
  private readonly tmpMatrix = new Matrix4();
  private readonly tmpPos = new Vector3();
  private readonly tmpLocalPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpScale = new Vector3();
  private readonly tmpZeroScale = new Vector3(0, 0, 0);
  private readonly tmpColor = new Color();
  private readonly tmpWristQuat = new Quaternion();
  private readonly tmpHandPos = new Vector3();
  private readonly raycaster = new Raycaster();
  private readonly pointerNdc = new Vector2();

  // HUD references
  private lastNoteEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;
  private sampleStatusEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;
  private heightValueEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;
  private modeValueEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;
  private statusTextEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;
  private sustainLabelEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;
  private demoLabelEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;
  private bonesLabelEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;
  private songLabelEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;

  init(): void {
    const grid = new GridHelper(8, 32, 0x334155, 0x1e293b);
    grid.position.y = 0.001;
    this.world.scene.add(grid);

    // Preload real Salamander Grand Piano samples right away
    this.audio.onStatusChange = (loaded, total, ready) => {
      if (ready) {
        this.sampleStatusEl?.setProperties({ text: `${total}/${total} OK` });
      } else {
        this.sampleStatusEl?.setProperties({ text: `${loaded}/${total}` });
      }
    };
    void this.audio.preload();

    this.buildPiano();

    this.cat = new PianoCatController(
      this.world.scene,
      PIANO_POS_Z - WHITE_LENGTH / 2 - 0.03,
      this.pianoSurfaceY,
    );
    this.cat.preload();

    const leftRig = this.createHandRig('left');
    const rightRig = this.createHandRig('right');
    this.world.scene.add(leftRig.root);
    this.world.scene.add(rightRig.root);
    this.hands = { left: leftRig, right: rightRig };

    this.bindInputListeners();
    this.bindHud();
    this.updateHud('DESKTOP');
  }

  private loadSavedHeight(): number {
    try {
      const raw = window.localStorage.getItem(HEIGHT_STORAGE_KEY);
      if (raw) {
        const parsed = parseFloat(raw);
        if (Number.isFinite(parsed)) {
          return Math.min(MAX_PIANO_SURFACE_Y, Math.max(MIN_PIANO_SURFACE_Y, parsed));
        }
      }
    } catch {
      // Ignore storage errors (private browsing / restricted context)
    }
    return DEFAULT_PIANO_SURFACE_Y;
  }

  private setPianoHeight(nextY: number): void {
    const clamped = Math.min(MAX_PIANO_SURFACE_Y, Math.max(MIN_PIANO_SURFACE_Y, nextY));
    const rounded = Math.round(clamped * 100) / 100;
    this.pianoSurfaceY = rounded;
    this.cat?.setPianoSurfaceY(rounded);
    if (this.pianoGroup) {
      this.pianoGroup.position.y = rounded;
    }
    // Keep stand legs anchored cleanly to the floor (y = 0)
    const keybedBottomOffset = WHITE_HEIGHT / 2 + 0.055;
    const legHeight = Math.max(0.1, rounded - keybedBottomOffset);
    for (const leg of this.pianoLegs) {
      leg.scale.y = legHeight;
      leg.position.y = -keybedBottomOffset - legHeight / 2;
    }
    if (this.pianoCrossbar) {
      this.pianoCrossbar.position.y = -rounded + Math.min(0.24, legHeight * 0.32);
    }
    if (this.pianoBackBoard) {
      this.pianoBackBoard.scale.y = legHeight;
      this.pianoBackBoard.position.y = -keybedBottomOffset - legHeight / 2;
    }
    this.heightValueEl?.setProperties({ text: `${rounded.toFixed(2)}m` });
    try {
      window.localStorage.setItem(HEIGHT_STORAGE_KEY, rounded.toFixed(2));
    } catch {
      // Ignore storage errors
    }
  }

  private buildPiano(): void {
    this.pianoSurfaceY = this.loadSavedHeight();
    const group = new Group();
    group.name = 'vr-grand-piano';
    group.position.set(0, this.pianoSurfaceY, PIANO_POS_Z);
    this.world.scene.add(group);
    this.pianoGroup = group;

    // Count white keys to center the keyboard symmetrically around X = 0
    let whiteCount = 0;
    for (let midi = MIN_MIDI; midi <= MAX_MIDI; midi++) {
      if (!IS_BLACK_SEMITONE[midi % 12]) whiteCount++;
    }
    const keyboardWidth = whiteCount * WHITE_PITCH;
    const startX = -keyboardWidth / 2 + WHITE_PITCH / 2;

    // Sleek dark ebony piano case materials
    const caseMat = new MeshStandardMaterial({
      color: 0x111620,
      roughness: 0.24,
      metalness: 0.28,
    });
    const trimMat = new MeshStandardMaterial({
      color: 0xc9a24b,
      roughness: 0.3,
      metalness: 0.85,
    });
    const feltMat = new MeshStandardMaterial({
      color: 0x7f1d1d,
      roughness: 0.9,
      metalness: 0.0,
    });

    const caseWidth = keyboardWidth + 0.09;
    const caseDepth = WHITE_LENGTH + 0.09;
    const keybedThickness = 0.055;

    // Keybed deck underneath keys
    const keybed = new Mesh(
      new BoxGeometry(caseWidth, keybedThickness, caseDepth),
      caseMat,
    );
    keybed.position.set(0, -WHITE_HEIGHT / 2 - keybedThickness / 2 - 0.004, -0.02);
    group.add(keybed);

    // Side cheeks
    const cheekGeo = new BoxGeometry(0.036, 0.088, caseDepth);
    const leftCheek = new Mesh(cheekGeo, caseMat);
    leftCheek.position.set(-caseWidth / 2 + 0.018, -0.002, -0.02);
    const rightCheek = new Mesh(cheekGeo, caseMat);
    rightCheek.position.set(caseWidth / 2 - 0.018, -0.002, -0.02);
    group.add(leftCheek, rightCheek);

    // Back rail (fallboard) + burgundy felt strip
    const backRail = new Mesh(
      new BoxGeometry(caseWidth, 0.11, 0.06),
      caseMat,
    );
    backRail.position.set(0, 0.018, -WHITE_LENGTH / 2 - 0.03);
    group.add(backRail);

    const feltStrip = new Mesh(
      new BoxGeometry(keyboardWidth + 0.01, 0.01, 0.008),
      feltMat,
    );
    feltStrip.position.set(0, WHITE_HEIGHT / 2 + 0.003, -WHITE_LENGTH / 2 + 0.004);
    group.add(feltStrip);

    // Thin brass front lip accent
    const frontTrim = new Mesh(
      new BoxGeometry(keyboardWidth + 0.02, 0.005, 0.006),
      trimMat,
    );
    frontTrim.position.set(0, -WHITE_HEIGHT / 2 - 0.006, WHITE_LENGTH / 2 + 0.022);
    group.add(frontTrim);

    // Sturdy piano stand legs scaled dynamically so they always touch the floor (y = 0)
    const unitLegGeo = new BoxGeometry(0.042, 1, 0.048);
    const legX = caseWidth / 2 - 0.065;
    this.pianoLegs = [];
    for (const lx of [-legX, legX]) {
      const leg = new Mesh(unitLegGeo, caseMat);
      leg.position.set(lx, -0.5, -0.025);
      group.add(leg);
      this.pianoLegs.push(leg);
    }
    const crossbar = new Mesh(
      new BoxGeometry(legX * 2, 0.034, 0.034),
      caseMat,
    );
    crossbar.position.set(0, -this.pianoSurfaceY + 0.24, -0.025);
    group.add(crossbar);
    this.pianoCrossbar = crossbar;

    // Solid opaque back board between the two legs (hides the cat before it jumps!)
    const backBoard = new Mesh(
      new BoxGeometry(legX * 2, 1, 0.028),
      caseMat,
    );
    backBoard.position.set(0, -0.5, -0.035);
    group.add(backBoard);
    this.pianoBackBoard = backBoard;
    this.setPianoHeight(this.pianoSurfaceY);

    // Floating music sheet screen (replaces the opaque dark music rack)
    this.buildMusicSheetDisplay(group, keyboardWidth);

    // Build all 37 keys with back-hinge pivots
    const whiteGeo = new BoxGeometry(WHITE_WIDTH, WHITE_HEIGHT, WHITE_LENGTH);
    const blackGeo = new BoxGeometry(BLACK_WIDTH, BLACK_HEIGHT, BLACK_LENGTH);

    let whiteIdx = 0;
    const whiteXPositions = new Map<number, number>();

    // Pass 1: White keys
    for (let midi = MIN_MIDI; midi <= MAX_MIDI; midi++) {
      if (IS_BLACK_SEMITONE[midi % 12]) continue;

      const x = startX + whiteIdx * WHITE_PITCH;
      whiteXPositions.set(midi, x);
      whiteIdx++;

      const hingeZ = -WHITE_LENGTH / 2;
      const pivot = new Object3D();
      pivot.position.set(x, 0, hingeZ);
      group.add(pivot);

      const isMiddleC = midi === 60;
      const baseColor = isMiddleC ? 0xeef6ff : 0xf7f5ef;
      const pressedColor = 0x38bdf8;
      const mat = new MeshStandardMaterial({
        color: baseColor,
        roughness: 0.22,
        metalness: 0.04,
        emissive: 0x000000,
        emissiveIntensity: 0.0,
      });

      const mesh = new Mesh(whiteGeo, mat);
      mesh.position.set(0, 0, WHITE_LENGTH / 2);
      mesh.userData.midi = midi;
      pivot.add(mesh);

      // Add a crisp subtle label on each C key (C3, C4, C5, C6)
      if (midi % 12 === 0) {
        const labelPlane = this.createKeyLabelMesh(midiToLabel(midi), isMiddleC);
        labelPlane.position.set(0, WHITE_HEIGHT / 2 + 0.001, WHITE_LENGTH - 0.02);
        mesh.add(labelPlane);
      }

      const key: PianoKey = {
        midi,
        label: midiToLabel(midi),
        isBlack: false,
        pivot,
        mesh,
        material: mat,
        centerX: x,
        halfWidth: WHITE_WIDTH / 2,
        minZ: -WHITE_LENGTH / 2,
        maxZ: WHITE_LENGTH / 2,
        topY: WHITE_HEIGHT / 2,
        baseColor,
        pressedColor,
        isPressedByHand: false,
        isPressedByPointer: false,
        isPressedByPcKey: false,
        isPressedByDemo: false,
        currentAngle: 0,
        targetAngle: 0,
        lastTriggerMs: 0,
      };
      this.keys.push(key);
      this.keyByMidi.set(midi, key);
      this.keyMeshes.push(mesh);
    }

    // Pass 2: Black keys (centered between their neighboring white keys)
    for (let midi = MIN_MIDI; midi <= MAX_MIDI; midi++) {
      if (!IS_BLACK_SEMITONE[midi % 12]) continue;

      const leftWhiteX = whiteXPositions.get(midi - 1);
      const rightWhiteX = whiteXPositions.get(midi + 1);
      if (leftWhiteX === undefined || rightWhiteX === undefined) continue;

      const x = (leftWhiteX + rightWhiteX) * 0.5;
      const hingeZ = -WHITE_LENGTH / 2;
      const blackBaseY = WHITE_HEIGHT / 2 + BLACK_HEIGHT / 2 - 0.001;

      const pivot = new Object3D();
      pivot.position.set(x, blackBaseY, hingeZ);
      group.add(pivot);

      const baseColor = 0x151922;
      const pressedColor = 0x06d6a0;
      const mat = new MeshStandardMaterial({
        color: baseColor,
        roughness: 0.34,
        metalness: 0.18,
        emissive: 0x000000,
        emissiveIntensity: 0.0,
      });

      const mesh = new Mesh(blackGeo, mat);
      mesh.position.set(0, 0, BLACK_LENGTH / 2);
      mesh.userData.midi = midi;
      pivot.add(mesh);

      const key: PianoKey = {
        midi,
        label: midiToLabel(midi),
        isBlack: true,
        pivot,
        mesh,
        material: mat,
        centerX: x,
        halfWidth: BLACK_WIDTH / 2,
        minZ: -WHITE_LENGTH / 2,
        maxZ: -WHITE_LENGTH / 2 + BLACK_LENGTH,
        topY: blackBaseY + BLACK_HEIGHT / 2,
        baseColor,
        pressedColor,
        isPressedByHand: false,
        isPressedByPointer: false,
        isPressedByPcKey: false,
        isPressedByDemo: false,
        currentAngle: 0,
        targetAngle: 0,
        lastTriggerMs: 0,
      };
      this.keys.push(key);
      this.keyByMidi.set(midi, key);
      this.keyMeshes.push(mesh);
    }
  }

  private buildMusicSheetDisplay(group: Group, keyboardWidth: number): void {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 320;
    const ctx = canvas.getContext('2d');
    const texture = new CanvasTexture(canvas);
    this.sheetCanvas = canvas;
    this.sheetCtx = ctx;
    this.sheetTexture = texture;

    const sheetWidth = Math.max(0.68, keyboardWidth * 0.98);
    const sheetHeight = sheetWidth * (canvas.height / canvas.width);

    const mat = new MeshBasicMaterial({
      map: texture,
      transparent: false,
    });
    const mesh = new Mesh(new BoxGeometry(sheetWidth, sheetHeight, 0.004), mat);
    mesh.position.set(0, 0.21, -WHITE_LENGTH / 2 - 0.13);
    mesh.rotation.x = -0.18;
    mesh.name = 'music-sheet-screen';
    group.add(mesh);
    this.sheetMesh = mesh;

    this.renderMusicSheet();
  }

  private renderMusicSheet(): void {
    const ctx = this.sheetCtx;
    const canvas = this.sheetCanvas;
    if (!ctx || !canvas) return;

    const w = canvas.width;
    const h = canvas.height;
    const song = SHEET_SONGS[this.currentSongIndex];
    const notes = song.notes;

    // Clean warm ivory sheet paper background
    ctx.fillStyle = '#faf8f2';
    ctx.fillRect(0, 0, w, h);

    // Subtle crisp frame border
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, w - 12, h - 12);

    // Top accent bar
    ctx.fillStyle = '#c9a24b';
    ctx.fillRect(9, 9, w - 18, 8);

    // Title & metadata
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 30px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(song.title, 34, 28);

    ctx.fillStyle = '#64748b';
    ctx.font = '600 18px sans-serif';
    ctx.fillText(song.subtitle, 34, 65);

    ctx.fillStyle = '#0284c7';
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.min(this.sheetNoteIndex + 1, notes.length)} / ${notes.length}`, w - 34, 32);

    // 5-line musical staff (treble clef)
    const staffLeft = 36;
    const staffRight = w - 36;
    const staffBottomY = 214; // E4 line
    const lineSpacing = 22;

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 5; i++) {
      const y = staffBottomY - i * lineSpacing;
      ctx.beginPath();
      ctx.moveTo(staffLeft, y);
      ctx.lineTo(staffRight, y);
      ctx.stroke();
    }

    // Treble clef symbol
    ctx.fillStyle = '#1e293b';
    ctx.font = '106px serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('𝄞', staffLeft + 4, staffBottomY - lineSpacing * 2 + 8);

    // Draw notes across the staff
    const noteStartX = staffLeft + 108;
    const usableW = staffRight - noteStartX - 24;
    const stepX = usableW / Math.max(1, notes.length - 1);

    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      const nx = notes.length === 1 ? noteStartX : noteStartX + i * stepX;
      // E4 is staff step 2 -> bottom line (staffBottomY). Each diatonic step is lineSpacing/2.
      const diatonicStep = midiToStaffStep(note.midi);
      const ny = staffBottomY - (diatonicStep - 2) * (lineSpacing / 2);

      const isCurrent = i === this.sheetNoteIndex;
      const isPlayed = i < this.sheetNoteIndex;

      // Measure bar line every 4 notes
      if (i > 0 && i % 4 === 0) {
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(nx - stepX * 0.5, staffBottomY - 4 * lineSpacing);
        ctx.lineTo(nx - stepX * 0.5, staffBottomY);
        ctx.stroke();
      }

      // Highlight column behind the active note to play next
      if (isCurrent) {
        ctx.fillStyle = 'rgba(2, 132, 199, 0.16)';
        ctx.fillRect(nx - 24, staffBottomY - 4 * lineSpacing - 24, 48, 4 * lineSpacing + 86);
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(nx - 24, staffBottomY - 4 * lineSpacing - 24, 48, 4 * lineSpacing + 86);
      }

      // Ledger line for Middle C (C4 = step 0)
      if (diatonicStep <= 0) {
        ctx.strokeStyle = isCurrent ? '#0284c7' : '#334155';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(nx - 17, staffBottomY + lineSpacing);
        ctx.lineTo(nx + 17, staffBottomY + lineSpacing);
        ctx.stroke();
      }

      // Note head (tilted ellipse)
      ctx.save();
      ctx.translate(nx, ny);
      ctx.rotate(-0.28);
      ctx.fillStyle = isCurrent ? '#0284c7' : isPlayed ? '#94a3b8' : '#0f172a';
      ctx.beginPath();
      ctx.ellipse(0, 0, 12.5, 9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Stem
      ctx.strokeStyle = isCurrent ? '#0284c7' : isPlayed ? '#94a3b8' : '#0f172a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      if (diatonicStep >= 6) {
        ctx.moveTo(nx - 11, ny);
        ctx.lineTo(nx - 11, ny + 54);
      } else {
        ctx.moveTo(nx + 11, ny);
        ctx.lineTo(nx + 11, ny - 54);
      }
      ctx.stroke();

      // Note letter label below the staff
      ctx.fillStyle = isCurrent ? '#0284c7' : isPlayed ? '#94a3b8' : '#334155';
      ctx.font = isCurrent ? 'bold 21px sans-serif' : '600 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(note.label, nx, staffBottomY + 42);
    }

    // Double bar line at the end
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(staffRight - 9, staffBottomY - 4 * lineSpacing);
    ctx.lineTo(staffRight - 9, staffBottomY);
    ctx.stroke();
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(staffRight, staffBottomY - 4 * lineSpacing);
    ctx.lineTo(staffRight, staffBottomY);
    ctx.stroke();

    if (this.sheetTexture) {
      this.sheetTexture.needsUpdate = true;
    }
  }

  private createKeyLabelMesh(text: string, highlight: boolean): Mesh {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 64, 64);
      if (highlight) {
        ctx.fillStyle = '#0284c7';
        ctx.beginPath();
        ctx.arc(32, 32, 26, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
      } else {
        ctx.fillStyle = '#475569';
      }
      ctx.font = 'bold 24px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 32, 34);
    }
    const texture = new CanvasTexture(canvas);
    const mat = new MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
    });
    const mesh = new Mesh(new BoxGeometry(0.02, 0.0008, 0.02), mat);
    return mesh;
  }

  private createHandRig(side: 'left' | 'right'): HandRig {
    const root = new Object3D();
    root.name = `piano-hand-${side}`;

    const sphereGeo = new SphereGeometry(1, 14, 10);
    const sphereMat = new MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.28,
      metalness: 0.15,
      emissive: 0x111827,
      emissiveIntensity: 0.45,
    });
    const jointMesh = new InstancedMesh(sphereGeo, sphereMat, JOINT_COUNT);
    jointMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    jointMesh.frustumCulled = false;

    const jointPositions: Vector3[] = [];
    const prevJointPositions: Vector3[] = [];
    const jointValid: boolean[] = [];

    for (let i = 0; i < JOINT_COUNT; i++) {
      jointPositions.push(new Vector3());
      prevJointPositions.push(new Vector3());
      jointValid.push(false);
      this.tmpColor.setHex(getJointColorHex(HAND_JOINTS[i]));
      jointMesh.setColorAt(i, this.tmpColor);
      this.tmpMatrix.compose(this.tmpPos.set(0, 0, 0), this.tmpQuat.identity(), this.tmpZeroScale);
      jointMesh.setMatrixAt(i, this.tmpMatrix);
    }
    jointMesh.instanceMatrix.needsUpdate = true;
    if (jointMesh.instanceColor) {
      jointMesh.instanceColor.needsUpdate = true;
    }
    root.add(jointMesh);

    const bonePositions = new Float32Array(BONE_CONNECTIONS.length * 2 * 3);
    const boneColors = new Float32Array(BONE_CONNECTIONS.length * 2 * 3);
    for (let i = 0; i < BONE_CONNECTIONS.length; i++) {
      const [, b] = BONE_CONNECTIONS[i];
      this.tmpColor.setHex(getJointColorHex(HAND_JOINTS[b]));
      const base = i * 6;
      boneColors[base] = this.tmpColor.r;
      boneColors[base + 1] = this.tmpColor.g;
      boneColors[base + 2] = this.tmpColor.b;
      boneColors[base + 3] = this.tmpColor.r;
      boneColors[base + 4] = this.tmpColor.g;
      boneColors[base + 5] = this.tmpColor.b;
    }
    const boneGeo = new BufferGeometry();
    boneGeo.setAttribute('position', new BufferAttribute(bonePositions, 3));
    boneGeo.setAttribute('color', new BufferAttribute(boneColors, 3));
    const boneMat = new LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
    });
    const boneLines = new LineSegments(boneGeo, boneMat);
    boneLines.frustumCulled = false;
    root.add(boneLines);

    const axisLen = 0.04;
    const axisPositions = new Float32Array([
      0, 0, 0, axisLen, 0, 0,
      0, 0, 0, 0, axisLen, 0,
      0, 0, 0, 0, 0, axisLen,
    ]);
    const axisColors = new Float32Array([
      1, 0.25, 0.25, 1, 0.25, 0.25,
      0.25, 1, 0.45, 0.25, 1, 0.45,
      0.35, 0.65, 1, 0.35, 0.65, 1,
    ]);
    const axisGeo = new BufferGeometry();
    axisGeo.setAttribute('position', new BufferAttribute(axisPositions, 3));
    axisGeo.setAttribute('color', new BufferAttribute(axisColors, 3));
    const axisMat = new LineBasicMaterial({ vertexColors: true });
    const wristAxes = new LineSegments(axisGeo, axisMat);
    wristAxes.frustumCulled = false;
    root.add(wristAxes);

    return {
      side,
      root,
      jointMesh,
      jointPositions,
      prevJointPositions,
      jointValid,
      boneLines,
      bonePositions,
      wristAxes,
      trackedCount: 0,
    };
  }

  private bindInputListeners(): void {
    const dom = this.world.renderer.domElement;

    const pickKeyMidi = (ev: PointerEvent): number | null => {
      const rect = dom.getBoundingClientRect();
      this.pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointerNdc, this.world.camera);
      const hits = this.raycaster.intersectObjects(this.keyMeshes, false);
      if (hits.length === 0) return null;
      const midi = hits[0].object.userData.midi;
      return typeof midi === 'number' ? midi : null;
    };

    const onPointerDown = (ev: PointerEvent) => {
      void this.audio.unlock();
      if (this.world.renderer.xr.isPresenting) return;
      const midi = pickKeyMidi(ev);
      if (midi === null) return;
      this.pointerActiveMidi = midi;
      const key = this.keyByMidi.get(midi);
      if (key) {
        key.isPressedByPointer = true;
        this.triggerKeySound(key, 0.86);
      }
    };

    const onPointerUp = () => {
      if (this.pointerActiveMidi !== null) {
        const key = this.keyByMidi.get(this.pointerActiveMidi);
        if (key) {
          key.isPressedByPointer = false;
          this.releaseKeyIfIdle(key);
        }
        this.pointerActiveMidi = null;
      }
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.repeat) return;
      const ch = ev.key.toLowerCase();
      const midi = PC_KEY_TO_MIDI[ch];
      if (midi === undefined) return;
      void this.audio.unlock();
      this.activePcKeys.add(ch);
      const key = this.keyByMidi.get(midi);
      if (key) {
        key.isPressedByPcKey = true;
        this.triggerKeySound(key, 0.82);
      }
    };

    const onKeyUp = (ev: KeyboardEvent) => {
      const ch = ev.key.toLowerCase();
      const midi = PC_KEY_TO_MIDI[ch];
      if (midi === undefined) return;
      this.activePcKeys.delete(ch);
      const key = this.keyByMidi.get(midi);
      if (key) {
        key.isPressedByPcKey = false;
        this.releaseKeyIfIdle(key);
      }
    };

    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    this.cleanupFuncs.push(
      () => dom.removeEventListener('pointerdown', onPointerDown),
      () => window.removeEventListener('pointerup', onPointerUp),
      () => window.removeEventListener('pointercancel', onPointerUp),
      () => window.removeEventListener('keydown', onKeyDown),
      () => window.removeEventListener('keyup', onKeyUp),
      () => this.audio.dispose(),
    );
  }

  private bindHud(): void {
    const panel = this.world.getSceneObject<UIKitMLAsset>('hud-panel');
    if (!panel) return;

    this.lastNoteEl = panel.getElementById('last-note') ?? null;
    this.sampleStatusEl = panel.getElementById('sample-status') ?? null;
    this.heightValueEl = panel.getElementById('height-value') ?? null;
    this.modeValueEl = panel.getElementById('mode-value') ?? null;
    this.statusTextEl = panel.getElementById('status-text') ?? null;
    this.sustainLabelEl = panel.getElementById('sustain-label') ?? null;
    this.demoLabelEl = panel.getElementById('demo-label') ?? null;
    this.bonesLabelEl = panel.getElementById('bones-label') ?? null;
    this.songLabelEl = panel.getElementById('song-label') ?? null;

    this.heightValueEl?.setProperties({ text: `${this.pianoSurfaceY.toFixed(2)}m` });

    const sustainButton = panel.getElementById('sustain-button');
    const demoButton = panel.getElementById('demo-button');
    const bonesButton = panel.getElementById('bones-button');
    const songButton = panel.getElementById('song-button');
    const heightDownButton = panel.getElementById('height-down-button');
    const heightUpButton = panel.getElementById('height-up-button');
    const fitHeightButton = panel.getElementById('fit-height-button');

    const cycleSong = () => {
      this.currentSongIndex = (this.currentSongIndex + 1) % SHEET_SONGS.length;
      this.sheetNoteIndex = 0;
      this.demoStepIndex = 0;
      this.demoStepTimer = 0;
      this.songLabelEl?.setProperties({
        text: `Sheet: ${SHEET_SONGS[this.currentSongIndex].title.split(' ')[0]}`,
      });
      this.renderMusicSheet();
    };

    const lowerPiano = () => this.setPianoHeight(this.pianoSurfaceY - HEIGHT_STEP);
    const raisePiano = () => this.setPianoHeight(this.pianoSurfaceY + HEIGHT_STEP);
    const fitPianoHeight = () => {
      const headY = this.world.camera.position.y;
      if (Number.isFinite(headY) && headY > 0.6) {
        this.setPianoHeight(headY - EYE_TO_PIANO_OFFSET);
      }
    };

    const toggleSustain = () => {
      void this.audio.unlock();
      const next = !this.audio.sustain;
      this.audio.setSustain(next);
      this.sustainLabelEl?.setProperties({
        text: next ? 'Sustain: ON' : 'Sustain: OFF',
      });
    };

    const toggleDemo = () => {
      void this.audio.unlock();
      this.demoSongActive = !this.demoSongActive;
      this.demoStepIndex = 0;
      this.demoStepTimer = 0;
      if (!this.demoSongActive && this.activeDemoMidi !== null) {
        const key = this.keyByMidi.get(this.activeDemoMidi);
        if (key) {
          key.isPressedByDemo = false;
          this.releaseKeyIfIdle(key);
        }
        this.activeDemoMidi = null;
      }
      this.demoLabelEl?.setProperties({
        text: this.demoSongActive ? 'Stop Demo' : 'Play Demo',
      });
    };

    const toggleBones = () => {
      this.showBones = !this.showBones;
      this.bonesLabelEl?.setProperties({
        text: this.showBones ? 'Hide Bones' : 'Show Bones',
      });
    };

    sustainButton?.addEventListener('click', toggleSustain);
    demoButton?.addEventListener('click', toggleDemo);
    bonesButton?.addEventListener('click', toggleBones);
    songButton?.addEventListener('click', cycleSong);
    heightDownButton?.addEventListener('click', lowerPiano);
    heightUpButton?.addEventListener('click', raisePiano);
    fitHeightButton?.addEventListener('click', fitPianoHeight);

    this.cleanupFuncs.push(
      () => sustainButton?.removeEventListener('click', toggleSustain),
      () => demoButton?.removeEventListener('click', toggleDemo),
      () => bonesButton?.removeEventListener('click', toggleBones),
      () => songButton?.removeEventListener('click', cycleSong),
      () => heightDownButton?.removeEventListener('click', lowerPiano),
      () => heightUpButton?.removeEventListener('click', raisePiano),
      () => fitHeightButton?.removeEventListener('click', fitPianoHeight),
      this.world.visibilityState.subscribe((state) => {
        if (state !== VisibilityState.NonImmersive) {
          void this.audio.unlock();
        }
      }),
    );
  }

  private triggerKeySound(key: PianoKey, velocity: number, fromDemo = false): void {
    const nowMs = performance.now();
    if (nowMs - key.lastTriggerMs < PRESS_COOLDOWN_MS) return;
    key.lastTriggerMs = nowMs;
    this.lastNoteLabel = key.label;
    this.audio.noteOn(key.midi, velocity);

    // Advance the interactive music sheet when the player presses the highlighted note
    if (!fromDemo) {
      this.cat?.onUserNotePlayed(key.midi);
      const song = SHEET_SONGS[this.currentSongIndex];
      const expected = song.notes[this.sheetNoteIndex];
      if (expected && expected.midi === key.midi) {
        if (expected.meowAfter) {
          this.cat?.meow();
        }
        this.sheetNoteIndex = (this.sheetNoteIndex + 1) % song.notes.length;
        this.renderMusicSheet();
      }
    }
  }

  private releaseKeyIfIdle(key: PianoKey): void {
    if (!key.isPressedByHand && !key.isPressedByPointer && !key.isPressedByPcKey && !key.isPressedByDemo) {
      this.audio.noteOff(key.midi);
    }
  }

  update(delta: number): void {
    if (!this.hands || !this.pianoGroup) return;
    this.elapsed += delta;
    this.hudTimer += delta;

    // 1. Update demo melody if active
    if (this.demoSongActive) {
      this.updateDemoSong(delta);
    }

    // 2. Update hands (Live WebXR when available, animated hover demo in 2D desktop)
    const xrManager = this.world.renderer.xr;
    const isPresenting = xrManager.isPresenting;
    const frame = isPresenting ? xrManager.getFrame() : null;
    const refSpace = isPresenting ? xrManager.getReferenceSpace() : null;
    const session = isPresenting ? xrManager.getSession() : null;

    let usedLiveXR = false;
    this.activeHandsCount = 0;

    if (frame && refSpace && session) {
      let leftSource: XRInputSource | undefined;
      let rightSource: XRInputSource | undefined;

      for (const source of session.inputSources) {
        if (source.hand) {
          if (source.handedness === 'left') leftSource = source;
          if (source.handedness === 'right') rightSource = source;
        }
      }

      if (leftSource?.hand || rightSource?.hand) {
        usedLiveXR = true;
        const lc = this.updateRigFromXRHand(this.hands.left, leftSource?.hand ?? null, frame, refSpace);
        const rc = this.updateRigFromXRHand(this.hands.right, rightSource?.hand ?? null, frame, refSpace);
        this.activeHandsCount = (lc > 0 ? 1 : 0) + (rc > 0 ? 1 : 0);
      }
    }

    let modeLabel: string;
    if (usedLiveXR) {
      modeLabel = 'LIVE XR';
      this.detectFingertipKeyPresses(delta);
    } else if (!isPresenting) {
      this.updateRigFromDemo(this.hands.left, this.elapsed);
      this.updateRigFromDemo(this.hands.right, this.elapsed + 0.9);
      this.clearHandKeyFlags();
      modeLabel = 'DESKTOP';
    } else {
      this.clearRig(this.hands.left);
      this.clearRig(this.hands.right);
      this.clearHandKeyFlags();
      modeLabel = 'WAITING';
    }

    // 3. Animate key hinges and pressed glow
    this.updateKeyVisuals(delta);

    // 3b. Animate surprise tabby cat (hidden until 20 user notes played)
    if (this.cat) {
      this.world.camera.getWorldPosition(this.tmpCamPos);
      this.cat.update(delta, this.tmpCamPos);
    }

    // 4. Refresh HUD text periodically
    if (this.hudTimer >= 0.08) {
      this.hudTimer = 0;
      this.updateHud(modeLabel);
    }
  }

  private updateDemoSong(delta: number): void {
    this.demoStepTimer -= delta;
    if (this.demoStepTimer > 0) return;

    if (this.activeDemoMidi !== null) {
      const prev = this.keyByMidi.get(this.activeDemoMidi);
      if (prev) {
        prev.isPressedByDemo = false;
        this.releaseKeyIfIdle(prev);
      }
      this.activeDemoMidi = null;
    }

    const song = SHEET_SONGS[this.currentSongIndex];
    const step = song.notes[this.demoStepIndex];
    const key = this.keyByMidi.get(step.midi);
    if (key) {
      key.isPressedByDemo = true;
      this.triggerKeySound(key, 0.8, true);
      if (step.meowAfter) {
        this.cat?.meow();
      }
      this.activeDemoMidi = step.midi;
    }

    this.sheetNoteIndex = this.demoStepIndex;
    this.renderMusicSheet();

    this.demoStepTimer = step.duration;
    this.demoStepIndex = (this.demoStepIndex + 1) % song.notes.length;
  }

  private clearHandKeyFlags(): void {
    for (const key of this.keys) {
      if (key.isPressedByHand) {
        key.isPressedByHand = false;
        this.releaseKeyIfIdle(key);
      }
    }
  }

  private detectFingertipKeyPresses(delta: number): void {
    if (!this.hands || !this.pianoGroup) return;

    const nowPressed = new Set<number>();
    const velocities = new Map<number, number>();
    const safeDelta = Math.max(0.008, delta);

    const checkHand = (rig: HandRig) => {
      for (const tipIdx of FINGERTIP_LIST) {
        if (!rig.jointValid[tipIdx]) continue;

        const worldTip = rig.jointPositions[tipIdx];
        const prevWorldTip = rig.prevJointPositions[tipIdx];
        const downSpeed = Math.max(0, (prevWorldTip.y - worldTip.y) / safeDelta);

        this.tmpLocalPos.copy(worldTip);
        this.pianoGroup!.worldToLocal(this.tmpLocalPos);

        const lx = this.tmpLocalPos.x;
        const ly = this.tmpLocalPos.y;
        const lz = this.tmpLocalPos.z;

        // Pass 1: check black keys first (they sit higher than white keys)
        let hitKey: PianoKey | null = null;
        for (const key of this.keys) {
          if (!key.isBlack) continue;
          if (
            Math.abs(lx - key.centerX) <= key.halfWidth + 0.004 &&
            lz >= key.minZ - 0.005 &&
            lz <= key.maxZ + 0.006 &&
            ly <= key.topY + 0.007 &&
            ly >= key.topY - 0.045
          ) {
            hitKey = key;
            break;
          }
        }

        // Pass 2: check white keys if no black key was pressed by this fingertip
        if (!hitKey) {
          for (const key of this.keys) {
            if (key.isBlack) continue;
            if (
              Math.abs(lx - key.centerX) <= key.halfWidth + 0.002 &&
              lz >= key.minZ - 0.005 &&
              lz <= key.maxZ + 0.008 &&
              ly <= key.topY + 0.006 &&
              ly >= key.topY - 0.055
            ) {
              hitKey = key;
              break;
            }
          }
        }

        if (hitKey) {
          nowPressed.add(hitKey.midi);
          // Map downward speed (~0..0.9 m/s) to natural piano velocity (0.45..1.0)
          const vel = Math.min(1.0, Math.max(0.5, 0.55 + downSpeed * 0.5));
          const prev = velocities.get(hitKey.midi) ?? 0;
          if (vel > prev) velocities.set(hitKey.midi, vel);
        }
      }
    };

    checkHand(this.hands.left);
    checkHand(this.hands.right);

    for (const key of this.keys) {
      const pressed = nowPressed.has(key.midi);
      if (pressed && !key.isPressedByHand) {
        key.isPressedByHand = true;
        this.triggerKeySound(key, velocities.get(key.midi) ?? 0.78);
      } else if (!pressed && key.isPressedByHand) {
        key.isPressedByHand = false;
        this.releaseKeyIfIdle(key);
      }
    }
  }

  private updateKeyVisuals(delta: number): void {
    const smooth = 1 - Math.exp(-delta * 28);

    for (const key of this.keys) {
      const isDown =
        key.isPressedByHand ||
        key.isPressedByPointer ||
        key.isPressedByPcKey ||
        key.isPressedByDemo;

      key.targetAngle = isDown ? KEY_MAX_ANGLE : 0;
      key.currentAngle += (key.targetAngle - key.currentAngle) * smooth;
      key.pivot.rotation.x = key.currentAngle;

      if (isDown) {
        key.material.color.setHex(key.pressedColor);
        key.material.emissive.setHex(key.pressedColor);
        key.material.emissiveIntensity = 0.45;
      } else {
        key.material.color.setHex(key.baseColor);
        key.material.emissive.setHex(0x000000);
        key.material.emissiveIntensity = 0.0;
      }
    }
  }

  private updateRigFromXRHand(
    rig: HandRig,
    hand: XRHand | null,
    frame: XRFrame,
    refSpace: XRReferenceSpace,
  ): number {
    if (!hand) {
      this.clearRig(rig);
      return 0;
    }

    let validCount = 0;

    for (let i = 0; i < JOINT_COUNT; i++) {
      const jointSpace = hand.get(HAND_JOINTS[i]);
      if (!jointSpace) {
        rig.jointValid[i] = false;
        this.hideInstance(rig.jointMesh, i);
        continue;
      }

      const pose = frame.getJointPose?.(jointSpace, refSpace);
      if (!pose) {
        rig.jointValid[i] = false;
        this.hideInstance(rig.jointMesh, i);
        continue;
      }

      const p = pose.transform.position;
      const o = pose.transform.orientation;
      const radius = pose.radius ?? DEFAULT_JOINT_RADIUS;
      const visualScale = FINGERTIP_INDICES.has(i) ? radius * 1.2 : radius;

      rig.prevJointPositions[i].copy(rig.jointPositions[i]);
      rig.jointPositions[i].set(p.x, p.y, p.z);
      rig.jointValid[i] = true;
      validCount++;

      this.tmpPos.set(p.x, p.y, p.z);
      this.tmpQuat.set(o.x, o.y, o.z, o.w);
      this.tmpScale.setScalar(visualScale);
      this.tmpMatrix.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      rig.jointMesh.setMatrixAt(i, this.tmpMatrix);

      if (i === WRIST_INDEX) {
        rig.wristAxes.position.copy(this.tmpPos);
        rig.wristAxes.quaternion.copy(this.tmpQuat);
        rig.wristAxes.visible = true;
      }
    }

    if (!rig.jointValid[WRIST_INDEX]) {
      rig.wristAxes.visible = false;
    }

    rig.jointMesh.instanceMatrix.needsUpdate = true;
    rig.trackedCount = validCount;
    this.updateBones(rig);
    return validCount;
  }

  private updateRigFromDemo(rig: HandRig, t: number): void {
    const mirror = rig.side === 'left' ? -1 : 1;
    const baseX = mirror * 0.145 + Math.sin(t * 0.7) * 0.03;
    const baseY = this.pianoSurfaceY + 0.068 + Math.sin(t * 1.8) * 0.012;
    const baseZ = PIANO_POS_Z + 0.105;

    // Oriented palm-down gently poised above the piano keys
    const qx = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -1.36 + Math.sin(t * 1.4) * 0.06);
    const qy = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), mirror * 0.08);
    const qz = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), mirror * 0.05);
    this.tmpWristQuat.copy(qy).multiply(qx).multiply(qz);
    this.tmpHandPos.set(baseX, baseY, baseZ);

    rig.prevJointPositions[WRIST_INDEX].copy(rig.jointPositions[WRIST_INDEX]);
    rig.jointPositions[WRIST_INDEX].copy(this.tmpHandPos);
    rig.jointValid[WRIST_INDEX] = true;
    this.tmpScale.setScalar(0.012);
    this.tmpMatrix.compose(this.tmpHandPos, this.tmpWristQuat, this.tmpScale);
    rig.jointMesh.setMatrixAt(WRIST_INDEX, this.tmpMatrix);

    rig.wristAxes.position.copy(this.tmpHandPos);
    rig.wristAxes.quaternion.copy(this.tmpWristQuat);
    rig.wristAxes.visible = true;

    DEMO_FINGERS.forEach((finger, fIdx) => {
      const localPos = new Vector3(
        finger.baseX * mirror,
        finger.baseY,
        finger.baseZ,
      );
      let angle = 0;

      for (let j = 0; j < finger.indices.length; j++) {
        const jointIdx = finger.indices[j];
        if (j > 0) {
          const segLen = finger.lengths[j - 1];
          const tap = Math.sin(t * 2.3 + fIdx * 1.2) * 0.16;
          angle += 0.24 + tap;

          const spread = finger.spreadAngle * mirror;
          localPos.x += Math.sin(spread) * Math.cos(angle) * segLen;
          localPos.y += Math.cos(spread) * Math.cos(angle) * segLen;
          localPos.z += -Math.sin(angle) * segLen;
        }

        const worldPos = localPos.clone().applyQuaternion(this.tmpWristQuat).add(this.tmpHandPos);
        rig.prevJointPositions[jointIdx].copy(rig.jointPositions[jointIdx]);
        rig.jointPositions[jointIdx].copy(worldPos);
        rig.jointValid[jointIdx] = true;

        const r = FINGERTIP_INDICES.has(jointIdx) ? finger.radii[j] * 1.2 : finger.radii[j];
        this.tmpScale.setScalar(r);
        this.tmpMatrix.compose(worldPos, this.tmpWristQuat, this.tmpScale);
        rig.jointMesh.setMatrixAt(jointIdx, this.tmpMatrix);
      }
    });

    rig.jointMesh.instanceMatrix.needsUpdate = true;
    rig.trackedCount = JOINT_COUNT;
    this.updateBones(rig);
  }

  private updateBones(rig: HandRig): void {
    rig.boneLines.visible = this.showBones;
    if (!this.showBones) return;

    const posArr = rig.bonePositions;
    for (let i = 0; i < BONE_CONNECTIONS.length; i++) {
      const [a, b] = BONE_CONNECTIONS[i];
      const base = i * 6;
      if (rig.jointValid[a] && rig.jointValid[b]) {
        const pa = rig.jointPositions[a];
        const pb = rig.jointPositions[b];
        posArr[base] = pa.x;
        posArr[base + 1] = pa.y;
        posArr[base + 2] = pa.z;
        posArr[base + 3] = pb.x;
        posArr[base + 4] = pb.y;
        posArr[base + 5] = pb.z;
      } else {
        posArr[base] = 0;
        posArr[base + 1] = 0;
        posArr[base + 2] = 0;
        posArr[base + 3] = 0;
        posArr[base + 4] = 0;
        posArr[base + 5] = 0;
      }
    }
    rig.boneLines.geometry.attributes.position.needsUpdate = true;
  }

  private clearRig(rig: HandRig): void {
    rig.trackedCount = 0;
    rig.boneLines.visible = false;
    rig.wristAxes.visible = false;

    for (let i = 0; i < JOINT_COUNT; i++) {
      rig.jointValid[i] = false;
      this.hideInstance(rig.jointMesh, i);
    }
    rig.jointMesh.instanceMatrix.needsUpdate = true;
  }

  private hideInstance(mesh: InstancedMesh, index: number): void {
    this.tmpMatrix.compose(this.tmpPos.set(0, 0, 0), this.tmpQuat.identity(), this.tmpZeroScale);
    mesh.setMatrixAt(index, this.tmpMatrix);
  }

  private updateHud(mode: string): void {
    this.lastNoteEl?.setProperties({ text: this.lastNoteLabel });
    this.modeValueEl?.setProperties({ text: mode });

    if (mode === 'LIVE XR') {
      this.statusTextEl?.setProperties({
        text: `Tracking ${this.activeHandsCount} hand(s). Tap any key with your fingertips to play Salamander Grand Piano tones.`,
      });
    } else if (mode === 'DESKTOP') {
      this.statusTextEl?.setProperties({
        text: 'Click any key, press A-L (C4-D5) / Z-M (C3-B3), or click Play Demo. Enter VR to play with your hands.',
      });
    } else {
      this.statusTextEl?.setProperties({
        text: 'Hold your hands above the piano keys in front of the Quest cameras.',
      });
    }
  }
}
