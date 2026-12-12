import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateConceptInput, type ConceptInput } from '../../src/modules/booth-design/service.js';
import { buildBoothConceptPrompt, buildBoothPlanPrompt, DEFAULT_BOOTH_PLAN_BODY } from '../../src/modules/booth-design/prompt.js';

const valid: ConceptInput = { area: 18, height: 2.5, round: 0, description: '耳机新品发布', width: 6, depth: 3 };

test('FS62 concept input enforces ranges, brief/reference requirement and area agreement', () => {
  assert.doesNotThrow(() => validateConceptInput(valid));
  assert.doesNotThrow(() => validateConceptInput({ ...valid, width: undefined, depth: undefined }));
  assert.throws(() => validateConceptInput({ ...valid, area: 0 }));
  assert.throws(() => validateConceptInput({ ...valid, area: 18.0001 }));
  assert.throws(() => validateConceptInput({ ...valid, height: 0.5 }));
  assert.throws(() => validateConceptInput({ ...valid, description: '' }));
  assert.doesNotThrow(() => validateConceptInput({ ...valid, description: '', referenceAssetId: 'asset' }));
  assert.throws(() => validateConceptInput({ ...valid, width: 4, depth: 3 }));
  assert.throws(() => validateConceptInput({ ...valid, area: 576, width: 1 }));
  assert.throws(() => validateConceptInput({ ...valid, round: 2 }));
});

test('FS62 concept input creates one three-image set without a round selector', () => {
  assert.doesNotThrow(() => validateConceptInput({ area: 18, height: 2.5, description: '耳机新品发布' }));
  assert.throws(() => validateConceptInput({ ...valid, round: 2 }));
});

test('FS62 concept prompts carry dimensions and distinct demo directions', () => {
  const prompts = [0, 1, 2].map(index => buildBoothConceptPrompt(valid, index));
  assert.equal(new Set(prompts).size, 3);
  assert.match(prompts[0]!, /18 m² exhibition booth/);
  assert.match(prompts[0]!, /6 m frontage × 3 m depth, maximum height 2\.5 m/);
  assert.match(prompts[0]!, /two separate freestanding product tables/);
  assert.match(prompts[1]!, /L-shaped booth/);
  assert.match(prompts[2]!, /separate short screen on the rear right/);
});

test('FS62 booth-plan prompt renders the admin-configurable dimensions and storage hint', () => {
  const prompt = buildBoothPlanPrompt({ width: 6, depth: 3, height: 2.5, storageCorner: '' }, DEFAULT_BOOTH_PLAN_BODY);
  assert.match(prompt, /正面宽 6 米，进深 3 米，限高 2\.5 米/);
  assert.match(prompt, /储藏间位置提示：由图片识别/);
  assert.doesNotMatch(prompt, /{{(?:width|depth|height|storageCorner)}}/);
});
