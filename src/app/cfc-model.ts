export const BLOCK_KINDS = ['ADD', 'SUB', 'MUL', 'DIV', 'AND', 'OR', 'NOT', 'PID', 'AI', 'AO', 'MIN', 'MAX', 'DI', 'RAMP', 'CO'] as const;
export type BlockKind = typeof BLOCK_KINDS[number];
export const DATA_TYPES = ['REAL', 'BOOL', 'INT', 'DINT', 'STRING'] as const;
export type DataType = typeof DATA_TYPES[number];
export type SignalValue = number | boolean;
export const DEFAULT_OUTPUT_DECIMAL_PLACES = 2;
export const MAX_OUTPUT_DECIMAL_PLACES = 10;

export function isOutputDecimalPlaces(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_OUTPUT_DECIMAL_PLACES;
}

export interface InputConfiguration {
  minInputs: number;
  maxInputs: number | null;
}

export const INPUT_CONFIG: Partial<Record<BlockKind, InputConfiguration>> = {
  ADD: { minInputs: 2, maxInputs: null },
  MUL: { minInputs: 2, maxInputs: null },
  AND: { minInputs: 2, maxInputs: null },
  OR: { minInputs: 2, maxInputs: null },
  MIN: { minInputs: 2, maxInputs: null },
  MAX: { minInputs: 2, maxInputs: null },
};

export interface BlockMetadata {
  name: string;
  type: BlockKind;
  dataType: DataType;
  minInputs?: number;
  maxInputs?: number | null;
  currentInputCount?: number;
  inputValues?: Record<string, SignalValue>;
  sourceValue?: SignalValue;
  outputDecimalPlaces?: number;
}

export function isLogicBlock(type: BlockKind): boolean {
  return type === 'AND' || type === 'OR' || type === 'NOT';
}

export function inputName(index: number): string {
  let name = '';
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    name = String.fromCharCode(65 + (value - 1) % 26) + name;
  }
  return name;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
