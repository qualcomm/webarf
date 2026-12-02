// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

import { AAU_UNIT_NAME, AAU_UNIT_TYPE, DEFAULT_AAU_LIMITS } from './constants.js';
import { AauError } from './errors.js';

const HEADER_BYTES = 5;
const TIMESTAMP_BYTES = 4;

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError('AAU input must be an ArrayBuffer or typed-array view');
}

function normalizeLimits(input = {}) {
  const limits = {
    maxBufferBytes: input.maxBufferBytes ?? DEFAULT_AAU_LIMITS.maxBufferBytes,
    maxUnitBytes: {
      ...DEFAULT_AAU_LIMITS.maxUnitBytes,
      ...(input.maxUnitBytes || {}),
    },
  };
  if (!Number.isSafeInteger(limits.maxBufferBytes) || limits.maxBufferBytes <= 0) {
    throw new TypeError('AAU maxBufferBytes must be a positive safe integer');
  }
  for (let unitType = AAU_UNIT_TYPE.CONFIG; unitType <= AAU_UNIT_TYPE.TEXTURE; unitType++) {
    const value = limits.maxUnitBytes[unitType];
    if (!Number.isSafeInteger(value) || value < TIMESTAMP_BYTES) {
      throw new TypeError(`AAU maxUnitBytes[${unitType}] must be a safe integer of at least ${TIMESTAMP_BYTES}`);
    }
  }
  return limits;
}

function validTimescale(value) {
  return Number.isFinite(value) && value > 0;
}

class Cursor {
  constructor(bytes, start, end) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > bytes.byteLength) {
      throw new AauError('Invalid AAU payload range', start);
    }
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.offset = start;
    this.end = end;
  }

  require(count, label) {
    if (!Number.isInteger(count) || count < 0 || this.offset > this.end - count) {
      throw new AauError(`${label} exceeds the declared AAU payload`, this.offset);
    }
  }

  u8(label) {
    this.require(1, label);
    return this.view.getUint8(this.offset++);
  }

  u16(label) {
    this.require(2, label);
    const value = this.view.getUint16(this.offset, false);
    this.offset += 2;
    return value;
  }

  f32(label) {
    this.require(4, label);
    const value = this.view.getFloat32(this.offset, false);
    this.offset += 4;
    return value;
  }

  utf8(count, label) {
    this.require(count, label);
    const bytes = this.bytes.subarray(this.offset, this.offset + count);
    this.offset += count;
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (error) {
      throw new AauError(`${label} is not valid UTF-8`, this.offset - count, { cause: error });
    }
  }

  floatVector(count, label) {
    this.require(count * 4, label);
    const vector = new Float32Array(count);
    for (let index = 0; index < count; index++) vector[index] = this.f32(label);
    return vector;
  }

  finish() {
    if (this.offset !== this.end) {
      throw new AauError('AAU payload contains trailing bytes', this.offset);
    }
  }
}

function inspectHeader(bytes, offset, limits) {
  if (offset + HEADER_BYTES > bytes.byteLength) return { incomplete: true };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = view.getUint8(offset);
  const unitType = header >> 1;
  const reserved = header & 1;
  const unitLength = view.getUint32(offset + 1, false);
  if (reserved !== 0) throw new AauError('AAU header reserved bit must be zero', offset);
  if (unitType < AAU_UNIT_TYPE.CONFIG || unitType > AAU_UNIT_TYPE.TEXTURE) {
    throw new AauError(`Unsupported reserved or unspecified AAU unit type ${unitType}`, offset);
  }
  const maxUnitBytes = limits.maxUnitBytes[unitType];
  if (unitLength < TIMESTAMP_BYTES || unitLength > maxUnitBytes) {
    throw new AauError(`AAU unit length ${unitLength} is outside the configured range`, offset + 1);
  }
  const end = offset + HEADER_BYTES + unitLength;
  return {
    incomplete: end > bytes.byteLength,
    unitType,
    unitLength,
    payloadStart: offset + HEADER_BYTES,
    end,
  };
}

function requireReservedBits(flags, mask, label, offset) {
  if ((flags & mask) !== 0) throw new AauError(`${label} reserved bits must be zero`, offset);
}

