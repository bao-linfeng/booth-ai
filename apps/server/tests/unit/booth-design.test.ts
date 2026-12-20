import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateBoothPlanResult } from '../../src/modules/design/layouts/service.js';
import { validateConceptInput, type ConceptInput } from '../../src/modules/design/concepts/service.js';
import {
  BOOTH_PLAN_SCHEMA,
  buildBoothConceptPrompt,
  buildBoothPlanPrompt,
  DEFAULT_BOOTH_PLAN_BODY,
} from '../../src/modules/design/concepts/prompt.js';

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
  assert.doesNotMatch(prompts[0]!, /attached reference image/i);
});

test('FS62 concept prompts include reference instructions only when a reference image is provided', () => {
  const legacyTemplate =
    'Area {{area}} {{width}}x{{depth}} {{height}} {{description}} {{directionDescription}} {{directionLabel}}. Match relevant visual cues from the attached reference image when provided.';
  const textOnly = buildBoothConceptPrompt(valid, 0, legacyTemplate);
  assert.doesNotMatch(textOnly, /attached reference image/i);

  const withReference = buildBoothConceptPrompt({ ...valid, referenceAssetId: 'ref-1' }, 0, legacyTemplate);
  assert.match(withReference, /Match relevant visual cues from the attached reference image\./);

  const referenceOnly = buildBoothConceptPrompt({ ...valid, description: '', referenceAssetId: 'ref-1' }, 0);
  assert.match(referenceOnly, /Follow the attached reference image\./);
  assert.match(referenceOnly, /Match relevant visual cues from the attached reference image\./);
});

test('FS62 booth-plan prompt renders the admin-configurable dimensions and storage hint', () => {
  const prompt = buildBoothPlanPrompt({ width: 6, depth: 3, height: 2.5, storageCorner: '' }, DEFAULT_BOOTH_PLAN_BODY);
  assert.match(prompt, /正面宽 6 米，进深 3 米，限高 2\.5 米/);
  assert.match(prompt, /储藏间位置提示：由图片识别/);
  assert.match(prompt, /连续背墙/);
  assert.match(prompt, /两条带分别记录/);
  assert.match(prompt, /只要同一顶部造型能在任一视角辨认/);
  assert.match(prompt, /不能因其他视角被遮挡、没有尺寸标注或连接点不清而省略/);
  assert.match(prompt, /估算到 FS62 模数/);
  assert.match(prompt, /前墙与后墙之间若可见开敞区域，不得补成连续侧墙或中间墙/);
  assert.match(prompt, /顶部造型跨越转角时，按依附的每一面墙分别输出对应投影段/);
  assert.doesNotMatch(prompt, /{{(?:width|depth|height|storageCorner)}}/);
  assert.deepEqual(BOOTH_PLAN_SCHEMA.required, ['summary', 'checks', 'entrance', 'walls', 'fixtures', 'storageRooms', 'topStructures']);
  assert.equal(BOOTH_PLAN_SCHEMA.properties.topStructures.maxItems, 20);
});

test('FS62 booth-plan rounds top structure dimensions to the nearest allowed module', () => {
  const plan = validateBoothPlanResult({
    summary: '平面方案',
    checks: [],
    entrance: 'bottom',
    walls: [{ name: '后墙', x: 0, y: 900, width: 1000, depth: 100, lengthMm: null }],
    fixtures: [],
    storageRooms: [],
    topStructures: [
      {
        name: '顶部拱带',
        kind: 'wall_arch',
        hostWall: 0,
        spanMm: 750,
        reachMm: 1242,
        offsetMm: 101,
        direction: 'front',
      },
    ],
  });

  assert.deepEqual(plan.topStructures[0], {
    name: '顶部拱带',
    kind: 'wall_arch',
    hostWall: 0,
    spanMm: 992,
    reachMm: 1488,
    offsetMm: 124,
    direction: 'front',
  });
});

test('FS62 booth-plan reports wall and top-structure validation failures separately', () => {
  const plan = {
    summary: '平面方案',
    checks: [],
    entrance: 'bottom',
    walls: [{ name: '后墙', x: 0, y: 900, width: 1000, depth: 100, lengthMm: null }],
    fixtures: [],
    storageRooms: [],
    topStructures: [],
  };

  assert.throws(() => validateBoothPlanResult({ ...plan, walls: 'invalid' }), {
    reason: 'BOOTH_PLAN_WALLS_INVALID',
  });
  assert.throws(
    () =>
      validateBoothPlanResult({
        ...plan,
        topStructures: [{ name: '顶部构件', kind: 'unknown' }],
      }),
    { reason: 'BOOTH_PLAN_TOP_STRUCTURE_INVALID' },
  );
});
