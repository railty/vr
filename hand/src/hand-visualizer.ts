import {
  Color,
  createSystem,
  DynamicDrawUsage,
  InstancedMesh,
  Line,
  LineBasicMaterial,
  LineSegments,
  GridHelper,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  SphereGeometry,
  BufferAttribute,
  BufferGeometry,
  UIKitMLAsset,
  Vector3,
  VisibilityState,
} from '@iwsdk/core';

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

const FINGERTIP_INDICES = new Set<number>([4, 9, 14, 19, 24]);
const THUMB_TIP_INDEX = 4;
const INDEX_TIP_INDEX = 9;
const WRIST_INDEX = 0;

/**
 * Color palette by finger so each tracked joint group is instantly readable.
 */
const FINGER_COLORS = {
  wrist: 0xe2e8f0, // Slate white
  thumb: 0xff6b6b, // Coral red
  index: 0xffd166, // Amber yellow
  middle: 0x06d6a0, // Emerald green
  ring: 0x38bdf8, // Sky blue
  pinky: 0xa78bfa, // Violet purple
} as const;

function getJointColorHex(jointName: XRHandJoint): number {
  if (jointName === 'wrist') return FINGER_COLORS.wrist;
  if (jointName.startsWith('thumb')) return FINGER_COLORS.thumb;
  if (jointName.startsWith('index')) return FINGER_COLORS.index;
  if (jointName.startsWith('middle')) return FINGER_COLORS.middle;
  if (jointName.startsWith('ring')) return FINGER_COLORS.ring;
  return FINGER_COLORS.pinky;
}

/**
 * Bone pairs connecting joint indices within one hand (24 segments).
 */
const BONE_CONNECTIONS: ReadonlyArray<[number, number]> = [
  // Thumb
  [0, 1], [1, 2], [2, 3], [3, 4],
  // Index
  [0, 5], [5, 6], [6, 7], [7, 8], [8, 9],
  // Middle
  [0, 10], [10, 11], [11, 12], [12, 13], [13, 14],
  // Ring
  [0, 15], [15, 16], [16, 17], [17, 18], [18, 19],
  // Pinky
  [0, 20], [20, 21], [21, 22], [22, 23], [23, 24],
];

/**
 * Local-space rest layout for the animated demo hands (right hand coordinates;
 * X is mirrored for the left hand).
 */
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
    // Thumb (4 joints after wrist)
    baseX: -0.026,
    baseY: 0.018,
    baseZ: -0.008,
    spreadAngle: -0.68,
    lengths: [0.028, 0.032, 0.026],
    indices: [1, 2, 3, 4],
    radii: [0.011, 0.01, 0.0085, 0.008],
  },
  {
    // Index (5 joints after wrist)
    baseX: -0.028,
    baseY: 0.072,
    baseZ: 0.0,
    spreadAngle: -0.14,
    lengths: [0.042, 0.028, 0.022],
    indices: [5, 6, 7, 8, 9],
    radii: [0.01, 0.009, 0.008, 0.007, 0.007],
  },
  {
    // Middle
    baseX: -0.007,
    baseY: 0.078,
    baseZ: 0.0,
    spreadAngle: -0.02,
    lengths: [0.047, 0.032, 0.023],
    indices: [10, 11, 12, 13, 14],
    radii: [0.01, 0.0092, 0.0082, 0.0072, 0.007],
  },
  {
    // Ring
    baseX: 0.015,
    baseY: 0.073,
    baseZ: 0.0,
    spreadAngle: 0.1,
    lengths: [0.043, 0.029, 0.022],
    indices: [15, 16, 17, 18, 19],
    radii: [0.0095, 0.0086, 0.0076, 0.0068, 0.0065],
  },
  {
    // Pinky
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
  jointValid: boolean[];
  boneLines: LineSegments;
  bonePositions: Float32Array;
  pinchLine: Line;
  pinchPositions: Float32Array;
  pinchMaterial: LineBasicMaterial;
  wristAxes: LineSegments;
  trackedCount: number;
  pinchDistanceMeters: number | null;
}

const PINCH_THRESHOLD_METERS = 0.025; // 2.5 cm
const DEFAULT_JOINT_RADIUS = 0.008;

