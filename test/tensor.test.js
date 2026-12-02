// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  TensorError,
  parseDenseTensor,
  parseSparseTensor,
  tensorToFloat32,
} from '../src/index.js';

function denseFixture() {
  const buffer = new ArrayBuffer(4 + 8 + 4 + 4);
  const view = new DataView(buffer);
  view.setInt32(0, 2, true);
  view.setInt32(4, 2, true);
  view.setInt32(8, 2, true);
  view.setInt32(12, 5121, true);
  new Uint8Array(buffer, 16).set([0, 127, 255, 64]);
  return new Uint8Array(buffer);
}

test('parses bounded dense tensors and normalizes integer components', () => {
  const bytes = denseFixture();
  const unaligned = new Uint8Array(bytes.length + 1);
  unaligned.set(bytes, 1);
  const tensor = parseDenseTensor(unaligned.subarray(1));
  assert.deepEqual(tensor.dimensions, [2, 2]);
  assert.deepEqual(Array.from(tensor.data), [0, 127, 255, 64]);
  const normalized = tensorToFloat32(tensor, { normalized: true });
  assert.equal(normalized[0], 0);
  assert.equal(normalized[2], 1);
});

test('parses sparse tensors without silently accepting duplicate or out-of-range indices', () => {
  const buffer = new ArrayBuffer(4 + 4 + 12 + 4 + 8);
  const view = new DataView(buffer);
  view.setInt32(0, 1, true);
  view.setInt32(4, 4, true);
  view.setInt32(8, 2, true);
  view.setInt32(12, 5123, true);
  view.setInt32(16, 5126, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 3, true);
  view.setFloat32(24, 0.5, true);
  view.setFloat32(28, 1.5, true);
  const tensor = parseSparseTensor(buffer);
  assert.deepEqual(Array.from(tensorToFloat32(tensor)), [0, 0.5, 0, 1.5]);

  view.setUint16(22, 1, true);
  assert.throws(() => parseSparseTensor(buffer), TensorError);
});

test('accepts signed glTF sparse index storage but rejects negative indices', () => {
  const buffer = new ArrayBuffer(4 + 4 + 12 + 1 + 4);
  const view = new DataView(buffer);
  view.setInt32(0, 1, true);
  view.setInt32(4, 4, true);
  view.setInt32(8, 1, true);
  view.setInt32(12, 5120, true);
  view.setInt32(16, 5126, true);
  view.setInt8(20, 2);
  view.setFloat32(21, 0.75, true);
  assert.deepEqual(Array.from(tensorToFloat32(parseSparseTensor(buffer))), [0, 0, 0.75, 0]);

  view.setInt8(20, -1);
  assert.throws(() => parseSparseTensor(buffer), /out of range/);
});

test('rejects tensor trailing bytes and configured element-limit violations', () => {
  const dense = denseFixture();
  const withTrailing = new Uint8Array(dense.length + 1);
  withTrailing.set(dense);
  assert.throws(() => parseDenseTensor(withTrailing), /trailing bytes/);
  assert.throws(() => parseDenseTensor(dense, { maxElements: 3 }), /exceeds 3 elements/);
  assert.throws(() => parseDenseTensor(dense, { maxDimensions: 0 }), TypeError);
});
