// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

import {
  AauStreamDecoder,
  ArfValidationError,
  createAnimationPipeline,
  loadArfz,
  parseArfDocument,
  parseDenseTensor,
  tensorToFloat32,
  validateArfDocument,
  type AauFrame,
  type JointFrame,
} from '../src/index.js';
import {
  createBlendshapeAnimationPipeline,
  evaluateBlendshape,
} from 'webarf/examples/blendshape-animation';

const validation = validateArfDocument('{"preamble":{}}');
if (!validation.valid) {
  for (const issue of validation.errors) issue.instancePath.toUpperCase();
}

const document = parseArfDocument({
  preamble: { signature: 'ARF', version: '1.0', supportedAnimations: {} },
  identity: { name: 'type-test', id: 'type-test', gender: 'unspecified' },
  structure: { assets: [] },
  components: { meshes: [] },
  data: [],
});
document.getData(1)?.uri.toUpperCase();

const decoder = new AauStreamDecoder({
  initialConfig: { profile: 'out-of-band', timescale: 1000 },
});
const decoded: AauFrame[] = decoder.push(new Uint8Array());

interface EngineContext {
  rigName: string;
}

const pipeline = createAnimationPipeline<EngineContext>({
  onBlendshape({ sample }) {
    sample.blendshapeWeights[0]?.[1].toFixed(2);
  },
  joint: {
    inverseKinematics({ pose, stage, context }) {
      stage.toUpperCase();
      context.rigName.toUpperCase();
      return pose;
    },
    linearBlendSkinning({ frame, pose }) {
      frame.sample.jointTransforms.length.toFixed();
      return { pose };
    },
  },
  onJoint({ frame, executedStages }) {
    frame.sample.jointSetId.toFixed();
    executedStages[0]?.toUpperCase();
  },
});

declare const jointFrame: JointFrame;
const jointResult = await pipeline.dispatch(jointFrame, { rigName: 'type-test' });
jointResult.executedStages[0]?.toUpperCase();

for (const frame of decoded) {
  if (frame.unitType === 'landmark') frame.sample.landmarks.length.toFixed();
}

declare const archiveBytes: Uint8Array;
const archive = await loadArfz(archiveBytes);
const tensor = parseDenseTensor(await archive.readData(1));
tensorToFloat32(tensor).byteLength.toFixed();
archive.close();

new ArfValidationError(validation.errors);

const basePositions = new Float32Array([0, 0, 0]);
const targetPositions = new Float32Array([0, 1, 0]);
evaluateBlendshape(basePositions, new Map([[1, targetPositions]]), [[1, 0.5]])[1]?.toFixed();
createBlendshapeAnimationPipeline<EngineContext>({
  sets: new Map([[40, {
    basePositions,
    targets: new Map([[1, targetPositions]]),
  }]]),
  onUpdate({ positions, context }) {
    positions.byteLength.toFixed();
    context.rigName.toUpperCase();
  },
});
