import { setGlobalMemoryBudget } from 'loro-crdt';
import {
  LORO_WASM_HIGH_WATERMARK_BYTES as defaultHigh,
  LORO_WASM_MAX_HEAP_BYTES as defaultHeap,
  LORO_WASM_MAX_LINEAR_BYTES as defaultLinear,
  LORO_WASM_TARGET_WATERMARK_BYTES as defaultTarget,
} from '@lody/shared/loro-wasm-budget';

const defaults = {
  maxHeapBytes: defaultHeap,
  maxWasmLinearBytes: defaultLinear,
  highWatermarkBytes: defaultHigh,
  targetWatermarkBytes: defaultTarget,
};

// Loro's wasm32 byte counts must fit an unsigned 32-bit integer.
function bytes(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  return /^\d+$/.test(value) ? Number(value) : NaN;
}

export function resolveLoroWasmBudget(env: NodeJS.ProcessEnv) {
  const maxHeapBytes = bytes(env.LODY_LORO_WASM_MAX_HEAP_BYTES, defaultHeap);
  const maxWasmLinearBytes = bytes(env.LODY_LORO_WASM_MAX_LINEAR_BYTES, defaultLinear);
  const highWatermarkBytes = bytes(
    env.LODY_LORO_WASM_HIGH_WATERMARK_BYTES,
    Math.floor(maxHeapBytes * (defaultHigh / defaultHeap))
  );
  const targetWatermarkBytes = bytes(
    env.LODY_LORO_WASM_TARGET_WATERMARK_BYTES,
    Math.floor(highWatermarkBytes * (defaultTarget / defaultHigh))
  );
  if (
    !(
      0 < targetWatermarkBytes &&
      targetWatermarkBytes < highWatermarkBytes &&
      highWatermarkBytes < maxHeapBytes &&
      maxHeapBytes < maxWasmLinearBytes &&
      maxWasmLinearBytes < 2 ** 32
    )
  ) {
    return { budget: defaults, invalid: true };
  }
  return {
    budget: { maxHeapBytes, maxWasmLinearBytes, highWatermarkBytes, targetWatermarkBytes },
    invalid: false,
  };
}

// A single WASM instance serves every workspace in this process. Recovery,
// admission thresholds and diagnostics must agree with the installed limits.
const { budget, invalid } = resolveLoroWasmBudget(process.env);
export const {
  maxHeapBytes: LORO_WASM_MAX_HEAP_BYTES,
  maxWasmLinearBytes: LORO_WASM_MAX_LINEAR_BYTES,
  targetWatermarkBytes: LORO_WASM_TARGET_WATERMARK_BYTES,
} = budget;

export function configureLoroWasmBudget(logger: { warn: (message: string) => void }): void {
  if (invalid) {
    logger.warn(
      '[wasm-heap] Invalid LODY_LORO_WASM_*_BYTES settings. Expected decimal bytes with ' +
        '0 < target < high < heap < linear < 4 GiB. Using all default limits.'
    );
  }
  setGlobalMemoryBudget(budget);
}
