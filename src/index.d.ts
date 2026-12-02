// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

export const ARF_SIGNATURE: 'ARF';
export const ARF_VERSION: '1.0';
export const ARFZ_MIME_TYPE: 'model/vnd.mpeg.arf+zip';
export const DENSE_TENSOR_MIME_TYPE: 'application/mpeg.arf.dense';
export const SPARSE_TENSOR_MIME_TYPE: 'application/mpeg.arf.sparse';

export const AAU_UNIT_TYPE: Readonly<{
  CONFIG: 0;
  BLENDSHAPE: 1;
  JOINT: 2;
  LANDMARK: 3;
  TEXTURE: 4;
}>;
export const AAU_UNIT_NAME: readonly ['config', 'blendshape', 'joint', 'landmark', 'texture'];

export interface AauLimits {
  maxBufferBytes?: number;
  maxUnitBytes?: Partial<Record<0 | 1 | 2 | 3 | 4, number>>;
}

export interface ArfzLimits {
  maxCompressedBytes?: number;
  maxUncompressedBytes?: number;
  maxEntryBytes?: number;
  maxManifestBytes?: number;
  maxFileCount?: number;
}

export interface TensorLimits {
  maxDimensions?: number;
  maxElements?: number;
}

export const DEFAULT_AAU_LIMITS: Readonly<Required<AauLimits>>;
export const DEFAULT_ARFZ_LIMITS: Readonly<Required<ArfzLimits>>;
export const DEFAULT_TENSOR_LIMITS: Readonly<Required<TensorLimits>>;

export class WebArfError extends Error {
  constructor(message: string, options?: { cause?: unknown });
}
export class ArfValidationError extends WebArfError {
  constructor(errors: ArfValidationIssue[], message?: string);
  errors: ArfValidationIssue[];
}
export class ArfzError extends WebArfError {
  constructor(message: string, options?: { cause?: unknown });
}
export class AauError extends WebArfError {
  constructor(message: string, offset?: number, options?: { cause?: unknown });
  offset?: number;
}
export class TensorError extends WebArfError {
  constructor(message: string, options?: { cause?: unknown });
}

export interface ArfValidationIssue {
  instancePath: string;
  keyword: string;
  message: string;
  params: Record<string, unknown>;
}

export interface ArfDataItem {
  name: string;
  id: number;
  type: string;
  uri: string;
  offset?: number;
  byteLength?: number;
  compression?: string;
  protection?: number;
  [key: string]: unknown;
}

export interface ArfComponent {
  name: string;
  id: number;
  [key: string]: unknown;
}

export interface ArfManifest {
  preamble: {
    signature: 'ARF';
    version: '1.0';
    supportedAnimations: Record<string, unknown>;
    [key: string]: unknown;
  };
  identity: { name: string; id: string; gender: string; age?: number; [key: string]: unknown };
  structure: { assets: unknown[]; protectionConfigurations?: unknown[]; [key: string]: unknown };
  components: {
    meshes: ArfComponent[];
    skins?: ArfComponent[];
    skeletons?: ArfComponent[];
    nodes?: ArfComponent[];
    blendshapeSets?: ArfComponent[];
    landmarkSets?: ArfComponent[];
    textureSets?: ArfComponent[];
    attachmentSets?: ArfComponent[];
    [key: string]: unknown;
  };
  data: ArfDataItem[];
  [key: string]: unknown;
}

export function validateArfDocument(
  input: string | Uint8Array | object,
): { valid: boolean; document: object | null; errors: ArfValidationIssue[] };

export function parseArfDocument(
  input: string | Uint8Array | object | ArfDocument,
): ArfDocument;

export class ArfDocument {
  private constructor();
  readonly raw: ArfManifest;
  readonly preamble: ArfManifest['preamble'];
  readonly identity: ArfManifest['identity'];
  readonly structure: ArfManifest['structure'];
  readonly components: ArfManifest['components'];
  readonly data: readonly ArfDataItem[];
  getData(id: number): ArfDataItem | undefined;
  getComponent(collection: string, id: number): ArfComponent | undefined;
  listComponents(collection: string): readonly ArfComponent[];
  toJSON(): ArfManifest;
}

