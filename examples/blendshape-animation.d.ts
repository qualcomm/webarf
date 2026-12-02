// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

import type {
  AnimationHookInput,
  AnimationPipeline,
  BlendshapeFrame,
} from '../src/index.js';

export interface BlendshapeGeometry {
  /** Absolute neutral/base vertex positions as flat xyz triplets. */
  basePositions: Float32Array;
  /** Absolute target vertex positions keyed by ARF ShapeKey.id. */
  targets: Iterable<readonly [shapeId: number, positions: Float32Array]>;
}

export interface BlendshapeUpdate<TContext = unknown>
  extends AnimationHookInput<BlendshapeFrame, TContext> {
  /** Newly allocated deformed positions. Base and target arrays are unchanged. */
  positions: Float32Array;
}

export interface BlendshapeAnimationOptions<TContext = unknown> {
  /** Geometry definitions keyed by ARF BlendshapeSet.id. */
  sets: Iterable<readonly [blendshapeSetId: number, definition: BlendshapeGeometry]>;
  /** Optional renderer/application handoff invoked after CPU evaluation. */
  onUpdate?: (update: BlendshapeUpdate<TContext>) => unknown | Promise<unknown>;
}

export function evaluateBlendshape(
  basePositions: Float32Array,
  targets: Iterable<readonly [shapeId: number, positions: Float32Array]>,
  weightPairs: Iterable<readonly [shapeId: number, weight: number]>,
  output?: Float32Array,
): Float32Array;

export function createBlendshapeAnimationPipeline<TContext = unknown>(
  options: BlendshapeAnimationOptions<TContext>,
): AnimationPipeline<TContext>;
