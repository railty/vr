import {
  createSystem,
  Pressed,
  RayInteractable,
  UIKitMLAsset,
  VisibilityState,
  type Entity,
} from '@iwsdk/core';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { Mole, MoleKind, MoleState } from './mole-component.js';
import { ArcadeSound } from './sound.js';

const CABINET_Z = -0.92;
const CABINET_TOP_Y = 0.88;
const GRID_SPACING_X = 0.34;
const GRID_SPACING_Z = 0.28;
const HOLE_RADIUS = 0.1;
const MOLE_UP_HEIGHT = 0.21;
const ROUND_SECONDS = 45;
const BEST_STORAGE_KEY = 'whac_a_mole_vr_best';
const PARTICLE_POOL_SIZE = 36;
const MALLET_HIT_RADIUS = 0.135;

interface MoleVisuals {
  root: THREE.Group;
  bodyMesh: THREE.Mesh;
  snoutGroup: THREE.Group;
  crownMesh: THREE.Mesh;
  fuseMesh: THREE.Mesh;
  baseY: number;
  hitFlash: number;
  baseX: number;
  baseZ: number;
  entity: Entity;
}

interface BurstParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface MalletRig {
  side: 'left' | 'right';
  root: THREE.Group;
  headMarker: THREE.Object3D;
  prevWorldPos: THREE.Vector3;
  currWorldPos: THREE.Vector3;
  hasPrev: boolean;
  cooldown: number;
}

