// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

import { createAnimationPipeline } from '../src/index.js';

const MAX_AAU_ID = 0xffff;

function assertId(value, label) {
  if (!Number.isInteger(value) || value < 0 || value > MAX_AAU_ID) {
    throw new TypeError(`${label} must be an integer between 0 and ${MAX_AAU_ID}`);
  }
}

function assertPositions(value, label, expectedLength = undefined) {
  if (!(value instanceof Float32Array)) {
    throw new TypeError(`${label} must be a Float32Array`);
  }
  if (value.length === 0 || value.length % 3 !== 0) {
    throw new RangeError(`${label} must contain one or more xyz position triplets`);
  }
  if (expectedLength !== undefined && value.length !== expectedLength) {
    throw new RangeError(`${label} must contain ${expectedLength} values`);
  }
  for (const component of value) {
    if (!Number.isFinite(component)) throw new RangeError(`${label} must contain only finite values`);
  }
}

function normalizeTargets(targets, baseLength, setId, copy = true) {
  if (!targets || typeof targets[Symbol.iterator] !== 'function') {
    throw new TypeError(`Blendshape set ${setId} targets must be an iterable of [shapeId, positions] pairs`);
  }
  const normalized = new Map();
  for (const entry of targets) {
    if (!Array.isArray(entry) || entry.length !== 2) {
      throw new TypeError(`Blendshape set ${setId} targets must contain [shapeId, positions] pairs`);
    }
    const [shapeId, positions] = entry;
    assertId(shapeId, `Blendshape set ${setId} shape id`);
    if (normalized.has(shapeId)) {
      throw new RangeError(`Blendshape set ${setId} contains duplicate shape id ${shapeId}`);
    }
    assertPositions(positions, `Blendshape set ${setId} shape ${shapeId}`, baseLength);
    normalized.set(shapeId, copy ? new Float32Array(positions) : positions);
  }
  return normalized;
}

function normalizeSets(sets) {
  if (!sets || typeof sets[Symbol.iterator] !== 'function') {
    throw new TypeError('sets must be an iterable of [blendshapeSetId, definition] pairs');
  }
  const normalized = new Map();
  for (const entry of sets) {
    if (!Array.isArray(entry) || entry.length !== 2) {
      throw new TypeError('sets must contain [blendshapeSetId, definition] pairs');
    }
    const [setId, definition] = entry;
    assertId(setId, 'Blendshape set id');
    if (normalized.has(setId)) throw new RangeError(`Duplicate blendshape set id ${setId}`);
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
      throw new TypeError(`Blendshape set ${setId} definition must be an object`);
    }
    assertPositions(definition.basePositions, `Blendshape set ${setId} basePositions`);
    const basePositions = new Float32Array(definition.basePositions);
    const targets = normalizeTargets(definition.targets, basePositions.length, setId);
    normalized.set(setId, Object.freeze({ basePositions, targets }));
  }
  return normalized;
}

function evaluateKnownSet(definition, weightPairs, output) {
  const { basePositions, targets } = definition;
  const result = output ?? new Float32Array(basePositions.length);
  assertPositions(result, 'Blendshape output', basePositions.length);
  if (result === basePositions || Array.from(targets.values()).includes(result)) {
    throw new TypeError('Blendshape output must not alias the base or a target position array');
  }
  result.set(basePositions);

  if (!weightPairs || typeof weightPairs[Symbol.iterator] !== 'function') {
    throw new TypeError('Blendshape weights must be an iterable of [shapeId, weight] pairs');
  }
  for (const pair of weightPairs) {
    if (!Array.isArray(pair) || pair.length !== 2) {
      throw new TypeError('Blendshape weights must contain [shapeId, weight] pairs');
    }
    const [shapeId, weight] = pair;
    assertId(shapeId, 'Blendshape shape id');
    if (!Number.isFinite(weight)) throw new TypeError(`Blendshape ${shapeId} weight must be finite`);
    const target = targets.get(shapeId);
    if (!target) throw new RangeError(`Blendshape target ${shapeId} is not defined`);
    for (let index = 0; index < result.length; index++) {
      result[index] += weight * (target[index] - basePositions[index]);
    }
  }
  return result;
}

/**
 * Evaluates the ARF blendshape equation using absolute base/target positions:
 * v_out = v_0 + sum(weight_i * (v_i - v_0)).
 */
export function evaluateBlendshape(basePositions, targets, weightPairs, output = undefined) {
  assertPositions(basePositions, 'Blendshape basePositions');
  const definition = {
    basePositions,
    targets: normalizeTargets(targets, basePositions.length, 'input', false),
  };
  return evaluateKnownSet(definition, weightPairs, output);
}

/**
 * Creates an AnimationPipeline whose BLENDSHAPE hook evaluates decoded ARF
 * weights on the CPU. Uploading the resulting positions remains caller-owned.
 */
export function createBlendshapeAnimationPipeline(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Blendshape animation options must be an object');
  }
  const sets = normalizeSets(options.sets);
  if (options.onUpdate !== undefined && typeof options.onUpdate !== 'function') {
    throw new TypeError('onUpdate must be a function when provided');
  }

  return createAnimationPipeline({
    async onBlendshape(input) {
      const setId = input.sample.blendshapeSetId;
      const definition = sets.get(setId);
      if (!definition) throw new RangeError(`Blendshape set ${setId} is not defined`);
      const positions = evaluateKnownSet(definition, input.sample.blendshapeWeights);
      await options.onUpdate?.({ ...input, positions });
      return positions;
    },
  });
}