export function isSafeArfzPath(path: unknown): boolean;
export function loadArfz(
  input: Blob | ArrayBuffer | ArrayBufferView,
  options?: {
    limits?: ArfzLimits;
  },
): Promise<ArfzArchive>;

export class ArfzArchive {
  private constructor();
  readonly document: ArfDocument;
  readonly sha256: string;
  readonly entries: readonly string[];
  readonly stats: Readonly<{ fileCount: number; uncompressedBytes: number; compressedBytes: number }>;
  readonly closed: boolean;
  has(path: string): boolean;
  read(path: string): Promise<Uint8Array>;
  readText(path: string): Promise<string>;
  readData(id: number): Promise<Uint8Array>;
  close(): void;
}

export interface DenseTensor<T extends ArrayBufferView = ArrayBufferView> {
  dimensions: number[];
  componentType: number;
  data: T;
  elementCount: number;
  sparse: false;
}

export interface SparseTensor<T extends ArrayBufferView = ArrayBufferView> {
  dimensions: number[];
  componentType: number;
  indexComponentType: number;
  indices: Int8Array | Uint8Array | Int16Array | Uint16Array | Uint32Array;
  values: T;
  elementCount: number;
  valueCount: number;
  sparse: true;
}

export function parseDenseTensor(
  input: ArrayBuffer | ArrayBufferView,
  options?: TensorLimits,
): DenseTensor;
export function parseSparseTensor(
  input: ArrayBuffer | ArrayBufferView,
  options?: TensorLimits,
): SparseTensor;
export function tensorToFloat32(
  tensor: DenseTensor | SparseTensor,
  options?: { normalized?: boolean },
): Float32Array;

export interface AauConfig {
  profile: string;
  timescale: number;
}

export interface ConfigSample extends AauConfig {}
export interface BlendshapeSample {
  blendshapeSetId: number;
  confidencePresent: boolean;
  blendshapeWeights: Array<[number, number]>;
  blendshapeConfidences: number[] | null;
}
export interface JointSample {
  jointSetId: number;
  velocityPresent: boolean;
  jointTransforms: Array<[number, Float32Array]>;
  jointVelocities: Array<[number, Float32Array]> | null;
}
export interface LandmarkSample {
  landmarkSetId: number;
  velocityPresent: boolean;
  confidencePresent: boolean;
  is3d: boolean;
  landmarks: Array<[number, Float32Array]>;
  landmarkVelocities: Float32Array[] | null;
  landmarkConfidences: number[] | null;
}
export interface TextureSample {
  textureSetId: number;
  confidencePresent: boolean;
  textureWeights: Array<[number, number]>;
  textureConfidences: number[] | null;
}

export type AauSample = ConfigSample | BlendshapeSample | JointSample | LandmarkSample | TextureSample;
export interface TypedAauFrame<
  TUnitType extends string,
  TUnitTypeCode extends number,
  TSample extends AauSample,
> {
  unitType: TUnitType;
  unitTypeCode: TUnitTypeCode;
  timestampTicks: number;
  timestamp: number;
  sample: TSample;
}

export type ConfigFrame = TypedAauFrame<'config', 0, ConfigSample>;
export type BlendshapeFrame = TypedAauFrame<'blendshape', 1, BlendshapeSample>;
export type JointFrame = TypedAauFrame<'joint', 2, JointSample>;
export type LandmarkFrame = TypedAauFrame<'landmark', 3, LandmarkSample>;
export type TextureFrame = TypedAauFrame<'texture', 4, TextureSample>;
export type AauFrame = ConfigFrame | BlendshapeFrame | JointFrame | LandmarkFrame | TextureFrame;

export function decodeAauUnit(
  input: ArrayBuffer | ArrayBufferView,
  offset?: number,
  options?: { config?: AauConfig; limits?: AauLimits },
): { frame: AauFrame; config: AauConfig; nextOffset: number };

