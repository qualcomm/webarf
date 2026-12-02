// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';

import { createAnimationPipeline, parseAauBuffer } from '../src/index.js';
import { createAauStream } from './fixtures.js';

test('ships no default FK, IK, or LBS implementation', async () => {
  const jointFrame = parseAauBuffer(createAauStream()).frames[2];
  const pipeline = createAnimationPipeline();
  assert.deepEqual(pipeline.capabilities, {
    forwardKinematics: false,
    inverseKinematics: false,
    linearBlendSkinning: false,
  });
  const result = await pipeline.dispatch(jointFrame);
  assert.equal(result.handled, false);
  assert.equal(result.pose, jointFrame.sample.jointTransforms);
  assert.deepEqual(result.executedStages, []);
});

test('integrates caller-supplied joint stages in a deterministic order', async () => {
  const jointFrame = parseAauBuffer(createAauStream()).frames[2];
  const calls = [];
  const pipeline = createAnimationPipeline({
    joint: {
      decodeJointPose({ pose }) {
        calls.push('decode');
        return { source: pose };
      },
      forwardKinematics({ pose }) {
        calls.push('fk');
        return { ...pose, world: true };
      },
      inverseKinematics({ pose }) {
        calls.push('ik');
        return { ...pose, constrained: true };
      },
      linearBlendSkinning({ pose }) {
        calls.push('lbs');
        return { vertexBuffer: true, pose };
      },
    },
    onJoint({ pose }) {
      calls.push('joint');
      assert.equal(pose.constrained, true);
    },
  });
  const result = await pipeline.dispatch(jointFrame, { target: 'renderer-owned' });
  assert.deepEqual(calls, ['decode', 'fk', 'ik', 'lbs', 'joint']);
  assert.deepEqual(result.executedStages, [
    'decodeJointPose', 'forwardKinematics', 'inverseKinematics', 'linearBlendSkinning',
  ]);
  assert.equal(result.skinningResult.vertexBuffer, true);
});

test('routes non-joint AAU frames through format-specific hooks', async () => {
  const blendshapeFrame = parseAauBuffer(createAauStream()).frames[1];
  let weight = 0;
  const pipeline = createAnimationPipeline({
    onBlendshape({ sample }) {
      weight = sample.blendshapeWeights[0][1];
    },
  });
  const result = await pipeline.dispatch(blendshapeFrame);
  assert.equal(result.handled, true);
  assert.equal(weight, 0.75);
});
