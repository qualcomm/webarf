// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

export function createManifest(overrides = {}) {
  const manifest = {
    preamble: {
      signature: 'ARF',
      version: '1.0',
      supportedAnimations: {
        face: ['urn:mpeg:arf:face:test'],
        body: ['urn:mpeg:arf:body:test'],
        landmark: ['urn:mpeg:arf:landmark:test'],
        texture: ['urn:mpeg:arf:texture:test'],
      },
    },
    identity: {
      name: 'Conformance Avatar',
      id: 'avatar-1',
      gender: 'unspecified',
    },
    structure: {
      assets: [{
        name: 'avatar',
        id: 1,
        lods: [{
          name: 'default',
          id: 1,
          skins: [30],
          meshes: [10],
          skeletons: [20],
          blendshapeSets: [40],
          landmarkSets: [50],
          textureSets: [60],
          attachmentSets: [70],
        }],
      }],
    },
    components: {
      nodes: [
        { name: 'root', id: 100, mapping: 'full_body', children: [101] },
        { name: 'head', id: 101, mapping: 'full_body/head', parent: 100 },
      ],
      skeletons: [{
        name: 'body',
        id: 20,
        root: 100,
        joints: [
          { name: 'root', node: 100, id: 1 },
          { name: 'head', node: 101, id: 2 },
        ],
        inverseBindMatrix: 2,
      }],
      skins: [{
        name: 'body skin',
        id: 30,
        mesh: 10,
        skeleton: 20,
        blendshapeSet: 40,
        landmarkSet: 50,
        textureSet: 60,
        weights: 3,
      }],
      meshes: [{ name: 'body mesh', id: 10, data: [1] }],
      blendshapeSets: [{
        name: 'face shapes',
        id: 40,
        animationInfo: [{ type: 'ANIMATION_FACE', target: 0 }],
        baseMesh: 10,
        shapes: [{ name: 'smile', id: 1, shape: 4 }],
      }],
      landmarkSets: [{
        name: 'face landmarks',
        id: 50,
        animationInfo: [{ type: 'ANIMATION_LANDMARK', target: 0 }],
        baseMesh: 10,
        vertices: 5,
      }],
      textureSets: [{
        name: 'texture animation',
        id: 60,
        animationInfo: [],
        material: 6,
        materialPath: 'materials/0',
        targets: [{ name: 'blush', id: 1, texture: 7 }],
      }],
      attachmentSets: [{
        name: 'seam',
        id: 70,
        node: 101,
        meshes: [10, 10],
        vertices: [8, 9],
      }],
    },
    data: [
      { name: 'mesh', id: 1, type: 'model/gltf-binary', uri: 'avatar.bin', offset: 1, byteLength: 2 },
      { name: 'inverse binds', id: 2, type: 'application/mpeg.arf.dense', uri: 'ibm.bin' },
      { name: 'weights', id: 3, type: 'application/mpeg.arf.dense', uri: 'weights.bin' },
      { name: 'smile', id: 4, type: 'model/gltf-binary', uri: 'smile.glb' },
      { name: 'landmarks', id: 5, type: 'application/mpeg.arf.dense', uri: 'landmarks.bin' },
      { name: 'material', id: 6, type: 'model/gltf-binary', uri: 'material.glb' },
      { name: 'blush', id: 7, type: 'image/png', uri: 'blush.png' },
      { name: 'seam a', id: 8, type: 'application/mpeg.arf.dense', uri: 'seam-a.bin' },
      { name: 'seam b', id: 9, type: 'application/mpeg.arf.dense', uri: 'seam-b.bin' },
    ],
  };
  return merge(manifest, overrides);
}

function merge(target, source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return structuredClone(target);
  const output = structuredClone(target);
  for (const [key, value] of Object.entries(source)) {
    if (value && typeof value === 'object' && !Array.isArray(value) &&
        output[key] && typeof output[key] === 'object' && !Array.isArray(output[key])) {
      output[key] = merge(output[key], value);
    } else {
      output[key] = structuredClone(value);
    }
  }
  return output;
}

export function referencedFiles(manifest) {
  return new Map(manifest.data.map((item, index) => [
    item.uri,
    item.uri === 'avatar.bin' ? Uint8Array.of(1, 2, 3, 4) : Uint8Array.of(index),
  ]));
}

export class BinaryWriter {
  constructor() {
    this.bytes = [];
  }

  u8(value) {
    this.bytes.push(value & 0xff);
    return this;
  }

  u16(value) {
    this.bytes.push((value >>> 8) & 0xff, value & 0xff);
    return this;
  }

  u32(value) {
    this.bytes.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
    return this;
  }

  f32(value) {
    const buffer = new ArrayBuffer(4);
    new DataView(buffer).setFloat32(0, value, false);
    this.bytes.push(...new Uint8Array(buffer));
    return this;
  }

  raw(values) {
    this.bytes.push(...values);
    return this;
  }

  output() {
    return Uint8Array.from(this.bytes);
  }
}

export function aauUnit(type, timestamp, body) {
  return new BinaryWriter()
    .u8(type << 1)
    .u32(4 + body.byteLength)
    .u32(timestamp)
    .raw(body)
    .output();
}

export function concatBytes(...parts) {
  const output = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

export function createAauStream() {
  const profile = new TextEncoder().encode('strict-v1');
  const config = aauUnit(0, 0, new BinaryWriter().u8(profile.length).raw(profile).f32(1000).output());
  const blendshape = aauUnit(1, 100, new BinaryWriter()
    .u16(40).u8(0x80).u16(0).u16(1).f32(0.75).f32(0.9).output());
  const matrix = [
    1, 0, 0, 1,
    0, 1, 0, 2,
    0, 0, 1, 3,
    0, 0, 0, 1,
  ];
  const jointWriter = new BinaryWriter().u16(20).u8(0x80).u16(0).u16(2);
  matrix.forEach((value) => jointWriter.f32(value));
  [0.1, 0.2, 0.3].forEach((value) => jointWriter.f32(value));
  const joint = aauUnit(2, 200, jointWriter.output());
  const landmark = aauUnit(3, 300, new BinaryWriter()
    .u16(50).u8(0xe0).u16(0).u16(4)
    .f32(1).f32(2).f32(3)
    .f32(0.4).f32(0.5).f32(0.6)
    .f32(0.95)
    .output());
  const texture = aauUnit(4, 400, new BinaryWriter()
    .u16(60).u8(0).u16(0).u16(1).f32(0.5).output());
  return concatBytes(config, blendshape, joint, landmark, texture);
}
