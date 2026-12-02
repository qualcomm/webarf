// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

export const ARF_SIGNATURE = 'ARF';
export const ARF_VERSION = '1.0';
export const ARFZ_MIME_TYPE = 'model/vnd.mpeg.arf+zip';
export const DENSE_TENSOR_MIME_TYPE = 'application/mpeg.arf.dense';
export const SPARSE_TENSOR_MIME_TYPE = 'application/mpeg.arf.sparse';

export const AAU_UNIT_TYPE = Object.freeze({
  CONFIG: 0,
  BLENDSHAPE: 1,
  JOINT: 2,
  LANDMARK: 3,
  TEXTURE: 4,
});

export const AAU_UNIT_NAME = Object.freeze([
  'config',
  'blendshape',
  'joint',
  'landmark',
  'texture',
]);

export const DEFAULT_AAU_LIMITS = Object.freeze({
  maxBufferBytes: 64 * 1024 * 1024,
  maxUnitBytes: Object.freeze({
    [AAU_UNIT_TYPE.CONFIG]: 1024,
    [AAU_UNIT_TYPE.BLENDSHAPE]: 20 * 1024,
    [AAU_UNIT_TYPE.JOINT]: 20 * 1024,
    [AAU_UNIT_TYPE.LANDMARK]: 20 * 1024,
    [AAU_UNIT_TYPE.TEXTURE]: 20 * 1024,
  }),
});

export const DEFAULT_ARFZ_LIMITS = Object.freeze({
  maxCompressedBytes: 256 * 1024 * 1024,
  maxUncompressedBytes: 512 * 1024 * 1024,
  maxEntryBytes: 128 * 1024 * 1024,
  maxManifestBytes: 4 * 1024 * 1024,
  maxFileCount: 4096,
});

export const DEFAULT_TENSOR_LIMITS = Object.freeze({
  maxDimensions: 32,
  maxElements: 128 * 1024 * 1024,
});
