import { describe, expect, it } from 'vitest';
import { maintenanceConfig } from './deploy-studio-maintenance.mjs';
const project = { deployment_configs: { production: {
  d1_databases: { STUDIO_DB: { id: '11111111-2222-3333-4444-555555555555' } },
  r2_buckets: { STUDIO_MEDIA: { name: 'existing-media' } },
  env_vars: { AI_MODEL_DISCOVERY: { type: 'plain_text', value: 'true' }, MEDIA_CLEANUP_ENABLED: { value: 'true' }, SECRET_VALUE: { value: 'must-not-copy' } },
} } };
describe('explicit maintenance deployment configuration', () => {
  it('reuses only known production bindings and keeps irreversible deletion off', () => {
    const config = maintenanceConfig(project, 'account-id');
    expect(config.d1_databases[0].database_id).toBe('11111111-2222-3333-4444-555555555555');
    expect(config.r2_buckets[0].bucket_name).toBe('existing-media');
    expect(config.vars).toEqual({ MEDIA_CLEANUP_ENABLED: 'false', AI_MODEL_DISCOVERY: 'true' });
    expect(config.keep_vars).toBe(true); expect(config.workers_dev).toBe(false);
    expect(JSON.stringify(config)).not.toContain('must-not-copy');
    expect(config.triggers.crons).toEqual(['23 3 * * *']);
  });
  it('never invents a database or bucket when production bindings are absent', () => {
    expect(() => maintenanceConfig({}, 'account-id')).toThrow('STUDIO_DB');
    expect(() => maintenanceConfig({ deployment_configs: { production: { d1_databases: project.deployment_configs.production.d1_databases } } }, 'account-id')).toThrow('STUDIO_MEDIA');
  });
});
