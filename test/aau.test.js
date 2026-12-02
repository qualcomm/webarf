// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AauError,
  AauStreamDecoder,
  decodeAauUnit,
  parseAauBuffer,
} from '../src/index.js';
import { BinaryWriter, aauUnit, concatBytes, createAauStream } from './fixtures.js';

function close(actual, expected, epsilon = 1e-5) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} ~= ${expected}`);
}

test('decodes all defined AAU types with specification-sized velocity vectors', () => {
  const stream = createAauStream();
  const result = parseAauBuffer(stream);
  assert.deepEqual(result.frames.map((frame) => frame.unitType), [
    'config', 'blendshape', 'joint', 'landmark', 'texture',
  ]);
  assert.deepEqual(result.frames.map((frame) => frame.timestamp), [0, 0.1, 0.2, 0.3, 0.4]);
  assert.equal(result.config.profile, 'strict-v1');

  const joint = result.frames[2].sample;
  assert.deepEqual(Array.from(joint.jointTransforms[0][1]).slice(3, 12), [1, 0, 1, 0, 2, 0, 0, 1, 3]);
  assert.equal(joint.jointVelocities[0][1].length, 3);
  close(joint.jointVelocities[0][1][2], 0.3);

  const landmark = result.frames[3].sample;
  assert.equal(landmark.landmarkVelocities[0].length, 3);
  assert.deepEqual(Array.from(landmark.landmarkVelocities[0]).map((value) => Number(value.toFixed(1))), [0.4, 0.5, 0.6]);
  close(landmark.landmarkConfidences[0], 0.95);
});

test('retains arbitrarily fragmented units in the incremental decoder', () => {
  const bytes = createAauStream();
  const decoder = new AauStreamDecoder();
  const frames = [];
  for (let offset = 0; offset < bytes.length; offset++) {
    frames.push(...decoder.push(bytes.subarray(offset, offset + 1)));
  }
  assert.equal(frames.length, 5);
  assert.equal(decoder.pendingBytes, 0);
  assert.equal(decoder.finish().bytesConsumed, bytes.byteLength);
});

test('rejects reserved bits, missing CONFIG, legacy padding, and truncated vector velocity', () => {
  const badFlags = concatBytes(
    createAauStream().subarray(0, 23),
    aauUnit(1, 100, new BinaryWriter().u16(40).u8(0x01).u16(0).u16(1).f32(1).output()),
  );
  assert.throws(() => parseAauBuffer(badFlags), AauError);

  const nonConfig = aauUnit(4, 0, new BinaryWriter().u16(60).u8(0).u16(0).u16(1).f32(1).output());
  assert.throws(() => parseAauBuffer(nonConfig), /must begin with a CONFIG/);
  assert.throws(() => parseAauBuffer(new Uint8Array()), /must contain a CONFIG/);
  assert.doesNotThrow(() => parseAauBuffer(new Uint8Array(), {
    initialConfig: { profile: 'out-of-band', timescale: 1000 },
  }));
  const emptyDecoder = new AauStreamDecoder();
  assert.throws(() => emptyDecoder.finish(), /without a CONFIG/);
  assert.throws(() => parseAauBuffer(concatBytes(createAauStream(), Uint8Array.of(0))), /Truncated AAU header/);

  const profile = new TextEncoder().encode('strict-v1');
  const config = aauUnit(0, 0, new BinaryWriter().u8(profile.length).raw(profile).f32(1000).output());
  const malformedLandmark = aauUnit(3, 1, new BinaryWriter()
    .u16(50).u8(0xa0).u16(0).u16(4)
    .f32(1).f32(2).f32(3)
    .f32(0.4)
    .output());
  assert.throws(() => parseAauBuffer(concatBytes(config, malformedLandmark)), /LANDMARK velocity/);
  assert.throws(() => parseAauBuffer(config, { limits: { maxBufferBytes: Infinity } }), TypeError);
  assert.throws(() => decodeAauUnit(config, -1), TypeError);
});
