import { describe, expect, it, vi } from 'vitest';

import {
  getArtworkGenerationSettingsApi,
  saveArtworkGenerationSettingsApi,
} from './ai-models';
import { getBomApi } from './bom';
import { listBackgroundJobsAdminApi } from './design/background-jobs';
import { downloadDesignBomVersionApi } from './design/bom';
import { getCanvasTemplateApi } from './design/canvas-templates';
import { listDesignModelJobsApi } from './design/model-jobs';
import { listDesigns } from './design/records';
import {
  getMatchDetailApi,
  getMatchListApi,
  getMatchStatisticsApi,
} from './match/records';
import { getGenerationJobApi } from './scheme-generation-jobs';

const get = vi.hoisted(() => vi.fn());
const put = vi.hoisted(() => vi.fn());
vi.mock('#/api/request', () => ({ requestClient: { get, put } }));

describe('admin resource contracts', () => {
  it('reads and updates drawing settings under scheme artwork', async () => {
    const path = '/v1/admin/scheme-artwork-generation-settings';
    await getArtworkGenerationSettingsApi();
    expect(get).toHaveBeenLastCalledWith(path);
    const settings = {
      drawingDirections: [],
      drawingGrayscale: true,
      directionConcurrency: 2,
      expectedRevision: 3,
    };
    await saveArtworkGenerationSettingsApi(settings);
    expect(put).toHaveBeenLastCalledWith(path, settings);
  });

  it('filters design records by background job without a purpose switch', async () => {
    const page = { page: 1, pageSize: 20 };
    await listBackgroundJobsAdminApi(page);
    expect(get).toHaveBeenLastCalledWith('/v1/admin/design/background-jobs', {
      params: page,
    });
    await listDesigns({ ...page, backgroundJobId: 'bg' });
    expect(get).toHaveBeenLastCalledWith('/v1/admin/design/records', {
      params: { ...page, backgroundJobId: 'bg' },
    });
    await listDesignModelJobsApi({
      ...page,
      modelJobId: 'm',
      modelType: 'full',
    });
    expect(get).toHaveBeenLastCalledWith('/v1/admin/design/model-jobs', {
      params: { ...page, modelJobId: 'm', modelType: 'full' },
    });
    await getCanvasTemplateApi('t');
    expect(get).toHaveBeenLastCalledWith('/v1/admin/design/canvas-templates/t');
  });

  it('keeps design version exports and scheme BOMs independent', async () => {
    await downloadDesignBomVersionApi('version');
    expect(get).toHaveBeenLastCalledWith(
      '/v1/admin/design/bom/versions/version/export',
      { responseType: 'blob', responseReturn: 'body' },
    );
    await getBomApi('A/B');
    expect(get).toHaveBeenLastCalledWith('/v1/admin/schemes/A%2FB/bom');
  });

  it('reads match records, analytics and scheme generation jobs separately', async () => {
    await getMatchDetailApi('match');
    expect(get).toHaveBeenLastCalledWith('/v1/admin/match/records/match');
    const filters = { from: '2026-01-01', to: '2026-01-31' };
    const gap = { ...filters, gapDimension: 'reason', gapValue: 'unknown' };
    await getMatchListApi(gap);
    expect(get).toHaveBeenLastCalledWith('/v1/admin/match/records', {
      params: gap,
    });
    await getMatchStatisticsApi({
      ...filters,
      schemeCode: 'A',
      granularity: 'hour',
    });
    expect(get).toHaveBeenLastCalledWith('/v1/admin/match/analytics', {
      params: { ...filters, schemeCode: 'A', granularity: 'hour' },
    });
    await getGenerationJobApi('job');
    expect(get).toHaveBeenLastCalledWith(
      '/v1/admin/scheme-generation-jobs/job',
    );
  });
});