function decodeBody(unitType, cursor) {
  if (unitType === AAU_UNIT_TYPE.CONFIG) {
    const profileLength = cursor.u8('CONFIG profile length');
    const profile = cursor.utf8(profileLength, 'CONFIG profile');
    const timescaleOffset = cursor.offset;
    const timescale = cursor.f32('CONFIG timescale');
    if (!validTimescale(timescale)) {
      throw new AauError('CONFIG timescale must be finite and greater than zero', timescaleOffset);
    }
    return { profile, timescale };
  }

  if (unitType === AAU_UNIT_TYPE.BLENDSHAPE || unitType === AAU_UNIT_TYPE.TEXTURE) {
    const setId = cursor.u16('animation set id');
    const flagsOffset = cursor.offset;
    const flags = cursor.u8('weight flags');
    requireReservedBits(flags, 0x7f, 'weight flags', flagsOffset);
    const confidencePresent = (flags & 0x80) !== 0;
    const count = cursor.u16('weight count') + 1;
    const weights = [];
    const confidences = confidencePresent ? [] : null;
    for (let index = 0; index < count; index++) {
      weights.push([cursor.u16('target id'), cursor.f32('target weight')]);
      if (confidencePresent) confidences.push(cursor.f32('target confidence'));
    }
    if (unitType === AAU_UNIT_TYPE.BLENDSHAPE) {
      return {
        blendshapeSetId: setId,
        confidencePresent,
        blendshapeWeights: weights,
        blendshapeConfidences: confidences,
      };
    }
    return {
      textureSetId: setId,
      confidencePresent,
      textureWeights: weights,
      textureConfidences: confidences,
    };
  }

  if (unitType === AAU_UNIT_TYPE.JOINT) {
    const jointSetId = cursor.u16('JOINT set id');
    const flagsOffset = cursor.offset;
    const flags = cursor.u8('JOINT flags');
    requireReservedBits(flags, 0x7f, 'JOINT flags', flagsOffset);
    const velocityPresent = (flags & 0x80) !== 0;
    const count = cursor.u16('JOINT count') + 1;
    const jointTransforms = [];
    const jointVelocities = velocityPresent ? [] : null;
    for (let index = 0; index < count; index++) {
      const jointId = cursor.u16('JOINT id');
      jointTransforms.push([jointId, cursor.floatVector(16, 'JOINT transform')]);
      if (velocityPresent) {
        jointVelocities.push([jointId, cursor.floatVector(3, 'JOINT velocity')]);
      }
    }
    return { jointSetId, velocityPresent, jointTransforms, jointVelocities };
  }

  if (unitType === AAU_UNIT_TYPE.LANDMARK) {
    const landmarkSetId = cursor.u16('LANDMARK set id');
    const flagsOffset = cursor.offset;
    const flags = cursor.u8('LANDMARK flags');
    requireReservedBits(flags, 0x1f, 'LANDMARK flags', flagsOffset);
    const velocityPresent = (flags & 0x80) !== 0;
    const confidencePresent = (flags & 0x40) !== 0;
    const is3d = (flags & 0x20) !== 0;
    const count = cursor.u16('LANDMARK count') + 1;
    const coordinateCount = is3d ? 3 : 2;
    const landmarks = [];
    const landmarkVelocities = velocityPresent ? [] : null;
    const landmarkConfidences = confidencePresent ? [] : null;
    for (let index = 0; index < count; index++) {
      const landmarkId = cursor.u16('LANDMARK id');
      landmarks.push([landmarkId, cursor.floatVector(coordinateCount, 'LANDMARK coordinates')]);
      if (velocityPresent) {
        landmarkVelocities.push(cursor.floatVector(coordinateCount, 'LANDMARK velocity'));
      }
      if (confidencePresent) landmarkConfidences.push(cursor.f32('LANDMARK confidence'));
    }
    return {
      landmarkSetId,
      velocityPresent,
      confidencePresent,
      is3d,
      landmarks,
      landmarkVelocities,
      landmarkConfidences,
    };
  }

  throw new AauError(`Unsupported AAU unit type ${unitType}`, cursor.offset);
}

export function decodeAauUnit(input, offset = 0, options = {}) {
  const bytes = toBytes(input);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > bytes.byteLength) {
    throw new TypeError('AAU offset must be a safe integer within the input');
  }
  const limits = normalizeLimits(options.limits);
  const header = inspectHeader(bytes, offset, limits);
  if (header.incomplete) throw new AauError('Incomplete AAU unit', offset);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const timestampTicks = view.getUint32(header.payloadStart, false);
  const bodyStart = header.payloadStart + TIMESTAMP_BYTES;
  const cursor = new Cursor(bytes, bodyStart, header.end);
  const sample = decodeBody(header.unitType, cursor);
  cursor.finish();

  const activeTimescale = options.config?.timescale ?? 1000;
  if (!validTimescale(activeTimescale)) throw new AauError('Active AAU timescale is invalid', offset);
  const config = header.unitType === AAU_UNIT_TYPE.CONFIG
    ? { profile: sample.profile, timescale: sample.timescale }
    : { profile: options.config?.profile || '', timescale: activeTimescale };
  return {
    frame: {
      unitType: AAU_UNIT_NAME[header.unitType],
      unitTypeCode: header.unitType,
      timestampTicks,
      timestamp: timestampTicks / activeTimescale,
      sample,
    },
    config,
    nextOffset: header.end,
  };
}

