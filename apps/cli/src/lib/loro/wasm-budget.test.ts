import { getGlobalMemoryBudget, setGlobalMemoryBudget } from 'loro-crdt';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveLoroWasmBudget } from './wasm-budget';

const MiB = 1024 * 1024;
const original = getGlobalMemoryBudget();
const defaults = {
  maxHeapBytes: 512 * MiB,
  maxWasmLinearBytes: 2048 * MiB,
  highWatermarkBytes: 200 * MiB,
  targetWatermarkBytes: 160 * MiB,
};

afterEach(() => {
  setGlobalMemoryBudget(original);
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('CLI Loro memory budget', () => {
  it('keeps the shared limits without overrides', () => {
    expect(resolveLoroWasmBudget({})).toEqual({ budget: defaults, invalid: false });
  });

  it.each(['', '0', '-1', '1.5', '12MiB', '1e9', '4294967296', '9007199254740993'])(
    'rejects an invalid linear ceiling %j without applying partial settings',
    (value) => {
      expect(
        resolveLoroWasmBudget({
          LODY_LORO_WASM_MAX_HEAP_BYTES: String(1024 * MiB),
          LODY_LORO_WASM_MAX_LINEAR_BYTES: value,
        })
      ).toEqual({ budget: defaults, invalid: true });
    }
  );

  it('uses the same budget for Loro, pressure, diagnostics and recovery', async () => {
    vi.stubEnv('LODY_LORO_WASM_MAX_HEAP_BYTES', String(1024 * MiB));
    vi.stubEnv('LODY_LORO_WASM_MAX_LINEAR_BYTES', String(3072 * MiB));
    vi.stubEnv('LODY_LORO_WASM_HIGH_WATERMARK_BYTES', undefined);
    vi.stubEnv('LODY_LORO_WASM_TARGET_WATERMARK_BYTES', undefined);
    vi.stubEnv('LODY_SESSION_GC_WASM_HEAP_BYTES', undefined);
    vi.stubEnv('LODY_SESSION_GC_WASM_LINEAR_BYTES', undefined);
    vi.resetModules();
    const { configureLoroWasmBudget } = await import('./wasm-budget');
    configureLoroWasmBudget({
      warn: (message) => {
        throw new Error(message);
      },
    });
    expect(getGlobalMemoryBudget()).toMatchObject({
      maxHeapBytes: 1024 * MiB,
      maxWasmLinearBytes: 3072 * MiB,
      highWatermarkBytes: 400 * MiB,
      targetWatermarkBytes: 320 * MiB,
    });
    const { loadGCConfig } = await import('../session-gc-manager');
    expect(loadGCConfig()).toMatchObject({
      wasmPressureHeapBytes: 768 * MiB,
      wasmPressureLinearBytes: 2304 * MiB,
    });
    vi.stubEnv('LODY_SESSION_GC_WASM_HEAP_BYTES', String(300 * MiB));
    expect(loadGCConfig().wasmPressureHeapBytes).toBe(300 * MiB);

    const stats = { liveHeapBytes: 600 * MiB, linearBytes: 900 * MiB, linearExceeded: false };
    const { describeLoroWasmMemory } = await import('./wasm-runtime-health');
    expect(describeLoroWasmMemory(stats)).toContain('600MiB of 1024MiB');
    expect(describeLoroWasmMemory(stats)).toContain('900MiB of 3072MiB');
    const { LoroWasmMemoryRecovery } = await import('./wasm-memory-recovery');
    const targets: number[] = [];
    const recovery = new LoroWasmMemoryRecovery({
      readStats: () => stats,
      reclaim: (target) => {
        targets.push(target);
      },
      reclaimToBudget: () => {
        throw new Error('below the configured heap limit');
      },
    });
    await expect(recovery.recover('pressure')).resolves.toBe('recovered');
    expect(targets).toEqual([320 * MiB]);
  });

  it('allows explicit watermarks and rejects inconsistent limits as a unit', () => {
    const env = {
      LODY_LORO_WASM_HIGH_WATERMARK_BYTES: String(300 * MiB),
      LODY_LORO_WASM_TARGET_WATERMARK_BYTES: String(180 * MiB),
    };
    expect(resolveLoroWasmBudget(env).budget).toEqual({
      ...defaults,
      highWatermarkBytes: 300 * MiB,
      targetWatermarkBytes: 180 * MiB,
    });
    for (const override of [
      { LODY_LORO_WASM_TARGET_WATERMARK_BYTES: String(300 * MiB) },
      { LODY_LORO_WASM_HIGH_WATERMARK_BYTES: String(512 * MiB) },
      { LODY_LORO_WASM_MAX_HEAP_BYTES: String(2048 * MiB) },
    ]) {
      expect(resolveLoroWasmBudget({ ...env, ...override })).toEqual({
        budget: defaults,
        invalid: true,
      });
    }
  });
});