export class WhacAMoleSystem extends createSystem({
  moles: { required: [Mole] },
  pressedMoles: { required: [Mole, Pressed] },
}) {
  private sound = new ArcadeSound();
  private cabinetGroup!: THREE.Group;
  private moleVisuals: MoleVisuals[] = [];
  private particles: BurstParticle[] = [];
  private mallets: MalletRig[] = [];

  // Shared materials for low draw-call / memory cost on Quest 2
  private matNormalFur!: THREE.MeshStandardMaterial;
  private matGoldenFur!: THREE.MeshStandardMaterial;
  private matBombBody!: THREE.MeshStandardMaterial;
  private matSparkGold!: THREE.MeshBasicMaterial;
  private matSparkPink!: THREE.MeshBasicMaterial;
  private matSparkRed!: THREE.MeshBasicMaterial;

  // Game state
  private playing = false;
  private score = 0;
  private bestScore = 0;
  private combo = 0;
  private timeLeft = ROUND_SECONDS;
  private spawnTimer = 0.7;
  private lastTickSecond = -1;
  private lastUiScore = -999;
  private lastUiTime = -999;
  private lastUiCombo = -999;
  private lastUiBest = -999;
  private lastUiStatus = '';
  private lastStartLabel = '';

  // Scratch vectors (zero per-frame allocation)
  private tmpVecA = new THREE.Vector3();
  private tmpVecB = new THREE.Vector3();
  private pressedPrev = new Set<number>();

  // UI elements
  private scoreEl: { setProperties?: (p: Record<string, unknown>) => void } | null = null;
  private timeEl: { setProperties?: (p: Record<string, unknown>) => void } | null = null;
  private comboEl: { setProperties?: (p: Record<string, unknown>) => void } | null = null;
  private bestEl: { setProperties?: (p: Record<string, unknown>) => void } | null = null;
  private statusEl: { setProperties?: (p: Record<string, unknown>) => void } | null = null;
  private startLabelEl: { setProperties?: (p: Record<string, unknown>) => void } | null = null;

  init(): void {
    this.bestScore = this.loadBestScore();

    this.createSharedMaterials();
    this.buildRoomEnvironment();
    this.buildArcadeCabinet();
    this.buildMoles();
    this.buildParticlePool();
    this.buildControllerMallets();
    this.bindUI();
    this.setupXRFrameRateAndVisibility();
    this.updateHUD(true);
  }

  private buildRoomEnvironment(): void {
    const room = new THREE.Group();
    room.name = 'ArcadeRoom';

    const roomW = 5.6;
    const roomD = 4.8;
    const roomH = 3.0;
    const frontZ = -2.35;
    const centerZ = frontZ + roomD / 2;

    const matWall = new THREE.MeshStandardMaterial({
      color: 0xe8e1d5,
      roughness: 0.9,
      metalness: 0.0,
    });
    const matAccentWall = new THREE.MeshStandardMaterial({
      color: 0xd3dbe0,
      roughness: 0.88,
      metalness: 0.0,
    });
    const matCeiling = new THREE.MeshStandardMaterial({
      color: 0xf4f2ed,
      roughness: 0.95,
      metalness: 0.0,
    });
    const matFloor = new THREE.MeshStandardMaterial({
      color: 0x9e7b56,
      roughness: 0.72,
      metalness: 0.04,
    });
    const matBaseboard = new THREE.MeshStandardMaterial({
      color: 0xfaf7f2,
      roughness: 0.5,
      metalness: 0.02,
    });
    const matFrame = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.04,
    });
    const matPedestal = new THREE.MeshStandardMaterial({
      color: 0x5c4332,
      roughness: 0.6,
      metalness: 0.06,
    });
    const matLightPanel = new THREE.MeshBasicMaterial({ color: 0xfff8e7 });

    // Wood floor slightly above default ground plane
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(roomW, roomD), matFloor);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0.004, centerZ);
    floor.receiveShadow = true;
    room.add(floor);

    // Ceiling
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(roomW, roomD), matCeiling);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, roomH, centerZ);
    room.add(ceiling);

    // Recessed overhead ceiling light panel
    const lightFixture = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.04, 0.7), matLightPanel);
    lightFixture.position.set(0, roomH - 0.02, -0.8);
    room.add(lightFixture);

    // Walls (facing inward)
    const wallFront = new THREE.Mesh(new THREE.PlaneGeometry(roomW, roomH), matAccentWall);
    wallFront.position.set(0, roomH / 2, frontZ);
    wallFront.receiveShadow = true;
    room.add(wallFront);

    const wallBack = new THREE.Mesh(new THREE.PlaneGeometry(roomW, roomH), matWall);
    wallBack.rotation.y = Math.PI;
    wallBack.position.set(0, roomH / 2, frontZ + roomD);
    room.add(wallBack);

    const wallLeft = new THREE.Mesh(new THREE.PlaneGeometry(roomD, roomH), matWall);
    wallLeft.rotation.y = Math.PI / 2;
    wallLeft.position.set(-roomW / 2, roomH / 2, centerZ);
    wallLeft.receiveShadow = true;
    room.add(wallLeft);

    const wallRight = new THREE.Mesh(new THREE.PlaneGeometry(roomD, roomH), matWall);
    wallRight.rotation.y = -Math.PI / 2;
    wallRight.position.set(roomW / 2, roomH / 2, centerZ);
    wallRight.receiveShadow = true;
    room.add(wallRight);

    // Baseboards
    const bbH = 0.14;
    const bbT = 0.03;
    const bbFront = new THREE.Mesh(new THREE.BoxGeometry(roomW, bbH, bbT), matBaseboard);
    bbFront.position.set(0, bbH / 2, frontZ + bbT / 2);
    const bbBack = bbFront.clone();
    bbBack.position.z = frontZ + roomD - bbT / 2;
    const bbLeft = new THREE.Mesh(new THREE.BoxGeometry(bbT, bbH, roomD), matBaseboard);
    bbLeft.position.set(-roomW / 2 + bbT / 2, bbH / 2, centerZ);
    const bbRight = bbLeft.clone();
    bbRight.position.x = roomW / 2 - bbT / 2;
    room.add(bbFront, bbBack, bbLeft, bbRight);

    // Framed Photo Window on front-left wall (using proj1/Assets/Textures/window_outside.jpg)
    const winW = 1.5;
    const winH = 1.1;
    const winGroup = new THREE.Group();
    winGroup.name = 'PhotoWindow';
    winGroup.position.set(-1.55, 1.52, frontZ + 0.02);

    const texLoader = new THREE.TextureLoader();
    const baseUrl = import.meta.env.BASE_URL;
    const winPhotoTex = texLoader.load(`${baseUrl}textures/window_outside.jpg`);
    winPhotoTex.colorSpace = THREE.SRGBColorSpace;
    const winPhotoMat = new THREE.MeshBasicMaterial({ map: winPhotoTex });
    const winPhoto = new THREE.Mesh(new THREE.PlaneGeometry(winW, winH), winPhotoMat);
    winPhoto.position.set(0, 0, 0.005);
    winGroup.add(winPhoto);

    // Subtle glass sheen
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.08,
      roughness: 0.05,
      metalness: 0.0,
    });
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(winW, winH), glassMat);
    glass.position.set(0, 0, 0.045);
    winGroup.add(glass);

    // Window outer frame & mullions
    const frameThick = 0.07;
    const frameDepth = 0.09;
    const frameTop = new THREE.Mesh(
      new THREE.BoxGeometry(winW + frameThick * 2, frameThick, frameDepth),
      matFrame,
    );
    frameTop.position.set(0, winH / 2 + frameThick / 2, 0.04);
    const frameBot = frameTop.clone();
    frameBot.position.y = -winH / 2 - frameThick / 2;
    const frameSill = new THREE.Mesh(
      new THREE.BoxGeometry(winW + frameThick * 2.8, 0.05, 0.16),
      matFrame,
    );
    frameSill.position.set(0, -winH / 2 - frameThick, 0.07);
    const frameLeft = new THREE.Mesh(
      new THREE.BoxGeometry(frameThick, winH, frameDepth),
      matFrame,
    );
    frameLeft.position.set(-winW / 2 - frameThick / 2, 0, 0.04);
    const frameRight = frameLeft.clone();
    frameRight.position.x = winW / 2 + frameThick / 2;
    const mullionV = new THREE.Mesh(new THREE.BoxGeometry(0.032, winH, 0.05), matFrame);
    mullionV.position.set(0, 0, 0.035);
    const mullionH = new THREE.Mesh(new THREE.BoxGeometry(winW, 0.032, 0.05), matFrame);
    mullionH.position.set(0, 0, 0.035);
    winGroup.add(frameTop, frameBot, frameSill, frameLeft, frameRight, mullionV, mullionH);
    room.add(winGroup);

    // Display Pedestal on front-right for proj1 building-type-a.fbx
    const pedW = 0.85;
    const pedH = 0.86;
    const pedD = 0.72;
    const pedX = 1.48;
    const pedZ = -1.68;

    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(pedW, pedH, pedD), matPedestal);
    pedestal.position.set(pedX, pedH / 2, pedZ);
    pedestal.castShadow = true;
    pedestal.receiveShadow = true;
    room.add(pedestal);

    const pedTop = new THREE.Mesh(
      new THREE.BoxGeometry(pedW + 0.08, 0.04, pedD + 0.08),
      matBaseboard,
    );
    pedTop.position.set(pedX, pedH + 0.02, pedZ);
    pedTop.receiveShadow = true;
    room.add(pedTop);

    // Soft daylight fill near the window
    const winLight = new THREE.PointLight(0xeef6ff, 1.4, 5.5, 1.5);
    winLight.position.set(-1.35, 1.55, frontZ + 0.75);
    room.add(winLight);

    this.world.scene.add(room);

    // Load building-type-a.fbx from proj1 with its shared colormap texture
    const colormapTex = texLoader.load(`${baseUrl}models/Textures/colormap.png`);
    colormapTex.colorSpace = THREE.SRGBColorSpace;
    const buildingMat = new THREE.MeshStandardMaterial({
      map: colormapTex,
      roughness: 0.75,
      metalness: 0.05,
    });

    const fbxLoader = new FBXLoader();
    fbxLoader.load(
      `${baseUrl}models/building-type-a.fbx`,
      (fbx) => {
        fbx.name = 'BuildingTypeA';
        fbx.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            mesh.material = buildingMat;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
          }
        });

        // Normalize scale so it fits cleanly on the display pedestal (~0.6m max extent)
        const box = new THREE.Box3().setFromObject(fbx);
        const size = new THREE.Vector3();
        box.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const targetSize = 0.62;
        const scale = targetSize / maxDim;
        fbx.scale.setScalar(scale);
        fbx.rotation.y = -0.35; // angle slightly toward the player

        // Recompute bounds after scaling and rotating to center & ground flush on pedTop
        fbx.updateMatrixWorld(true);
        const scaledBox = new THREE.Box3().setFromObject(fbx);
        const center = new THREE.Vector3();
        scaledBox.getCenter(center);

        const pedSurfaceY = pedH + 0.04;
        fbx.position.set(
          pedX - center.x,
          pedSurfaceY - scaledBox.min.y,
          pedZ - center.z,
        );
        room.add(fbx);
      },
      undefined,
      (err) => {
        console.warn('Failed to load building-type-a.fbx:', err);
      },
    );
  }

  private loadBestScore(): number {
    try {
      const raw = localStorage.getItem(BEST_STORAGE_KEY);
      const parsed = raw ? Number.parseInt(raw, 10) : 0;
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    } catch {
      return 0;
    }
  }

  private saveBestScore(value: number): void {
    try {
      localStorage.setItem(BEST_STORAGE_KEY, String(value));
    } catch {
      // ignore storage errors in restricted contexts
    }
  }

  private createSharedMaterials(): void {
    this.matNormalFur = new THREE.MeshStandardMaterial({
      color: 0x7c4a26,
      roughness: 0.72,
      metalness: 0.04,
    });
    this.matGoldenFur = new THREE.MeshStandardMaterial({
      color: 0xffc933,
      emissive: 0x7a5200,
      emissiveIntensity: 0.35,
      roughness: 0.25,
      metalness: 0.78,
    });
    this.matBombBody = new THREE.MeshStandardMaterial({
      color: 0x262936,
      emissive: 0x4a0c12,
      emissiveIntensity: 0.4,
      roughness: 0.38,
      metalness: 0.35,
    });
    this.matSparkGold = new THREE.MeshBasicMaterial({ color: 0xffe066 });
    this.matSparkPink = new THREE.MeshBasicMaterial({ color: 0xff6ec7 });
    this.matSparkRed = new THREE.MeshBasicMaterial({ color: 0xff453a });
  }

  private buildArcadeCabinet(): void {
    this.cabinetGroup = new THREE.Group();
    this.cabinetGroup.name = 'WhacAMoleCabinet';
    this.cabinetGroup.position.set(0, 0, CABINET_Z);

    const matWood = new THREE.MeshStandardMaterial({
      color: 0x9b1f2f,
      roughness: 0.46,
      metalness: 0.08,
    });
    const matTrim = new THREE.MeshStandardMaterial({
      color: 0xf4c44e,
      roughness: 0.32,
      metalness: 0.55,
    });
    const matDeck = new THREE.MeshStandardMaterial({
      color: 0x2b6e3f,
      roughness: 0.78,
      metalness: 0.05,
    });
    const matDark = new THREE.MeshStandardMaterial({
      color: 0x0b0c12,
      roughness: 0.95,
      metalness: 0.0,
    });
    const matRim = new THREE.MeshStandardMaterial({
      color: 0x2b2d38,
      roughness: 0.5,
      metalness: 0.2,
    });
    const matNeon = new THREE.MeshStandardMaterial({
      color: 0x48e5ff,
      emissive: 0x22c8ff,
      emissiveIntensity: 1.1,
      roughness: 0.2,
    });

    // Main cabinet body
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.24, CABINET_TOP_Y - 0.06, 0.92), matWood);
    body.position.set(0, (CABINET_TOP_Y - 0.06) / 2, 0);
    body.castShadow = true;
    body.receiveShadow = true;
    this.cabinetGroup.add(body);

    // Green turf top deck
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.08, 0.98), matDeck);
    deck.position.set(0, CABINET_TOP_Y - 0.04, 0);
    deck.receiveShadow = true;
    this.cabinetGroup.add(deck);

    // Gold trim rails around top edge
    const railFront = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.05, 0.04), matTrim);
    railFront.position.set(0, CABINET_TOP_Y - 0.01, 0.49);
    const railBack = railFront.clone();
    railBack.position.set(0, CABINET_TOP_Y - 0.01, -0.49);
    const railLeft = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 1.02), matTrim);
    railLeft.position.set(-0.65, CABINET_TOP_Y - 0.01, 0);
    const railRight = railLeft.clone();
    railRight.position.set(0.65, CABINET_TOP_Y - 0.01, 0);
    this.cabinetGroup.add(railFront, railBack, railLeft, railRight);

    // Neon accent strip on front face
    const neonStrip = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.035, 0.02), matNeon);
    neonStrip.position.set(0, CABINET_TOP_Y - 0.14, 0.465);
    this.cabinetGroup.add(neonStrip);

    // Coin door accent on lower front
    const coinDoor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 0.025), matRim);
    coinDoor.position.set(0, 0.34, 0.465);
    this.cabinetGroup.add(coinDoor);
    const coinSlot = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, 0.015), matTrim);
    coinSlot.position.set(-0.06, 0.38, 0.48);
    const coinSlot2 = coinSlot.clone();
    coinSlot2.position.set(0.06, 0.38, 0.48);
    this.cabinetGroup.add(coinSlot, coinSlot2);

    // 3x3 grid of holes
    const rimGeo = new THREE.TorusGeometry(HOLE_RADIUS, 0.022, 10, 24);
    const holeGeo = new THREE.CylinderGeometry(HOLE_RADIUS * 0.96, HOLE_RADIUS * 0.96, 0.012, 20);

    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const x = (col - 1) * GRID_SPACING_X;
        const z = (row - 1) * GRID_SPACING_Z;

        const holeDisc = new THREE.Mesh(holeGeo, matDark);
        holeDisc.position.set(x, CABINET_TOP_Y + 0.002, z);
        this.cabinetGroup.add(holeDisc);

        const rim = new THREE.Mesh(rimGeo, matRim);
        rim.rotation.x = Math.PI / 2;
        rim.position.set(x, CABINET_TOP_Y + 0.008, z);
        this.cabinetGroup.add(rim);
      }
    }

    this.world.scene.add(this.cabinetGroup);
  }

  private buildMoles(): void {
    const bodyGeo = new THREE.CapsuleGeometry(0.068, 0.09, 8, 16);
    const snoutGeo = new THREE.SphereGeometry(0.036, 12, 10);
    const noseGeo = new THREE.SphereGeometry(0.014, 10, 8);
    const eyeGeo = new THREE.SphereGeometry(0.011, 10, 8);
    const catchlightGeo = new THREE.SphereGeometry(0.004, 6, 6);
    const earGeo = new THREE.SphereGeometry(0.022, 10, 8);
    const crownGeo = new THREE.ConeGeometry(0.038, 0.055, 6);
    const fuseGeo = new THREE.SphereGeometry(0.022, 10, 8);

    const matSnout = new THREE.MeshStandardMaterial({ color: 0xe6b891, roughness: 0.8 });
    const matNose = new THREE.MeshStandardMaterial({ color: 0xff6b8b, roughness: 0.35 });
    const matEye = new THREE.MeshStandardMaterial({ color: 0x111118, roughness: 0.12 });
    const matWhite = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const matCrown = new THREE.MeshStandardMaterial({
      color: 0xffdf40,
      emissive: 0x805500,
      emissiveIntensity: 0.5,
      metalness: 0.8,
      roughness: 0.2,
    });
    const matFuse = new THREE.MeshBasicMaterial({ color: 0xff5e1a });

    for (let slot = 0; slot < 9; slot++) {
      const row = Math.floor(slot / 3);
      const col = slot % 3;
      const worldX = (col - 1) * GRID_SPACING_X;
      const worldZ = CABINET_Z + (row - 1) * GRID_SPACING_Z;
      const baseY = CABINET_TOP_Y - 0.12;

      const root = new THREE.Group();
      root.name = `Mole_${slot}`;
      root.position.set(worldX, baseY, worldZ);

      const bodyMesh = new THREE.Mesh(bodyGeo, this.matNormalFur);
      bodyMesh.castShadow = true;
      root.add(bodyMesh);

      const snoutGroup = new THREE.Group();
      const snout = new THREE.Mesh(snoutGeo, matSnout);
      snout.scale.set(1.1, 0.8, 0.9);
      snout.position.set(0, 0.025, 0.058);
      snoutGroup.add(snout);

      const nose = new THREE.Mesh(noseGeo, matNose);
      nose.position.set(0, 0.036, 0.088);
      snoutGroup.add(nose);

      const eyeL = new THREE.Mesh(eyeGeo, matEye);
      eyeL.position.set(-0.028, 0.062, 0.058);
      const eyeR = eyeL.clone();
      eyeR.position.x = 0.028;
      const clL = new THREE.Mesh(catchlightGeo, matWhite);
      clL.position.set(-0.025, 0.067, 0.067);
      const clR = clL.clone();
      clR.position.x = 0.031;

      const earL = new THREE.Mesh(earGeo, this.matNormalFur);
      earL.scale.set(1, 0.9, 0.55);
      earL.position.set(-0.058, 0.092, -0.005);
      const earR = earL.clone();
      earR.position.x = 0.058;

      snoutGroup.add(eyeL, eyeR, clL, clR, earL, earR);
      root.add(snoutGroup);

      const crownMesh = new THREE.Mesh(crownGeo, matCrown);
      crownMesh.position.set(0, 0.135, 0);
      crownMesh.visible = false;
      root.add(crownMesh);

      const fuseMesh = new THREE.Mesh(fuseGeo, matFuse);
      fuseMesh.position.set(0, 0.135, 0);
      fuseMesh.visible = false;
      root.add(fuseMesh);

      root.visible = false;

      const entity = this.world.createTransformEntity(root);
      entity.addComponent(RayInteractable);
      entity.addComponent(Mole, {
        slot,
        state: MoleState.Hidden,
        kind: MoleKind.Normal,
        timer: 0,
        height: 0,
        speed: 4.8,
      });

      this.moleVisuals.push({
        root,
        bodyMesh,
        snoutGroup,
        crownMesh,
        fuseMesh,
        baseY,
        baseX: worldX,
        baseZ: worldZ,
        hitFlash: 0,
        entity,
      });
    }
  }

  private buildParticlePool(): void {
    const geo = new THREE.OctahedronGeometry(0.024, 0);
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const mesh = new THREE.Mesh(geo, this.matSparkGold);
      mesh.visible = false;
      this.world.scene.add(mesh);
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.45,
      });
    }
  }

  private spawnBurst(x: number, y: number, z: number, kind: number): void {
    const mat =
      kind === MoleKind.Golden
        ? this.matSparkGold
        : kind === MoleKind.Bomb
          ? this.matSparkRed
          : this.matSparkPink;

    let spawned = 0;
    for (let i = 0; i < this.particles.length && spawned < 9; i++) {
      const p = this.particles[i];
      if (p.life > 0) continue;
      p.mesh.material = mat;
      p.mesh.position.set(x, y, z);
      p.mesh.scale.setScalar(1);
      p.mesh.visible = true;
      const angle = (spawned / 9) * Math.PI * 2 + Math.random() * 0.4;
      const speed = 0.9 + Math.random() * 1.1;
      p.vel.set(Math.cos(angle) * speed, 1.3 + Math.random() * 1.2, Math.sin(angle) * speed);
      p.maxLife = 0.36 + Math.random() * 0.2;
      p.life = p.maxLife;
      spawned++;
    }
  }

  private buildControllerMallets(): void {
    const handleMat = new THREE.MeshStandardMaterial({ color: 0xd4a373, roughness: 0.65 });
    const headLeftMat = new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.42 });
    const headRightMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.42 });
    const capMat = new THREE.MeshStandardMaterial({ color: 0xfef08a, roughness: 0.5 });

    const makeMallet = (side: 'left' | 'right', headMat: THREE.MeshStandardMaterial): MalletRig => {
      const root = new THREE.Group();
      root.name = `Mallet_${side}`;

      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.32, 12), handleMat);
      handle.position.set(0, 0, -0.14);
      handle.rotation.x = Math.PI / 2;
      root.add(handle);

      const head = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.14, 16), headMat);
      head.position.set(0, 0, -0.29);
      root.add(head);

      const capTop = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.018, 16), capMat);
      capTop.position.set(0, 0.068, -0.29);
      const capBot = capTop.clone();
      capBot.position.y = -0.068;
      root.add(capTop, capBot);

      const headMarker = new THREE.Object3D();
      headMarker.position.set(0, 0, -0.29);
      root.add(headMarker);

      // Attach to controller grip space
      const gripSpace =
        side === 'left' ? this.player?.gripSpaces?.left : this.player?.gripSpaces?.right;
      if (gripSpace) {
        gripSpace.add(root);
      } else {
        root.visible = false;
      }

      return {
        side,
        root,
        headMarker,
        prevWorldPos: new THREE.Vector3(),
        currWorldPos: new THREE.Vector3(),
        hasPrev: false,
        cooldown: 0,
      };
    };

    this.mallets = [makeMallet('left', headLeftMat), makeMallet('right', headRightMat)];
  }

  private bindUI(): void {
    const panel = this.world.getSceneObject<UIKitMLAsset>('welcome-panel');
    if (!panel) return;

    this.scoreEl = panel.getElementById('score-value') as typeof this.scoreEl;
    this.timeEl = panel.getElementById('time-value') as typeof this.timeEl;
    this.comboEl = panel.getElementById('combo-value') as typeof this.comboEl;
    this.bestEl = panel.getElementById('best-value') as typeof this.bestEl;
    this.statusEl = panel.getElementById('status-text') as typeof this.statusEl;
    this.startLabelEl = panel.getElementById('start-label') as typeof this.startLabelEl;

    const startBtn = panel.getElementById('start-button');
    if (startBtn) {
      const onStart = () => {
        this.sound.unlock();
        this.startRound();
      };
      startBtn.addEventListener('click', onStart);
      this.cleanupFuncs.push(() => startBtn.removeEventListener('click', onStart));
    }

    // Keyboard shortcut: Space / R to start on desktop
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'KeyR') {
        this.sound.unlock();
        if (!this.playing) {
          this.startRound();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    this.cleanupFuncs.push(() => window.removeEventListener('keydown', onKeyDown));
  }

  private setupXRFrameRateAndVisibility(): void {
    const unsub = this.world.visibilityState.subscribe((state) => {
      const immersive = state !== VisibilityState.NonImmersive;
      for (const m of this.mallets) {
        m.root.visible = immersive;
        m.hasPrev = false;
      }
      if (immersive) {
        // Request 90 Hz on Quest 2 instead of default 72 Hz
        const session = this.world.renderer?.xr?.getSession?.() as
          | (XRSession & { updateTargetFrameRate?: (hz: number) => Promise<void> })
          | null;
        if (session?.updateTargetFrameRate) {
          session.updateTargetFrameRate(90).catch(() => {});
        }
      }
    });
    this.cleanupFuncs.push(unsub);
  }

  private setElementText(
    el: { setProperties?: (p: Record<string, unknown>) => void } | null,
    text: string,
  ): void {
    el?.setProperties?.({ text });
  }

  private updateHUD(force = false): void {
    const roundedTime = Math.max(0, Math.ceil(this.timeLeft));
    const displayCombo = Math.max(1, this.combo);

    if (force || this.score !== this.lastUiScore) {
      this.setElementText(this.scoreEl, String(this.score));
      this.lastUiScore = this.score;
    }
    if (force || roundedTime !== this.lastUiTime) {
      this.setElementText(this.timeEl, String(roundedTime));
      this.lastUiTime = roundedTime;
    }
    if (force || displayCombo !== this.lastUiCombo) {
      this.setElementText(this.comboEl, `x${displayCombo}`);
      this.lastUiCombo = displayCombo;
    }
    if (force || this.bestScore !== this.lastUiBest) {
      this.setElementText(this.bestEl, String(this.bestScore));
      this.lastUiBest = this.bestScore;
    }

    const status = this.playing
      ? this.timeLeft <= 10
        ? 'Final rush! Go! Go! Go!'
        : this.combo >= 4
          ? `Hot streak! Combo x${this.combo}!`
          : 'Whack the moles before they hide!'
      : this.score > 0
        ? `Round over! Score: ${this.score}`
        : 'Press Start to play! Swing mallets or click moles.';

    if (force || status !== this.lastUiStatus) {
      this.setElementText(this.statusEl, status);
      this.lastUiStatus = status;
    }

    const startLabel = this.playing ? 'Restart' : 'Start Game';
    if (force || startLabel !== this.lastStartLabel) {
      this.setElementText(this.startLabelEl, startLabel);
      this.lastStartLabel = startLabel;
    }
  }

  private startRound(): void {
    this.playing = true;
    this.score = 0;
    this.combo = 0;
    this.timeLeft = ROUND_SECONDS;
    this.spawnTimer = 0.35;
    this.lastTickSecond = -1;

    for (const mv of this.moleVisuals) {
      mv.entity.setValue(Mole, 'state', MoleState.Hidden);
      mv.entity.setValue(Mole, 'height', 0);
      mv.entity.setValue(Mole, 'timer', 0);
      mv.root.visible = false;
      mv.root.rotation.set(0, 0, 0);
      mv.root.scale.set(1, 1, 1);
      mv.hitFlash = 0;
    }

    this.sound.playStart();
    this.updateHUD(true);
  }

  private endRound(): void {
    this.playing = false;
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      this.saveBestScore(this.bestScore);
    }
    for (const mv of this.moleVisuals) {
      if (mv.entity.getValue(Mole, 'state') !== MoleState.Hidden) {
        mv.entity.setValue(Mole, 'state', MoleState.Falling);
      }
    }
    this.sound.playGameOver();
    this.updateHUD(true);
  }

  private pulseController(side: 'left' | 'right', intensity: number, durationMs: number): void {
    const pad = this.input.xr?.gamepads?.[side] as
      | {
          gamepad?: {
            hapticActuators?: Array<{ pulse?: (value: number, duration: number) => Promise<boolean> }>;
          };
        }
      | undefined;
    const actuator = pad?.gamepad?.hapticActuators?.[0];
    if (actuator?.pulse) {
      actuator.pulse(intensity, durationMs).catch(() => {});
    }
  }

  private spawnRandomMole(): void {
    const hiddenSlots: MoleVisuals[] = [];
    for (const mv of this.moleVisuals) {
      if (mv.entity.getValue(Mole, 'state') === MoleState.Hidden) {
        hiddenSlots.push(mv);
      }
    }
    if (hiddenSlots.length === 0) return;

    const chosen = hiddenSlots[Math.floor(Math.random() * hiddenSlots.length)];
    const r = Math.random();
    const kind = r < 0.14 ? MoleKind.Golden : r < 0.28 ? MoleKind.Bomb : MoleKind.Normal;
    const progress = 1 - Math.max(0, this.timeLeft) / ROUND_SECONDS;

    chosen.entity.setValue(Mole, 'kind', kind);
    chosen.entity.setValue(Mole, 'state', MoleState.Rising);
    chosen.entity.setValue(Mole, 'height', 0);
    chosen.entity.setValue(
      Mole,
      'speed',
      (kind === MoleKind.Golden ? 6.2 : 4.2) + progress * 2.2,
    );
    chosen.entity.setValue(
      Mole,
      'timer',
      Math.max(0.55, (kind === MoleKind.Golden ? 1.05 : 1.45) - progress * 0.55),
    );

    chosen.bodyMesh.material =
      kind === MoleKind.Golden
        ? this.matGoldenFur
        : kind === MoleKind.Bomb
          ? this.matBombBody
          : this.matNormalFur;
    chosen.crownMesh.visible = kind === MoleKind.Golden;
    chosen.fuseMesh.visible = kind === MoleKind.Bomb;
    chosen.snoutGroup.visible = kind !== MoleKind.Bomb;
    chosen.root.rotation.set(0, 0, 0);
    chosen.root.scale.set(1, 1, 1);
    chosen.root.visible = true;
    chosen.hitFlash = 0;

    this.sound.playPop();
  }

  private whackMole(mv: MoleVisuals, side?: 'left' | 'right'): void {
    const state = mv.entity.getValue(Mole, 'state');
    if (
      state !== MoleState.Rising &&
      state !== MoleState.Up &&
      state !== MoleState.Falling
    ) {
      return;
    }

    const kind = mv.entity.getValue(Mole, 'kind') ?? MoleKind.Normal;
    mv.entity.setValue(Mole, 'state', MoleState.Whacked);
    mv.entity.setValue(Mole, 'timer', 0.24);
    mv.hitFlash = 0.24;

    if (kind === MoleKind.Bomb) {
      this.score = Math.max(0, this.score - 2);
      this.combo = 0;
      this.sound.playBomb();
      if (side) this.pulseController(side, 0.9, 140);
    } else if (kind === MoleKind.Golden) {
      this.combo += 1;
      const bonus = this.combo >= 3 ? 1 : 0;
      this.score += 3 + bonus;
      this.sound.playGolden();
      if (side) this.pulseController(side, 0.75, 95);
    } else {
      this.combo += 1;
      const bonus = this.combo >= 4 ? 1 : 0;
      this.score += 1 + bonus;
      this.sound.playBonk(this.combo);
      if (side) this.pulseController(side, 0.6, 65);
    }

    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      this.saveBestScore(this.bestScore);
    }

    this.spawnBurst(mv.baseX, mv.root.position.y + 0.11, mv.baseZ, kind);
    this.updateHUD();
  }

  update(delta: number): void {
    const dt = Math.min(delta, 0.05);

    // Pause round timer if headset is blurred/off
    const isBlurred = this.world.visibilityState.value === VisibilityState.VisibleBlurred;
    if (this.playing && !isBlurred) {
      this.timeLeft -= dt;
      if (this.timeLeft <= 5 && this.timeLeft > 0) {
        const sec = Math.ceil(this.timeLeft);
        if (sec !== this.lastTickSecond) {
          this.lastTickSecond = sec;
          this.sound.playTick();
        }
      }
      if (this.timeLeft <= 0) {
        this.timeLeft = 0;
        this.endRound();
      } else {
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0) {
          this.spawnRandomMole();
          const progress = 1 - this.timeLeft / ROUND_SECONDS;
          // Occasionally pop two at once late in the round
          if (progress > 0.45 && Math.random() < 0.35) {
            this.spawnRandomMole();
          }
          this.spawnTimer = Math.max(0.32, 0.92 - progress * 0.5) * (0.8 + Math.random() * 0.4);
        }
      }
      this.updateHUD();
    }

    // Handle desktop clicks & VR ray triggers (edge-triggered)
    const currentPressed = new Set<number>();
    for (const entity of this.queries.pressedMoles.entities) {
      currentPressed.add(entity.index);
      if (!this.pressedPrev.has(entity.index)) {
        this.sound.unlock();
        const slot = entity.getValue(Mole, 'slot') ?? -1;
        const mv = slot >= 0 ? this.moleVisuals[slot] : undefined;
        if (mv) {
          this.whackMole(mv);
        }
      }
    }
    this.pressedPrev = currentPressed;

    // Handle physical VR mallet swing hits
    for (const mallet of this.mallets) {
      if (mallet.cooldown > 0) mallet.cooldown -= dt;
      if (!mallet.root.visible) continue;

      mallet.headMarker.getWorldPosition(mallet.currWorldPos);
      if (mallet.hasPrev && mallet.cooldown <= 0) {
        const moveSpeed = mallet.currWorldPos.distanceTo(mallet.prevWorldPos) / Math.max(dt, 0.001);
        // Check contact with any popped mole when swinging or tapping
        if (moveSpeed > 0.35) {
          for (const mv of this.moleVisuals) {
            const state = mv.entity.getValue(Mole, 'state');
            if (state !== MoleState.Rising && state !== MoleState.Up && state !== MoleState.Falling) {
              continue;
            }
            this.tmpVecA.set(mv.baseX, mv.root.position.y + 0.05, mv.baseZ);
            if (mallet.currWorldPos.distanceTo(this.tmpVecA) <= MALLET_HIT_RADIUS) {
              this.sound.unlock();
              this.whackMole(mv, mallet.side);
              mallet.cooldown = 0.08;
              break;
            }
          }
        }
      }
      mallet.prevWorldPos.copy(mallet.currWorldPos);
      mallet.hasPrev = true;
    }

    // Animate moles
    for (const mv of this.moleVisuals) {
      const entity = mv.entity;
      const state = entity.getValue(Mole, 'state');
      if (state === MoleState.Hidden) continue;

      let height = entity.getValue(Mole, 'height') ?? 0;
      const speed = entity.getValue(Mole, 'speed') ?? 4.8;
      let timer = entity.getValue(Mole, 'timer') ?? 0;

      if (state === MoleState.Rising) {
        height += speed * dt;
        if (height >= 1) {
          height = 1;
          entity.setValue(Mole, 'state', MoleState.Up);
        }
        entity.setValue(Mole, 'height', height);
      } else if (state === MoleState.Up) {
        timer -= dt;
        entity.setValue(Mole, 'timer', timer);
        // Gentle idle bob
        mv.root.rotation.z = Math.sin(timer * 10) * 0.06;
        if (timer <= 0) {
          entity.setValue(Mole, 'state', MoleState.Falling);
          const kind = entity.getValue(Mole, 'kind');
          if (this.playing && kind !== MoleKind.Bomb) {
            this.combo = 0;
          }
        }
      } else if (state === MoleState.Falling) {
        height -= speed * 0.85 * dt;
        if (height <= 0) {
          height = 0;
          entity.setValue(Mole, 'state', MoleState.Hidden);
          mv.root.visible = false;
        }
        entity.setValue(Mole, 'height', height);
      } else if (state === MoleState.Whacked) {
        timer -= dt;
        entity.setValue(Mole, 'timer', timer);
        mv.root.scale.set(1.24, 0.45, 1.24);
        mv.root.rotation.z = Math.sin(timer * 42) * 0.28;
        height = Math.max(0, height - 3.6 * dt);
        entity.setValue(Mole, 'height', height);
        if (timer <= 0) {
          entity.setValue(Mole, 'state', MoleState.Hidden);
          entity.setValue(Mole, 'height', 0);
          mv.root.visible = false;
          mv.root.scale.set(1, 1, 1);
          mv.root.rotation.set(0, 0, 0);
        }
      }

      mv.root.position.y = mv.baseY + height * MOLE_UP_HEIGHT;
    }

    // Animate pooled hit-burst particles
    for (const p of this.particles) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      this.tmpVecB.copy(p.vel).multiplyScalar(dt);
      p.mesh.position.add(this.tmpVecB);
      p.vel.y -= 5.2 * dt;
      const t = p.life / p.maxLife;
      p.mesh.scale.setScalar(t);
    }
  }
}
