// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

import { ARF_SIGNATURE, ARF_VERSION } from './constants.js';
import { ArfValidationError } from './errors.js';

const DOCUMENT_TOKEN = Symbol('webARF document');
const COMPONENT_COLLECTIONS = Object.freeze([
  'meshes',
  'skins',
  'skeletons',
  'nodes',
  'blendshapeSets',
  'landmarkSets',
  'textureSets',
  'attachmentSets',
]);

const ANIMATION_TYPES = new Set([
  'ANIMATION_FACE',
  'ANIMATION_BODY',
  'ANIMATION_HAND',
  'ANIMATION_LANDMARK',
  'ANIMATION_TEXTURE',
  'ANIMATION_PROPRIETARY',
]);
const COMBINATIONS = new Set(['COMBINATION_SUM', 'COMBINATION_MUL', 'COMBINATION_OVERRIDE']);
const CHANNEL_PATHS = new Set([
  'CHANNEL_BLENDSHAPE',
  'CHANNEL_JOINT',
  'CHANNEL_JOINT_ROTATION',
  'CHANNEL_JOINT_SCALE',
  'CHANNEL_JOINT_TRANSLATION',
]);
const INTERPOLATIONS = new Set([
  'INTERPOLATION_LINEAR',
  'INTERPOLATION_STEP',
  'INTERPOLATION_CUBICSPLINE',
]);

function pointer(path, key) {
  const escaped = String(key).replaceAll('~', '~0').replaceAll('/', '~1');
  return `${path}/${escaped}`;
}

class ValidationContext {
  constructor() {
    this.errors = [];
  }

  add(path, keyword, message, params = {}) {
    this.errors.push({ instancePath: path, keyword, message, params });
  }

  object(value, path) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      this.add(path, 'type', 'must be an object', { type: 'object' });
      return false;
    }
    return true;
  }

  array(value, path) {
    if (!Array.isArray(value)) {
      this.add(path, 'type', 'must be an array', { type: 'array' });
      return false;
    }
    return true;
  }

  string(value, path) {
    if (typeof value !== 'string') {
      this.add(path, 'type', 'must be a string', { type: 'string' });
      return false;
    }
    return true;
  }

  number(value, path) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      this.add(path, 'type', 'must be a finite number', { type: 'number' });
      return false;
    }
    return true;
  }

  integer(value, path) {
    if (!Number.isInteger(value)) {
      this.add(path, 'type', 'must be an integer', { type: 'integer' });
      return false;
    }
    return true;
  }

  required(object, names, path) {
    for (const name of names) {
      if (!Object.hasOwn(object, name)) {
        this.add(path, 'required', `must have required property '${name}'`, { missingProperty: name });
      }
    }
  }

  enum(value, allowed, path) {
    if (!allowed.has(value)) {
      this.add(path, 'enum', `must be one of: ${Array.from(allowed).join(', ')}`, {
        allowedValues: Array.from(allowed),
      });
      return false;
    }
    return true;
  }
}

function decodeInput(input) {
  if (typeof input === 'string') return JSON.parse(input);
  if (input instanceof Uint8Array) {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input));
  }
  if (input && typeof input === 'object' && !Array.isArray(input)) return structuredClone(input);
  throw new TypeError('ARF document input must be a JSON string, Uint8Array, or object');
}

function validateJsonValue(ctx, value, path = '', active = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) ctx.add(path, 'json', 'JSON numbers must be finite', {});
    return;
  }
  if (typeof value !== 'object') {
    ctx.add(path, 'json', `value of type ${typeof value} is not valid JSON`, {});
    return;
  }
  if (active.has(value)) {
    ctx.add(path, 'json', 'JSON values must not contain cycles', {});
    return;
  }
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
    ctx.add(path, 'json', 'JSON objects must be plain objects', {});
    return;
  }
  active.add(value);
  for (const [key, child] of Object.entries(value)) {
    validateJsonValue(ctx, child, pointer(path, key), active);
  }
  active.delete(value);
}

function validateStringArray(ctx, value, path, { uri = false } = {}) {
  if (!ctx.array(value, path)) return;
  value.forEach((item, index) => {
    const itemPath = pointer(path, index);
    if (ctx.string(item, itemPath) && uri && !isAbsoluteUri(item)) {
      ctx.add(itemPath, 'format', 'must be an absolute URI', { format: 'uri' });
    }
  });
}

function validateNumberArray(ctx, value, path, length = undefined) {
  if (!ctx.array(value, path)) return;
  if (length !== undefined && value.length !== length) {
    ctx.add(path, 'length', `must contain exactly ${length} items`, { length });
  }
  value.forEach((item, index) => ctx.number(item, pointer(path, index)));
}