export class HandVisualizerSystem extends createSystem({}) {
  private hands: Record<'left' | 'right', HandRig> | null = null;
  private showBones = true;
  private showDemoHands = true;
  private forceDemo = false;
  private elapsed = 0;
  private hudTimer = 0;

  // Scratch objects to avoid per-frame allocations
  private readonly tmpMatrix = new Matrix4();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpScale = new Vector3();
  private readonly tmpZeroScale = new Vector3(0, 0, 0);
  private readonly tmpColor = new Color();
  private readonly tmpWristQuat = new Quaternion();
  private readonly tmpHandPos = new Vector3();

  // HUD references
  private leftCountEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;
  private rightCountEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;
  private modeValueEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;
  private statusTextEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;
  private bonesLabelEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;
  private demoLabelEl: { setProperties: (p: Record<string, unknown>) => void } | null = null;

  init(): void {
    const grid = new GridHelper(6, 24, 0x334155, 0x1e293b);
    grid.position.y = 0.001;
    this.world.scene.add(grid);

    const leftRig = this.createHandRig('left');
    const rightRig = this.createHandRig('right');
    this.world.scene.add(leftRig.root);
    this.world.scene.add(rightRig.root);
    this.hands = { left: leftRig, right: rightRig };

    this.bindHud();
    this.updateHudText('DEMO', 25, 25, null, null);
  }

