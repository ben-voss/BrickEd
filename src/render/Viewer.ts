// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { unpackPorts, type Port } from "@core/ldraw/ports";
import {
  Box3,
  Box3Helper,
  type Camera,
  Color,
  DirectionalLight,
  HalfFloatType,
  LinearFilter,
  Group,
  Material,
  Matrix3,
  Matrix4,
  Mesh,
  type Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  Scene,
  ShadowMaterial,
  Sphere,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
  type RenderItem,
  type Texture,
} from "three";
import { EDITOR_SUN, REALISTIC_LOOK, REALISTIC_SUN } from "./StudioEnvironment";
import { SkyOcclusion } from "./SkyOcclusion";
import { renderHub } from "./RenderHub";
import { finishOf, resolveColor } from "@core/ldraw/colors";
import { absoluteTurn, type StepTurn } from "@core/document/rotstep";
import { depthLevels, type Bounds } from "./depthLevels";
import { BrickVolume } from "./volume/BrickVolume";
import { voxelizePart, type PartGrid } from "./volume/partGrid";
import { VolumeView } from "./volume/VolumeView";
import { SkyProbes, probeUniforms, skyIrradianceTable } from "./volume/SkyProbes";
import { BounceLight, type BounceLighting, type BounceUpdates } from "./volume/BounceLight";
import { studioIrradiance } from "./studioLight";
import { GROUND_BLENDING, SUN_FILTER_LAYER, SUN_RADIUS, groundWithSoftSun, sunShadowUniforms } from "./volume/sunShadow";
import { PartOcclusionBaker, partOcclusionUniforms, type PartOcclusion } from "./volume/partOcclusion";
import { holdLayers, layersOfPart, releaseLayers } from "./texmaps";
import type { ColorDef, PartGeometryData } from "@core/types";
import {
  createConditionalLineMaterial,
  createLineMaterial,
  createOpaqueMaterial,
  createRealisticOpaqueMaterial,
  setBending,
  createRealisticTransparentInstancedMaterial,
  createRealisticTransparentMaterial,
  createTransparentInkInstancedMaterial,
  createTransparentInkMaterial,
  createTransparentInstancedMaterial,
  createTransparentMaterial,
  gbufferUniforms,
  lineUniforms,
  realisticUniforms,
  TIE_LEVELS,
  withNeutralGBuffer,
} from "./materials";
import { ModelView, START_DIRECTIONS, type ViewStart } from "./ModelView";
import { FULL_GBUFFER, ScreenSpaceReflections, solidUniforms, type GBufferOptions } from "./ScreenSpaceReflections";
import { UNMIX_GREY, unmix } from "./imageAlpha";
import { INDICATOR_MARGIN, INDICATOR_SIZE, type IndicatorMode } from "./AxisIndicator";
import { PartStage } from "./parts/PartStage";
import { assemblePart, type PartModel } from "./parts/PartModels";
import { PartBatch, type BatchContext, type Placement } from "./PartBatch";
import { Studs, studBounds } from "./Studs";
import { GizmoDrag, TransformGizmo, type GizmoHandle, type GizmoPlacement } from "./TransformGizmo";
import { HANDLE_REACH_PX, PathHandles } from "./PathHandles";
import type { CameraState } from "@shared/viewState";

/**
 * The pointer's modifiers in the views, one meaning each, at the press and
 * during a drag alike:
 *   ⇧  more: a click adds to (or takes from) the selection, a drag elsewhere
 *      is a box that adds, a drag of a selected part brings what is stacked on it;
 *   ⌥  less, or free: a box takes away, a drag doesn't snap;
 *   ⌘, ⌃  the view: a drag pans (⌘-click also adds to the selection; on a Mac
 *      ⌃-click is the menu).
 * On Linux the desktop usually takes Alt-drag to move windows, so there
 * Shift+Ctrl-drag is the box that takes away too.
 */
const linux = typeof navigator !== "undefined" && navigator.platform.startsWith("Linux");

/** Whether a selection box takes away from the selection: ⌥ (Alt), or on Linux Ctrl (see above). */
const removing = (e: { altKey: boolean; ctrlKey: boolean }) => e.altKey || (linux && e.ctrlKey);

/**
 * A box dragged over a view (⇧-drag), in client pixels. Dragged rightwards
 * it takes what is wholly inside; leftwards, anything it touches (as in CAD
 * tools). With ⌥ as well (on Linux, or Ctrl) it removes from the selection
 * instead of adding.
 */
export interface SelectionBox {
  view: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  mode: "inside" | "touching";
  remove: boolean;
}

/** What dragging the transform gizmo does: the Editor turns values into edits. */
export interface GizmoListener {
  start(handle: GizmoHandle): void;
  /**
   * Distance moved (LDraw units) or angle turned (degrees) along the handle's
   * axis, since the start (sent again when ⇧ goes down or up). `stack`: ⇧ is
   * held (what is stacked on the selection comes too).
   */
  drag(handle: GizmoHandle, value: number, stack: boolean): void;
  /** The drag ended: keep it (pointer released) or undo it (Esc). */
  end(commit: boolean): void;
}

/** A ray in LDraw model space. */
export interface LdrawRay {
  origin: Vector3;
  direction: Vector3;
}

/** What dragging a part in a view does: the Editor turns rays into edits. */
export interface PartDragListener {
  /** Whether a press on placement `key` drags (it is selected). */
  grabs(key: string): boolean;
  /** The drag started, from `point` (LDraw model space) on the grabbed placement `key`. */
  start(point: Vector3, ray: LdrawRay, key: string): void;
  /**
   * The pointer moved (or ⌥ or ⇧ went down or up): its ray now. `free`: ⌥ is
   * held (no snapping onto studs or joints). `stack`: ⇧ is held (what is
   * stacked on the parts comes too).
   */
  drag(ray: LdrawRay, free: boolean, stack: boolean): void;
  /** The drag ended: keep it (pointer released) or undo it (Esc). */
  end(commit: boolean): void;
}

/** What dragging a path handle does (see setPathHandles): the Editor turns rays into edits. */
export interface PathHandleListener {
  /** A click on handle `index` (not a drag). */
  pick(index: number): void;
  /** A drag of handle `index` started, the pointer's ray then. */
  start(index: number, ray: LdrawRay): void;
  /** The pointer moved: its ray now. `free`: ⌥ is held (no snapping onto studs). */
  drag(ray: LdrawRay, free: boolean): void;
  /** The drag ended: keep it (pointer released) or undo it (Esc). */
  end(commit: boolean): void;
}

/**
 * editor     clean, fast, LDraw-style: edge lines, no surface detail
 * realistic  how the bricks really look: rounded edges, layered plastic,
 *            surface variation, ambient occlusion, soft shadows, no lines
 */
export type RenderStyle = "editor" | "realistic";

/** What a click hit: the placement's key (see core/document/flatten.ts) and the point, in LDraw space. */
export interface PickHit {
  key: string;
  point: Vector3;
  /** Which way the ray went to it (LDraw space, unit length): which side of the part it was seen from. */
  direction?: Vector3;
}

export interface ModelStats {
  uniqueParts: number;
  placements: number;
  transparentPlacements: number;
  sourceTriangles: number;
  geometryTriangles: number;
  drawnTriangles: number;
  instancedBytes: number;
  bakedBytes: number;
  uploadMs: number;
}

/** What a path-traced reference needs to draw the scene as a Viewer does (see Viewer.referenceSnapshot). */
export interface ReferenceSnapshot {
  /** Each part drawn (model, studs, ground) and its copies, in model (LDraw) space. */
  parts: { data: PartGeometryData; placements: readonly Placement[] }[];
  /** Model space to world space. */
  root: Matrix4;
  colorOf(code: number): ColorDef;
  /** `radius`: the sun's angular radius, radians (0: a point). */
  sun: { position: Vector3; target: Vector3; color: Color; intensity: number; radius: number };
  environmentIntensity: number;
  background: Color;
  camera: PerspectiveCamera | OrthographicCamera;
  style: RenderStyle;
}

/** The part shown by each view's axis indicator: a 2x4 brick. */
export const INDICATOR_PART = "3001.dat";

/** Parts with geometry nothing uses that are kept (the most recently unused): undo, or a part put back, needs no fetch. */
export const KEEP_UNUSED = 64;
/** The largest exported picture: on a side, and in all (the screen-space targets take ~100 bytes a pixel). */
const MAX_IMAGE_SIDE = 8192;
const MAX_IMAGE_PIXELS = 36e6;
/** Frames an exported picture is drawn for, so its reflections settle (see ModelView's SETTLE_FRAMES). */
const IMAGE_SETTLE_FRAMES = 40;
/** How long replaced probes and bounced light are kept, so their shaders are reused (see retire). */
const RETIRE_MS = 3000;
/** How long after the last edit all the sky probes are traced again (see probesNear). */
const PROBE_SETTLE_MS = 400;
/** How long changes must pause before the sky occlusion is drawn again, ms. */
const SKY_SETTLE = 150;
/** A view that changes again within this long (ms) of its last change is moving: drawn smaller (see frame). */
const MOTION_GAP = 100;
/** How long a view drawn smaller for moving must stay still (ms) before it is drawn at full size. */
const MOTION_SETTLE = 150;

/** How much smaller (on a side) a moving view is drawn: half on a high-density screen, else a little less than full. */
function motionScale(pixelRatio: number): number {
  return pixelRatio >= 1.5 ? 0.5 : 0.7;
}
/** While the sky turns with the view: the rough sky is drawn at most this often (ms), and in at most a quarter of the time. */
const SKY_ROUGH_EVERY = 100;
/** How long the model must stay unchanged (ms) before overlapping copies get their tie levels. */
const TIE_DELAY = 150;
/** How far the sky's overhead must turn (radians) before the sky occlusion is drawn again. */
const SKY_TURN_STEP = (0.5 * Math.PI) / 180;
const WORLD_UP = new Vector3(0, 1, 0);
/** How the default view's camera is turned (world space): the light, following the view, is turned from there. */
const HOME_VIEW = new Quaternion().setFromRotationMatrix(
  new Matrix4().lookAt(START_DIRECTIONS.default, new Vector3(), new Vector3(0, 1, 0)),
);

/** The realistic sky's brightness at height y (0 = horizon, 1 = overhead), as StudioEnvironment's dome. */
function skyRadiance(y: number): number {
  const { horizon, top } = REALISTIC_LOOK;
  const lum = (c: { r: number; g: number; b: number }) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return lum(horizon) + (lum(top) - lum(horizon)) * Math.pow(y, 0.6);
}

/** The room renderFramed leaves around what it frames: 4% on each side. */
const FRAME_MARGIN = 1.08;
/** The widest (vertical) field of view renderFramed draws with, in degrees. */
const FRAMED_FOV = 20;

/**
 * The model's scene, drawn into any number of views (ModelView): one
 * WebGLRenderer, so every view shares the GPU's copy of the model, drawing
 * each view in turn on an offscreen canvas and copying it into the view's own
 * canvas. A view draws only when its camera or the scene changes (and for a
 * second after, while reflections settle); when nothing moves, nothing draws.
 */
export class Viewer {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();

  /** The views, in the order they were added. */
  private readonly views = new Map<string, ModelView>();
  /** Cameras to put back (by view id) on views not made yet: used in place of framing the model. */
  private pendingCameras = new Map<string, CameraState>();
  /** The view last clicked or used: keys, nudging and centring act on it. */
  private active: ModelView | null = null;
  /** The camera of the view being drawn (the transparent sort compares against it). */
  private renderCamera: PerspectiveCamera | OrthographicCamera = new PerspectiveCamera(40, 1, 1, 100000);
  /** The model's bounding sphere (world space), and the change count it was measured at. */
  private bounds = { sphere: new Sphere(), at: -1 };
  /** Counts changes to what is drawn, so idle views know to draw again. */
  private changes = 0;
  /** Settings of the screen-space pipeline, applied to each view's before it draws. */
  private readonly pipeline = { bloomStrength: 1, dofStrength: 1, dofTilt: 0, maxDistance: 400, aoStrength: 0, sunBrightness: 1 };
  private indicatorMode: IndicatorMode = "axes";
  private indicatorStage: PartStage | null = null;
  private indicatorModel: PartModel | null = null;
  private readonly indicatorCamera = new OrthographicCamera();

  /** LDraw is -Y up; flipping 180° about X makes it +Y up for three.js. */
  private readonly modelRoot = new Group();
  private readonly sun = new DirectionalLight(0xffffff, 1.6);
  /**
   * Whether the light turns with the view, round and up and down: the sun and
   * the studio stay where they are relative to the camera, so turning the view
   * acts as if the model turned under a fixed light.
   */
  private lightFollowsView = false;
  /** Where the sun is aimed (world space), and how far it stands off, from placeSun. */
  private readonly sunAim = { centre: new Vector3(), distance: 0 };
  /** How the light is turned from where the style puts it (world space). */
  private readonly lightTurn = new Quaternion();
  /**
   * How the sky is turned, following the active view's light turn: only its
   * tilt (where overhead is), since the sky is the same all the way round.
   */
  private readonly skyTurn = new Quaternion();
  /** Where the sky's overhead is (world space): skyTurn applied to up. */
  private readonly skyUp = WORLD_UP.clone();
  /** Where the active view last put the sky's overhead (it may not have turned far enough to draw yet). */
  private readonly skyTurnedTo = WORLD_UP.clone();
  /** The sky has turned since it was last drawn in full: the rough sky stands in until it settles. */
  private skyTurning = false;
  /** When the rough sky was last drawn (ms), and how long to wait before drawing it again. */
  private skyRough = { at: -Infinity, every: SKY_ROUGH_EVERY };
  /** The model seen from the sky (realistic style); drawn again after the scene changes. */
  private sky: SkyOcclusion | null = null;
  private skyDirty = true;
  /** Whether the realistic renderer shades by how much sky each point sees (see SkyOcclusion). */
  private skyShading = true;
  private skyChangedAt = -Infinity;
  private readonly ground = new Mesh(new PlaneGeometry(1, 1), withNeutralGBuffer(new ShadowMaterial({ opacity: 0.18 })));
  private readonly selectionBox = new Box3Helper(new Box3(), new Color(0xff8a00));
  /** Around the submodel copy being edited (see setContext). */
  private readonly contextBox = new Box3Helper(new Box3(), new Color(0x47a6a8));
  private readonly gizmo = new TransformGizmo();
  private gizmoDrag: { view: ModelView; drag: GizmoDrag } | null = null;
  /** A gizmo drag just ended: the click that follows it isn't a pick. */
  private swallowClick = false;
  gizmoListener: GizmoListener | null = null;
  /** A flexible part's path points (see setPathHandles). */
  private readonly pathHandles = new PathHandles();
  /** A click or drag on a path handle. */
  pathHandleListener: PathHandleListener | null = null;
  partDragListener: PartDragListener | null = null;
  /** A part drag in progress (the cursor shows it). */
  private partDragging = false;
  /** Waiting for a click that picks a point (see pickPoint). */
  private pointRequest: ((point: Vector3 | null) => void) | null = null;
  /** A box was dragged over a view to select with. */
  onBoxSelect: (box: SelectionBox) => void = () => {};
  private boxing = false;
  /** Where the pointer is over a view, if it is (a keyboard paste lands there). */
  pointer: { clientX: number; clientY: number } | null = null;
  /** Key prefix ("12/40/") of the copies inside the submodel being edited, or null for the whole model. */
  private contextPrefix: string | null = null;
  /** Copies faded besides those outside the context (see setFaded). */
  private faded: ((key: string) => boolean) | null = null;