function isAbsoluteUri(value) {
  if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

function validatePreamble(ctx, preamble, path) {
  if (!ctx.object(preamble, path)) return;
  ctx.required(preamble, ['signature', 'version', 'supportedAnimations'], path);
  if (Object.hasOwn(preamble, 'signature')) ctx.string(preamble.signature, pointer(path, 'signature'));
  if (Object.hasOwn(preamble, 'version')) ctx.string(preamble.version, pointer(path, 'version'));

  const supportedPath = pointer(path, 'supportedAnimations');
  if (Object.hasOwn(preamble, 'supportedAnimations') && ctx.object(preamble.supportedAnimations, supportedPath)) {
    for (const name of ['face', 'body', 'hand', 'landmark', 'texture']) {
      if (Object.hasOwn(preamble.supportedAnimations, name)) {
        validateStringArray(ctx, preamble.supportedAnimations[name], pointer(supportedPath, name), { uri: true });
      }
    }
    if (Object.hasOwn(preamble.supportedAnimations, 'proprietary')) {
      const proprietary = preamble.supportedAnimations.proprietary;
      const proprietaryPath = pointer(supportedPath, 'proprietary');
      if (ctx.array(proprietary, proprietaryPath)) {
        proprietary.forEach((item, index) => {
          const itemPath = pointer(proprietaryPath, index);
          if (!ctx.object(item, itemPath)) return;
          ctx.required(item, ['id', 'scheme', 'items'], itemPath);
          if (Object.hasOwn(item, 'id')) ctx.number(item.id, pointer(itemPath, 'id'));
          if (Object.hasOwn(item, 'scheme')) {
            const schemePath = pointer(itemPath, 'scheme');
            if (ctx.string(item.scheme, schemePath) && !isAbsoluteUri(item.scheme)) {
              ctx.add(schemePath, 'format', 'must be an absolute URI', { format: 'uri' });
            }
          }
          if (Object.hasOwn(item, 'items')) validateNumberArray(ctx, item.items, pointer(itemPath, 'items'));
        });
      }
    }
  }

  if (Object.hasOwn(preamble, 'authenticationFeatures')) {
    const features = preamble.authenticationFeatures;
    const featuresPath = pointer(path, 'authenticationFeatures');
    if (ctx.array(features, featuresPath)) {
      features.forEach((feature, index) => {
        const featurePath = pointer(featuresPath, index);
        if (!ctx.object(feature, featurePath)) return;
        ctx.required(feature, ['publicKey'], featurePath);
        if (Object.hasOwn(feature, 'publicKey')) {
          const keyPath = pointer(featurePath, 'publicKey');
          if (ctx.string(feature.publicKey, keyPath) && !isAbsoluteUri(feature.publicKey)) {
            ctx.add(keyPath, 'format', 'must be an absolute URI', { format: 'uri' });
          }
        }
        for (const name of ['facialFeature', 'voiceFeature']) {
          if (Object.hasOwn(feature, name)) ctx.number(feature[name], pointer(featurePath, name));
        }
      });
    }
  }
}

function validateIdentity(ctx, identity, path) {
  if (!ctx.object(identity, path)) return;
  ctx.required(identity, ['name', 'id', 'gender'], path);
  for (const name of ['name', 'id', 'gender']) {
    if (Object.hasOwn(identity, name)) ctx.string(identity[name], pointer(path, name));
  }
  if (Object.hasOwn(identity, 'age')) ctx.integer(identity.age, pointer(path, 'age'));
}

function validateStructure(ctx, structure, path) {
  if (!ctx.object(structure, path)) return;
  ctx.required(structure, ['assets'], path);
  if (Object.hasOwn(structure, 'assets')) {
    const assetsPath = pointer(path, 'assets');
    if (ctx.array(structure.assets, assetsPath)) {
      structure.assets.forEach((asset, assetIndex) => {
        const assetPath = pointer(assetsPath, assetIndex);
        if (!ctx.object(asset, assetPath)) return;
        ctx.required(asset, ['name', 'id', 'lods'], assetPath);
        if (Object.hasOwn(asset, 'name')) ctx.string(asset.name, pointer(assetPath, 'name'));
        if (Object.hasOwn(asset, 'id')) ctx.number(asset.id, pointer(assetPath, 'id'));
        if (Object.hasOwn(asset, 'lods')) {
          const lodsPath = pointer(assetPath, 'lods');
          if (ctx.array(asset.lods, lodsPath)) {
            asset.lods.forEach((lod, lodIndex) => validateLod(ctx, lod, pointer(lodsPath, lodIndex)));
          }
        }
      });
    }
  }

  if (Object.hasOwn(structure, 'protectionConfigurations')) {
    const configurations = structure.protectionConfigurations;
    const configurationsPath = pointer(path, 'protectionConfigurations');
    if (ctx.array(configurations, configurationsPath)) {
      configurations.forEach((configuration, index) => {
        const configurationPath = pointer(configurationsPath, index);
        if (!ctx.object(configuration, configurationPath)) return;
        ctx.required(configuration, ['schemeIdUri'], configurationPath);
        if (Object.hasOwn(configuration, 'schemeIdUri')) {
          ctx.string(configuration.schemeIdUri, pointer(configurationPath, 'schemeIdUri'));
        }
        if (Object.hasOwn(configuration, 'value')) ctx.object(configuration.value, pointer(configurationPath, 'value'));
      });
    }
  }
}

function validateLod(ctx, lod, path) {
  if (!ctx.object(lod, path)) return;
  ctx.required(lod, ['name', 'id'], path);
  if (!Object.hasOwn(lod, 'skins') && !Object.hasOwn(lod, 'meshes')) {
    ctx.add(path, 'anyOf', "must have either 'skins' or 'meshes'", {});
  }
  if (Object.hasOwn(lod, 'name')) ctx.string(lod.name, pointer(path, 'name'));
  if (Object.hasOwn(lod, 'id')) ctx.number(lod.id, pointer(path, 'id'));
  for (const name of ['skins', 'meshes', 'skeletons', 'blendshapeSets', 'landmarkSets', 'textureSets', 'attachmentSets']) {
    if (Object.hasOwn(lod, name)) validateNumberArray(ctx, lod[name], pointer(path, name));
  }
}

function validateComponents(ctx, components, path) {
  if (!ctx.object(components, path)) return;
  ctx.required(components, ['meshes'], path);
  validateCollection(ctx, components, path, 'meshes', validateMesh);
  validateCollection(ctx, components, path, 'skins', validateSkin);
  validateCollection(ctx, components, path, 'skeletons', validateSkeleton);
  validateCollection(ctx, components, path, 'nodes', validateNode);
  validateCollection(ctx, components, path, 'blendshapeSets', validateBlendshapeSet);
  validateCollection(ctx, components, path, 'landmarkSets', validateLandmarkSet);
  validateCollection(ctx, components, path, 'textureSets', validateTextureSet);
  validateCollection(ctx, components, path, 'attachmentSets', validateAttachmentSet);
}

function validateCollection(ctx, object, path, name, validator) {
  if (!Object.hasOwn(object, name)) return;
  const collectionPath = pointer(path, name);
  if (!ctx.array(object[name], collectionPath)) return;
  object[name].forEach((item, index) => validator(ctx, item, pointer(collectionPath, index)));
}

function validateNamedId(ctx, value, path, required = ['name', 'id']) {
  if (!ctx.object(value, path)) return false;
  ctx.required(value, required, path);
  if (Object.hasOwn(value, 'name')) ctx.string(value.name, pointer(path, 'name'));
  if (Object.hasOwn(value, 'id')) ctx.number(value.id, pointer(path, 'id'));
  return true;
}

function validateMesh(ctx, mesh, path) {
  if (!validateNamedId(ctx, mesh, path, ['name', 'id', 'data'])) return;
  if (Object.hasOwn(mesh, 'path')) ctx.string(mesh.path, pointer(path, 'path'));
  if (Object.hasOwn(mesh, 'data')) {
    const dataPath = pointer(path, 'data');
    validateNumberArray(ctx, mesh.data, dataPath);
    if (Array.isArray(mesh.data) && mesh.data.length === 0) {
      ctx.add(dataPath, 'minItems', 'must contain the main mesh data item', { limit: 1 });
    }
  }
}

function validateSkin(ctx, skin, path) {
  if (!validateNamedId(ctx, skin, path, ['name', 'id', 'mesh'])) return;
  if (Object.hasOwn(skin, 'mapping')) ctx.string(skin.mapping, pointer(path, 'mapping'));
  for (const name of ['skeleton', 'blendshapeSet', 'landmarkSet', 'textureSet', 'mesh', 'weights']) {
    if (Object.hasOwn(skin, name)) ctx.number(skin[name], pointer(path, name));
  }
  if (Object.hasOwn(skin, 'proprietaryAnimations')) {
    validateNumberArray(ctx, skin.proprietaryAnimations, pointer(path, 'proprietaryAnimations'));
  }
}

function validateSkeleton(ctx, skeleton, path) {
  if (!validateNamedId(ctx, skeleton, path, ['name', 'id', 'root', 'joints'])) return;
  if (Object.hasOwn(skeleton, 'root')) ctx.number(skeleton.root, pointer(path, 'root'));
  if (Object.hasOwn(skeleton, 'inverseBindMatrix')) {
    ctx.number(skeleton.inverseBindMatrix, pointer(path, 'inverseBindMatrix'));
  }
  if (Object.hasOwn(skeleton, 'joints')) {
    const jointsPath = pointer(path, 'joints');
    if (ctx.array(skeleton.joints, jointsPath)) {
      skeleton.joints.forEach((joint, index) => {
        const jointPath = pointer(jointsPath, index);
        if (!ctx.object(joint, jointPath)) return;
        ctx.required(joint, ['node'], jointPath);
        if (Object.hasOwn(joint, 'name')) ctx.string(joint.name, pointer(jointPath, 'name'));
        if (Object.hasOwn(joint, 'node')) ctx.number(joint.node, pointer(jointPath, 'node'));
        if (Object.hasOwn(joint, 'id')) ctx.number(joint.id, pointer(jointPath, 'id'));
      });
    }
  }
  validateAnimationInfo(ctx, skeleton, path);
}

function validateNode(ctx, node, path) {
  if (!validateNamedId(ctx, node, path, ['name', 'id', 'mapping'])) return;
  if (Object.hasOwn(node, 'mapping')) ctx.string(node.mapping, pointer(path, 'mapping'));
  if (Object.hasOwn(node, 'parent')) ctx.number(node.parent, pointer(path, 'parent'));
  if (Object.hasOwn(node, 'children')) validateNumberArray(ctx, node.children, pointer(path, 'children'));
  if (Object.hasOwn(node, 'scale')) validateNumberArray(ctx, node.scale, pointer(path, 'scale'), 3);
  if (Object.hasOwn(node, 'rotation')) validateNumberArray(ctx, node.rotation, pointer(path, 'rotation'), 4);
  if (Object.hasOwn(node, 'translation')) validateNumberArray(ctx, node.translation, pointer(path, 'translation'), 3);
  if (Object.hasOwn(node, 'transform')) validateNumberArray(ctx, node.transform, pointer(path, 'transform'), 16);
}

function validateBlendshapeSet(ctx, set, path) {
  if (!validateNamedId(ctx, set, path, ['name', 'id', 'animationInfo', 'shapes', 'baseMesh'])) return;
  if (Object.hasOwn(set, 'baseMesh')) ctx.number(set.baseMesh, pointer(path, 'baseMesh'));
  if (Object.hasOwn(set, 'shapes')) {
    const shapesPath = pointer(path, 'shapes');
    if (ctx.array(set.shapes, shapesPath)) {
      set.shapes.forEach((shape, index) => {
        const shapePath = pointer(shapesPath, index);
        if (!ctx.object(shape, shapePath)) return;
        ctx.required(shape, ['id', 'shape'], shapePath);
        if (Object.hasOwn(shape, 'id')) ctx.number(shape.id, pointer(shapePath, 'id'));
        if (Object.hasOwn(shape, 'name')) ctx.string(shape.name, pointer(shapePath, 'name'));
        if (Object.hasOwn(shape, 'shape')) ctx.number(shape.shape, pointer(shapePath, 'shape'));
      });
    }
  }
  validateAnimationInfo(ctx, set, path);
}

function validateLandmarkSet(ctx, set, path) {
  if (!validateNamedId(ctx, set, path, ['name', 'id', 'animationInfo', 'baseMesh'])) return;
  for (const name of ['baseMesh', 'vertices', 'faces', 'weights']) {
    if (Object.hasOwn(set, name)) ctx.number(set[name], pointer(path, name));
  }
  validateAnimationInfo(ctx, set, path);
}

function validateTextureSet(ctx, set, path) {
  if (!validateNamedId(ctx, set, path, ['name', 'id', 'animationInfo', 'material', 'materialPath', 'targets'])) return;
  if (Object.hasOwn(set, 'material')) ctx.number(set.material, pointer(path, 'material'));
  if (Object.hasOwn(set, 'materialPath')) ctx.string(set.materialPath, pointer(path, 'materialPath'));
  if (Object.hasOwn(set, 'targets')) {
    const targetsPath = pointer(path, 'targets');
    if (ctx.array(set.targets, targetsPath)) {
      set.targets.forEach((target, index) => {
        const targetPath = pointer(targetsPath, index);
        if (!validateNamedId(ctx, target, targetPath, ['name', 'id', 'texture'])) return;
        if (Object.hasOwn(target, 'texture')) ctx.number(target.texture, pointer(targetPath, 'texture'));
        if (Object.hasOwn(target, 'texturePath')) ctx.string(target.texturePath, pointer(targetPath, 'texturePath'));
      });
    }
  }
  validateAnimationInfo(ctx, set, path);
}

function validateAttachmentSet(ctx, set, path) {
  if (!validateNamedId(ctx, set, path, ['name', 'id', 'node', 'meshes', 'vertices'])) return;
  if (Object.hasOwn(set, 'description')) ctx.string(set.description, pointer(path, 'description'));
  if (Object.hasOwn(set, 'node')) ctx.number(set.node, pointer(path, 'node'));
  if (Object.hasOwn(set, 'meshes')) validateNumberArray(ctx, set.meshes, pointer(path, 'meshes'), 2);
  if (Object.hasOwn(set, 'vertices')) validateNumberArray(ctx, set.vertices, pointer(path, 'vertices'), 2);
}

function validateAnimationInfo(ctx, owner, ownerPath) {
  if (!Object.hasOwn(owner, 'animationInfo')) return;
  const links = owner.animationInfo;
  const linksPath = pointer(ownerPath, 'animationInfo');
  if (!ctx.array(links, linksPath)) return;
  links.forEach((link, index) => validateAnimationLink(ctx, link, pointer(linksPath, index)));
}

function validateAnimationLink(ctx, link, path) {
  if (!ctx.object(link, path)) return;
  ctx.required(link, ['type', 'target'], path);
  if (Object.hasOwn(link, 'type')) {
    const typePath = pointer(path, 'type');
    if (ctx.string(link.type, typePath)) ctx.enum(link.type, ANIMATION_TYPES, typePath);
  }
  if (Object.hasOwn(link, 'target')) ctx.number(link.target, pointer(path, 'target'));
  if (!Object.hasOwn(link, 'mappings')) return;
  const mappingsPath = pointer(path, 'mappings');
  if (!ctx.array(link.mappings, mappingsPath)) return;
  link.mappings.forEach((mapping, index) => validateMapping(ctx, mapping, pointer(mappingsPath, index)));
}

function validateMapping(ctx, mapping, path) {
  if (!ctx.object(mapping, path)) return;
  ctx.required(mapping, ['source'], path);
  if (!Object.hasOwn(mapping, 'linearAssociations') && !Object.hasOwn(mapping, 'nonLinearAssociations')) {
    ctx.add(path, 'anyOf', "must have either 'linearAssociations' or 'nonLinearAssociations'", {});
  }
  if (Object.hasOwn(mapping, 'source')) ctx.number(mapping.source, pointer(path, 'source'));

  if (Object.hasOwn(mapping, 'linearAssociations')) {
    const associationsPath = pointer(path, 'linearAssociations');
    if (ctx.array(mapping.linearAssociations, associationsPath)) {
      mapping.linearAssociations.forEach((association, index) => {
        const associationPath = pointer(associationsPath, index);
        if (!ctx.object(association, associationPath)) return;
        ctx.required(association, ['targetIndex', 'sourceIndices', 'weights'], associationPath);
        if (Object.hasOwn(association, 'targetIndex')) {
          ctx.number(association.targetIndex, pointer(associationPath, 'targetIndex'));
        }
        if (Object.hasOwn(association, 'sourceIndices')) {
          validateNumberArray(ctx, association.sourceIndices, pointer(associationPath, 'sourceIndices'));
        }
        if (Object.hasOwn(association, 'weights')) {
          validateNumberArray(ctx, association.weights, pointer(associationPath, 'weights'));
        }
        if (Array.isArray(association.sourceIndices) && Array.isArray(association.weights) &&
            association.sourceIndices.length !== association.weights.length) {
          ctx.add(associationPath, 'semantic', 'sourceIndices and weights must have equal lengths', {});
        }
      });
    }
  }

  if (Object.hasOwn(mapping, 'nonLinearAssociations')) {
    const associationsPath = pointer(path, 'nonLinearAssociations');
    if (ctx.array(mapping.nonLinearAssociations, associationsPath)) {
      mapping.nonLinearAssociations.forEach((association, index) => {
        validateNonLinearAssociation(ctx, association, pointer(associationsPath, index));
      });
    }
  }
}

function validateNonLinearAssociation(ctx, association, path) {
  if (!ctx.object(association, path)) return;
  ctx.required(association, ['targetIndex', 'channels', 'combination'], path);
  if (Object.hasOwn(association, 'targetIndex')) ctx.number(association.targetIndex, pointer(path, 'targetIndex'));
  if (Object.hasOwn(association, 'combination')) {
    const combinationPath = pointer(path, 'combination');
    if (ctx.string(association.combination, combinationPath)) {
      ctx.enum(association.combination, COMBINATIONS, combinationPath);
    }
  }
  if (!Object.hasOwn(association, 'channels')) return;
  const channelsPath = pointer(path, 'channels');
  if (!ctx.array(association.channels, channelsPath)) return;
  let hasFullJoint = false;
  let hasGranularJoint = false;
  association.channels.forEach((channel, index) => {
    const channelPath = pointer(channelsPath, index);
    if (!ctx.object(channel, channelPath)) return;
    ctx.required(channel, ['sourceIndex', 'input', 'output'], channelPath);
    if (Object.hasOwn(channel, 'sourceIndex')) ctx.number(channel.sourceIndex, pointer(channelPath, 'sourceIndex'));
    if (Object.hasOwn(channel, 'input')) ctx.number(channel.input, pointer(channelPath, 'input'));
    if (Object.hasOwn(channel, 'output')) ctx.integer(channel.output, pointer(channelPath, 'output'));
    if (Object.hasOwn(channel, 'range')) validateNumberArray(ctx, channel.range, pointer(channelPath, 'range'), 2);
    if (Object.hasOwn(channel, 'path')) {
      const pathPath = pointer(channelPath, 'path');
      if (ctx.string(channel.path, pathPath)) ctx.enum(channel.path, CHANNEL_PATHS, pathPath);
      hasFullJoint ||= channel.path === 'CHANNEL_JOINT';
      hasGranularJoint ||= ['CHANNEL_JOINT_ROTATION', 'CHANNEL_JOINT_SCALE', 'CHANNEL_JOINT_TRANSLATION'].includes(channel.path);
    }
    if (Object.hasOwn(channel, 'interpolation')) {
      const interpolationPath = pointer(channelPath, 'interpolation');
      if (ctx.string(channel.interpolation, interpolationPath)) {
        ctx.enum(channel.interpolation, INTERPOLATIONS, interpolationPath);
      }
    }
  });
  if (hasFullJoint && hasGranularJoint) {
    ctx.add(channelsPath, 'not', 'must not mix CHANNEL_JOINT with granular joint channels', {});
  }
}

function validateData(ctx, data, path) {
  if (!ctx.array(data, path)) return;
  data.forEach((item, index) => {
    const itemPath = pointer(path, index);
    if (!ctx.object(item, itemPath)) return;
    ctx.required(item, ['name', 'id', 'type', 'uri'], itemPath);
    for (const name of ['name', 'type', 'uri', 'compression']) {
      if (Object.hasOwn(item, name)) ctx.string(item[name], pointer(itemPath, name));
    }
    if (typeof item.compression === 'string' &&
        !/^urn:[A-Za-z0-9](?:[A-Za-z0-9-]{0,30}[A-Za-z0-9])?:[^\s]+$/i.test(item.compression)) {
      ctx.add(pointer(itemPath, 'compression'), 'format', 'must be a URN', { format: 'urn' });
    }
    if (Object.hasOwn(item, 'id')) ctx.number(item.id, pointer(itemPath, 'id'));
    for (const name of ['offset', 'byteLength']) {
      if (Object.hasOwn(item, name)) ctx.integer(item[name], pointer(itemPath, name));
      if (Object.hasOwn(item, name) && item[name] < 0) {
        ctx.add(pointer(itemPath, name), 'minimum', 'must be greater than or equal to zero', { limit: 0 });
      }
    }
    if (Object.hasOwn(item, 'protection')) ctx.number(item.protection, pointer(itemPath, 'protection'));
  });
}

function validateSemanticReferences(ctx, document) {
  if (!document || typeof document !== 'object') return;
  const components = document.components || {};
  const maps = new Map();
  const collections = {
    data: document.data,
    meshes: components.meshes,
    skins: components.skins,
    skeletons: components.skeletons,
    nodes: components.nodes,
    blendshapeSets: components.blendshapeSets,
    landmarkSets: components.landmarkSets,
    textureSets: components.textureSets,
    attachmentSets: components.attachmentSets,
  };

  for (const [name, values] of Object.entries(collections)) {
    const map = new Map();
    maps.set(name, map);
    if (!Array.isArray(values)) continue;
    const basePath = name === 'data' ? '/data' : `/components/${name}`;
    values.forEach((value, index) => {
      if (!value || typeof value !== 'object' || typeof value.id !== 'number') return;
      if (map.has(value.id)) {
        ctx.add(`${basePath}/${index}/id`, 'unique', `${name} id ${value.id} is duplicated`, { id: value.id });
      } else {
        map.set(value.id, value);
      }
    });
  }

  const reference = (collection, id, path) => {
    if (typeof id === 'number' && !maps.get(collection)?.has(id)) {
      ctx.add(path, 'reference', `must reference an existing ${collection} id`, { collection, id });
    }
  };
  const references = (collection, ids, path) => {
    if (!Array.isArray(ids)) return;
    ids.forEach((id, index) => reference(collection, id, pointer(path, index)));
  };

  const requireUniqueIds = (values, path, label) => {
    if (!Array.isArray(values)) return;
    const ids = new Set();
    values.forEach((value, index) => {
      if (!value || typeof value.id !== 'number') return;
      if (ids.has(value.id)) {
        ctx.add(`${path}/${index}/id`, 'unique', `${label} id ${value.id} is duplicated`, { id: value.id });
      }
      ids.add(value.id);
    });
  };

  const visitAnimationInfo = (owner, path) => {
    (owner.animationInfo || []).forEach((link, linkIndex) => {
      (link.mappings || []).forEach((mapping, mappingIndex) => {
        (mapping.nonLinearAssociations || []).forEach((association, associationIndex) => {
          (association.channels || []).forEach((channel, channelIndex) => {
            const channelPath = `${path}/animationInfo/${linkIndex}/mappings/${mappingIndex}` +
              `/nonLinearAssociations/${associationIndex}/channels/${channelIndex}`;
            reference('data', channel.input, `${channelPath}/input`);
            reference('data', channel.output, `${channelPath}/output`);
          });
        });
      });
    });
  };

  const assets = document.structure?.assets || [];
  requireUniqueIds(assets, '/structure/assets', 'asset');
  assets.forEach((asset, assetIndex) => {
    requireUniqueIds(asset.lods, `/structure/assets/${assetIndex}/lods`, 'LOD');
  });

  const proprietary = document.preamble?.supportedAnimations?.proprietary || [];
  requireUniqueIds(proprietary, '/preamble/supportedAnimations/proprietary', 'proprietary animation');
  const proprietaryIds = new Set(proprietary.map((item) => item.id));
  proprietary.forEach((item, index) => {
    references('data', item.items, `/preamble/supportedAnimations/proprietary/${index}/items`);
  });
  (document.preamble?.authenticationFeatures || []).forEach((feature, index) => {
    for (const property of ['facialFeature', 'voiceFeature']) {
      if (Object.hasOwn(feature, property)) {
        reference('data', feature[property], `/preamble/authenticationFeatures/${index}/${property}`);
      }
    }
  });

  (components.meshes || []).forEach((mesh, index) => {
    references('data', mesh.data, `/components/meshes/${index}/data`);
  });
  (components.nodes || []).forEach((node, index) => {
    if (Object.hasOwn(node, 'parent')) reference('nodes', node.parent, `/components/nodes/${index}/parent`);
    references('nodes', node.children, `/components/nodes/${index}/children`);
  });
  (components.skeletons || []).forEach((skeleton, index) => {
    reference('nodes', skeleton.root, `/components/skeletons/${index}/root`);
    if (Object.hasOwn(skeleton, 'inverseBindMatrix')) {
      reference('data', skeleton.inverseBindMatrix, `/components/skeletons/${index}/inverseBindMatrix`);
    }
    const jointIds = new Set();
    (skeleton.joints || []).forEach((joint, jointIndex) => {
      reference('nodes', joint.node, `/components/skeletons/${index}/joints/${jointIndex}/node`);
      if (joint.id !== undefined) {
        if (jointIds.has(joint.id)) {
          ctx.add(`/components/skeletons/${index}/joints/${jointIndex}/id`, 'unique', 'joint id is duplicated within its skeleton', { id: joint.id });
        }
        jointIds.add(joint.id);
      }
    });
    visitAnimationInfo(skeleton, `/components/skeletons/${index}`);
  });
  (components.skins || []).forEach((skin, index) => {
    const path = `/components/skins/${index}`;
    reference('meshes', skin.mesh, `${path}/mesh`);
    for (const [property, collection] of [
      ['skeleton', 'skeletons'],
      ['blendshapeSet', 'blendshapeSets'],
      ['landmarkSet', 'landmarkSets'],
      ['textureSet', 'textureSets'],
      ['weights', 'data'],
    ]) {
      if (Object.hasOwn(skin, property)) reference(collection, skin[property], `${path}/${property}`);
    }
    const blendshapeSet = maps.get('blendshapeSets')?.get(skin.blendshapeSet);
    if (blendshapeSet && blendshapeSet.baseMesh !== skin.mesh) {
      ctx.add(`${path}/blendshapeSet`, 'semantic', 'referenced blendshapeSet.baseMesh must equal skin.mesh', {});
    }
    const landmarkSet = maps.get('landmarkSets')?.get(skin.landmarkSet);
    if (landmarkSet && landmarkSet.baseMesh !== skin.mesh) {
      ctx.add(`${path}/landmarkSet`, 'semantic', 'referenced landmarkSet.baseMesh must equal skin.mesh', {});
    }
    (skin.proprietaryAnimations || []).forEach((id, proprietaryIndex) => {
      if (!proprietaryIds.has(id)) {
        ctx.add(`${path}/proprietaryAnimations/${proprietaryIndex}`, 'reference',
          'must reference an existing proprietary animation id', { id });
      }
    });
  });
  (components.blendshapeSets || []).forEach((set, index) => {
    reference('meshes', set.baseMesh, `/components/blendshapeSets/${index}/baseMesh`);
    requireUniqueIds(set.shapes, `/components/blendshapeSets/${index}/shapes`, 'shape');
    (set.shapes || []).forEach((shape, shapeIndex) => {
      reference('data', shape.shape, `/components/blendshapeSets/${index}/shapes/${shapeIndex}/shape`);
    });
    visitAnimationInfo(set, `/components/blendshapeSets/${index}`);
  });
  (components.landmarkSets || []).forEach((set, index) => {
    const path = `/components/landmarkSets/${index}`;
    reference('meshes', set.baseMesh, `${path}/baseMesh`);
    for (const property of ['vertices', 'faces', 'weights']) {
      if (Object.hasOwn(set, property)) reference('data', set[property], `${path}/${property}`);
    }
    visitAnimationInfo(set, path);
  });
  (components.textureSets || []).forEach((set, index) => {
    const path = `/components/textureSets/${index}`;
    reference('data', set.material, `${path}/material`);
    requireUniqueIds(set.targets, `${path}/targets`, 'texture target');
    (set.targets || []).forEach((target, targetIndex) => {
      reference('data', target.texture, `${path}/targets/${targetIndex}/texture`);
    });
    visitAnimationInfo(set, path);
  });
  (components.attachmentSets || []).forEach((set, index) => {
    const path = `/components/attachmentSets/${index}`;
    reference('nodes', set.node, `${path}/node`);
    references('meshes', set.meshes, `${path}/meshes`);
    references('data', set.vertices, `${path}/vertices`);
  });

  (document.structure?.assets || []).forEach((asset, assetIndex) => {
    (asset.lods || []).forEach((lod, lodIndex) => {
      const path = `/structure/assets/${assetIndex}/lods/${lodIndex}`;
      for (const [property, collection] of [
        ['skins', 'skins'],
        ['meshes', 'meshes'],
        ['skeletons', 'skeletons'],
        ['blendshapeSets', 'blendshapeSets'],
        ['landmarkSets', 'landmarkSets'],
        ['textureSets', 'textureSets'],
        ['attachmentSets', 'attachmentSets'],
      ]) references(collection, lod[property], `${path}/${property}`);
    });
  });

  validateNodeGraph(ctx, components.nodes || []);
}

function validateNodeGraph(ctx, nodes) {
  if (!Array.isArray(nodes)) return;
  const byId = new Map(nodes.filter(Boolean).map((node) => [node.id, node]));
  const edges = new Map(nodes.filter(Boolean).map((node) => [node.id, new Set()]));
  nodes.forEach((node, index) => {
    if (!node || typeof node.id !== 'number') return;
    if (typeof node.parent === 'number' && edges.has(node.parent)) edges.get(node.parent).add(node.id);
    (node.children || []).forEach((childId) => {
      if (!edges.has(node.id)) return;
      edges.get(node.id).add(childId);
      const child = byId.get(childId);
      if (child && child.parent !== undefined && child.parent !== node.id) {
        ctx.add(`/components/nodes/${index}/children`, 'semantic', `node ${childId} declares a different parent`, { childId });
      }
    });
  });

  const visiting = new Set();
  const visited = new Set();
  const visit = (id) => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const child of edges.get(id) || []) {
      if (visit(child)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  for (const id of edges.keys()) {
    if (visit(id)) {
      ctx.add('/components/nodes', 'semantic', 'node hierarchy must be acyclic', {});
      break;
    }
  }
}

function validateKnownDocument(document) {
  const ctx = new ValidationContext();
  validateJsonValue(ctx, document);
  if (!ctx.object(document, '')) return ctx.errors;
  ctx.required(document, ['preamble', 'identity', 'structure', 'components', 'data'], '');
  if (Object.hasOwn(document, 'preamble')) validatePreamble(ctx, document.preamble, '/preamble');
  if (Object.hasOwn(document, 'identity')) validateIdentity(ctx, document.identity, '/identity');
  if (Object.hasOwn(document, 'structure')) validateStructure(ctx, document.structure, '/structure');
  if (Object.hasOwn(document, 'components')) validateComponents(ctx, document.components, '/components');
  if (Object.hasOwn(document, 'data')) validateData(ctx, document.data, '/data');
  const structuralErrorCount = ctx.errors.length;

  if (document.preamble?.signature !== ARF_SIGNATURE) {
    ctx.add('/preamble/signature', 'const', `must equal '${ARF_SIGNATURE}'`, { allowedValue: ARF_SIGNATURE });
  }
  if (document.preamble?.version !== ARF_VERSION) {
    ctx.add('/preamble/version', 'const', `must equal '${ARF_VERSION}'`, { allowedValue: ARF_VERSION });
  }
  if (structuralErrorCount === 0) validateSemanticReferences(ctx, document);
  return ctx.errors;
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

export function validateArfDocument(input) {
  let document;
  try {
    document = decodeInput(input);
  } catch (error) {
    return {
      valid: false,
      document: null,
      errors: [{
        instancePath: '',
        keyword: 'parse',
        message: error?.message || String(error),
        params: {},
      }],
    };
  }
  try {
    const errors = validateKnownDocument(document);
    return { valid: errors.length === 0, document, errors };
  } catch (error) {
    return {
      valid: false,
      document: null,
      errors: [{
        instancePath: '',
        keyword: 'parse',
        message: error?.message || String(error),
        params: {},
      }],
    };
  }
}

export function parseArfDocument(input) {
  if (input instanceof ArfDocument) return input;
  const result = validateArfDocument(input);
  if (!result.valid) throw new ArfValidationError(result.errors);
  const raw = cloneJson(result.document);
  deepFreeze(raw);
  return new ArfDocument(raw, DOCUMENT_TOKEN);
}

export class ArfDocument {
  #raw;
  #indexes;

  constructor(raw, token) {
    if (token !== DOCUMENT_TOKEN) {
      throw new TypeError('Use parseArfDocument() to create an ArfDocument');
    }
    this.#raw = raw;
    this.#indexes = new Map();
    this.#indexes.set('data', new Map(raw.data.map((item) => [item.id, item])));
    for (const collection of COMPONENT_COLLECTIONS) {
      this.#indexes.set(collection, new Map((raw.components[collection] || []).map((item) => [item.id, item])));
    }
    Object.freeze(this);
  }

  get raw() {
    return this.#raw;
  }

  get preamble() {
    return this.#raw.preamble;
  }

  get identity() {
    return this.#raw.identity;
  }

  get structure() {
    return this.#raw.structure;
  }

  get components() {
    return this.#raw.components;
  }

  get data() {
    return this.#raw.data;
  }

  getData(id) {
    return this.#indexes.get('data').get(id);
  }

  getComponent(collection, id) {
    if (!COMPONENT_COLLECTIONS.includes(collection)) {
      throw new TypeError(`Unknown ARF component collection: ${collection}`);
    }
    return this.#indexes.get(collection).get(id);
  }

  listComponents(collection) {
    if (!COMPONENT_COLLECTIONS.includes(collection)) {
      throw new TypeError(`Unknown ARF component collection: ${collection}`);
    }
    return this.#raw.components[collection] || [];
  }

  toJSON() {
    return this.#raw;
  }
}
