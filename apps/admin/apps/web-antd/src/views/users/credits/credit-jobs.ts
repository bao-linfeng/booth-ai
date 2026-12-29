import type { CreditTransaction } from '#/api/core/credits';

import { onActivated, onDeactivated, onMounted } from 'vue';
import { useRoute } from 'vue-router';

import { useAccess } from '@vben/access';

const detailPermissions = {
  DesignBackgrounds: 'design-backgrounds.detail',
  DesignConcepts: 'design-concepts.detail',
  GenerationJobs: 'scheme-generation-jobs.detail',
};
type JobRoute = keyof typeof detailPermissions;

const jobRoutes: Record<NonNullable<CreditTransaction['jobType']>, JobRoute> = {
  artwork: 'GenerationJobs',
  theme: 'GenerationJobs',
  booth_concept: 'DesignConcepts',
  canvas_artwork: 'DesignBackgrounds',
};

export function useCreditJobTarget() {
  const { hasAccessByCodes } = useAccess();
  return ({ jobId, jobType }: CreditTransaction) => {
    const name = jobType && jobRoutes[jobType];
    if (jobId && name && hasAccessByCodes([detailPermissions[name]])) {
      return { name, query: { jobId } };
    }
  };
}

// Vben 以完整 URL 缓存页签。再次从流水进入同一任务时重新打开详情。
export function useLinkedCreditJob(
  name: JobRoute,
  open: (id: string) => Promise<void>,
) {
  const route = useRoute();
  const { hasAccessByCodes } = useAccess();
  let active = false;
  function activate() {
    if (active) return;
    active = true;
    const { jobId } = route.query;
    if (
      typeof jobId === 'string' &&
      jobId &&
      hasAccessByCodes([detailPermissions[name]])
    ) {
      return open(jobId);
    }
  }
  onMounted(activate);
  onActivated(activate);
  onDeactivated(() => {
    active = false;
  });
}
