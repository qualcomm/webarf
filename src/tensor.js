// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

import { DEFAULT_TENSOR_LIMITS } from './constants.js';
import { TensorError } from './errors.js';

const COMPONENTS = Object.freeze({
  5120: { ArrayType: Int8Array, bytes: 1, read: 'getInt8', min: -128, max: 127 },
  5121: { ArrayType: Uint8Array, bytes: 1, read: 'getUint8', min: 0, max: 255 },
  5122: { ArrayType: Int16Array, bytes: 2, read: 'getInt16', min: -32768, max: 32767 },
  5123: { ArrayType: Uint16Array, bytes: 2, read: 'getUint16', min: 0, max: 65535 },
  5125: { ArrayType: Uint32Array, bytes: 4, read: 'getUint32', min: 0, max: 4294967295 },
  5126: { ArrayType: Float32Array, bytes: 4, read: 'getFloat32' },
});

const INDEX_COMPONENTS = new Set([5120, 5121, 5122, 5123, 5125]);

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError('Tensor input must be an ArrayBuffer or typed-array view');
}

function limitsFrom(options) {
  const limits = {
    maxDimensions: options.maxDimensions ?? DEFAULT_TENSOR_LIMITS.maxDimensions,
    maxElements: options.maxElements ?? DEFAULT_TENSOR_LIMITS.maxElements,
  };
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new TypeError(`Tensor ${name} must be a positive safe integer`);
    }
  }
  return limits;
}

class TensorCursor {
  constructor(input) {
    this.bytes = toBytes(input);
    this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    this.offset = 0;
  }

  require(count, label) {
    if (!Number.isInteger(count) || count < 0 || this.offset > this.bytes.byteLength - count) {
      throw new TensorError(`${label} exceeds tensor payload`);
    }
  }

  int32(label) {
    this.require(4, label);
    const value = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return value;
  }

  values(componentType, count, label) {
    const component = COMPONENTS[componentType];
    if (!component) throw new TensorError(`Unsupported tensor component type ${componentType}`);
    this.require(component.bytes * count, label);
    const values = new component.ArrayType(count);
    for (let index = 0; index < count; index++) {
      values[index] = component.bytes === 1
        ? this.view[component.read](this.offset)
        : this.view[component.read](this.offset, true);
      this.offset += component.bytes;
    }
    return values;
  }

  finish() {
    if (this.offset !== this.bytes.byteLength) {
      throw new TensorError('Tensor payload contains trailing bytes');
    }
  }
}

function readDimensions(cursor, limits) {
  const dimensionCount = cursor.int32('num_of_dims');
  if (dimensionCount <= 0 || dimensionCount > limits.maxDimensions) {
    throw new TensorError(`num_of_dims ${dimensionCount} is outside the configured range`);
  }
  const dimensions = [];
  let elementCount = 1;
  for (let index = 0; index < dimensionCount; index++) {
    const dimension = cursor.int32(`dims[${index}]`);
    if (dimension <= 0) throw new TensorError(`dims[${index}] must be greater than zero`);
    if (elementCount > Math.floor(limits.maxElements / dimension)) {
      throw new TensorError(`Tensor exceeds ${limits.maxElements} elements`);
    }
    elementCount *= dimension;
    dimensions.push(dimension);
  }
  return { dimensions, elementCount };
}

export function parseDenseTensor(input, options = {}) {
  const cursor = new TensorCursor(input);
  const limits = limitsFrom(options);
  const { dimensions, elementCount } = readDimensions(cursor, limits);
  const componentType = cursor.int32('dtype');
  const data = cursor.values(componentType, elementCount, 'dense tensor data');
  cursor.finish();
  return {
    dimensions,
    componentType,
    data,
    elementCount,
    sparse: false,
  };
}

export function parseSparseTensor(input, options = {}) {
  const cursor = new TensorCursor(input);
  const limits = limitsFrom(options);
  const { dimensions, elementCount } = readDimensions(cursor, limits);
  const valueCount = cursor.int32('valueCount');
  if (valueCount < 0 || valueCount > elementCount) {
    throw new TensorError(`valueCount ${valueCount} is outside the tensor element range`);
  }
  const indexComponentType = cursor.int32('itype');
  if (!INDEX_COMPONENTS.has(indexComponentType)) {
    throw new TensorError(`Sparse tensor index type ${indexComponentType} must be a glTF integer component type`);
  }
  const componentType = cursor.int32('dtype');
  if (!COMPONENTS[componentType]) throw new TensorError(`Unsupported tensor component type ${componentType}`);
  const indices = cursor.values(indexComponentType, valueCount, 'sparse tensor indices');
  const values = cursor.values(componentType, valueCount, 'sparse tensor data');
  cursor.finish();

  const seen = new Set();
  for (const index of indices) {
    if (index < 0 || index >= elementCount) throw new TensorError(`Sparse tensor index ${index} is out of range`);
    if (seen.has(index)) throw new TensorError(`Sparse tensor index ${index} is duplicated`);
    seen.add(index);
  }

  return {
    dimensions,
    componentType,
    indexComponentType,
    indices,
    values,
    elementCount,
    valueCount,
    sparse: true,
  };
}

function normalizedInteger(value, component) {
  if (component.min === 0) return value / component.max;
  return Math.max(value / component.max, -1);
}

export function tensorToFloat32(tensor, options = {}) {
  if (!tensor || typeof tensor !== 'object') throw new TypeError('A parsed tensor is required');
  const component = COMPONENTS[tensor.componentType];
  if (!component) throw new TensorError(`Unsupported tensor component type ${tensor.componentType}`);
  const normalize = options.normalized === true && tensor.componentType !== 5126;
  const output = new Float32Array(tensor.elementCount);

  if (tensor.sparse) {
    for (let index = 0; index < tensor.valueCount; index++) {
      const value = tensor.values[index];
      output[tensor.indices[index]] = normalize ? normalizedInteger(value, component) : value;
    }
    return output;
  }

  for (let index = 0; index < tensor.elementCount; index++) {
    const value = tensor.data[index];
    output[index] = normalize ? normalizedInteger(value, component) : value;
  }
  return output;
}
