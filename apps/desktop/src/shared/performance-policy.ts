import { MIB, PERFORMANCE_DEFAULTS, PERFORMANCE_FIELDS, type PerformanceSettings } from './performance-settings';
import { budgetsFromPerformance, readPerformanceBudgets, resolvePerformanceBudgets, type PerformanceBudgets } from './performance-budgets';

/** null means automatic for this resource only. Decode throughput is independent. */
export interface PerformancePolicy {
  version: 1;
  cache_mib: number | null;
  gpu_buffer_mib: number | null;
  decoder_limit?: number | null;
  buffer_frames?: number | null;
}
export type PerformancePolicyPatch = Partial<Omit<PerformancePolicy, 'version'>>;
export const DEFAULT_PERFORMANCE_POLICY: PerformancePolicy = Object.freeze({
  version: 1, cache_mib: null, gpu_buffer_mib: null,
});
export const BASELINE_BUDGETS = Object.freeze(budgetsFromPerformance(PERFORMANCE_DEFAULTS));
export interface PerformanceEnvironment {
  totalMemoryMiB?: number;
  gpuMemoryMiB?: number;
}
// Files written while the playback test existed carry `decode`; it is read
// and dropped, whatever its value.
const POLICY_KEYS = ['version', 'cache_mib', 'gpu_buffer_mib', 'decoder_limit', 'buffer_frames', 'decode'];

export function readPerformancePolicy(value: unknown): PerformancePolicy | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const p = value as PerformancePolicy;
  if (p.version !== 1 || Object.keys(p).some(key => !POLICY_KEYS.includes(key))) return null;
  if (!readPerformanceBudgets({ cache_mib: p.cache_mib ?? 512, gpu_buffer_mib: p.gpu_buffer_mib ?? 64 })
    || p.cache_mib === undefined || p.gpu_buffer_mib === undefined) return null;
  for (const [key, range] of Object.entries({ decoder_limit: PERFORMANCE_FIELDS.preview_gpu_sessions, buffer_frames: PERFORMANCE_FIELDS.preview_gpu_pool_slots })) {
    const value = p[key as 'decoder_limit' | 'buffer_frames'];
    if (value != null && (!Number.isSafeInteger(value) || value < range.min || value > range.max)) return null;
  }
  return { version: 1, cache_mib: p.cache_mib, gpu_buffer_mib: p.gpu_buffer_mib,
    ...(p.decoder_limit !== undefined ? { decoder_limit: p.decoder_limit } : {}),
    ...(p.buffer_frames !== undefined ? { buffer_frames: p.buffer_frames } : {}),
  };
}

export function patchPerformancePolicy(current: PerformancePolicy, patch: unknown): PerformancePolicy {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)
    || Object.keys(patch).some(key => !['cache_mib', 'gpu_buffer_mib', 'decoder_limit', 'buffer_frames'].includes(key))) {
    throw new Error('Invalid performance policy');
  }
  const next = readPerformancePolicy({ ...current, ...patch });
  if (!next) throw new Error('Invalid performance policy');
  return next;
}

/** Capacity-based allocation heuristics, not measured throughput or optimal
 * cache sizes. Missing GPU facts preserve the shipping transport allowance. */
export function automaticPerformanceBudgets(totalMemoryMiB?: number, gpuMemoryMiB?: number): PerformanceBudgets {
  const retentionBaseline = totalMemoryMiB && totalMemoryMiB > 32768
    ? Math.min(8192, Math.floor(BASELINE_BUDGETS.cache_mib * totalMemoryMiB / 32768 / 16) * 16)
    : BASELINE_BUDGETS.cache_mib;
  const cache = totalMemoryMiB && Number.isFinite(totalMemoryMiB) && totalMemoryMiB > 0
    ? Math.max(512, Math.min(retentionBaseline, Math.floor(totalMemoryMiB / 8 / 16) * 16))
    : BASELINE_BUDGETS.cache_mib;
  // A transport allowance, not an application VRAM cap. Small dedicated carveouts
  // on integrated GPUs are not treated as the capacity of their shared memory.
  const gpu = gpuMemoryMiB && Number.isFinite(gpuMemoryMiB) && gpuMemoryMiB > 512
    ? Math.max(64, Math.min(8192, Math.floor(gpuMemoryMiB / 8 / 16) * 16))
    : BASELINE_BUDGETS.gpu_buffer_mib;
  return { cache_mib: cache, gpu_buffer_mib: gpu };
}

export function resolvePerformancePolicy(policy: PerformancePolicy, totalMemoryMiB?: number, gpuMemoryMiB?: number) {
  const automatic = automaticPerformanceBudgets(totalMemoryMiB, gpuMemoryMiB);
  const budgets = { cache_mib: policy.cache_mib ?? automatic.cache_mib,
    gpu_buffer_mib: policy.gpu_buffer_mib ?? automatic.gpu_buffer_mib };
  const base = resolvePerformanceBudgets(budgets);
  const frames = policy.buffer_frames ?? base.preview_gpu_pool_slots;
  const sessions = policy.decoder_limit ?? base.preview_gpu_sessions;
  // Explicit concurrency also replaces the old fixed three-4K area guard.
  // Admission still charges actual coded dimensions and actual buffer bytes.
  const area = policy.decoder_limit != null ? PERFORMANCE_FIELDS.preview_gpu_pixel_area.max
    : PERFORMANCE_DEFAULTS.preview_gpu_pixel_area;
  const performance: PerformanceSettings = Object.freeze({ ...base, preview_gpu_sessions: sessions,
    preview_gpu_pool_slots: frames, preview_gpu_pixel_area: Math.min(area, Math.floor(budgets.gpu_buffer_mib * MIB / (4 * frames))) });
  return { budgets, automatic, performance };
}
