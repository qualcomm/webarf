// Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
// SPDX-License-Identifier: Apache-2.0

export const JOINT_ANIMATION_STAGES = Object.freeze([
  'decodeJointPose',
  'forwardKinematics',
  'inverseKinematics',
  'linearBlendSkinning',
]);

const FRAME_HOOKS = Object.freeze([
  'onFrame',
  'onConfig',
  'onBlendshape',
  'onJoint',
  'onLandmark',
  'onTexture',
]);

function optionalFunction(value, name) {
  if (value !== undefined && typeof value !== 'function') {
    throw new TypeError(`${name} must be a function when provided`);
  }
  return value;
}

function normalizeHooks(options) {
  const hooks = {};
  for (const name of FRAME_HOOKS) hooks[name] = optionalFunction(options[name], name);
  const joint = options.joint || {};
  if (!joint || typeof joint !== 'object' || Array.isArray(joint)) {
    throw new TypeError('joint hooks must be an object');
  }
  hooks.joint = {};
  for (const stage of JOINT_ANIMATION_STAGES) {
    hooks.joint[stage] = optionalFunction(joint[stage], `joint.${stage}`);
  }
  return hooks;
}

function assertFrame(frame) {
  if (!frame || typeof frame !== 'object' || typeof frame.unitType !== 'string' || !frame.sample) {
    throw new TypeError('AnimationPipeline.dispatch() requires a decoded AAU frame');
  }
  if (!['config', 'blendshape', 'joint', 'landmark', 'texture'].includes(frame.unitType)) {
    throw new TypeError(`Unsupported decoded AAU frame type: ${frame.unitType}`);
  }
}

export class AnimationPipeline {
  #hooks;

  constructor(options = {}) {
    this.#hooks = normalizeHooks(options);
  }

  get capabilities() {
    return Object.freeze({
      forwardKinematics: Boolean(this.#hooks.joint.forwardKinematics),
      inverseKinematics: Boolean(this.#hooks.joint.inverseKinematics),
      linearBlendSkinning: Boolean(this.#hooks.joint.linearBlendSkinning),
    });
  }

  async dispatch(frame, context = {}) {
    assertFrame(frame);
    const base = { frame, sample: frame.sample, context, pipeline: this };
    await this.#hooks.onFrame?.(base);

    if (frame.unitType === 'joint') return this.#dispatchJoint(base);
    const hookName = {
      config: 'onConfig',
      blendshape: 'onBlendshape',
      landmark: 'onLandmark',
      texture: 'onTexture',
    }[frame.unitType];
    const handlerResult = await this.#hooks[hookName]?.(base);
    return {
      frame,
      handled: Boolean(this.#hooks[hookName]),
      handlerResult,
      executedStages: Object.freeze([]),
    };
  }

  async #dispatchJoint(base) {
    let pose = base.sample.jointTransforms;
    const executedStages = [];

    for (const stage of ['decodeJointPose', 'forwardKinematics', 'inverseKinematics']) {
      const hook = this.#hooks.joint[stage];
      if (!hook) continue;
      const output = await hook({ ...base, pose, stage });
      if (output !== undefined) pose = output;
      executedStages.push(stage);
    }

    let skinningResult;
    const skinning = this.#hooks.joint.linearBlendSkinning;
    if (skinning) {
      skinningResult = await skinning({
        ...base,
        pose,
        stage: 'linearBlendSkinning',
      });
      executedStages.push('linearBlendSkinning');
    }

    const result = {
      frame: base.frame,
      sample: base.sample,
      context: base.context,
      pose,
      skinningResult,
      handled: Boolean(this.#hooks.onJoint || executedStages.length),
      executedStages: Object.freeze(executedStages),
    };
    const handlerResult = await this.#hooks.onJoint?.(result);
    return { ...result, handlerResult };
  }

  async dispatchAll(frames, context = {}) {
    if (!frames || typeof frames[Symbol.iterator] !== 'function') {
      throw new TypeError('dispatchAll() requires an iterable of decoded AAU frames');
    }
    const results = [];
    for (const frame of frames) results.push(await this.dispatch(frame, context));
    return results;
  }
}

export function createAnimationPipeline(options = {}) {
  return new AnimationPipeline(options);
}