  /** One batch per part in use, by normalised part name. */
  private readonly batchByPart = new Map<string, PartBatch>();
  private batches: PartBatch[] = [];
  /** Geometry from the worker, kept so batches can be recreated (more copies, new transparent colours). */
  private readonly partData = new Map<string, PartGeometryData>();
  /** The texmap layers each part's geometry holds (see texmaps.ts), released when it goes. */
  private readonly partLayers = new Map<string, number[]>();
  /**
   * Parts with geometry that nothing draws or wants, least recently used
   * first: the oldest go once there are more than KEEP_UNUSED (see dropUnused).
   */
  private readonly unused = new Set<string>();
  /** Parts the document has copies of, drawn or not (hidden ones too): kept (see setWanted). */
  private wanted = new Set<string>();
  private studKinds: PartGeometryData[] = [];
  private kindBoxes: Box3[] = [];
  /** Placement key -> where it is drawn; rebuilt lazily after changes. */
  private keyIndex: Map<string, { batch: PartBatch; index: number }> | null = null;
  private selectedKeys: string[] = [];
  /** The selected copies' keys: drawn in front where they share a plane with others (see DEPTH_BIAS in materials.ts). */
  private frontKeys = new Set<string>();
  /** Tie levels of copies that overlap others (see depthLevels.ts), by key; 0 if absent. */
  private tieLevels = new Map<string, number>();
  /** Pending overlap pass (see scheduleTieLevels). */
  private tieTimer: ReturnType<typeof setTimeout> | null = null;
  /** Instanced studs of all parts (see Studs.ts). */
  private studs: Studs | null = null;
  /**
   * The brick-grid volume (see BrickVolume), kept up to date as parts
   * change: each copy (by key) stamped with its part and matrix, and each
   * part's fine cells, made once.
   */
  private volume: { view: VolumeView; stamped: Map<string, Stamped> } | null = null;
  private readonly partGrids = new Map<string, PartGrid>();
  /** Time the volume last took to update, ms (for development). */
  volumeMs = 0;
  /** Whether the volume is shown in place of the model (setVolumeView). */
  private volumeShown = false;
  /** Where the realistic renderer's sky occlusion comes from: the brick-grid probes, or the model drawn from the sky. */
  private skySource: "probes" | "atlas" = "probes";
  /** The sky probes (see SkyProbes), traced again when the volume changes. */
  private probes: SkyProbes | null = null;
  private probesDirty = true;
  /**
   * Where the model changed since the probes were last traced (model space):
   * the next frame traces the probes near it (SkyProbes.near), and all of them
   * once the edits stop for PROBE_SETTLE_MS (probesSettleAt, 0 for none due).
   * Tracing them all takes tens of milliseconds on a big model: at every step
   * of a drag or a held arrow key, that is what makes it slow.
   */
  private probesNear: { lo: number[]; hi: number[] } | null = null;
  private probesSettleAt = 0;
  private probesTimer: ReturnType<typeof setTimeout> | null = null;
  /** The sky's light by the height of a normal (see skyIrradianceTable), worked out once. */
  private readonly skyTable = skyIrradianceTable(skyRadiance);
  /** The model's part batches and stud batches. */
  private get modelBatches(): PartBatch[] {
    return this.studs ? [...this.batches, ...this.studs.batches] : this.batches;
  }
  /**
   * Ground under the model in the realistic renderer: real LDraw baseplates
   * (3811.dat, 32 x 32), loaded like a model from groundLayout()'s text and
   * drawn through the same pipeline, so they get rounded edges, logo studs,
   * stud LOD and colour variation. Not part of the model: not pickable, not
   * in its bounds or stats.
   */
  private groundBatches: PartBatch[] = [];
  private groundStuds: Studs | null = null;
  private readonly groundRoot = new Group();
  private baseplate = true;
  private get groundAll(): PartBatch[] {
    return this.groundStuds ? [...this.groundBatches, ...this.groundStuds.batches] : this.groundBatches;
  }
  private get groundShown(): boolean {
    return this.baseplate && this.style === "realistic" && this.groundBatches.length > 0;
  }
  /** Everything drawn: the model, plus the ground when it's shown. */
  private get allBatches(): PartBatch[] {
    return this.groundShown ? [...this.modelBatches, ...this.groundAll] : this.modelBatches;
  }
  private colors = new Map<number, ColorDef>();
  private readonly opaqueMaterial = createOpaqueMaterial();
  private readonly lineMaterial = createLineMaterial();
  private readonly condMaterial = createConditionalLineMaterial();
  private readonly transparentInstancedMaterial = createTransparentInstancedMaterial();
  /** For printed transparent parts in the editor style: the ink's depth first (see inkDepth), then the plastic. */
  private readonly printedTransparentInstanced = [createTransparentInkInstancedMaterial(), this.transparentInstancedMaterial];
  private readonly toView = new Matrix4();
  /** Transparent materials by colour code and alpha (which carries a depth level, see PartBatch's levelDef). */
  private readonly transparentMaterials = new Map<string, Material>();
  private readonly printedTransparent = new Map<string, Material[]>();
  private readonly realisticOpaque = createRealisticOpaqueMaterial();
  private readonly realisticTransparentInstanced = createRealisticTransparentInstancedMaterial();
  private readonly realisticTransparent = new Map<string, Material[]>();
  private style: RenderStyle = "editor";
  /** Tuning knobs of the realistic materials (bevel radius, subsurface, transmission...), for experiments. */
  readonly realisticUniforms = realisticUniforms;
  /** Depth of field (realistic renderer only). Focus: the last clicked point, or the model's centre. */
  private depthOfField = true;
  private bloom = true;
  private colorVariation = 1;
  private readonly focusPoint = new Vector3();
  /** Whether the focus is where the user put it (a click, centring): else it follows the model's centre. */
  private focusPicked = false;
  /** The model's bounding sphere the light, shadows, ground and reflections were last fitted to (see fitScene); empty: none yet. */
  private readonly fitted = new Sphere();
  private readonly lastHit = new Vector3();
  private environments!: Record<RenderStyle, Texture>;
  /** Handed to every PartBatch; its materials follow the current style. */
  private readonly ctx: BatchContext = (() => {
    // The getters below read the Viewer's current state; `this` inside them would be the context object.
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const v = this;
    return {
      colorOf: (code: number) => v.colorOf(code),
      isGhost: (key: string | undefined) =>
        key !== undefined && ((v.contextPrefix !== null && !key.startsWith(v.contextPrefix)) || (v.faded?.(key) ?? false)),
      depthLevel: (key: string | undefined) =>
        key === undefined ? 0 : (v.tieLevels.get(key) ?? 0) + (v.frontKeys.has(key) ? TIE_LEVELS : 0),
      get realistic() {
        return v.style === "realistic";
      },
      get colorVariation() {
        return v.colorVariation;
      },
      get opaqueMaterial() {
        return v.style === "realistic" ? v.realisticOpaque : v.opaqueMaterial;
      },
      transparentMaterial: (c: ColorDef, printed?: boolean) => v.transparentMaterial(c, printed),
      transparentInstancedMaterial: (printed?: boolean) =>
        v.style === "realistic"
          ? v.realisticTransparentInstanced
          : printed
            ? v.printedTransparentInstanced
            : v.transparentInstancedMaterial,
      lineMaterial: v.lineMaterial,
      condMaterial: v.condMaterial,
    };
  })();
  private showEdges = true;
  private reflections = true;
  /** Moving views drawn smaller (see frame); reflections and depth of field drawn at half size. */
  private motionResolution = true;
  private halfReflections = true;
  private halfDof = true;
  /** How each view's G-buffer is kept (see GBufferOptions). */
  private gbuffer: GBufferOptions = { ...FULL_GBUFFER };
  /** How much smaller (on a side) the view being drawn is than full size. */
  private drawScale = 1;
  /** The change count when the bounced light last blended a step on: that change is no movement. */
  private blendedAt = -1;
  private studLod = true;
  /** Drawn after the reflection pass, depth-tested against the model. */
  private readonly overlay = new Scene();
  private readonly overlayRoot = new Group();
  private showConditional = true;

  /** A click (not a drag) in the viewport: what it hit, or null for empty space. */
  onPick: (hit: PickHit | null, event: MouseEvent) => void = () => {};
  /** A right-click (not a right-drag, which pans) in the viewport: what it hit, or null for empty space. */
  onContextPick: (hit: PickHit | null, event: MouseEvent) => void = () => {};

  /** Time between frames while drawing (idle time doesn't count). */
  frameMs = 0;
  private lastFrame = performance.now();
  private drewLast = false;
  /** Whether a view drawn smaller for moving was still to be drawn sharp, last frame. */
  private waiting = false;

  constructor() {
    const r = renderHub.renderer;
    this.renderer = r;
    this.scene.background = new Color(0xeef1f5);
    this.environments = renderHub.environments;
    this.applyLighting();

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0002;
    this.sun.shadow.normalBias = 0.5;
    this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target);

    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    Object.assign(this.ground.material, GROUND_BLENDING); // its shadow is coloured through transparent parts
    const neutral = this.ground.material.onBeforeCompile;
    this.ground.material.onBeforeCompile = (shader, renderer) => {
      neutral.call(this.ground.material, shader, renderer);
      Object.assign(shader.uniforms, sunShadowUniforms);
      groundWithSoftSun(shader);
    };
    this.scene.add(this.ground);