export function parseAauBuffer(input, options = {}) {
  const bytes = toBytes(input);
  const limits = normalizeLimits(options.limits);
  if (bytes.byteLength > limits.maxBufferBytes) {
    throw new AauError(`AAU input exceeds ${limits.maxBufferBytes} bytes`, 0);
  }
  let config = options.initialConfig
    ? { profile: options.initialConfig.profile || '', timescale: options.initialConfig.timescale }
    : { profile: '', timescale: 1000 };
  if (!validTimescale(config.timescale)) throw new AauError('Initial AAU timescale is invalid', 0);
  let hasConfiguration = Boolean(options.initialConfig);
  let offset = 0;
  const frames = [];

  while (offset < bytes.byteLength) {
    if (offset + HEADER_BYTES > bytes.byteLength) throw new AauError('Truncated AAU header', offset);
    const header = inspectHeader(bytes, offset, limits);
    if (header.incomplete) throw new AauError('Truncated AAU payload', offset);
    if (!hasConfiguration && header.unitType !== AAU_UNIT_TYPE.CONFIG) {
      throw new AauError('AAU stream must begin with a CONFIG unit', offset);
    }
    const decoded = decodeAauUnit(bytes, offset, { config, limits });
    frames.push(decoded.frame);
    config = decoded.config;
    hasConfiguration ||= header.unitType === AAU_UNIT_TYPE.CONFIG;
    offset = decoded.nextOffset;
  }

  if (!hasConfiguration) {
    throw new AauError('AAU stream must contain a CONFIG unit', 0);
  }

  return {
    frames,
    config,
    duration: frames.length ? frames.at(-1).timestamp : 0,
    bytesConsumed: offset,
  };
}

export class AauStreamDecoder {
  #limits;
  #pending = new Uint8Array(0);
  #config;
  #hasConfiguration;
  #failed = false;
  #bytesConsumed = 0;

  constructor(options = {}) {
    this.#limits = normalizeLimits(options.limits);
    this.reset(options.initialConfig);
  }

  get config() {
    return { ...this.#config };
  }

  get pendingBytes() {
    return this.#pending.byteLength;
  }

  get bytesConsumed() {
    return this.#bytesConsumed;
  }

  get failed() {
    return this.#failed;
  }

  reset(initialConfig = undefined) {
    if (initialConfig && !validTimescale(initialConfig.timescale)) {
      throw new AauError('Initial AAU timescale is invalid', 0);
    }
    this.#pending = new Uint8Array(0);
    this.#config = initialConfig
      ? { profile: initialConfig.profile || '', timescale: initialConfig.timescale }
      : { profile: '', timescale: 1000 };
    this.#hasConfiguration = Boolean(initialConfig);
    this.#failed = false;
    this.#bytesConsumed = 0;
  }

  push(input) {
    if (this.#failed) throw new AauError('AAU stream decoder is failed; call reset() before reusing it');
    const incoming = toBytes(input);
    if (incoming.byteLength > this.#limits.maxBufferBytes - this.#pending.byteLength) {
      this.#failed = true;
      throw new AauError(`AAU stream buffer exceeds ${this.#limits.maxBufferBytes} bytes`, this.#bytesConsumed);
    }
    const combined = new Uint8Array(this.#pending.byteLength + incoming.byteLength);
    combined.set(this.#pending);
    combined.set(incoming, this.#pending.byteLength);
    this.#pending = combined;

    const frames = [];
    let offset = 0;
    try {
      while (offset + HEADER_BYTES <= this.#pending.byteLength) {
        const header = inspectHeader(this.#pending, offset, this.#limits);
        if (header.incomplete) break;
        if (!this.#hasConfiguration && header.unitType !== AAU_UNIT_TYPE.CONFIG) {
          throw new AauError('AAU stream must begin with a CONFIG unit', offset);
        }
        const decoded = decodeAauUnit(this.#pending, offset, {
          config: this.#config,
          limits: this.#limits,
        });
        frames.push(decoded.frame);
        this.#config = decoded.config;
        this.#hasConfiguration ||= header.unitType === AAU_UNIT_TYPE.CONFIG;
        offset = decoded.nextOffset;
      }
    } catch (error) {
      this.#failed = true;
      if (error instanceof AauError && error.offset !== undefined) error.offset += this.#bytesConsumed;
      throw error;
    }

    if (offset > 0) {
      this.#pending = this.#pending.slice(offset);
      this.#bytesConsumed += offset;
    }
    return frames;
  }

  finish() {
    if (this.#failed) throw new AauError('AAU stream decoder is failed; call reset() before reusing it');
    if (this.#pending.byteLength !== 0) {
      this.#failed = true;
      throw new AauError('AAU stream ended with an incomplete unit', this.#bytesConsumed);
    }
    if (!this.#hasConfiguration) {
      this.#failed = true;
      throw new AauError('AAU stream ended without a CONFIG unit', this.#bytesConsumed);
    }
    return { config: this.config, bytesConsumed: this.#bytesConsumed };
  }
}