export function parseAauBuffer(
  input: ArrayBuffer | ArrayBufferView,
  options?: { initialConfig?: AauConfig; limits?: AauLimits },
): { frames: AauFrame[]; config: AauConfig; duration: number; bytesConsumed: number };

export class AauStreamDecoder {
  constructor(options?: { initialConfig?: AauConfig; limits?: AauLimits });
  readonly config: AauConfig;
  readonly pendingBytes: number;
  readonly bytesConsumed: number;
  readonly failed: boolean;
  reset(initialConfig?: AauConfig): void;
  push(input: ArrayBuffer | ArrayBufferView): AauFrame[];
  finish(): { config: AauConfig; bytesConsumed: number };
}

export const JOINT_ANIMATION_STAGES: readonly [
  'decodeJointPose',
  'forwardKinematics',
  'inverseKinematics',
  'linearBlendSkinning',
];
export type JointAnimationStage = (typeof JOINT_ANIMATION_STAGES)[number];

export interface AnimationHookInput<
  TFrame extends AauFrame = AauFrame,
  TContext = unknown,
> {
  frame: TFrame;
  sample: TFrame['sample'];
  context: TContext;
  pipeline: AnimationPipeline<TContext>;
}

export interface JointHookInput<TContext = unknown> extends AnimationHookInput<JointFrame, TContext> {
  pose: unknown;
  stage: JointAnimationStage;
}

export interface FrameDispatchResult<TFrame extends AauFrame = AauFrame> {
  frame: TFrame;
  handled: boolean;
  handlerResult: unknown;
  executedStages: readonly JointAnimationStage[];
}

export interface JointDispatchInput<TContext = unknown> extends AnimationHookInput<JointFrame, TContext> {
  pose: unknown;
  skinningResult: unknown;
  handled: boolean;
  executedStages: readonly JointAnimationStage[];
}

export interface JointDispatchResult<TContext = unknown> extends JointDispatchInput<TContext> {
  handlerResult: unknown;
}

export interface AnimationPipelineOptions<TContext = unknown> {
  onFrame?: (input: AnimationHookInput<AauFrame, TContext>) => unknown | Promise<unknown>;
  onConfig?: (input: AnimationHookInput<ConfigFrame, TContext>) => unknown | Promise<unknown>;
  onBlendshape?: (input: AnimationHookInput<BlendshapeFrame, TContext>) => unknown | Promise<unknown>;
  onJoint?: (input: JointDispatchInput<TContext>) => unknown | Promise<unknown>;
  onLandmark?: (input: AnimationHookInput<LandmarkFrame, TContext>) => unknown | Promise<unknown>;
  onTexture?: (input: AnimationHookInput<TextureFrame, TContext>) => unknown | Promise<unknown>;
  joint?: Partial<Record<JointAnimationStage, (input: JointHookInput<TContext>) => unknown | Promise<unknown>>>;
}

export class AnimationPipeline<TContext = unknown> {
  constructor(options?: AnimationPipelineOptions<TContext>);
  readonly capabilities: Readonly<{
    forwardKinematics: boolean;
    inverseKinematics: boolean;
    linearBlendSkinning: boolean;
  }>;
  dispatch(frame: JointFrame, context?: TContext): Promise<JointDispatchResult<TContext>>;
  dispatch<TFrame extends Exclude<AauFrame, JointFrame>>(
    frame: TFrame,
    context?: TContext,
  ): Promise<FrameDispatchResult<TFrame>>;
  dispatch(
    frame: AauFrame,
    context?: TContext,
  ): Promise<FrameDispatchResult | JointDispatchResult<TContext>>;
  dispatchAll(
    frames: Iterable<AauFrame>,
    context?: TContext,
  ): Promise<Array<FrameDispatchResult | JointDispatchResult<TContext>>>;
}

export function createAnimationPipeline<TContext = unknown>(
  options?: AnimationPipelineOptions<TContext>,
): AnimationPipeline<TContext>;