    this.modelRoot.rotation.x = Math.PI;
    this.scene.add(this.modelRoot);
    this.modelRoot.add(this.groundRoot);
    // Overlays share the model's transform but stay out of the G-buffer.
    this.overlayRoot.rotation.x = Math.PI;
    this.overlayRoot.add(this.selectionBox);
    this.selectionBox.visible = false;
    this.overlayRoot.add(this.contextBox);
    this.contextBox.visible = false;
    this.overlayRoot.add(this.pathHandles.root);
    this.overlayRoot.add(this.gizmo.root);
    this.overlay.add(this.overlayRoot);
    renderHub.add(this);
  }

  /**
   * Transparent objects back to front, as three.js does, except for a stud
   * sorted at exactly its brick's depth (see TransparentLayer.set): it is
   * drawn after the brick if the camera is on the stud's side of the surface
   * it stands on (a stud on top seen from above, a tube underneath seen from
   * below), else before. Then the brick never paints over a stud in front of
   * it, and a stud behind the brick's face doesn't show through it. Set on
   * the shared renderer before each view draws: it reads this Viewer's camera.
   */
  private readonly transparentSort = (a: RenderItem, b: RenderItem) => {
    if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
    if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
    if (Math.abs(a.z - b.z) > 1e-9 * Math.max(1, Math.abs(a.z))) return b.z - a.z;
    const ka = a.object.userData.studOf ? this.studSide(a.object) : 0;
    const kb = b.object.userData.studOf ? this.studSide(b.object) : 0;
    return ka - kb || a.id - b.id;
  };

  private studSide(o: Object3D) {
    const e = o.matrixWorld.elements;
    const cy = (o as Mesh).geometry.boundingSphere!.center.y; // the stud's body: local +y or -y
    const cam = this.renderCamera.position;
    const d = (cam.x - e[12]) * e[4] + (cam.y - e[13]) * e[5] + (cam.z - e[14]) * e[6];
    return d * cy > 0 ? 1 : -1;
  }

  // ---- Views ----------------------------------------------------------------

  /**
   * A view of the model, starting from `start`: its element (canvas and axis
   * indicator) goes wherever the view is shown. The same id gives the same
   * view back, so a panel that is moved or re-mounted keeps its camera.
   */
  addView(id: string, start: ViewStart = "default"): ModelView {
    let v = this.views.get(id);
    if (v) return v;
    v = new ModelView(id, start, (view) => this.sizeView(view));
    this.views.set(id, v);
    this.active ??= v;
    this.installPicking(v);
    v.indicator.setMode(this.indicatorMode);
    v.indicator.onPick = (from) => {
      this.active = v!;
      v!.turnTo(from);
    };
    return v;
  }

  removeView(id: string) {
    const v = this.views.get(id);
    if (!v) return;
    v.dispose();
    this.views.delete(id);
    if (this.active === v) this.active = this.views.values().next().value ?? null;
  }

  /** The views' ids. */
  viewIds(): string[] {
    return [...this.views.keys()];
  }

  get viewCount(): number {
    return this.views.size;
  }

  /** The active view (keys, nudging and centring act on it), or null before there is one. */
  get activeView(): ModelView | null {
    return this.active;
  }

  /** The active view's camera. */
  get camera(): PerspectiveCamera | OrthographicCamera {
    return this.active?.camera ?? this.renderCamera;
  }

  /** Makes a view the active one. */
  activate(id: string) {
    const v = this.views.get(id);
    if (v) this.active = v;
  }

  /** Turns view `id` to look from a standard direction (and makes it the active view). */
  lookFrom(id: string, start: ViewStart) {
    const v = this.views.get(id);
    if (!v) return;
    this.active = v;
    v.turnTo(START_DIRECTIONS[start]);
  }

  /** Whether view `id` is orthographic. */
  isOrthographic(id: string): boolean {
    return this.views.get(id)?.orthographic ?? false;
  }

  /** Switches view `id` between perspective and orthographic, keeping what's in view. */
  setOrthographic(id: string, on: boolean) {
    const v = this.views.get(id);
    if (!v || v.orthographic === on) return;
    v.setOrthographic(on);
    if (on) this.keepInFront(v);
  }

  /**
   * An orthographic camera's distance doesn't change the picture (zooming
   * changes its frustum instead), but it must stay in front of the whole
   * model, or the near plane cuts through it: moves it back if needed, and
   * fits the far plane.
   */
  private keepInFront(v: ModelView) {
    const cam = v.orthographicCamera;
    const s = this.modelSphere();
    if (s.isEmpty()) return;
    const forward = cam.getWorldDirection(new Vector3());
    const depth = s.center.clone().sub(cam.position).dot(forward);
    const r = Math.max(s.radius, 1);
    const margin = r * 0.5 + 10;
    if (depth - r < margin) {
      const back = margin - (depth - r);
      cam.position.addScaledVector(forward, -back);
      cam.updateMatrixWorld();
    }
    const far = Math.max(depth, r + margin) + r * 3;
    if (cam.far < far || cam.far > far * 4) {
      cam.far = far * 2;
      cam.updateProjectionMatrix();
    }
  }

  /** The view under a screen point, else the active one. */
  private viewAt(clientX: number, clientY: number): ModelView | null {
    for (const v of this.views.values()) {
      const r = v.canvas.getBoundingClientRect();
      if (r.width && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) return v;
    }
    return this.active;
  }

  /** Something drawn changed: every view draws again. */
  private invalidate() {
    this.changes++;
  }

  /** Clears every view's reflection history (the picture changed under it). */
  private resetHistory() {
    for (const v of this.views.values()) v.resetHistory();
    this.skyDirty = true;
    this.skyChangedAt = performance.now();
    this.invalidate();
  }

  private sizeView(v: ModelView) {
    const pr = this.renderer.getPixelRatio();
    const cleared = v.setPixelSize(Math.round(v.width * pr), Math.round(v.height * pr));
    // A new view (or the model loaded before it existed): frame it on the model, or put back its camera.
    if (!v.framed && v.width > 0 && !this.modelBounds().isEmpty()) {
      const kept = this.pendingCameras.get(v.id);
      if (kept) this.applyCamera(v, kept);
      else this.fitView(v, START_DIRECTIONS[v.start]);
    }
    // Resizing a canvas clears it (to black), and resize observers run after
    // this frame's draw but before the browser paints: draw now, or the view
    // flashes black for a frame on every step of a resize.
    if (cleared && v.pixelWidth > 0 && v.pixelHeight > 0) this.drawView(v);
  }

  /** Grows the shared canvas to hold the largest view. */
  private fitCanvas(v: ModelView) {
    const c = this.renderer.domElement;
    if (c.width >= v.pixelWidth && c.height >= v.pixelHeight) return;
    const pr = this.renderer.getPixelRatio();
    this.renderer.setSize(Math.ceil(Math.max(c.width, v.pixelWidth) / pr), Math.ceil(Math.max(c.height, v.pixelHeight) / pr), false);
  }

  /** How each view's axis indicator labels the directions: axes (X, Y, Z), sides (Top, Front...), or not shown. */
  setAxisIndicator(mode: IndicatorMode) {
    this.indicatorMode = mode;
    for (const v of this.views.values()) v.indicator.setMode(mode);
    this.invalidate();
  }

  /**
   * Draws the views that need it. A view draws only after its camera or the
   * scene changes (every change to what's drawn calls invalidate()), and then,
   * if anything settles over frames (ambient occlusion in the editor style), for
   * a few more frames while it does. Its own canvas keeps
   * the picture in between, so an untouched view costs nothing.
   */
  /** After the GPU context was lost and restored: the environments again, and the sky and reflection history redrawn. */
  shownViews(): ModelView[] {
    return [...this.views.values()].filter((v) => v.pixelWidth > 0 && v.pixelHeight > 0 && v.host.isConnected);
  }

  redrawViews() {
    this.invalidate();
  }

  drawViewNow(v: ModelView) {
    if (v.pixelWidth > 0 && v.pixelHeight > 0) this.drawView(v);
  }

  /**
   * Times drawing view `id` `frames` times, back to back, as the frame loop
   * draws it: still (sharp, the camera where it is), or `moving` (turned a
   * little each frame, drawn smaller with Lower Resolution While Moving on).
   * The GPU is waited for before and after, so the time is the GPU's as well
   * as this thread's. Milliseconds a frame (for choosing settings: see calibration/).
   */
  timeDraws(id: string, frames: number, moving: boolean): number {
    const v = this.views.get(id);
    if (!v || v.pixelWidth === 0 || v.pixelHeight === 0) throw new Error(`No view ${id} to time`);
    const r = this.renderer;
    const gl = r.getContext();
    const pixel = new Uint8Array(4);
    // Reading a pixel back waits for everything drawn before it.
    const finish = () => {
      r.setRenderTarget(null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    };
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.02);
    const cam = v.camera;
    const target = v.controls.target;
    finish();
    const start = performance.now();
    for (let i = 0; i < frames; i++) {
      if (moving) {
        cam.position.sub(target).applyQuaternion(turn).add(target);
        cam.quaternion.premultiply(turn);
        cam.updateMatrixWorld();
      }
      this.drawView(v, moving && this.motionResolution);
    }
    finish();
    const ms = (performance.now() - start) / frames;
    this.invalidate();
    return ms;
  }

  pixelRatioChanged() {
    for (const v of this.views.values()) this.sizeView(v);
    this.invalidate();
  }

  contextRestored() {
    this.environments = renderHub.environments;
    this.applyLighting();
    this.resetHistory();
    this.invalidate();
  }

  frame() {
    const now = performance.now();
    // Bounced light being worked out over frames: this frame's share; once it is complete, shown.
    const b = this.bounce;
    if (b?.light.spreading && b.light.continue(this.renderer)) b.key = b.pending;
    // And what is shown blending over to the last worked out: a frame further.
    if (b?.light.blending) {
      b.light.advance();
      this.invalidate();
      this.blendedAt = this.changes;
    }
    let drew = false;
    let waiting = false;
    for (const v of this.views.values()) {
      if (v.update(now)) v.wake();
      // Woken since the last frame: the camera moved (the controls wake it as they move it) or its picture changed.
      let changed = v.takeChange();
      if (v.seen !== this.changes) {
        // The light blending on alone isn't a change that moves.
        changed ||= !(v.seen === this.changes - 1 && this.blendedAt === this.changes);
        v.seen = this.changes;
        v.settle();
      }
      if (v.pixelWidth === 0 || v.pixelHeight === 0) continue;
      // Moving (changed again soon after the last change): drawn smaller, and at full size
      // once it has stayed still a moment. The first frame of a change is full size, so a
      // single step (a nudge, a click) is sharp at once.
      let low = false;
      if (changed) {
        low = this.motionResolution && now - v.lastChange < MOTION_GAP;
        v.lastChange = now;
      } else if (v.lowShown) {
        if (now - v.lastChange < MOTION_SETTLE) {
          waiting = true; // still to be drawn sharp
          continue;
        }
        v.settle();
      }
      if (v.pending <= 0) continue;
      if (!drew) this.renderer.info.reset(); // the stats show the last frame that drew
      drew = true;
      v.pending--;
      const ssr = this.drawView(v, low);
      // Nothing to settle: the first frame is the last (the sky drawn from the atlas has its own wait).
      if (!ssr.settles && (this.skySource === "probes" || !this.skyDirty)) v.pending = 0;
    }
    if (drew) this.framesDrawn++;
    if (drew && this.drewLast) this.frameMs = this.frameMs * 0.9 + (now - this.lastFrame) * 0.1;
    this.drewLast = drew;
    this.waiting = waiting;
    this.lastFrame = now;
  }

  /** Bending flexible parts' pieces in the shaders on or off (to compare the two). */
  setBending(on: boolean) {
    setBending(on);
    this.invalidate();
  }

  /** Frames that drew anything, since the start (a redraw of a still view may be one frame). */
  framesDrawn = 0;

  /** Whether the last frame drew anything, or a view drawn smaller for moving is still to be drawn sharp (false when every view is still). */
  get drawing(): boolean {
    return this.drewLast || this.waiting;
  }

  /**
   * Draws one view on the shared canvas and copies it into the view's own
   * (or, drawn straight to, shows the canvas in it). `low`: smaller, for moving
   * (see frame), and scaled up to fill the view. Returns the pipeline it drew through.
   */
  private drawView(v: ModelView, low = false): ScreenSpaceReflections {
    const r = this.renderer;
    this.fitCanvas(v);
    if (v.orthographic) this.keepInFront(v);
    const cam = v.camera;
    const pr = r.getPixelRatio();
    const s = low ? motionScale(pr) : 1;
    // The picture's size in device pixels, as setViewport rounds it.
    const pw = low ? Math.max(1, Math.round(v.width * s * pr)) : v.pixelWidth;
    const ph = low ? Math.max(1, Math.round(v.height * s * pr)) : v.pixelHeight;
    // A smaller picture is scaled up, which reads a pixel past its top and right edges: drawn a pixel
    // larger there (the extra row and column are left out of what's shown), or the edges darken.
    const margin = low ? 1 : 0;
    const ssr = low ? v.lowPipeline(pw + margin, ph + margin) : v.ssr;
    ssr.setHalfTrace(this.halfReflections);
    ssr.halfDof = this.halfDof;
    ssr.setGBuffer(this.gbuffer);
    this.drawScale = s;
    // Stud detail and line fading go by the full size, so nothing changes when the picture sharpens.
    this.renderScene(cam, ssr, (pw + margin) / pr, (ph + margin) / pr, v.pixelHeight, v === this.active);
    r.autoClear = false;
    this.overlayRoot.updateMatrixWorld();
    this.gizmo.fitTo(cam, v.height, this.overlayRoot.matrixWorld);
    this.pathHandles.fitTo(cam, v.height, this.overlayRoot.matrixWorld);
    r.render(this.overlay, cam);
    this.drawIndicator(v);
    r.autoClear = true;

    this.drawScale = 1;
    v.lowShown = low;

    // The view is the bottom-left corner of the shared canvas (GL's origin).
    const c = r.domElement;
    if (renderHub.isDirect(v)) renderHub.present(v, pw, ph);
    else v.context.drawImage(c, 0, c.height - ph, pw, ph, 0, 0, v.pixelWidth, v.pixelHeight);
    v.indicator.update(cam);
    return ssr;
  }

  /** The largest picture renderImage draws, on a side. */
  get maxImageSize(): number {
    const r = this.renderer;
    const gl = r.getContext();
    const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    return Math.min(MAX_IMAGE_SIDE, r.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number, dims[0], dims[1]);
  }

  /**
   * A picture of the model as view `id` (else the active view) shows it,
   * `width` x `height` pixels, without the selection, gizmo or axis
   * indicator. The view's vertical framing is kept; a different shape shows
   * more or less at the sides. With `transparent`, the background is left
   * out (the ground's shadow stays, partly transparent): the frame is drawn
   * twice, on black and on grey, and unmixed (see imageAlpha.ts).
   */
  async renderImage(
    id: string | null,
    width: number,
    height: number,
    transparent: boolean,
    /** false: one frame, as drawn the moment the view stops changing, before reflections settle (see the reference harness). */
    settle = true,
  ): Promise<HTMLCanvasElement> {
    const v = (id ? this.views.get(id) : null) ?? this.active;
    if (!v) throw new Error("No view to draw.");
    const max = this.maxImageSize;
    width = Math.round(width);
    height = Math.round(height);
    if (!(width >= 1 && height >= 1 && width <= max && height <= max)) throw new Error(`Images can be 1 to ${max} pixels on a side.`);
    if (width * height > MAX_IMAGE_PIXELS) throw new Error(`Images can have at most ${MAX_IMAGE_PIXELS / 1e6} million pixels.`);

    const cam = this.imageCamera(v, width, height);

    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    const ctx = out.getContext("2d")!;
    if (!transparent) {
      this.drawImageInto(ctx, cam, width, height, null, settle);
      return out;
    }
    const space = this.screenSpace ? "linear" : "srgb";
    this.drawImageInto(ctx, cam, width, height, new Color(0, 0, 0));
    const onBlack = ctx.getImageData(0, 0, width, height);
    // Let the window draw its views between the two (each draw takes a while at large sizes).
    await new Promise((resolve) => requestAnimationFrame(resolve));
    this.drawImageInto(ctx, cam, width, height, new Color(UNMIX_GREY, UNMIX_GREY, UNMIX_GREY));
    const onGrey = ctx.getImageData(0, 0, width, height);
    unmix(onBlack.data, onGrey.data, space);
    ctx.putImageData(onBlack, 0, 0);
    return out;
  }

  /**
   * The corners of these placements' boxes (LDraw space, as boundsOf): what
   * renderFramed frames. Closer to a model's outline than its bounds, so a
   * model that is mostly a baseplate, or a tower on it, fills its picture.
   */
  cornersOf(keys: readonly string[]): Vector3[] {
    const out: Vector3[] = [];
    const box = new Box3();
    for (const k of keys) {
      const at = this.placementByKey(k);
      if (!at) continue;
      at.batch.placementBox(at.index, box);
      if (box.isEmpty()) continue;
      for (let i = 0; i < 8; i++)
        out.push(new Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
    }
    return out;
  }

  /**
   * How big `points` (LDraw space, see cornersOf) show across the active
   * view, in LDraw units, with the margin renderFramed leaves: the shape
   * of their picture.
   */
  framedExtent(points: readonly Vector3[], turn: StepTurn | null = null): { width: number; height: number } {
    const v = this.active;
    if (!v || !points.length) return { width: 0, height: 0 };
    const { x, y } = this.across(this.framedAxes(v, turn), this.worldPoints(points));
    return { width: (x.max - x.min) * FRAME_MARGIN, height: (y.max - y.min) * FRAME_MARGIN };
  }

  /**
   * A picture `width` x `height` of `points` (LDraw space, see cornersOf),
   * as the active view looks at them (or, with `turn`, at the model turned
   * so: see core/document/rotstep.ts) but framed to fill the picture, on
   * white: for building instructions. The view's own camera doesn't move.
   */
  async renderFramed(points: readonly Vector3[], width: number, height: number, turn: StepTurn | null = null): Promise<HTMLCanvasElement> {
    const v = this.active;
    if (!v) throw new Error("No view to draw.");
    const max = this.maxImageSize;
    width = Math.round(width);
    height = Math.round(height);
    if (!(width >= 1 && height >= 1 && width <= max && height <= max)) throw new Error(`Images can be 1 to ${max} pixels on a side.`);
    let world = this.worldPoints(points);
    if (!world.length) {
      const b = this.modelBounds();
      world = b.isEmpty() ? [new Vector3()] : [b.min, b.max];
    }
    const cam = this.framedCamera(v, world, width / height, this.framedAxes(v, turn));
    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    // A turned model is shown without the ground (and its shadow), which would be seen from the side or below.
    const ground = this.ground.visible;
    const baseplate = this.baseplate;
    if (turn) {
      this.ground.visible = false;
      this.baseplate = false;
    }
    try {
      // On white, as a printed page is.
      this.drawImageInto(out.getContext("2d")!, cam, width, height, new Color(1, 1, 1));
    } finally {
      this.ground.visible = ground;
      this.baseplate = baseplate;
    }
    return out;
  }

  private worldPoints(points: readonly Vector3[]): Vector3[] {
    this.modelRoot.updateMatrixWorld(true);
    const m = this.modelRoot.matrixWorld;
    return points.map((p) => p.clone().applyMatrix4(m));
  }

  /**
   * Which way a framed picture looks (world space): `back` towards the
   * camera, and `up`. As view `v` does; with a turn, as it (or, absolute,
   * the front view) would at the model turned by it, which is the camera
   * turned the other way about the model.
   */
  private framedAxes(v: ModelView, turn: StepTurn | null): { back: Vector3; up: Vector3 } {
    return this.turnedAxes({ back: v.direction(), up: v.camera.up.clone() }, turn);
  }

  /**
   * Which way the model is seen (world space: `back` towards the camera,
   * and `up`) turned by `turn`, from `base` (world space), or, absolute, from
   * the front.
   */
  private turnedAxes(base: { back: Vector3; up: Vector3 }, turn: StepTurn | null): { back: Vector3; up: Vector3 } {
    this.modelRoot.updateMatrixWorld(true);
    const toWorld = new Matrix3().setFromMatrix4(this.modelRoot.matrixWorld);
    const toModel = toWorld.clone().invert();
    // LDraw's front view: from -Z, with -Y up.
    const back = turn?.absolute ? new Vector3(0, 0, -1) : base.back.clone().applyMatrix3(toModel);
    const up = turn?.absolute ? new Vector3(0, -1, 0) : base.up.clone().applyMatrix3(toModel);
    if (turn) {
      const undo = new Matrix3()
        .set(...(turn.matrix as [number, number, number, number, number, number, number, number, number]))
        .transpose();
      back.applyMatrix3(undo);
      up.applyMatrix3(undo);
    }
    return { back: back.applyMatrix3(toWorld).normalize(), up: up.applyMatrix3(toWorld).normalize() };
  }

  /** The axes of a picture looking along `axes` (right, up, and towards the camera), and where `world` (world space) spans along them. */
  private across(axes: { back: Vector3; up: Vector3 }, world: readonly Vector3[]) {
    const back = axes.back.clone();
    let right = new Vector3().crossVectors(axes.up, back);
    // Looking straight along `up`: any right will do.
    if (right.lengthSq() < 1e-8)
      right = new Vector3().crossVectors(Math.abs(back.x) < 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0), back);
    right.normalize();
    const up = new Vector3().crossVectors(back, right);
    const span = () => ({ min: Infinity, max: -Infinity });
    const x = span(),
      y = span(),
      z = span();
    for (const p of world) {
      const a = p.dot(right),
        b = p.dot(up),
        c = p.dot(back);
      x.min = Math.min(x.min, a);
      x.max = Math.max(x.max, a);
      y.min = Math.min(y.min, b);
      y.max = Math.max(y.max, b);
      z.min = Math.min(z.min, c);
      z.max = Math.max(z.max, c);
    }
    return { right, up, back, x, y, z };
  }

  /**
   * A camera looking as view `v` does, at `world` (world space), as close as
   * it can be with every point in a picture of shape `aspect`, and the
   * margin around them.
   */
  private framedCamera(
    v: ModelView,
    world: readonly Vector3[],
    aspect: number,
    axes: { back: Vector3; up: Vector3 },
  ): PerspectiveCamera | OrthographicCamera {
    const { right, up, back, x, y, z } = this.across(axes, world);
    const depth = Math.max(z.max - z.min, 1);
    if (v.orthographic) {
      const o = v.orthographicCamera.clone();
      const half = (Math.max(y.max - y.min, (x.max - x.min) / aspect, 1) / 2) * FRAME_MARGIN;
      o.top = half;
      o.bottom = -half;
      o.left = -half * aspect;
      o.right = half * aspect;
      o.zoom = 1;
      o.position
        .set(0, 0, 0)
        .addScaledVector(right, (x.min + x.max) / 2)
        .addScaledVector(up, (y.min + y.max) / 2)
        .addScaledVector(back, z.max + depth + 10);
      o.near = 0.5;
      o.far = 2 * depth + 20;
      o.up.copy(up);
      o.lookAt(o.position.clone().sub(back));
      o.updateProjectionMatrix();
      o.updateMatrixWorld();
      return o;
    }
    // Each point must be inside the view's pyramid: |a - ox| <= t (d - c) across it, with d the camera's
    // place along `back`. So d >= (max(a + t c) - min(a - t c)) / 2t, and ox is their middle; and the same up it.
    const cam = v.perspectiveCamera.clone();
    cam.aspect = aspect;
    // Through a long lens, from further off, as printed instructions are: close up, a wide one stretches the near side.
    cam.fov = Math.min(cam.fov, FRAMED_FOV);
    const ty = Math.tan((cam.fov * Math.PI) / 360) / FRAME_MARGIN;
    const tx = ty * aspect;
    let ax = -Infinity,
      bx = Infinity,
      ay = -Infinity,
      by = Infinity;
    for (const p of world) {
      const a = p.dot(right),
        b = p.dot(up),
        c = p.dot(back);
      ax = Math.max(ax, a + tx * c);
      bx = Math.min(bx, a - tx * c);
      ay = Math.max(ay, b + ty * c);
      by = Math.min(by, b - ty * c);
    }
    const d = Math.max((ax - bx) / (2 * tx), (ay - by) / (2 * ty), z.max + 1);
    cam.position
      .set(0, 0, 0)
      .addScaledVector(right, (ax + bx) / 2)
      .addScaledVector(up, (ay + by) / 2)
      .addScaledVector(back, d);
    cam.up.copy(up);
    cam.lookAt(cam.position.clone().sub(back));
    const near = d - z.max;
    cam.near = Math.max(near * 0.5, 0.5);
    cam.far = d - z.min + depth + 10;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    return cam;
  }

  /** A copy of view `v`'s camera, shaped for a picture `width` x `height` (its vertical framing kept). */
  private imageCamera(v: ModelView, width: number, height: number): PerspectiveCamera | OrthographicCamera {
    if (v.orthographic) this.keepInFront(v);
    const cam = v.camera.clone();
    const aspect = width / height;
    if (cam instanceof PerspectiveCamera) cam.aspect = aspect;
    else {
      const half = (cam.top - cam.bottom) / 2;
      const mid = (cam.left + cam.right) / 2;
      cam.left = mid - half * aspect;
      cam.right = mid + half * aspect;
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    return cam;
  }

  /**
   * Everything a path-traced reference (render/reference) needs to draw the
   * scene as this Viewer does: the parts and their copies, the light, and a
   * view's camera shaped for `width` x `height`. For development.
   */
  referenceSnapshot(id: string | null, width: number, height: number): ReferenceSnapshot {
    const v = (id ? this.views.get(id) : null) ?? this.active;
    if (!v) throw new Error("No view to draw.");
    this.modelRoot.updateMatrixWorld(true);
    return {
      parts: this.allBatches.map((b) => ({ data: b.data, placements: b.placements })),
      root: this.modelRoot.matrixWorld.clone(),
      colorOf: (code: number) => this.colorOf(code),
      sun: {
        position: this.sun.position.clone(),
        target: this.sun.target.position.clone(),
        color: this.sun.color.clone(),
        intensity: this.sun.intensity,
        radius: this.style === "realistic" ? SUN_RADIUS : 0,
      },
      environmentIntensity: this.scene.environmentIntensity,
      background: (this.scene.background as Color).clone(),
      camera: this.imageCamera(v, width, height),
      style: this.style,
    };
  }

  /**
   * Draws one frame of the scene from `cam` at `width` x `height` (device
   * pixels) on `background` (else the style's own), and copies it into `ctx`.
   * The screen-space pipeline is run until its reflections settle. The shared
   * canvas and its pixel ratio are put back afterwards.
   */
  private drawImageInto(
    ctx: CanvasRenderingContext2D,
    cam: Camera,
    width: number,
    height: number,
    background: Color | null,
    settle = true,
  ) {
    const r = this.renderer;
    // A picture has all the probes up to date, not just those near the last edit.
    if (this.probesSettleAt > 0) this.probesDirty = true;
    const ratio = r.getPixelRatio();
    const size = r.getSize(new Vector2());
    const bg = this.scene.background as Color;
    const savedBg = bg.clone();
    const ssr = new ScreenSpaceReflections();
    try {
      r.setPixelRatio(1);
      r.setSize(width, height, false);
      ssr.setSize(width, height);
      if (background) bg.copy(background);
      const frames = this.screenSpace && settle ? IMAGE_SETTLE_FRAMES : 1;
      for (let i = 0; i < frames; i++) {
        this.renderScene(cam, ssr, width, height, height);
        if (!ssr.settles) break;
      }
      const c = r.domElement;
      ctx.drawImage(c, 0, c.height - height, width, height, 0, 0, width, height);
    } finally {
      bg.copy(savedBg);
      ssr.dispose();
      r.setPixelRatio(ratio);
      r.setSize(size.x, size.y, false);
      // Every view's picture was drawn for the old camera and sizes: draw them again (the one
      // drawn straight to at once: it is the canvas just drawn on, shown as soon as the page paints).
      this.invalidate();
      renderHub.redrawDirect();
    }
  }

  /** Whether drawing goes through the screen-space pipeline (else straight to the canvas). */
  private get screenSpace(): boolean {
    // The realistic renderer always needs it (for AO).
    return this.reflections || this.style === "realistic";
  }

  /**
   * Draws the scene (no overlays) from `cam` into the bottom-left
   * `width` x `height` (CSS pixels) of the shared canvas, through `ssr`.
   */
  private renderScene(
    cam: Camera,
    ssr: ScreenSpaceReflections,
    width: number,
    height: number,
    pixelHeight: number,
    /** Whether the sky occlusion and the bounced light follow this camera's light turn (the active view's). */
    skyFollows = false,
  ) {
    const r = this.renderer;
    const orthographic = (cam as OrthographicCamera).isOrthographicCamera === true;
    this.renderCamera = cam as PerspectiveCamera | OrthographicCamera;
    r.setTransparentSort(this.transparentSort);

    // Back-to-front order for instanced transparent parts (cheap no-op if the camera hasn't moved).
    cam.updateMatrixWorld();
    this.modelRoot.updateMatrixWorld();
    this.toView.multiplyMatrices(cam.matrixWorldInverse, this.modelRoot.matrixWorld);
    const all = this.allBatches;
    for (const b of all) b.sortTransparent(this.toView);
    // Stud level of detail (also a cheap no-op while the camera is still).
    const pxScale = 0.5 * pixelHeight * cam.projectionMatrix.elements[5];
    const skipFarLines = lineUniforms.uFade.value > 0;
    for (const b of all) b.updateLod(this.toView, pxScale, this.studLod, skipFarLines, orthographic);
    lineUniforms.uViewportHeight.value = pixelHeight;

    if (this.lightFollowsView) {
      this.turnLight(this.turnOf(cam));
      if (skyFollows) this.turnSky();
    }

    r.setViewport(0, 0, width, height);
    ssr.reflections = this.reflections;
    // Depth of field is a lens effect: an orthographic view has no lens.
    ssr.dof.enabled = this.depthOfField && this.style === "realistic" && !orthographic;
    ssr.dof.focus.copy(this.focusPoint);
    ssr.dof.strength = this.pipeline.dofStrength;
    ssr.dof.tilt = this.pipeline.dofTilt;
    ssr.bloom.enabled = this.bloom && this.style === "realistic";
    ssr.bloom.strength = this.pipeline.bloomStrength;
    ssr.maxDistance = this.pipeline.maxDistance;
    ssr.aoStrength = this.pipeline.aoStrength;
    ssr.subsurface = this.style === "realistic" ? realisticUniforms.uSubsurface.value : 0;
    this.updateSunShadow();
    this.updateSunFilter();
    this.ensurePartOcclusion();
    ssr.skyProbes = this.skySource === "probes";
    ssr.bounce = this.bounceOn;
    ssr.skyStrength = (ssr.skyProbes ? this.updateProbes(skyFollows || !this.lightFollowsView) : this.updateSky()) ? 1 : 0;
    probeUniforms.uProbesOn.value = ssr.skyProbes && ssr.skyStrength > 0 ? 1 : 0;
    this.updateSolid();
    if (this.screenSpace) ssr.render(r, this.scene, cam);
    else {
      gbufferUniforms.uGHardEdges.value = 0; // the canvas is multisampled
      r.render(this.scene, cam);
    }
  }

  /**
   * Draws the model from the sky again if it changed (realistic style only),
   * once changes have paused for SKY_SETTLE ms: on a large model it takes a
   * noticeable moment (~130 ms for pyramid50), so during a drag the shading
   * stays as it was and catches up when the drag stops. While the sky turns
   * with the view, the rough sky (a quarter of the directions) keeps up in
   * the meantime, so what changes when it settles is only the detail.
   * Whether sky occlusion is on.
   */
  private updateSky(): boolean {
    if (this.style !== "realistic" || !this.skyShading) return false;
    const sphere = this.modelSphere();
    if (sphere.isEmpty()) return false;
    const now = performance.now();
    if (this.skyDirty && (this.sky === null || now - this.skyChangedAt >= SKY_SETTLE)) {
      this.sky ??= new SkyOcclusion();
      this.sky.update(this.renderer, this.scene, sphere.center, sphere.radius, skyRadiance, this.skyTurn);
      this.skyDirty = false;
      this.skyTurning = false;
      this.invalidate();
    } else if (this.skyDirty) {
      const rough = this.skyRough;
      if (this.sky && this.skyTurning && now - rough.at >= rough.every) {
        this.sky.update(this.renderer, this.scene, sphere.center, sphere.radius, skyRadiance, this.skyTurn, true);
        const done = performance.now();
        rough.every = Math.max(SKY_ROUGH_EVERY, 4 * (done - now));
        rough.at = done;
      }
      this.invalidate(); // keep drawing until it is redrawn
    }
    return this.sky !== null;
  }

  /**
   * Brings the sky probes up to date with the volume (realistic style
   * only), in this frame: there is no settling afterwards. Whether sky
   * occlusion is on.
   */
  /**
   * Probes and bounced light replaced (the volume was made anew), disposed a
   * moment later: their shaders stay compiled until the new ones (the same
   * code) have been drawn with, so three reuses the programs rather than
   * compiling them again.
   */
  private retired: { item: { dispose(): void }; at: number }[] = [];

  private retire(item: { dispose(): void }) {
    this.retired.push({ item, at: performance.now() + RETIRE_MS });
  }

  private disposeRetired(all = false) {
    const now = performance.now();
    this.retired = this.retired.filter((r) => {
      if (!all && r.at > now) return true;
      r.item.dispose();
      return false;
    });
  }

  /** The volume changed in model-space box `lo`..`hi`: the probes near it now, the rest later (see probesNear). */
  private probesChanged(box: { lo: number[]; hi: number[] }) {
    const n = this.probesNear;
    this.probesNear = n ? { lo: n.lo.map((v, a) => Math.min(v, box.lo[a])), hi: n.hi.map((v, a) => Math.max(v, box.hi[a])) } : box;
    this.probesSettleAt = performance.now() + PROBE_SETTLE_MS;
    if (this.probesTimer !== null) clearTimeout(this.probesTimer);
    this.probesTimer = setTimeout(() => {
      this.probesTimer = null;
      this.invalidate();
    }, PROBE_SETTLE_MS + 10);
  }

  /** `lead`: the bounced light may follow this view's light (see updateBounce). */
  private updateProbes(lead = true): boolean {
    if (this.retired.length) this.disposeRetired();
    if (this.style !== "realistic" || !this.skyShading) return false;
    const view = this.volume?.view;
    if (!view) return false;
    if (this.probes?.view !== view) {
      if (this.probes) this.retire(this.probes);
      this.probes = new SkyProbes(this.renderer, view);
      this.probesDirty = true;
    }
    if (!this.probesDirty && this.probesSettleAt > 0 && performance.now() >= this.probesSettleAt) this.probesDirty = true;
    if (this.probesDirty) {
      this.probes.update(this.renderer, this.probeWait);
      this.probesDirty = false;
      this.probesNear = null;
      this.probesSettleAt = 0;
    } else if (this.probesNear) {
      this.probes.update(this.renderer, this.probeWait, this.probesNear);
      this.probesNear = null;
      if (!this.probes.lastNear) this.probesSettleAt = 0;
    }
    this.modelRoot.updateMatrixWorld();
    this.probes.bind(this.modelRoot.matrixWorld, this.skyUp);
    probeUniforms.uSkyTable.value = this.skyTable;
    this.updateBounce(this.probes, lead);
    return true;
  }

  /**
   * Light bounced between parts (see BounceLight): worked out again when the model or the
   * light changes. 'key' is the light shown, 'pending' the light being worked out over frames
   * (spread), 'traced' the sky probes' tracing it was worked out with.
   */
  private bounce: { light: BounceLight; key: string; pending: string; traced: number } | null = null;
  private bounceOn = true;
  private bounceUpdates: BounceUpdates = "spread";
  /** The studio's irradiance (studioIrradiance), worked out the first time it is needed. */
  private studioSh: Float32Array | null = null;

  /**
   * `lead`: work it out for this view's light. With the light following the view, each view
   * turns it its own way; the bounced light follows the active view's only (the others show
   * that too), or the views would keep working it out for one another's.
   */
  private updateBounce(probes: SkyProbes, lead = true) {
    if (!this.bounceOn) return;
    const coarse = this.bounceUpdates === "coarse";
    if (this.bounce?.light.probes !== probes || this.bounce.light.coarse !== coarse) {
      if (this.bounce) this.retire(this.bounce.light);
      this.bounce = { light: new BounceLight(this.renderer, probes, coarse), key: "", pending: "", traced: -1 };
    }
    if (!lead && this.bounce?.light.probes === probes && this.bounce.traced >= 0) {
      this.bounce.light.bind();
      return;
    }
    const lighting = this.bounceLighting();
    const key = [
      ...lighting.sunDirection.toArray(),
      ...lighting.sunColour.toArray(),
      lighting.sunTan,
      ...lighting.modelToStudio.elements,
      lighting.ground?.y ?? "-",
      ...(lighting.ground?.colour.toArray() ?? []),
      this.scene.environmentIntensity,
    ]
      .map((v) => (typeof v === "number" ? v.toFixed(5) : v))
      .join(",");
    const b = this.bounce;
    if (b.traced !== probes.traced || (key !== b.key && this.bounceUpdates !== "spread")) {
      // The model changed (or it is worked out whole): now. Only near the change, if that is all
      // that changed since (the probes were traced just there: the rest follows when they all are).
      const near = b.traced === probes.traced - 1 && key === b.key ? probes.lastNear : null;
      b.light.update(this.renderer, lighting, this.probeWait, near);
      b.key = key;
      b.traced = probes.traced;
    } else if (key !== b.key && !b.light.spreading) {
      // Only the light turned: over the next frames (frame() does each share), the light so far shown till then.
      b.light.spread(lighting);
      b.pending = key;
    }
    this.bounce.light.bind();
  }

  /** The scene's light, in model space, for BounceLight. */
  private bounceLighting(): BounceLighting {
    const toModel = this.modelRoot.matrixWorld.clone().invert();
    const sunDirection = this.sun.position.clone().sub(this.sun.target.position).normalize().transformDirection(toModel);
    const c = this.sun.color;
    const sunColour = new Vector3(c.r, c.g, c.b).multiplyScalar(this.sun.intensity);
    this.studioSh ??= studioIrradiance(REALISTIC_LOOK);
    const studio = this.studioSh.map((v) => v * this.scene.environmentIntensity);
    // Studio space is world space turned back by the light's turn (the environment's rotation).
    const toStudio = new Matrix4().makeRotationFromQuaternion(this.lightTurn.clone().invert()).multiply(this.modelRoot.matrixWorld);
    const modelToStudio = new Matrix3().setFromMatrix4(toStudio);
    let ground: BounceLighting["ground"] = null;
    const plate = this.groundShown ? this.groundBatches[0]?.placements[0] : undefined;
    if (plate) {
      const rgb = this.colorOf(plate.color).rgb;
      ground = { y: plate.matrix.elements[13], colour: new Vector3(...rgb) };
    }
    return { sunDirection, sunColour, sunTan: Math.tan(SUN_RADIUS), studio, modelToStudio, ground };
  }

  /** Adds light bounced between parts, or not (for development: to compare). */
  setBounceLight(on: boolean) {
    this.bounceOn = on;
    this.resetHistory();
  }

  /** How the bounced light keeps up when the light turns (see BounceUpdates). */
  setBounceUpdates(mode: BounceUpdates) {
    if (mode === this.bounceUpdates) return;
    this.bounceUpdates = mode;
    this.bounce?.light.dispose();
    this.bounce = null;
    this.invalidate();
  }

  /** The bounce passes' last time, ms (with probeInfo(true), the GPU's whole time). */
  bounceInfo() {
    return this.bounce ? { ms: this.bounce.light.ms } : null;
  }

  /**
   * Points the reflections at the model's light in the brick grid (realistic style, with
   * bounced light: BounceLight's), for what the screen can't show them.
   */
  private updateSolid() {
    const u = solidUniforms;
    const v = this.volume?.view;
    const light = this.style === "realistic" && this.bounceOn ? this.bounce?.light : undefined;
    u.uSolid.value = v && light ? 1 : 0;
    if (!v || !light) return;
    const vol = v.volume;
    u.tSolid.value = light.radianceTexture;
    u.tSolidFill.value = v.texture;
    u.uSolidOrigin.value.set(...vol.origin);
    u.uSolidInvExtent.value.set(1 / (vol.dims[0] * vol.cell[0]), 1 / (vol.dims[1] * vol.cell[1]), 1 / (vol.dims[2] * vol.cell[2]));
    u.uSolidCell.value.set(...vol.cell);
    this.modelRoot.updateMatrixWorld();
    u.uSolidWorldToModel.value.copy(this.modelRoot.matrixWorld).invert();
    const plate = this.groundShown ? this.groundBatches[0]?.placements[0] : undefined;
    u.uSolidGround.value = plate ? 1 : 0;
    u.uSolidGroundY.value = plate?.matrix.elements[13] ?? 0;
  }

  /**
   * Points the soft sun (see sunShadow.ts) at the volume, in the realistic
   * style; elsewhere, or with no volume, shadows are as three.js draws them.
   */
  private updateSunShadow() {
    const u = sunShadowUniforms;
    const v = this.volume?.view;
    if (this.style !== "realistic" || !this.softSun || !v) {
      u.uSunTan.value = 0;
      return;
    }
    const vol = v.volume;
    u.tSunVolume.value = v.texture;
    u.uSunVolumeOrigin.value.set(...vol.origin);
    u.uSunVolumeInvExtent.value.set(1 / (vol.dims[0] * vol.cell[0]), 1 / (vol.dims[1] * vol.cell[1]), 1 / (vol.dims[2] * vol.cell[2]));
    u.uSunCell.value.set(...vol.cell);
    this.modelRoot.updateMatrixWorld();
    u.uSunWorldToModel.value.copy(this.modelRoot.matrixWorld).invert();
    u.uSunTan.value = Math.tan(SUN_RADIUS);
  }

  /** What the transparent parts let through of the sun (see sunShadow.ts), drawn from the sun each frame. */
  private sunFilter: { target: WebGLRenderTarget; camera: OrthographicCamera } | null = null;

  /**
   * Draws the transparent parts from the sun into the sun's filter (realistic style, with
   * shadows): what they let through of its light, and how far from it the nearest is. The
   * same camera as the sun's shadow map, at half its resolution (the colour is soft anyway).
   */
  private updateSunFilter() {
    const u = sunShadowUniforms;
    const pairs = [...this.realisticTransparent.values(), this.realisticTransparentInstanced];
    const any = this.allBatches.some((b) => (b.whole?.count ?? 0) + (b.glass?.count ?? 0) > 0);
    if (this.style !== "realistic" || !this.sun.castShadow || !any) {
      u.uSunFilterOn.value = 0;
      return;
    }
    if (!this.sunFilter) {
      const target = new WebGLRenderTarget(2048, 2048, {
        type: HalfFloatType,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
        depthBuffer: false,
      });
      const camera = new OrthographicCamera();
      camera.layers.set(SUN_FILTER_LAYER);
      camera.userData.unordered = true; // the order doesn't matter here (see triangleOrder.ts)
      this.sunFilter = { target, camera };
    }
    const { target, camera } = this.sunFilter;
    const shadow = this.sun.shadow;
    shadow.updateMatrices(this.sun);
    camera.copy(shadow.camera);
    camera.layers.set(SUN_FILTER_LAYER);
    camera.updateMatrixWorld();

    const r = this.renderer;
    const background = this.scene.background;
    const clear = r.getClearColor(new Color());
    const clearAlpha = r.getClearAlpha();
    const autoUpdate = r.shadowMap.autoUpdate;
    const before = r.getRenderTarget();
    for (const m of pairs) {
      m[0].visible = m[1].visible = false;
      m[2].visible = true;
    }
    this.scene.background = null;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(target);
    r.setClearColor(0xffffff, 1); // all light through, nothing near
    r.clear(true, false, false);
    r.render(this.scene, camera);
    r.setRenderTarget(before);
    r.setClearColor(clear, clearAlpha);
    r.shadowMap.autoUpdate = autoUpdate;
    this.scene.background = background;
    for (const m of pairs) {
      m[0].visible = m[1].visible = true;
      m[2].visible = false;
    }
    u.tSunFilter.value = target.texture;
    u.uSunFilterOn.value = 1;
  }

  /** Each part's own occlusion field and the material that draws the part with it (realistic style). */
  private readonly partOcclusion = new Map<string, { field: PartOcclusion | null; material: Material | null }>();
  private occlusionBaker: PartOcclusionBaker | null = null;
  /** Whether parts are shaded by their own occlusion (else by screen-space ambient occlusion). */
  private partOcclusionOn = true;

  /**
   * Gives every part drawn (the model's and the ground's, not studs) its own
   * occlusion, worked out the first time the part is drawn in the realistic
   * style, before the frame: the first frame it is in is already right.
   */
  private ensurePartOcclusion() {
    if (this.style !== "realistic" || !this.partOcclusionOn) return;
    for (const b of [...this.batches, ...this.groundBatches]) {
      if (b.hasOwnMaterial) continue;
      // (By shape: a texmapped copy's is its part's.)
      const shape = shapeOf(b.data);
      let entry = this.partOcclusion.get(shape);
      if (!entry) {
        this.occlusionBaker ??= new PartOcclusionBaker();
        const field = this.occlusionBaker.bake(this.renderer, this.partGrid(b.data));
        entry = { field, material: field ? createRealisticOpaqueMaterial(partOcclusionUniforms(field)) : null };
        this.partOcclusion.set(shape, entry);
      }
      if (entry.material) b.setOwnMaterial(entry.material);
    }
  }

  private forgetPartOcclusion() {
    for (const b of [...this.batches, ...this.groundBatches]) b.setOwnMaterial(null);
    for (const { field, material } of this.partOcclusion.values()) {
      field?.dispose();
      material?.dispose();
    }
    this.partOcclusion.clear();
  }

  /** Shades parts by their own occlusion, or (off) by screen-space ambient occlusion: for development, to compare the two. */
  setPartOcclusion(on: boolean) {
    this.partOcclusionOn = on;
    if (!on) for (const b of [...this.batches, ...this.groundBatches]) b.setOwnMaterial(null);
    this.applyLighting();
    this.resetHistory();
  }

  /** Whether the sun is a disc (soft shadows sized by it) rather than a point. */
  private softSun = true;

  /** The sun as a disc or a point (for development: to compare the two). */
  setSoftSun(on: boolean) {
    this.softSun = on;
    this.invalidate();
  }

  /** Wait for the GPU when tracing the probes, so probeInfo's time is the whole of it (for measuring). */
  private probeWait = false;

  /** Where the sky occlusion comes from (for development: to compare the two). */
  setSkySource(source: "probes" | "atlas") {
    this.skySource = source;
    this.skyDirty = true;
    this.resetHistory();
  }

  /** The sky probes' grid and the time they last took (for development); `wait`: time the GPU's whole work from now on. */
  probeInfo(wait?: boolean) {
    if (wait !== undefined) this.probeWait = wait;
    const p = this.probes;
    return p ? { dims: [...p.dims], stride: p.stride, ms: p.ms, traced: p.traced } : null;
  }

  /** The axis indicator's brick, in the view's top-right corner, turned as the view's camera is. */
  private drawIndicator(v: ModelView) {
    const stage = this.indicatorStage;
    if (this.indicatorMode === "off" || !stage?.current || v.width < INDICATOR_SIZE * 2) return;
    const r = this.renderer;
    const k = this.drawScale;
    const size = INDICATOR_SIZE;
    r.setViewport((v.width - size - INDICATOR_MARGIN) * k, (v.height - size - INDICATOR_MARGIN) * k, size * k, size * k);
    r.clearDepth();
    const ic = this.indicatorCamera;
    const centre = stage.centre();
    const radius = stage.current.box.getSize(new Vector3()).length() / 2;
    ic.quaternion.copy(v.camera.quaternion);
    ic.position.copy(centre).add(new Vector3(0, 0, radius * 4).applyQuaternion(ic.quaternion));
    // The brick fills the middle of the square, leaving the outer part for the axis ends.
    const half = radius / 0.62;
    Object.assign(ic, { left: -half, right: half, top: half, bottom: -half, near: radius, far: radius * 8, zoom: 1 });
    ic.updateProjectionMatrix();
    ic.updateMatrixWorld();
    stage.render(r, ic);
    r.setViewport(0, 0, v.width * k, v.height * k);
  }

  /** Builds the indicator's brick once its geometry (and its studs') is loaded. */
  private buildIndicator() {
    if (this.indicatorModel) return;
    const data = this.partData.get(INDICATOR_PART);
    if (!data || [...data.studs.kind].some((k) => !this.studKinds[k])) return;
    this.indicatorModel = assemblePart(data, this.studKinds, (c) => this.colors.get(c));
    this.indicatorStage ??= new PartStage(this.renderer);
    this.indicatorStage.show(this.indicatorModel, this.colorOf(4));
    this.invalidate();
  }

  /** Copies currently drawn at full detail, with Fast-Draw studs, and without studs. */
  /** Studs drawn with the logo, at full detail, with 8 segments, and hidden (too far away). */
  lodCounts(): [number, number, number, number] {
    const out = [0, 0, 0, 0];
    this.studs?.lodCounts(out);
    // The editor has no logo level: those copies are at full detail.
    if (this.style === "editor") {
      out[1] += out[0];
      out[0] = 0;
    }
    return out as [number, number, number, number];
  }

  /** Draw distant studs with fewer segments, and the farthest not at all. */
  setStudLod(on: boolean) {
    this.studLod = on;
    this.invalidate();
  }

  setReflections(on: boolean) {
    this.reflections = on;
    this.resetHistory();
  }

  /** Draw a view smaller while it moves (turning, dragging), and at full size once it stops. */
  setMotionResolution(on: boolean) {
    this.motionResolution = on;
    this.invalidate();
  }

  /** Trace reflections (and the editor's ambient occlusion) at half the width and height. */
  setHalfReflections(on: boolean) {
    this.halfReflections = on;
    this.resetHistory();
  }

  /** Blur depth of field at half the width and height. */
  setHalfDepthOfField(on: boolean) {
    this.halfDof = on;
    this.invalidate();
  }

  /**
   * How the screen-space pipeline keeps its G-buffer: multisampling, 8-bit targets, three targets
   * in place of four, and edge smoothing after. Lighter is quicker, and a little rougher.
   */
  setGBuffer(o: Partial<GBufferOptions>) {
    this.gbuffer = { ...this.gbuffer, ...o };
    this.resetHistory();
  }

  /** Whether a view shown alone in the window is drawn straight to (else its picture is copied into its canvas, which tests read). */
  setDirectDraw(on: boolean) {
    renderHub.directDraw = on;
  }

  colorOf(code: number): ColorDef {
    return resolveColor(this.colors, code);
  }

  private transparentMaterial(c: ColorDef, printed = false): Material | Material[] {
    const key = `${c.code}@${c.alpha}`;
    if (this.style === "realistic") {
      let pair = this.realisticTransparent.get(key);
      if (!pair) this.realisticTransparent.set(key, (pair = createRealisticTransparentMaterial(c)));
      return pair;
    }
    if (printed) {
      // (The ink's depth first, then the plastic: see inkDepth. The geometry's groups give each a pass.)
      let pair = this.printedTransparent.get(key);
      if (!pair) this.printedTransparent.set(key, (pair = [createTransparentInkMaterial(c), this.transparentMaterial(c) as Material]));
      return pair;
    }
    let m = this.transparentMaterials.get(key);
    if (!m) this.transparentMaterials.set(key, (m = createTransparentMaterial(c)));
    return m;
  }

  get renderStyle(): RenderStyle {
    return this.style;
  }

  /** Switches between the editor and realistic renderers. */
  setRenderStyle(style: RenderStyle) {
    if (style === this.style) return;
    this.style = style;
    for (const b of [...this.modelBatches, ...this.groundAll]) b.applyStyle();
    this.applyGround();
    this.applyLines();
    this.applyLighting();
    this.placeSun();
    this.resetHistory();
    // Compile the new materials now rather than stalling the next frame.
    this.renderer.compile(this.scene, this.camera);
  }

  /** Sky shading (realistic renderer): hollows and overhangs darkened by how little sky they see. */
  setSkyShading(on: boolean) {
    if (on === this.skyShading) return;
    this.skyShading = on;
    this.skyDirty = true; // the model may have changed while it was off
    this.invalidate();
  }

  /** Subsurface scattering in light-coloured plastic (realistic renderer). */
  setSubsurface(on: boolean) {
    realisticUniforms.uSubsurface.value = on ? 1 : 0;
    this.resetHistory();
  }

  /** How cloudy transparent plastic is (realistic renderer): 0 = perfectly clear. */
  setCloudiness(amount: number) {
    realisticUniforms.uCloudiness.value = amount;
    this.resetHistory();
  }

  /** Back-lit transmission through thin walls (part of subsurface scattering; needs shadows). */
  setTransmission(on: boolean) {
    realisticUniforms.uTransmission.value = on ? 1 : 0;
    this.resetHistory();
  }

  /** Per-copy colour variation (realistic renderer): 0 = exact LDraw colours, 1 = subtle. */
  setColorVariation(amount: number) {
    this.colorVariation = amount;
    this.invalidate();
    if (this.style === "realistic") for (const b of [...this.modelBatches, ...this.groundAll]) b.refreshColours();
  }

  /** The sun's brightness in the realistic renderer: 1 = the original soft light, 2 = bright sunshine. */
  setSunBrightness(k: number) {
    this.pipeline.sunBrightness = k;
    this.applyLighting();
    this.invalidate();
  }

  /** Bloom on highlights (realistic renderer). */
  setBloom(on: boolean) {
    this.bloom = on;
    this.invalidate();
  }

  /** Bloom amount: 0 = none, 1 = default, 3 = very strong. */
  setBloomStrength(strength: number) {
    this.pipeline.bloomStrength = strength;
    this.invalidate();
  }

  /** Tilt-shift depth of field for the realistic renderer. Click a part to focus on it. */
  get depthOfFieldOn(): boolean {
    return this.depthOfField;
  }

  setDepthOfField(on: boolean) {
    this.depthOfField = on;
    this.invalidate();
  }

  /** Blur amount: 0 = none, 1 = miniature-like, 2 = very shallow. */
  setDofStrength(strength: number) {
    this.pipeline.dofStrength = strength;
    this.invalidate();
  }

  /** Tilt of the plane of focus, degrees about the screen's horizontal axis. */
  setDofTilt(degrees: number) {
    this.pipeline.dofTilt = (degrees * Math.PI) / 180;
    this.invalidate();
  }

  /** Environment, sun, shadows and AO for the current style. */
  private applyLighting() {
    const realistic = this.style === "realistic";
    this.scene.environment = this.environments[this.style];
    (this.scene.background as Color).set(realistic ? 0xe6e1d9 : 0xeef1f5);
    this.scene.environmentIntensity = realistic ? 0.6 : 0.75;
    this.sun.color.setRGB(...((realistic ? [1.0, 0.9, 0.76] : [1, 1, 1]) as [number, number, number]));
    // The realistic sun's specular highlights pass display white (and bloom) from about 1.5 up.
    this.sun.intensity = realistic ? 2.4 * this.pipeline.sunBrightness : 1.6;
    this.sun.shadow.radius = realistic ? 6 : 3;
    // The wider soft-shadow filter needs more bias, or curved studs show acne stripes.
    this.sun.shadow.normalBias = realistic ? 1.2 : 0.5;
    realisticUniforms.uShadowNormalBias.value = this.sun.shadow.normalBias;
    (this.ground.material as ShadowMaterial).opacity = realistic ? 0.3 : 0.18;
    // The realistic style's occlusion is each part's own (see ensurePartOcclusion), not screen-space.
    this.pipeline.aoStrength = realistic && !this.partOcclusionOn ? 1 : 0;
  }

  private applyLines() {
    const realistic = this.style === "realistic";
    for (const b of this.allBatches) b.setLinesVisible(this.showEdges && !realistic, this.showConditional && !realistic);
  }

  // -------------------------------------------------------------------------

  setColors(colors: ColorDef[]) {
    for (const c of colors) this.colors.set(c.code, c);
    this.invalidate();
  }

  /** Geometry from the worker. Stud kinds keep the worker's indices. */
  addGeometry(parts: PartGeometryData[], studKinds: { kind: number; data: PartGeometryData }[]) {
    for (const p of parts) {
      const was = this.partLayers.get(p.name);
      const layers = layersOfPart(p);
      holdLayers(layers);
      if (was) releaseLayers(was);
      this.partLayers.set(p.name, layers);
      this.partData.set(p.name, p);
      this.markUsed(p.name);
    }
    for (const k of studKinds) {
      this.studKinds[k.kind] = k.data;
      this.kindBoxes[k.kind] = new Box3().setFromArray(k.data.positions);
    }
    this.buildIndicator();
  }

  /**
   * Drops everything drawn and every part's geometry (the library changed).
   * Stud kinds start again from 0, as they do in a new worker.
   */
  forgetGeometry() {
    this.clear();
    this.releaseAllLayers();
    this.partData.clear();
    this.unused.clear();
    this.studKinds.length = 0;
    this.partGrids.clear();
    this.forgetPartOcclusion();
    this.kindBoxes.length = 0;
  }

  hasGeometry(part: string): boolean {
    return this.partData.has(part);
  }

  /**
   * The parts the document has copies of (drawn or hidden), and those it
   * draws them from: their geometry is kept. Any other part's goes once it
   * is among the oldest of more than KEEP_UNUSED nothing uses (see dropUnused).
   */
  setWanted(parts: Iterable<string>) {
    const was = this.wanted;
    this.wanted = new Set(parts);
    for (const p of was) if (!this.wanted.has(p)) this.markUsed(p);
    for (const p of this.wanted) this.unused.delete(p);
    this.dropUnused();
  }

  /** Whether anything draws or wants a part's geometry (the model, the ground, the indicator). */
  private inUse(part: string): boolean {
    return (
      part === INDICATOR_PART ||
      this.wanted.has(part) ||
      this.batchByPart.has(part) ||
      this.groundBatches.some((b) => b.group.name === part)
    );
  }

  /** A part's use may have changed: if nothing uses it, it is the most recently unused. */
  private markUsed(part: string) {
    this.unused.delete(part);
    if (this.partData.has(part) && !this.inUse(part)) this.unused.add(part);
  }

  /** Drops the geometry of the parts unused longest, past KEEP_UNUSED (kept a while: undo, a part put back). */
  private dropUnused() {
    for (const part of this.unused) {
      if (this.unused.size <= KEEP_UNUSED) break;
      this.unused.delete(part);
      if (this.inUse(part)) continue;
      const data = this.partData.get(part);
      this.partData.delete(part);
      releaseLayers(this.partLayers.get(part) ?? []);
      this.partLayers.delete(part);
      // What goes by shape goes with the last part of that shape.
      const shape = data ? shapeOf(data) : part;
      if ([...this.partData.values()].some((d) => shapeOf(d) === shape)) continue;
      this.partGrids.delete(shape);
      const occlusion = this.partOcclusion.get(shape);
      if (occlusion) {
        occlusion.field?.dispose();
        occlusion.material?.dispose();
        this.partOcclusion.delete(shape);
      }
    }
  }

  private releaseAllLayers() {
    for (const layers of this.partLayers.values()) releaseLayers(layers);
    this.partLayers.clear();
  }

  /** A part's full model (mesh with its studs, in part space), for export; undefined if its geometry isn't loaded. */
  partModel(part: string): PartModel | undefined {
    const data = this.partData.get(part);
    return data ? assemblePart(data, this.studKinds, (c) => this.colors.get(c)) : undefined;
  }

  /** A part's description from its file ("Brick  2 x  4"), if its geometry is loaded. */
  partDescription(part: string): string | undefined {
    return this.partData.get(part)?.description;
  }

  /**
   * The studs other parts go on (PartGeometryData.connectors), as LDraw
   * transforms in part space: origin at the stud's base, -Y along it. Empty if
   * its geometry isn't loaded.
   */
  partStuds(part: string): number[][] {
    return transforms(this.partData.get(part)?.connectors);
  }

  /**
   * The tubes under a part (PartGeometryData.tubes), as LDraw transforms in
   * part space, as drawn. Empty if its geometry isn't loaded.
   */
  partTubes(part: string): number[][] {
    return transforms(this.partData.get(part)?.tubes);
  }

  /** A part's open studs (PartGeometryData.openStuds), as partStuds gives studs. Empty if its geometry isn't loaded. */
  partOpenStuds(part: string): number[][] {
    return transforms(this.partData.get(part)?.openStuds);
  }

  /** The pegs under a part (PartGeometryData.pegs), as partTubes gives tubes. Empty if its geometry isn't loaded. */
  partPegs(part: string): number[][] {
    return transforms(this.partData.get(part)?.pegs);
  }

  /** A part's Duplo studs (PartGeometryData.duploStuds), as partStuds gives studs. Empty if its geometry isn't loaded. */
  partDuploStuds(part: string): number[][] {
    return transforms(this.partData.get(part)?.duploStuds);
  }

  /**
   * Where a flexible part's end can go on a part beyond its studs
   * (PartGeometryData.ports): pin holes, axle holes, pneumatic nozzles, axles, bars, pins. Empty
   * if its geometry isn't loaded.
   */
  partPorts(part: string): Port[] {
    const p = this.partData.get(part)?.ports;
    return p ? unpackPorts(p) : [];
  }

  /** A part's vertices (part space, as PartGeometryData.positions: studs not among them), or null if its geometry isn't loaded. */
  partPositions(part: string): Float32Array | null {
    return this.partData.get(part)?.positions ?? null;
  }

  /** A part's solid as fine cells, studs included (see partGrid.ts), or null if its geometry isn't loaded. */
  partSolid(part: string): PartGrid | null {
    const data = this.partData.get(part);
    return data ? this.partGrid(data) : null;
  }

  /** A part's collision shape (PartGeometryData.collision), or null if its geometry isn't loaded. */
  partShape(part: string): Float32Array | null {
    return this.partData.get(part)?.collision ?? null;
  }

  /** Part-space bounds of a part, studs included (empty if its geometry isn't loaded). */
  partBounds(part: string): Box3 {
    const data = this.partData.get(part);
    if (!data) return new Box3();
    return new Box3().setFromArray(data.positions).union(studBounds(data, this.kindBoxes));
  }

  private newBatch(name: string, placements: Placement[], capacity: number): PartBatch {
    const data = this.partData.get(name)!;
    const batch = new PartBatch(data, placements, this.ctx, studBounds(data, this.kindBoxes), capacity);
    batch.group.name = name;
    return batch;
  }

  /**
   * Sets the copies of the given parts (an empty list removes the part).
   * Parts whose batch can hold the new list only rewrite their instance
   * buffers and studs; others get a new batch with room to grow. Returns the
   * time taken (ms).
   */
  syncParts(changes: Map<string, Placement[]>): number {
    const t0 = performance.now();
    let structural = false;
    const rebuilt: PartBatch[] = [];
    for (const [name, list] of changes) {
      const old = this.batchByPart.get(name);
      if (list.length === 0 || !this.partData.has(name)) {
        if (old) {
          this.modelRoot.remove(old.group);
          old.dispose();
          this.batchByPart.delete(name);
          structural = true;
        }
        continue;
      }
      if (old && old.canHold(list)) {
        old.placements.length = 0;
        for (const p of list) old.placements.push(p); // (no spread: can be 100k+)
        old.rebuild();
        rebuilt.push(old);
        continue;
      }
      if (old) {
        this.modelRoot.remove(old.group);
        old.dispose();
      }
      const batch = this.newBatch(name, list, old ? Math.ceil(list.length * 1.5) + 4 : list.length);
      this.batchByPart.set(name, batch);
      this.modelRoot.add(batch.group);
      structural = true;
    }
    this.batches = [...this.batchByPart.values()];
    if (structural) this.rebuildStuds();
    else if (this.studs && !rebuilt.every((b) => this.studs!.sync(b))) {
      // A stud kind ran out of room (copies added): new studs, with room to grow.
      this.rebuildStuds(0.5);
      structural = true;
    }
    if (structural) {
      this.applyLines();
      this.renderer.compile(this.scene, this.camera);
    }
    this.keyIndex = null;
    this.setSelection(this.selectedKeys);
    this.scheduleTieLevels();
    this.applyGround();
    this.fitScene();
    this.updateVolume(changes);
    if (this.volumeShown) for (const b of this.modelBatches) b.group.visible = false;
    this.resetHistory();
    for (const name of changes.keys()) this.markUsed(name);
    this.dropUnused();
    return performance.now() - t0;
  }

  /** New studs for every part (`spare`: room to grow, see Studs). */
  private rebuildStuds(spare = 0) {
    if (this.studs) {
      for (const b of this.studs.batches) this.modelRoot.remove(b.group);
      this.studs.dispose();
    }
    this.studs = new Studs(this.studKinds, this.batches, this.ctx, spare);
    for (const b of this.studs.batches) this.modelRoot.add(b.group);
  }

  /** A part's fine cells, studs included (see partGrid.ts), made the first time they are asked for. */
  private partGrid(data: PartGeometryData): PartGrid {
    const shape = shapeOf(data);
    let g = this.partGrids.get(shape);
    if (!g) this.partGrids.set(shape, (g = voxelizePart(data, data.studs, this.studKinds)));
    return g;
  }

  /**
   * Brings the brick-grid volume up to date with `changes` (part -> its
   * copies now): copies whose matrix changed are taken out and stamped
   * again, gone ones taken out. Made anew if there is none yet or the model
   * has outgrown it.
   */
  private updateVolume(changes: Map<string, Placement[]>) {
    const t0 = performance.now();
    if (!this.volume || this.volume.view.volume.overflowed) this.rebuildVolume(!!this.volume);
    else {
      const { view, stamped } = this.volume;
      const v = view.volume;
      for (const [name, list] of changes) {
        const data = this.partData.get(name);
        const seen = new Set<string>();
        for (const p of list) {
          if (p.key === undefined || !data) continue;
          seen.add(p.key);
          const was = stamped.get(p.key);
          const m = p.matrix.elements;
          const rgb = this.stampColour(p.color);
          if (was && was.part === name && sameMatrix(was.m, m) && sameRgb(was.rgb, rgb)) continue;
          if (was) v.stamp(was.shape, this.partGrids.get(was.shape)!, was.m, -1, was.rgb);
          const shape = shapeOf(data);
          v.stamp(shape, this.partGrid(data), m, 1, rgb);
          stamped.set(p.key, { part: name, shape, m: Float32Array.from(m), rgb: [...rgb] });
        }
        for (const [key, was] of stamped) {
          if (was.part !== name || seen.has(key)) continue;
          v.stamp(was.shape, this.partGrids.get(was.shape)!, was.m, -1, was.rgb);
          stamped.delete(key);
        }
      }
      if (v.overflowed) this.rebuildVolume(true);
      else {
        const changed = view.update(this.renderer);
        if (changed) this.probesChanged(changed);
      }
    }
    this.volumeMs = performance.now() - t0;
  }

  /**
   * A colour as the volume takes it: linear rgb, metalness (see
   * BrickVolume.colour) and, for transparent plastic, how much light it
   * stops (see glassOpacity).
   */
  private stampColour(code: number): number[] {
    const c = this.colorOf(code);
    const out = [...c.rgb, finishOf(c)[0]];
    if (c.alpha < 1) out.push(...glassOpacity(c.rgb, c.alpha));
    return out;
  }

  /**
   * A new volume around the model, every copy stamped in. `grow`: the model
   * outgrew the last one (a part moved or added past its edge), so leave a
   * quarter of the model's size spare (a tenth of its largest, at least) on
   * each side it passed, or dragging a part
   * outwards would make a new volume (and new probes) at every step.
   */
  private rebuildVolume(grow = false) {
    const old = this.volume;
    if (old) {
      old.view.mesh.removeFromParent();
      old.view.dispose();
    }
    this.volume = null;
    const box = this.localBounds(this.batches);
    if (box.isEmpty()) return;
    if (grow && old) {
      const size = box.getSize(new Vector3());
      const most = Math.max(size.x, size.y, size.z);
      const was = old.view.volume;
      for (let a = 0; a < 3; a++) {
        const room = Math.max(0.25 * size.getComponent(a), 0.1 * most);
        const lo = was.origin[a];
        const hi = lo + was.dims[a] * was.cell[a];
        if (box.min.getComponent(a) < lo) box.min.setComponent(a, box.min.getComponent(a) - room);
        if (box.max.getComponent(a) > hi) box.max.setComponent(a, box.max.getComponent(a) + room);
      }
    }
    const v = BrickVolume.around(box.min.toArray(), box.max.toArray());
    const stamped = new Map<string, Stamped>();
    for (const b of this.batches) {
      const name = b.data.name;
      const shape = shapeOf(b.data);
      const grid = this.partGrid(b.data);
      for (const p of b.placements) {
        if (p.key === undefined) continue;
        const rgb = this.stampColour(p.color);
        v.stamp(shape, grid, p.matrix.elements, 1, rgb);
        stamped.set(p.key, { part: name, shape, m: Float32Array.from(p.matrix.elements), rgb: [...rgb] });
      }
    }
    this.volume = { view: new VolumeView(v), stamped };
    if (this.volumeShown) this.modelRoot.add(this.volume.view.mesh);
  }

  /** The brick-grid volume's size, for development: cells, cell size (LDU) and fine cells per part. */
  volumeInfo() {
    const v = this.volume?.view.volume;
    return v ? { dims: [...v.dims], cell: [...v.cell], copies: this.volume!.stamped.size, ms: this.volumeMs } : null;
  }

  /**
   * Shows the brick-grid volume in place of the model, each cell over half
   * full as a cube (for development: to check the volume against the model).
   */
  setVolumeView(on: boolean) {
    this.volumeShown = on;
    for (const b of this.modelBatches) b.group.visible = !on;
    const mesh = this.volume?.view.mesh;
    if (mesh) {
      if (on) this.modelRoot.add(mesh);
      else mesh.removeFromParent();
    }
    this.resetHistory();
  }

  stats(): ModelStats {
    const stats: ModelStats = {
      uniqueParts: this.batches.length,
      placements: 0,
      transparentPlacements: 0,
      sourceTriangles: 0,
      geometryTriangles: 0,
      drawnTriangles: 0,
      instancedBytes: 0,
      bakedBytes: 0,
      uploadMs: 0,
    };
    const count = (batch: PartBatch, isPart: boolean) => {
      const n = batch.placements.length;
      if (isPart) {
        stats.placements += n;
        stats.transparentPlacements += batch.transparentCount;
      }
      stats.sourceTriangles += batch.data.sourceTriangles * n;
      stats.geometryTriangles += batch.triangleCount;
      stats.drawnTriangles += batch.triangleCount * n;
      // GPU bytes: shared geometry once + per-instance data (matrix + colours).
      stats.instancedBytes += batch.bytesGeometry + n * (16 + 4) * 4 * 2 + n * 4 * 4 + n * 2 * 4;
      stats.bakedBytes += batch.bytesGeometry * n;
    };
    for (const b of this.batches) count(b, true);
    for (const b of this.studs?.batches ?? []) count(b, false);
    return stats;
  }

  clear() {
    this.fitted.makeEmpty();
    this.focusPicked = false;
    this.syncParts(new Map([...this.batchByPart.keys()].map((k) => [k, []])));
    this.setSelection([]);
    this.clearGround();
  }

  private clearGround() {
    for (const b of this.groundAll) {
      this.groundRoot.remove(b.group);
      b.dispose();
    }
    const parts = this.groundBatches.map((b) => b.group.name);
    this.groundBatches = [];
    this.groundStuds = null;
    for (const p of parts) this.markUsed(p);
  }

  /** Bounds of the copies in `batches`, in LDraw (model) space. */
  private localBounds(batches: PartBatch[]): Box3 {
    const box = new Box3();
    const tmp = new Box3();
    for (const b of batches) {
      if (b.geometry.boundingBox!.isEmpty()) continue;
      for (let i = 0; i < b.placements.length; i++) box.union(b.placementBox(i, tmp));
    }
    return box;
  }

  /** The model's world-space bounding sphere, kept until something changes. */
  private modelSphere(): Sphere {
    if (this.bounds.at !== this.changes) {
      const box = this.modelBounds();
      if (box.isEmpty()) this.bounds.sphere.makeEmpty();
      else box.getBoundingSphere(this.bounds.sphere);
      this.bounds.at = this.changes;
    }
    return this.bounds.sphere;
  }

  /** World-space bounds of the whole model. */
  modelBounds(): Box3 {
    this.modelRoot.updateMatrixWorld(true);
    return this.localBounds(this.batches).applyMatrix4(this.modelRoot.matrixWorld);
  }

  /**
   * LDraw text for the ground: 32 x 32 baseplates (3811.dat) covering the
   * model's footprint plus at least 8 studs, top surface level with the
   * model's underside, and on the model's stud grid so bricks would fit
   * on it. At most 12 x 12 plates. null if there is no model.
   */
  groundLayout(color: number): string | null {
    const box = this.localBounds(this.batches);
    if (box.isEmpty()) return null;
    // A stud of the model gives the grid's phase (baseplate studs are at
    // odd multiples of 10 LDU from its centre).
    let px = 10;
    let pz = 10;
    const studded = this.studs?.batches.find((b) => b.placements.length > 0);
    if (studded) {
      const e = studded.placements[0].matrix.elements;
      px = e[12];
      pz = e[14];
    }
    const TILE = 640;
    const MARGIN = 160;
    const tiles = (size: number) => Math.min(12, Math.max(1, Math.ceil((size + 2 * MARGIN) / TILE)));
    const nx = tiles(box.max.x - box.min.x);
    const nz = tiles(box.max.z - box.min.z);
    const snap = (v: number, phase: number) => phase - 10 + Math.round((v - phase + 10) / 20) * 20;
    const x0 = snap((box.min.x + box.max.x) / 2 - ((nx - 1) * TILE) / 2, px);
    const z0 = snap((box.min.z + box.max.z) / 2 - ((nz - 1) * TILE) / 2, pz);
    const y = box.max.y; // LDraw is -Y up: the model's underside
    const lines = ["0 Ground", "0 Name: ground.ldr"];
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        lines.push(`1 ${color} ${x0 + i * TILE} ${y} ${z0 + j * TILE} 1 0 0 0 1 0 0 0 1 3811.dat`);
      }
    }
    return lines.join("\n");
  }

  /** Replaces the ground with groundLayout()'s copies, grouped by part (geometry must be loaded). */
  setGround(byPart: Map<string, Placement[]>) {
    this.clearGround();
    for (const [name, list] of byPart) {
      if (!this.partData.has(name) || list.length === 0) continue;
      const batch = this.newBatch(name, list, list.length);
      this.groundBatches.push(batch);
      this.groundRoot.add(batch.group);
    }
    this.groundStuds = new Studs(this.studKinds, this.groundBatches, this.ctx);
    for (const b of this.groundStuds.batches) this.groundRoot.add(b.group);
    this.applyGround();
    this.resetHistory();
    this.renderer.compile(this.scene, this.camera);
  }

  /** Show the baseplate ground (realistic renderer). */
  setBaseplate(on: boolean) {
    this.baseplate = on;
    this.applyGround();
    this.resetHistory();
  }

  /** Shows or hides the baseplates, and puts the shadow-catcher plane under whatever is lowest. */
  private applyGround() {
    const shown = this.groundShown;
    this.groundRoot.visible = shown;
    if (shown) {
      for (const b of this.groundAll) b.setLinesVisible(false, false);
    }
    const model = this.modelBounds();
    if (model.isEmpty()) return;
    let bottom = model.min.y;
    if (shown) {
      this.modelRoot.updateMatrixWorld(true);
      bottom = Math.min(bottom, this.localBounds(this.groundBatches).applyMatrix4(this.modelRoot.matrixWorld).min.y);
    }
    this.ground.position.y = bottom - 0.5;
  }

  /** Frames the model in every view, each from where it starts (three-quarter, top, side...). */
  frameModel() {
    const box = this.modelBounds();
    if (box.isEmpty()) return;
    this.pendingCameras.clear();
    for (const v of this.views.values()) this.fitView(v, START_DIRECTIONS[v.start]);
    this.focusPicked = false;
    this.fitScene(true);
  }

  /**
   * Fits what depends on the model's size and place to it, the cameras
   * aside: the sun and its shadows, the ground, how far reflections reach,
   * and the depth of field's focus (its centre, unless the user put it
   * somewhere). On framing (`always`), and as the model changes: then only
   * once it has moved or changed size by a tenth, so that small edits don't
   * shift the light. A model built from nothing (a new document) gets them
   * as its first parts go in, as if it had been opened.
   */
  private fitScene(always = false) {
    const box = this.modelBounds();
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new Sphere());
    const r = Math.max(sphere.radius, 1);
    const c = sphere.center;
    const was = this.fitted;
    const near = !was.isEmpty() && c.distanceTo(was.center) <= was.radius * 0.1 && Math.abs(r - was.radius) <= was.radius * 0.1;
    if (!always && near) return;
    this.fitted.set(c.clone(), r);
    if (!this.focusPicked) this.focusPoint.copy(c);
    this.pipeline.maxDistance = r * 0.6;
    this.ground.position.set(c.x, box.min.y - 0.5, c.z);
    this.ground.scale.setScalar(r * 8);
    this.applyGround();
    this.placeSun();
    this.resetHistory();
    this.invalidate();
  }

  /**
   * The turn (an ABS ROTSTEP's matrix, LDraw space: see core/document/rotstep.ts)
   * that shows the model as the active view sees it now; null before there is one.
   */
  activeViewTurn(): number[] | null {
    const v = this.active;
    if (!v) return null;
    this.modelRoot.updateMatrixWorld(true);
    const toModel = new Matrix3().setFromMatrix4(this.modelRoot.matrixWorld).invert();
    const back = v.direction().applyMatrix3(toModel);
    // The way up on the screen (the camera's own, whatever its up says).
    const up = new Vector3(0, 1, 0).applyQuaternion(v.camera.quaternion).applyMatrix3(toModel);
    return absoluteTurn(back.toArray(), up.toArray());
  }

  /**
   * Turns the active view (smoothly, about its orbit centre, keeping its
   * distance) to see the model as a step turned by `turn` is seen: turned
   * from the default view (as the Default button shows it), or, absolute,
   * from the front; with no turn, the default view.
   */
  lookFromTurn(turn: StepTurn | null) {
    const v = this.active;
    if (!v) return;
    const { back, up } = this.turnedAxes({ back: START_DIRECTIONS.default.clone(), up: new Vector3(0, 1, 0) }, turn);
    v.turnTo(back, up);
    this.invalidate();
  }

  /** Each view's camera (by view id), to put back with restoreCameras. */
  cameraStates(): Record<string, CameraState> {
    const out: Record<string, CameraState> = {};
    for (const v of this.views.values()) {
      if (!v.framed) continue;
      const o = v.orthographicCamera;
      out[v.id] = {
        position: v.camera.position.toArray(),
        target: v.controls.target.toArray(),
        up: v.camera.up.toArray(),
        orthoHalf: o.top,
        orthoZoom: o.zoom,
      };
    }
    return out;
  }

  /** Puts back cameras (see cameraStates): now for the views there are, and for the others when they're made. */
  restoreCameras(cameras: Record<string, CameraState>) {
    this.pendingCameras = new Map(Object.entries(cameras));
    for (const v of this.views.values()) {
      const c = this.pendingCameras.get(v.id);
      if (c && v.width > 0) this.applyCamera(v, c);
    }
    this.invalidate();
  }

  private applyCamera(v: ModelView, c: CameraState) {
    const valid = (a: unknown) => Array.isArray(a) && a.length === 3 && a.every((n) => Number.isFinite(n));
    if (!valid(c.position) || !valid(c.target) || !(c.orthoHalf > 0) || !(c.orthoZoom > 0)) return;
    const position = new Vector3(...c.position);
    const target = new Vector3(...c.target);
    // Up must be across the line of sight, else +Y (as before turning was free).
    const sight = target.clone().sub(position).normalize();
    const savedUp = valid(c.up) ? new Vector3(...c.up!).normalize() : null;
    const up = savedUp && Math.abs(savedUp.dot(sight)) < 0.01 ? savedUp : new Vector3(0, 1, 0);
    const distance = Math.max(position.distanceTo(target), 1e-3);
    const r = Math.max(this.modelSphere().radius, 1);
    const p = v.perspectiveCamera;
    p.position.copy(position);
    p.near = Math.max(distance / 200, 0.5);
    p.far = Math.max(distance * 20, (distance + r) * 4);
    p.updateProjectionMatrix();
    p.up.copy(up);
    p.lookAt(target);
    const o = v.orthographicCamera;
    o.position.copy(position);
    v.setOrthographicHeight(c.orthoHalf);
    o.zoom = c.orthoZoom;
    o.far = p.far;
    o.updateProjectionMatrix();
    o.up.copy(up);
    o.lookAt(target);
    v.controls.target.copy(target);
    v.controls.update();
    v.framed = true;
    this.pendingCameras.delete(v.id);
    v.wake();
  }

  /** Frames the model in the active view, looking from where it looks now. */
  frameActive() {
    const v = this.active;
    if (!v) return this.frameModel();
    if (this.modelBounds().isEmpty()) return;
    this.fitView(v, v.direction());
  }

  /**
   * Frames some placements (LDraw keys) in the active view, looking from
   * where it looks now; their centre becomes the orbit centre.
   */
  frameKeys(keys: readonly string[]) {
    const v = this.active;
    const box = this.boundsOf(keys);
    if (!v || box.isEmpty()) return;
    this.modelRoot.updateMatrixWorld(true);
    this.fitView(v, v.direction(), box.applyMatrix4(this.modelRoot.matrixWorld));
    this.invalidate();
  }

  /** Points a view from `dir` (world space) at the model, or at `box` (world space), close enough that it fills the view. */
  private fitView(v: ModelView, dir: Vector3, box = this.modelBounds()) {
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new Sphere());
    const r = Math.max(sphere.radius, 1);
    const c = sphere.center;
    const cam = v.perspectiveCamera;

    // Fit the box's projected extent rather than its bounding sphere, so long
    // thin models (trains) fill the view.
    const halfFov = (cam.fov * Math.PI) / 360;
    // As the view is turned: free turning can leave any way up.
    const view = new Matrix4().lookAt(dir, new Vector3(), v.camera.up).invert();
    let ex = 0,
      ey = 0;
    for (let i = 0; i < 8; i++) {
      const p = new Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
        .sub(c)
        .applyMatrix4(view);
      ex = Math.max(ex, Math.abs(p.x));
      ey = Math.max(ey, Math.abs(p.y));
    }
    const fitH = Math.max(ey, ex / cam.aspect) / Math.tan(halfFov);
    const dist = Math.max(fitH * 1.15 + r * 0.5, r * 0.6);
    cam.position.copy(c).addScaledVector(dir, dist);
    cam.near = Math.max(dist / 200, 0.5);
    cam.far = dist * 20;
    cam.updateProjectionMatrix();
    if (v.orthographic) {
      // No perspective, so no room needed for the near side: fit the extent itself.
      const o = v.orthographicCamera;
      o.position.copy(cam.position);
      v.setOrthographicHeight(Math.max(ey, ex / cam.aspect, 1) * 1.12);
      o.far = dist * 20;
      o.updateProjectionMatrix();
    }
    v.controls.target.copy(c);
    v.controls.update();
    v.framed = true;
    v.wake();
  }

  /** Aims the sun and fits its shadow camera to the model, for the current style. */
  private placeSun() {
    const box = this.modelBounds();
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new Sphere());
    const r = Math.max(sphere.radius, 1);
    const c = sphere.center;
    this.sunAim.centre.copy(c);
    this.sunAim.distance = r * 3;
    this.aimSun();
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -r * 1.2;
    sc.right = sc.top = r * 1.2;
    sc.near = r * 0.5;
    sc.far = r * 6;
    sc.updateProjectionMatrix();
    // For back-lit transmission: shadow-map depth -> LDU.
    realisticUniforms.uShadowRange.value = sc.far - sc.near;
    realisticUniforms.uShadowWidth.value = sc.right - sc.left;
    sunShadowUniforms.uSunShadowWidth.value = sc.right - sc.left;
    sunShadowUniforms.uSunShadowRange.value = sc.far - sc.near;
  }

  /** Points the sun from the style's direction, turned by lightTurn. */
  private aimSun() {
    const sunDir = new Vector3(...(this.style === "realistic" ? REALISTIC_SUN : EDITOR_SUN)).normalize();
    sunDir.applyQuaternion(this.lightTurn);
    this.sun.position.copy(this.sunAim.centre).add(sunDir.multiplyScalar(this.sunAim.distance));
    this.sun.target.position.copy(this.sunAim.centre);
    this.sun.updateMatrixWorld();
    this.sun.target.updateMatrixWorld();
  }

  /** Turns the light with the view (see lightFollowsView), or puts it back where the style has it. */
  setLightFollowsView(on: boolean) {
    this.lightFollowsView = on;
    if (!on) {
      this.turnLight(new Quaternion());
      this.turnSky();
    }
    this.invalidate();
  }

  /** Turns the sun and the studio's lighting by `turn` (world space) from where the style puts them. */
  private turnLight(turn: Quaternion) {
    if (turn.equals(this.lightTurn)) return;
    this.lightTurn.copy(turn);
    this.scene.environmentRotation.setFromQuaternion(turn);
    this.aimSun();
  }

  /**
   * Turns the sky occlusion with the light, once its overhead has tilted
   * more than SKY_TURN_STEP: turning round the vertical changes nothing, as
   * the sky is the same all the way round. See updateSky.
   */
  private turnSky() {
    const up = WORLD_UP.clone().applyQuaternion(this.lightTurn);
    // Still turning, however slowly: the full sky waits until it stops.
    if (this.skyTurning && up.angleTo(this.skyTurnedTo) > 1e-5) this.skyChangedAt = performance.now();
    this.skyTurnedTo.copy(up);
    if (up.angleTo(this.skyUp) < SKY_TURN_STEP) return;
    this.skyUp.copy(up);
    this.skyTurn.setFromUnitVectors(WORLD_UP, up);
    this.skyDirty = true;
    this.skyTurning = true;
    this.skyChangedAt = performance.now();
  }

  /** How a camera is turned from the default view's (world space). */
  private turnOf(cam: Camera): Quaternion {
    return cam.getWorldQuaternion(new Quaternion()).multiply(HOME_VIEW.clone().invert());
  }

  setLines(edges: boolean, conditional: boolean) {
    this.showEdges = edges;
    this.showConditional = conditional;
    this.applyLines();
    this.invalidate();
  }

  /** Fade edge lines out as the model gets small on screen. */
  setEdgeFade(on: boolean) {
    lineUniforms.uFade.value = on ? 1 : 0;
    this.invalidate();
  }

  setShadows(on: boolean) {
    this.sun.castShadow = on;
    this.ground.visible = on;
    this.invalidate();
  }

  // ---- Picking and editing -------------------------------------------------

  private installPicking(v: ModelView) {
    const el = v.canvas;
    const down = new Vector2();
    // Before the orbit controls (on the canvas) see it: a press on the gizmo drags the gizmo, not the view.
    v.host.addEventListener(
      "pointerdown",
      (e) => {
        this.swallowClick = false;
        // Picking a point: the press goes to the canvas (its click picks the point; a drag still orbits).
        if (e.button !== 0 || e.target !== el || this.pointRequest) return;
        // ⌃-click on a Mac is a right-click: the menu, even over the gizmo or a selected part.
        if (e.ctrlKey && navigator.platform.startsWith("Mac")) return;
        // The path handles first: they are drawn over the gizmo (small, and often inside its rings); then the
        // gizmo; then the point it is on, if one is being edited.
        let point = e.shiftKey ? null : this.pathHandleAt(v, e.clientX, e.clientY);
        const handle = point !== null ? null : this.gizmoAt(v, e.clientX, e.clientY);
        if (point === null && !handle && !e.shiftKey) point = this.pathHandleAt(v, e.clientX, e.clientY, true);
        if (point !== null && this.pathHandleListener) {
          // A path point: a click picks it, a drag moves it (the click that follows isn't a pick either way).
          e.stopPropagation();
          e.preventDefault();
          this.active = v;
          down.set(e.clientX, e.clientY);
          this.startHandleDrag(v, point, e, this.pathHandleListener);
          return;
        }
        if (!handle) {
          // ⌘ or ⌃: the view pans (the orbit controls'). On Linux ⇧⌃ is the box that takes away (see removing).
          if (e.metaKey || (e.ctrlKey && !(linux && e.shiftKey))) return;
          // A press on a selected part drags the selection (⇧: with what is stacked on it; ⌥: free).
          const hit = this.partDragListener ? this.pick(e.clientX, e.clientY) : null;
          if (hit && this.partDragListener!.grabs(hit.key)) {
            e.stopPropagation();
            e.preventDefault();
            this.active = v;
            down.set(e.clientX, e.clientY); // a press that doesn't move is still a click (⇧: takes it out of the selection)
            this.startPartDrag(v, hit, e);
            return;
          }
          // ⇧-drag elsewhere: a selection box (instead of the orbit controls' pan, which right-drag also does).
          if (e.shiftKey) {
            e.stopPropagation();
            e.preventDefault();
            this.active = v;
            down.set(e.clientX, e.clientY); // a press that doesn't move is still a ⇧-click
            this.startBox(v, e);
          }
          return; // anywhere else (⌥ too), the view orbits
        }
        e.stopPropagation();
        e.preventDefault();
        this.active = v;
        down.set(e.clientX, e.clientY); // a press that doesn't move is still a click
        this.startGizmoDrag(v, handle, e);
      },
      { capture: true },
    );
    el.addEventListener("pointerdown", (e) => {
      this.active = v;
      down.set(e.clientX, e.clientY);
    });
    // Right-click (and ⌃-click on a Mac, which sends no click): on release, and only if it didn't move
    // (right-drag and ⌃-drag pan). The browser's own menu never shows.
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    const mac = navigator.platform.startsWith("Mac");
    el.addEventListener("pointerup", (e) => {
      const menuClick = e.button === 2 || (mac && e.button === 0 && e.ctrlKey);
      if (!menuClick || down.distanceTo(new Vector2(e.clientX, e.clientY)) > 4) return;
      if (this.pointRequest || this.gizmoDrag || this.partDragging) return;
      this.onContextPick(this.pick(e.clientX, e.clientY), e);
    });
    el.addEventListener("pointermove", (e) => {
      this.pointer = { clientX: e.clientX, clientY: e.clientY };
      if (e.buttons === 0 && !this.gizmoDrag && !this.partDragging) this.hoverGizmo(v, e.clientX, e.clientY);
    });
    el.addEventListener("pointerleave", () => {
      this.pointer = null;
      if (!this.gizmoDrag && !this.partDragging) this.hoverGizmo(v, null, null);
    });
    // On click, not pointerup: only click events count clicks (`detail` 2 for a double-click); pointer events always say 0.
    el.addEventListener("click", (e) => {
      if (this.swallowClick) {
        this.swallowClick = false;
        return;
      }
      if (e.button !== 0 || down.distanceTo(new Vector2(e.clientX, e.clientY)) > 4) return; // was a drag
      if (this.pointRequest) {
        // Picking a point: the click gives the point on the part under it, and selects nothing.
        const hit = this.pick(e.clientX, e.clientY);
        this.endPointRequest(hit ? hit.point : null);
        return;
      }
      const hit = this.pick(e.clientX, e.clientY);
      // Focus where the user clicked (the miss case keeps the last focus).
      if (hit) {
        this.focusPoint.copy(this.lastHit);
        this.focusPicked = true;
        this.invalidate(); // depth of field focuses there
      }
      this.onPick(hit, e);
    });
  }

  // ---- The transform gizmo ----------------------------------------------------

  /** Shows the transform gizmo (LDraw model space), or hides it. */
  setGizmo(p: GizmoPlacement | null) {
    const was = this.gizmo.shown;
    if (!p && !was) return;
    if (p && was && p.origin.equals(was.origin) && p.basis.every((n, i) => n === was.basis[i])) return;
    this.gizmo.set(p);
    if (!p) this.gizmo.highlight(null, null);
    this.invalidate();
  }

  /**
   * Shows a flexible part's path points (LDraw model space), the one being
   * edited (`selected`) highlighted, and its curve (a polyline), red if
   * `warn` (the part is too short for it); or hides them (null).
   */
  setPathHandles(points: readonly Vector3[] | null, selected: number | null, curve: readonly Vector3[] = [], warn = false) {
    if (this.pathHandles.set(points, selected, curve, warn)) this.invalidate();
  }

  /**
   * The path handle nearest a point of view `v`, within reach, or null. The
   * path point being edited while the gizmo is on it (the gizmo's arrows
   * start there) only with `edited`: it comes after the gizmo.
   */
  private pathHandleAt(v: ModelView, clientX: number, clientY: number, edited = false): number | null {
    let best: number | null = null;
    let bestPx = HANDLE_REACH_PX;
    const editing = this.gizmo.shown ? this.pathHandles.highlighted : null;
    this.pathHandles.shown.forEach((p, i) => {
      if ((i === editing) !== edited) return;
      const s = this.onScreen(v, p);
      if (!s) return;
      const d = Math.hypot(s.clientX - clientX, s.clientY - clientY);
      if (d <= bestPx) {
        bestPx = d;
        best = i;
      }
    });
    return best;
  }

  /** Where a point (LDraw model space) is on screen in view `v`, or null behind the camera. */
  private onScreen(v: ModelView, p: Vector3): { clientX: number; clientY: number } | null {
    this.overlayRoot.updateMatrixWorld();
    v.camera.updateMatrixWorld();
    const q = p.clone().applyMatrix4(this.overlayRoot.matrixWorld).project(v.camera);
    if (q.z < -1 || q.z > 1) return null;
    const r = v.canvas.getBoundingClientRect();
    return { clientX: r.left + ((q.x + 1) / 2) * r.width, clientY: r.top + ((1 - q.y) / 2) * r.height };
  }

  /** Where path handle `i` is on screen in the active view, or null. For tests. */
  pathHandleOnScreen(i: number): { clientX: number; clientY: number } | null {
    const p = this.pathHandles.shown[i];
    return this.active && p ? this.onScreen(this.active, p) : null;
  }

  /** Where a point (LDraw model space) is on screen in the active view, or null. For tests. */
  modelPointOnScreen(x: number, y: number, z: number): { clientX: number; clientY: number } | null {
    return this.active ? this.onScreen(this.active, new Vector3(x, y, z)) : null;
  }

  /** The gizmo handle under a point of view `v`. */
  private gizmoAt(v: ModelView, clientX: number, clientY: number): GizmoHandle | null {
    if (!this.gizmo.shown) return null;
    this.overlayRoot.updateMatrixWorld();
    v.camera.updateMatrixWorld();
    this.gizmo.fitTo(v.camera, v.height, this.overlayRoot.matrixWorld);
    return this.gizmo.hit(this.rayIn(v, clientX, clientY));
  }

  private hoverGizmo(v: ModelView, clientX: number | null, clientY: number | null) {
    // Over a path handle: that (picked before the gizmo), not the gizmo's handle behind it.
    const point = clientX === null || clientY === null ? null : this.pathHandleAt(v, clientX, clientY);
    const handle = clientX === null || clientY === null || point !== null ? null : this.gizmoAt(v, clientX, clientY);
    v.canvas.style.cursor = this.pointRequest ? "crosshair" : handle || point !== null ? "pointer" : "";
    if (this.gizmo.highlight(handle)) this.invalidate();
  }

  /** A ray through a point of view `v`, in LDraw model space. */
  private ldrawRay(v: ModelView, clientX: number, clientY: number) {
    const r = this.rayIn(v, clientX, clientY).ray;
    return {
      origin: new Vector3(r.origin.x, -r.origin.y, -r.origin.z),
      direction: new Vector3(r.direction.x, -r.direction.y, -r.direction.z),
    };
  }

  private startGizmoDrag(v: ModelView, handle: GizmoHandle, e: PointerEvent) {
    const shown = this.gizmo.shown!;
    const drag = new GizmoDrag(handle, shown.origin.clone(), this.gizmo.axis(handle.axis), this.ldrawRay(v, e.clientX, e.clientY));
    if (!drag.valid) return;
    this.gizmoDrag = { view: v, drag };
    this.followDrag(v, e, {
      start: () => {
        this.gizmo.highlight(handle, handle);
        this.invalidate();
        this.gizmoListener?.start(handle);
      },
      move: (ev) => {
        const value = drag.value(this.ldrawRay(v, ev.clientX, ev.clientY));
        if (value !== null) this.gizmoListener?.drag(handle, value, ev.shiftKey);
      },
      key: (ev) => {
        if (ev.key !== "Shift") return;
        const at = this.pointer ?? { clientX: e.clientX, clientY: e.clientY };
        const value = drag.value(this.ldrawRay(v, at.clientX, at.clientY));
        if (value !== null) this.gizmoListener?.drag(handle, value, ev.shiftKey);
      },
      end: (started, commit) => {
        this.gizmoDrag = null;
        this.gizmo.highlight(null, null);
        this.invalidate();
        if (started) this.gizmoListener?.end(commit);
      },
    });
  }

  /** Follows a press on path handle `index`: a click picks it, a drag moves it. */
  private startHandleDrag(v: ModelView, index: number, e: PointerEvent, listener: PathHandleListener) {
    this.followDrag(v, e, {
      start: () => {
        this.partDragging = true;
        v.canvas.style.cursor = "grabbing";
        listener.start(index, this.ldrawRay(v, e.clientX, e.clientY));
      },
      move: (ev) => listener.drag(this.ldrawRay(v, ev.clientX, ev.clientY), ev.altKey),
      end: (started, commit) => {
        this.partDragging = false;
        v.canvas.style.cursor = "";
        this.swallowClick = true;
        if (started) listener.end(commit);
        else if (commit) listener.pick(index);
      },
    });
  }

  /** Drags the selection by the part pressed (`hit`, LDraw model space). */
  private startPartDrag(v: ModelView, hit: PickHit, e: PointerEvent) {
    const listener = this.partDragListener!;
    this.followDrag(v, e, {
      start: () => {
        this.partDragging = true;
        v.canvas.style.cursor = "grabbing";
        listener.start(hit.point, this.ldrawRay(v, e.clientX, e.clientY), hit.key);
      },
      move: (ev) => listener.drag(this.ldrawRay(v, ev.clientX, ev.clientY), ev.altKey, ev.shiftKey),
      key: (ev) => {
        if (ev.key !== "Shift" && ev.key !== "Alt") return;
        const at = this.pointer ?? { clientX: e.clientX, clientY: e.clientY };
        listener.drag(this.ldrawRay(v, at.clientX, at.clientY), ev.altKey, ev.shiftKey);
      },
      end: (started, commit) => {
        this.partDragging = false;
        v.canvas.style.cursor = "";
        if (started) listener.end(commit);
      },
    });
  }

  /**
   * Follows a press in view `v` until release (commit) or Esc (cancel), with
   * the orbit controls off. The drag starts once the pointer moves a little.
   * Until then it may be a click (the second click of a double-click, say),
   * which goes through to whatever is under it.
   */
  private followDrag(
    v: ModelView,
    e: PointerEvent,
    h: { start(): void; move(ev: PointerEvent): void; key?(ev: KeyboardEvent): void; end(started: boolean, commit: boolean): void },
  ) {
    v.controls.enabled = false;
    let started = false;
    const from = new Vector2(e.clientX, e.clientY);

    const move = (ev: PointerEvent) => {
      this.pointer = { clientX: ev.clientX, clientY: ev.clientY };
      if (!started) {
        if (from.distanceTo(new Vector2(ev.clientX, ev.clientY)) <= 4) return;
        started = true;
        h.start();
      }
      h.move(ev);
    };
    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", key, true);
      v.controls.enabled = true;
      h.end(started, commit);
    };
    const up = (ev: PointerEvent) => {
      // After a drag, the click that follows (on the canvas, if released there) isn't a pick.
      this.swallowClick = started && ev.target === v.canvas;
      finish(true);
    };
    const cancel = () => finish(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") {
        // A modifier going down or up, once dragging (the drag may change with it).
        if (started) h.key?.(ev);
        return;
      }
      if (ev.type !== "keydown") return;
      ev.preventDefault();
      ev.stopPropagation(); // not also "select none"
      finish(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", key, true);
  }

  /**
   * Where a point of the gizmo (in its own units: the rings have radius 1)
   * is on screen in the active view, or null when it isn't shown. For tests.
   */
  gizmoPointOnScreen(x: number, y: number, z: number): { clientX: number; clientY: number } | null {
    const v = this.active;
    if (!v || !this.gizmo.shown) return null;
    this.overlayRoot.updateMatrixWorld();
    v.camera.updateMatrixWorld();
    this.gizmo.fitTo(v.camera, v.height, this.overlayRoot.matrixWorld);
    this.gizmo.root.updateWorldMatrix(true, false);
    const p = new Vector3(x, y, z).applyMatrix4(this.gizmo.root.matrixWorld).project(v.camera);
    const r = v.canvas.getBoundingClientRect();
    return { clientX: r.left + ((p.x + 1) / 2) * r.width, clientY: r.top + ((1 - p.y) / 2) * r.height };
  }

  // ---- Picking a point -----------------------------------------------------------

  /**
   * The next click in a view picks a point on the model: resolves to it
   * (LDraw model space), or to null for a click on nothing, Esc, or another
   * request. The views show a crosshair meanwhile.
   */
  pickPoint(): Promise<Vector3 | null> {
    this.endPointRequest(null);
    for (const v of this.views.values()) v.canvas.style.cursor = "crosshair";
    window.addEventListener("keydown", this.pointKey, true);
    return new Promise((resolve) => (this.pointRequest = resolve));
  }

  /** Whether a click is awaited to pick a point. */
  get pickingPoint(): boolean {
    return this.pointRequest !== null;
  }

  private readonly pointKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation(); // not also "select none"
    this.endPointRequest(null);
  };

  private endPointRequest(point: Vector3 | null) {
    const resolve = this.pointRequest;
    if (!resolve) return;
    this.pointRequest = null;
    window.removeEventListener("keydown", this.pointKey, true);
    for (const v of this.views.values()) v.canvas.style.cursor = "";
    resolve(point);
  }

  // ---- Box select ---------------------------------------------------------------

  private startBox(v: ModelView, e: PointerEvent) {
    const from = { x: e.clientX, y: e.clientY };
    const rect = document.createElement("div");
    rect.className = "selection-box";
    Object.assign(rect.style, { position: "absolute", pointerEvents: "none", display: "none", zIndex: "2", boxSizing: "border-box" });
    v.host.append(rect);
    let started = false;
    let box: SelectionBox | null = null;
    v.controls.enabled = false;
    this.boxing = true;

    const move = (ev: PointerEvent) => {
      this.pointer = { clientX: ev.clientX, clientY: ev.clientY };
      if (!started && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) <= 4) return;
      started = true;
      const host = v.host.getBoundingClientRect();
      const left = Math.max(Math.min(from.x, ev.clientX), host.left);
      const right = Math.min(Math.max(from.x, ev.clientX), host.right);
      const top = Math.max(Math.min(from.y, ev.clientY), host.top);
      const bottom = Math.min(Math.max(from.y, ev.clientY), host.bottom);
      const mode = ev.clientX >= from.x ? "inside" : "touching";
      box = { view: v.id, left, top, right, bottom, mode, remove: removing(ev) };
      const colour = box.remove ? "#e5484d" : mode === "inside" ? "#3e7bfa" : "#30a46c";
      Object.assign(rect.style, {
        display: "block",
        left: `${left - host.left}px`,
        top: `${top - host.top}px`,
        width: `${right - left}px`,
        height: `${bottom - top}px`,
        border: `1px ${mode === "inside" ? "solid" : "dashed"} ${colour}`,
        background: `${colour}1f`,
      });
      rect.dataset.mode = mode;
    };
    const finish = (apply: boolean, ev?: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      rect.remove();
      v.controls.enabled = true;
      this.boxing = false;
      // After a box, the click that follows (on the canvas, if released there) isn't a ⇧-click.
      this.swallowClick = started && ev?.target === v.canvas;
      if (apply && started && box) this.onBoxSelect({ ...box, remove: ev ? removing(ev) : box.remove });
    };
    const up = (ev: PointerEvent) => finish(true, ev);
    const cancel = () => finish(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation(); // not also "select none"
      finish(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  }

  /** Whether a selection box is being dragged. */
  get draggingBox(): boolean {
    return this.boxing;
  }

  /**
   * The groups (see `group`: a key to the thing it belongs to, or null to
   * leave it out) a box takes: those whose placements are all wholly inside
   * it, or any of which it touches, by their bounds on screen. Parts behind
   * the camera are never inside.
   */
  groupsInBox<T>(box: SelectionBox, group: (key: string) => T | null): Set<T> {
    const v = this.views.get(box.view);
    const out = new Set<T>();
    if (!v) return out;
    const r = v.canvas.getBoundingClientRect();
    v.camera.updateMatrixWorld();
    const tmp = new Box3();
    const corner = new Vector3();
    const spans = new Map<T, { inside: boolean; touching: boolean }>();
    for (const b of this.batches)
      b.placements.forEach((p, i) => {
        if (p.key === undefined) return;
        const g = group(p.key);
        if (g === null) return;
        b.placementBox(i, tmp);
        if (tmp.isEmpty()) return;
        // The bounds' corners on screen (LDraw to world: flip Y and Z).
        let minX = Infinity,
          minY = Infinity,
          maxX = -Infinity,
          maxY = -Infinity,
          behind = false;
        for (let c = 0; c < 8; c++) {
          corner.set(c & 1 ? tmp.max.x : tmp.min.x, -(c & 2 ? tmp.max.y : tmp.min.y), -(c & 4 ? tmp.max.z : tmp.min.z));
          corner.applyMatrix4(v.camera.matrixWorldInverse);
          if (corner.z >= -v.camera.near) behind = true;
          corner.applyMatrix4(v.camera.projectionMatrix);
          const x = r.left + ((corner.x + 1) / 2) * r.width;
          const y = r.top + ((1 - corner.y) / 2) * r.height;
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
        const inside = !behind && minX >= box.left && maxX <= box.right && minY >= box.top && maxY <= box.bottom;
        const touching = !behind && maxX >= box.left && minX <= box.right && maxY >= box.top && minY <= box.bottom;
        const s = spans.get(g);
        if (s) {
          s.inside &&= inside;
          s.touching ||= touching;
        } else spans.set(g, { inside, touching });
      });
    for (const [g, s] of spans) if (box.mode === "inside" ? s.inside : s.touching) out.add(g);
    return out;
  }

  /** Whether the gizmo is being dragged. */
  get draggingGizmo(): boolean {
    return this.gizmoDrag !== null;
  }

  /** A ray through a point of a view. */
  private rayIn(v: ModelView, clientX: number, clientY: number): Raycaster {
    const rect = v.canvas.getBoundingClientRect();
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new Raycaster();
    ray.setFromCamera(ndc, v.camera);
    return ray;
  }

  /** A ray through a screen point of the view under it. */
  private rayAt(clientX: number, clientY: number): Raycaster | null {
    const v = this.viewAt(clientX, clientY);
    if (!v) return null;
    const rect = v.canvas.getBoundingClientRect();
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new Raycaster();
    ray.setFromCamera(ndc, v.camera);
    return ray;
  }

  /**
   * The placement under a screen point (in whichever view is there), if any. A stud picks the part it sits on.
   * Placements `skip` says yes to are looked through.
   */
  pick(clientX: number, clientY: number, skip?: (key: string) => boolean): PickHit | null {
    const ray = this.rayAt(clientX, clientY);
    return ray ? this.pickWith(ray, skip) : null;
  }

  /** The placement a ray (LDraw model space) meets first, looking through those `skip` says yes to. */
  pickAlong(ray: LdrawRay, skip?: (key: string) => boolean): PickHit | null {
    // To world space: modelRoot is a 180° turn about X.
    const r = new Raycaster(
      new Vector3(ray.origin.x, -ray.origin.y, -ray.origin.z),
      new Vector3(ray.direction.x, -ray.direction.y, -ray.direction.z).normalize(),
    );
    return this.pickWith(r, skip);
  }

  private pickWith(ray: Raycaster, skip?: (key: string) => boolean): PickHit | null {
    const targets: Mesh[] = this.modelBatches.flatMap((b) => b.pickTargets());
    for (const hit of ray.intersectObjects(targets, false)) {
      let batch = hit.object.userData.batch as PartBatch;
      let index = batch.placementForHit(hit.object, hit.instanceId);
      const parent = this.studs?.parentOf(batch, index);
      if (parent) ({ batch, index } = parent);
      const key = batch.placements[index]?.key;
      if (key === undefined) return null;
      if (skip?.(key)) continue;
      this.lastHit.copy(hit.point);
      this.modelRoot.updateMatrixWorld();
      const point = hit.point.clone().applyMatrix4(this.modelRoot.matrixWorld.clone().invert());
      // modelRoot is a 180° turn about X.
      const d = ray.ray.direction;
      return { key, point, direction: new Vector3(d.x, -d.y, -d.z).normalize() };
    }
    return null;
  }

  private placementByKey(key: string) {
    if (!this.keyIndex) {
      this.keyIndex = new Map();
      for (const batch of this.batches)
        batch.placements.forEach((p, index) => p.key !== undefined && this.keyIndex!.set(p.key, { batch, index }));
    }
    return this.keyIndex.get(key);
  }

  /** Outlines these placements' combined bounds. */
  /**
   * Edits happen inside one submodel copy: its key path ("12/40"), or null
   * for the whole model. Everything else is drawn faded, and a box marks the
   * copy. Call again after the model changes, to fit the box.
   */
  /**
   * Fades copies (by key) as parts outside the submodel being edited are:
   * earlier building steps, say. Call again when what it says changes.
   */
  setFaded(faded: ((key: string) => boolean) | null) {
    if (!faded && !this.faded) return;
    this.faded = faded;
    for (const b of this.modelBatches) b.refreshColours();
    this.resetHistory();
  }

  setContext(path: string | null) {
    const prefix = path === null ? null : `${path}/`;
    if (prefix !== this.contextPrefix) {
      this.contextPrefix = prefix;
      for (const b of this.modelBatches) b.refreshColours();
      this.resetHistory();
    }
    const box = this.contextBox.box.makeEmpty();
    if (prefix !== null) {
      const tmp = new Box3();
      for (const b of this.batches)
        b.placements.forEach((p, i) => {
          if (p.key?.startsWith(prefix)) box.union(b.placementBox(i, tmp));
        });
      if (!box.isEmpty()) box.expandByScalar(4);
    }
    this.contextBox.visible = !box.isEmpty();
    this.invalidate();
  }

  setSelection(keys: readonly string[]) {
    this.selectedKeys = [...keys];
    this.setFront(keys);
    const box = this.selectionBox.box.makeEmpty();
    const tmp = new Box3();
    for (const k of keys) {
      const at = this.placementByKey(k);
      if (at) box.union(at.batch.placementBox(at.index, tmp));
    }
    this.selectionBox.visible = !box.isEmpty();
    if (!box.isEmpty()) box.expandByScalar(1);
    this.invalidate();
  }

  /**
   * Draws these copies in front where they share a plane with others (see
   * DEPTH_BIAS in materials.ts), rewriting only the batches whose copies
   * (or the studs on them) come in or out of it.
   */
  private setFront(keys: readonly string[]) {
    const next = new Set(keys);
    const changed = new Set<string>();
    for (const k of next) if (!this.frontKeys.has(k)) changed.add(k);
    for (const k of this.frontKeys) if (!next.has(k)) changed.add(k);
    this.frontKeys = next;
    this.refreshKeys(changed);
  }

  /** Rewrites the colours (and depth levels) of the batches holding these copies, or the studs on them. */
  private refreshKeys(changed: ReadonlySet<string>) {
    if (changed.size === 0) return;
    for (const b of this.modelBatches) if (b.placements.some((p) => changed.has((p.key ?? p.owner)!))) b.refreshColours();
    this.invalidate();
  }

  /**
   * Works out the copies' tie levels (see depthLevels.ts) once the model has
   * stopped changing for a moment: not on every step of a drag, where the
   * dragged copy is selected and in front anyway.
   */
  private scheduleTieLevels() {
    if (this.tieTimer !== null) clearTimeout(this.tieTimer);
    this.tieTimer = setTimeout(() => {
      this.tieTimer = null;
      this.updateTieLevels();
    }, TIE_DELAY);
  }

  /** Works out the copies' tie levels now, and redraws those whose level changed. */
  updateTieLevels() {
    const boxes = new Map<string, Bounds>();
    const tmp = new Box3();
    for (const b of this.batches) {
      if (b.geometry.boundingBox!.isEmpty()) continue;
      for (let i = 0; i < b.placements.length; i++) {
        const key = b.placements[i].key;
        if (key === undefined) continue;
        const { min, max } = b.placementBox(i, tmp);
        boxes.set(key, [min.x, min.y, min.z, max.x, max.y, max.z]);
      }
    }
    const next = depthLevels(boxes, this.tieLevels, TIE_LEVELS);
    const changed = new Set<string>();
    for (const [k, l] of next) if (this.tieLevels.get(k) !== l) changed.add(k);
    for (const k of this.tieLevels.keys()) if (!next.has(k)) changed.add(k);
    this.tieLevels = next;
    this.refreshKeys(changed);
  }

  /** LDraw-space bounds of these placements (empty if none are drawn). */
  boundsOf(keys: readonly string[]): Box3 {
    const box = new Box3();
    const tmp = new Box3();
    for (const k of keys) {
      const at = this.placementByKey(k);
      if (at) box.union(at.batch.placementBox(at.index, tmp));
    }
    return box;
  }

  /** Camera direction in LDraw space (for nudging along the axis the user is looking along). */
  viewDirection(): Vector3 {
    const d = new Vector3();
    this.camera.getWorldDirection(d);
    return d.set(d.x, -d.y, -d.z); // modelRoot is a 180° turn about X
  }

  /** The point of the view ray through a screen point on the plane y = planeY (LDraw space), if it meets it. */
  pointOnPlane(clientX: number, clientY: number, planeY: number): Vector3 | null {
    const ray = this.rayAt(clientX, clientY);
    if (!ray) return null;
    // To LDraw space: flip Y and Z.
    const o = ray.ray.origin.clone().set(ray.ray.origin.x, -ray.ray.origin.y, -ray.ray.origin.z);
    const d = ray.ray.direction.clone().set(ray.ray.direction.x, -ray.ray.direction.y, -ray.ray.direction.z);
    if (Math.abs(d.y) < 1e-6) return null;
    const t = (planeY - o.y) / d.y;
    return t > 0 ? o.addScaledVector(d, t) : null;
  }

  /** Moves the active view's orbit centre (and the depth-of-field focus) to an LDraw-space point. */
  centreOn(point: Vector3) {
    const v = this.active;
    if (!v) return;
    const world = point.clone().set(point.x, -point.y, -point.z);
    const offset = v.camera.position.clone().sub(v.controls.target);
    v.controls.target.copy(world);
    v.camera.position.copy(world).add(offset);
    this.focusPoint.copy(world);
    this.focusPicked = true;
    v.controls.update();
    this.invalidate();
  }

  /** Frees this document's GPU resources; the shared renderer stays for the other documents. */
  dispose() {
    renderHub.remove(this);
    this.clear();
    this.releaseAllLayers();
    if (this.tieTimer !== null) clearTimeout(this.tieTimer);
    if (this.probesTimer !== null) clearTimeout(this.probesTimer);
    for (const id of [...this.views.keys()]) this.removeView(id);
    this.indicatorStage?.dispose();
    this.gizmo.dispose();
    this.pathHandles.dispose();
    this.sky?.dispose();
    this.probes?.dispose();
    this.forgetPartOcclusion();
    this.occlusionBaker?.dispose();
    this.bounce?.light.dispose();
    this.disposeRetired(true);
  }
}

/** Whether two column-major 4x4 matrices are the same (to float precision). */
function sameMatrix(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  for (let i = 0; i < 16; i++) if (Math.abs(a[i] - b[i]) > 1e-4) return false;
  return true;
}

/** A copy as it was stamped into the volume: its part, matrix and colour (to take it out again exactly). */
/**
 * How much of the sky's red, green and blue light a wall of transparent
 * plastic stops, 0..1 each: the light comes from every side, so each of the
 * wall's two surfaces reflects about a tenth of it (Fresnel, averaged over
 * the hemisphere), and the plastic absorbs the rest as plasticThrough does
 * face on (`rgb`, linear, to the power of twice the density `alpha`). Its
 * haze only scatters the light: it still arrives.
 */
export function glassOpacity(rgb: readonly number[], alpha: number): [number, number, number] {
  const t = (i: number) => Math.pow(Math.max(rgb[i], 1e-4), 2 * alpha);
  return [1 - 0.81 * t(0), 1 - 0.81 * t(1), 1 - 0.81 * t(2)];
}

/** What a part's shape goes by (see PartGeometryData.shapeOf). */
const shapeOf = (data: PartGeometryData) => data.shapeOf ?? data.name;

interface Stamped {
  part: string;
  /** Its part's shape (see shapeOf): the grid it was stamped with. */
  shape: string;
  m: Float32Array;
  /** As stampColour: linear rgb, metalness, and opacity if transparent. */
  rgb: number[];
}

function sameRgb(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Transforms packed 12 numbers each (PartGeometryData.connectors, .tubes), unpacked; empty for none. */
function transforms(c: Float32Array | undefined): number[][] {
  const out: number[][] = [];
  if (!c) return out;
  for (let i = 0; i + 12 <= c.length; i += 12) out.push(Array.from(c.subarray(i, i + 12)));
  return out;
}