  private createHandRig(side: 'left' | 'right'): HandRig {
    const root = new Object3D();
    root.name = `hand-visualizer-${side}`;

    // Single InstancedMesh per hand = 1 draw call for all 25 joints!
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
    const jointValid: boolean[] = [];

    for (let i = 0; i < JOINT_COUNT; i++) {
      jointPositions.push(new Vector3());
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

    // Bone connections (24 segments, vertex-colored by target finger)
    const bonePositions = new Float32Array(BONE_CONNECTIONS.length * 2 * 3);
    const boneColors = new Float32Array(BONE_CONNECTIONS.length * 2 * 3);
    for (let i = 0; i < BONE_CONNECTIONS.length; i++) {
      const [a, b] = BONE_CONNECTIONS[i];
      this.tmpColor.setHex(getJointColorHex(HAND_JOINTS[b]));
      const base = i * 6;
      boneColors[base] = this.tmpColor.r;
      boneColors[base + 1] = this.tmpColor.g;
      boneColors[base + 2] = this.tmpColor.b;
      boneColors[base + 3] = this.tmpColor.r;
      boneColors[base + 4] = this.tmpColor.g;
      boneColors[base + 5] = this.tmpColor.b;
      // Keep unused variable quiet
      void a;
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

    // Thumb-tip <-> Index-tip pinch distance indicator line
    const pinchPositions = new Float32Array(6);
    const pinchGeo = new BufferGeometry();
    pinchGeo.setAttribute('position', new BufferAttribute(pinchPositions, 3));
    const pinchMaterial = new LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.8,
    });
    const pinchLine = new Line(pinchGeo, pinchMaterial);
    pinchLine.frustumCulled = false;
    root.add(pinchLine);

    // Wrist orientation axes triad (X = red, Y = green, Z = blue)
    const axisLen = 0.045;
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
      jointValid,
      boneLines,
      bonePositions,
      pinchLine,
      pinchPositions,
      pinchMaterial,
      wristAxes,
      trackedCount: 0,
      pinchDistanceMeters: null,
    };
  }

  private bindHud(): void {
    const panel = this.world.getSceneObject<UIKitMLAsset>('hud-panel');
    if (!panel) return;

    this.leftCountEl = panel.getElementById('left-count') ?? null;
    this.rightCountEl = panel.getElementById('right-count') ?? null;
    this.modeValueEl = panel.getElementById('mode-value') ?? null;
    this.statusTextEl = panel.getElementById('status-text') ?? null;
    this.bonesLabelEl = panel.getElementById('bones-label') ?? null;
    this.demoLabelEl = panel.getElementById('demo-label') ?? null;

    const bonesButton = panel.getElementById('bones-button');
    const demoButton = panel.getElementById('demo-button');

    const toggleBones = () => {
      this.showBones = !this.showBones;
      this.bonesLabelEl?.setProperties({
        text: this.showBones ? 'Hide Bones' : 'Show Bones',
      });
    };

    const toggleDemo = () => {
      this.forceDemo = !this.forceDemo;
      this.demoLabelEl?.setProperties({
        text: this.forceDemo ? 'Use Live XR' : 'Demo Hands',
      });
    };

    bonesButton?.addEventListener('click', toggleBones);
    demoButton?.addEventListener('click', toggleDemo);

    this.cleanupFuncs.push(
      () => bonesButton?.removeEventListener('click', toggleBones),
      () => demoButton?.removeEventListener('click', toggleDemo),
      this.world.visibilityState.subscribe((state) => {
        const is2D = state === VisibilityState.NonImmersive;
        this.showDemoHands = is2D;
        if (!is2D) {
          this.forceDemo = false;
          this.demoLabelEl?.setProperties({ text: 'Demo Hands' });
        }
      }),
    );
  }

  update(delta: number): void {
    if (!this.hands) return;
    this.elapsed += delta;
    this.hudTimer += delta;

    const xrManager = this.world.renderer.xr;
    const isPresenting = xrManager.isPresenting;
    const frame = isPresenting ? xrManager.getFrame() : null;
    const refSpace = isPresenting ? xrManager.getReferenceSpace() : null;
    const session = isPresenting ? xrManager.getSession() : null;

    let liveLeftCount = 0;
    let liveRightCount = 0;
    let usedLiveXR = false;

    if (!this.forceDemo && frame && refSpace && session) {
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
        liveLeftCount = this.updateRigFromXRHand(this.hands.left, leftSource?.hand ?? null, frame, refSpace);
        liveRightCount = this.updateRigFromXRHand(this.hands.right, rightSource?.hand ?? null, frame, refSpace);
      }
    }

    let modeLabel: string;
    if (usedLiveXR) {
      modeLabel = 'LIVE XR';
    } else if (this.forceDemo || this.showDemoHands) {
      this.updateRigFromDemo(this.hands.left, this.elapsed);
      this.updateRigFromDemo(this.hands.right, this.elapsed + 1.1);
      liveLeftCount = JOINT_COUNT;
      liveRightCount = JOINT_COUNT;
      modeLabel = 'DEMO';
    } else {
      this.clearRig(this.hands.left);
      this.clearRig(this.hands.right);
      modeLabel = 'WAITING';
    }

    if (this.hudTimer >= 0.1) {
      this.hudTimer = 0;
      this.updateHudText(
        modeLabel,
        liveLeftCount,
        liveRightCount,
        this.hands.left.pinchDistanceMeters,
        this.hands.right.pinchDistanceMeters,
      );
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
      const jointName = HAND_JOINTS[i];
      const jointSpace = hand.get(jointName);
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
      const visualScale = FINGERTIP_INDICES.has(i) ? radius * 1.25 : radius;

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
    this.updateBonesAndPinch(rig);
    return validCount;
  }

  private updateRigFromDemo(rig: HandRig, t: number): void {
    const mirror = rig.side === 'left' ? -1 : 1;
    const baseX = mirror * 0.22;
    const baseY = 1.24 + Math.sin(t * 1.4) * 0.03;
    const baseZ = -0.58 + Math.cos(t * 0.9) * 0.025;

    // Gentle wrist sway so 3D depth & axes are easy to read
    const swayY = mirror * (0.28 + Math.sin(t * 0.8) * 0.16);
    const swayX = -0.22 + Math.sin(t * 1.1) * 0.1;
    const swayZ = mirror * Math.sin(t * 0.7) * 0.08;
    const qx = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), swayX);
    const qy = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), swayY);
    const qz = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), swayZ);
    this.tmpWristQuat.copy(qy).multiply(qx).multiply(qz);

    this.tmpHandPos.set(baseX, baseY, baseZ);

    // Wrist
    rig.jointPositions[WRIST_INDEX].copy(this.tmpHandPos);
    rig.jointValid[WRIST_INDEX] = true;
    this.tmpScale.setScalar(0.013);
    this.tmpMatrix.compose(this.tmpHandPos, this.tmpWristQuat, this.tmpScale);
    rig.jointMesh.setMatrixAt(WRIST_INDEX, this.tmpMatrix);

    rig.wristAxes.position.copy(this.tmpHandPos);
    rig.wristAxes.quaternion.copy(this.tmpWristQuat);
    rig.wristAxes.visible = true;

    // Periodic animated pinch between thumb & index
    const pinchWave = (Math.sin(t * 1.8) + 1) * 0.5; // 0..1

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
          // Curl fingers naturally; thumb + index curl slightly deeper during pinch
          let curl = 0.22 + 0.14 * Math.sin(t * 1.5 + fIdx * 0.55);
          if (fIdx === 0) {
            curl = 0.28 + pinchWave * 0.36;
          } else if (fIdx === 1) {
            curl = 0.2 + pinchWave * 0.55;
          }
          angle += curl;

          const spread = finger.spreadAngle * mirror;
          const dx = Math.sin(spread) * Math.cos(angle) * segLen;
          const dy = Math.cos(spread) * Math.cos(angle) * segLen;
          const dz = -Math.sin(angle) * segLen;
          localPos.x += dx;
          localPos.y += dy;
          localPos.z += dz;
        }

        const worldPos = localPos.clone().applyQuaternion(this.tmpWristQuat).add(this.tmpHandPos);
        rig.jointPositions[jointIdx].copy(worldPos);
        rig.jointValid[jointIdx] = true;

        const r = FINGERTIP_INDICES.has(jointIdx) ? finger.radii[j] * 1.25 : finger.radii[j];
        this.tmpScale.setScalar(r);
        this.tmpMatrix.compose(worldPos, this.tmpWristQuat, this.tmpScale);
        rig.jointMesh.setMatrixAt(jointIdx, this.tmpMatrix);
      }
    });

    rig.jointMesh.instanceMatrix.needsUpdate = true;
    rig.trackedCount = JOINT_COUNT;
    this.updateBonesAndPinch(rig);
  }

  private updateBonesAndPinch(rig: HandRig): void {
    // Update bone line segments
    rig.boneLines.visible = this.showBones;
    if (this.showBones) {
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

    // Update pinch line between thumb tip & index tip
    if (rig.jointValid[THUMB_TIP_INDEX] && rig.jointValid[INDEX_TIP_INDEX]) {
      const thumb = rig.jointPositions[THUMB_TIP_INDEX];
      const index = rig.jointPositions[INDEX_TIP_INDEX];
      const dist = thumb.distanceTo(index);
      rig.pinchDistanceMeters = dist;

      rig.pinchPositions[0] = thumb.x;
      rig.pinchPositions[1] = thumb.y;
      rig.pinchPositions[2] = thumb.z;
      rig.pinchPositions[3] = index.x;
      rig.pinchPositions[4] = index.y;
      rig.pinchPositions[5] = index.z;
      rig.pinchLine.geometry.attributes.position.needsUpdate = true;
      rig.pinchLine.visible = true;

      rig.pinchMaterial.color.setHex(dist < PINCH_THRESHOLD_METERS ? 0x06d6a0 : 0x94a3b8);
      rig.pinchMaterial.opacity = dist < PINCH_THRESHOLD_METERS ? 1.0 : 0.45;
    } else {
      rig.pinchDistanceMeters = null;
      rig.pinchLine.visible = false;
    }
  }

  private clearRig(rig: HandRig): void {
    rig.trackedCount = 0;
    rig.pinchDistanceMeters = null;
    rig.boneLines.visible = false;
    rig.pinchLine.visible = false;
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

  private updateHudText(
    mode: string,
    leftCount: number,
    rightCount: number,
    leftPinch: number | null,
    rightPinch: number | null,
  ): void {
    this.leftCountEl?.setProperties({ text: `${leftCount}/25` });
    this.rightCountEl?.setProperties({ text: `${rightCount}/25` });
    this.modeValueEl?.setProperties({ text: mode });

    const fmtPinch = (d: number | null) =>
      d === null ? '--' : `${Math.round(d * 1000)} mm${d < PINCH_THRESHOLD_METERS ? ' PINCH' : ''}`;

    if (mode === 'DEMO') {
      this.statusTextEl?.setProperties({
        text: `Showing animated 25-joint demo hands. Pinch L: ${fmtPinch(leftPinch)} | R: ${fmtPinch(rightPinch)}`,
      });
    } else if (mode === 'LIVE XR') {
      this.statusTextEl?.setProperties({
        text: `Live WebXR joints. Pinch L: ${fmtPinch(leftPinch)} | R: ${fmtPinch(rightPinch)}`,
      });
    } else {
      this.statusTextEl?.setProperties({
        text: 'Raise your hands in front of the Quest 2 cameras to see all 25 joints per hand.',
      });
    }
  }
}
