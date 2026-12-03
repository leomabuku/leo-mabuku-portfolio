import { refreshRegistry } from '../functions/api/studio/ai/_registry';
import type { AiEnv } from '../functions/api/studio/ai/_lib';
import { runRetention } from '../functions/api/studio/media/_retention';
import { putState } from '../functions/api/studio/ai/_memory';
interface MaintenanceEnv extends AiEnv { MEDIA_CLEANUP_ENABLED?: string }
export default {
  async scheduled(_event: unknown, env: MaintenanceEnv, context: { waitUntil(promise: Promise<unknown>): void }) {
    // Registry refresh is independent: a deployment/reference scan failure must
    // not prevent model retirement checks, and vice versa.
    context.waitUntil((async () => {
      try {
        const report = await refreshRegistry(env);
        console.log('Studio model registry', report);
      } catch {
        await putState(env, 'ai-model-registry:last-error', { at: new Date().toISOString(), message: 'Official catalogue refresh failed; last successful snapshot retained.' }).catch(() => undefined);
      }
    })());
    context.waitUntil((async () => {
      try {
        const report = await runRetention(env);
        await putState(env, 'studio-maintenance:last', { at: new Date().toISOString(), ok: true, ...report });
        console.log('Studio maintenance', report);
      } catch (error) {
        // Expired chat deletion is attempted before media checks. Media failure
        // never relaxes the reference requirement or starts an expiry timer.
        const message = (error as Error).message;
        await putState(env, 'studio-maintenance:last', { at: new Date().toISOString(), ok: false, message }).catch(() => undefined);
        console.error('Studio maintenance skipped media deletion:', message);
        throw error;
      }
    })());
  },
};
