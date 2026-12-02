// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ArfValidationError,
  parseArfDocument,
  validateArfDocument,
} from '../src/index.js';
import { createManifest } from './fixtures.js';

test('parses the canonical ARF document shape and builds id lookups', () => {
  const input = createManifest();
  const document = parseArfDocument(input);
  input.identity.name = 'mutated after parse';
  assert.equal(document.preamble.signature, 'ARF');
  assert.equal(document.identity.name, 'Conformance Avatar');
  assert.equal(document.getData(1).uri, 'avatar.bin');
  assert.equal(document.getComponent('skeletons', 20).root, 100);
  assert.equal(document.listComponents('meshes').length, 1);
  assert.ok(Object.isFrozen(document.raw));
  assert.ok(Object.isFrozen(document.raw.components.nodes));
});

test('rejects compatibility aliases instead of silently normalizing them', () => {
  const manifest = createManifest();
  manifest.components.blendshapeSets[0].mesh = manifest.components.blendshapeSets[0].baseMesh;
  delete manifest.components.blendshapeSets[0].baseMesh;
  const result = validateArfDocument(manifest);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.instancePath === '/components/blendshapeSets/0'));
});

test('enforces mandatory animation links from the normative component tables', () => {
  const manifest = createManifest();
  delete manifest.components.landmarkSets[0].animationInfo;
  const result = validateArfDocument(manifest);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) =>
    error.instancePath === '/components/landmarkSets/0' && error.keyword === 'required'));
});

test('requires every Mesh to identify its main data item', () => {
  const manifest = createManifest();
  manifest.components.meshes[0].data = [];
  const result = validateArfDocument(manifest);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.keyword === 'minItems'));
});

test('rejects values that cannot be represented as RFC 8259 JSON', () => {
  const manifest = createManifest();
  manifest.extension = { value: undefined };
  const result = validateArfDocument(manifest);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.keyword === 'json'));
});

test('enforces signature, version, unique ids, references, and acyclic nodes', () => {
  const manifest = createManifest({ preamble: { signature: 'NOT-ARF', version: '2.0' } });
  manifest.components.meshes.push({ ...manifest.components.meshes[0] });
  manifest.components.nodes[0].parent = 101;
  const result = validateArfDocument(manifest);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.instancePath === '/preamble/signature'));
  assert.ok(result.errors.some((error) => error.instancePath === '/preamble/version'));
  assert.ok(result.errors.some((error) => error.keyword === 'unique'));
  assert.ok(result.errors.some((error) => error.message.includes('acyclic')));
});

test('reports schema-style validation issues and throws an aggregate parse error', () => {
  const result = validateArfDocument({ preamble: {} });
  assert.equal(result.valid, false);
  assert.ok(result.errors.every((error) => typeof error.instancePath === 'string'));
  assert.throws(() => parseArfDocument({ preamble: {} }), ArfValidationError);
});
