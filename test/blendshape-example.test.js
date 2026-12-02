// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createBlendshapeAnimationPipeline,
  evaluateBlendshape,
} from '../examples/blendshape-animation.js';
import { parseAauBuffer } from '../src/index.js';
import { createAauStream } from './fixtures.js';

const base = new Float32Array([
  0, 0, 0,
  1, 0, 0,
]);
const smile = new Float32Array([
  0, 1, 0,
  1, 1, 0,
]);
const widen = new Float32Array([
  -1, 0, 0,
  2, 0, 0,
]);

test('evaluates the ARF blendshape equation without mutating source geometry', () => {
  const result = evaluateBlendshape(
    base,
    new Map([[1, smile], [2, widen]]),
    [[1, 0.5], [2, 0.25]],
  );
  assert.deepEqual(Array.from(result), [-0.25, 0.5, 0, 1.25, 0.5, 0]);
  assert.deepEqual(Array.from(base), [0, 0, 0, 1, 0, 0]);
  assert.deepEqual(Array.from(smile), [0, 1, 0, 1, 1, 0]);
  assert.deepEqual(Array.from(widen), [-1, 0, 0, 2, 0, 0]);
});

test('implements BLENDSHAPE handling through AnimationPipeline.onBlendshape', async () => {
  const frame = parseAauBuffer(createAauStream()).frames.find(
    (candidate) => candidate.unitType === 'blendshape',
  );
  const updates = [];
  const pipeline = createBlendshapeAnimationPipeline({
    sets: new Map([[40, {
      basePositions: base,
      targets: new Map([[1, smile]]),
    }]]),
    onUpdate({ frame: updatedFrame, positions, context }) {
      updates.push({ updatedFrame, positions, context });
    },
  });

  const context = { renderer: 'application-owned' };
  const dispatch = await pipeline.dispatch(frame, context);
  assert.equal(dispatch.handled, true);
  assert.deepEqual(Array.from(dispatch.handlerResult), [0, 0.75, 0, 1, 0.75, 0]);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].updatedFrame, frame);
  assert.equal(updates[0].context, context);
});

test('rejects undefined sets, targets, and geometry with mismatched topology', async () => {
  assert.throws(() => createBlendshapeAnimationPipeline(), TypeError);
  assert.throws(() => createBlendshapeAnimationPipeline({
    sets: new Map([[40, {
      basePositions: base,
      targets: new Map([[1, new Float32Array([0, 1, 0])]]),
    }]]),
  }), /must contain 6 values/);

  const frame = parseAauBuffer(createAauStream()).frames.find(
    (candidate) => candidate.unitType === 'blendshape',
  );
  const pipeline = createBlendshapeAnimationPipeline({
    sets: new Map([[41, { basePositions: base, targets: new Map([[1, smile]]) }]]),
  });
  await assert.rejects(pipeline.dispatch(frame), /set 40 is not defined/);

  const missingTarget = createBlendshapeAnimationPipeline({
    sets: new Map([[40, { basePositions: base, targets: new Map([[2, widen]]) }]]),
  });
  await assert.rejects(missingTarget.dispatch(frame), /target 1 is not defined/);
});
