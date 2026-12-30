declare module 'node:test' {
  export function test(name: string, fn: () => void | Promise<void>): void;
  export function describe(name: string, fn: () => void): void;
  export function it(name: string, fn: () => void | Promise<void>): void;
}

declare module 'node:assert/strict' {
  export function equal<T>(actual: T, expected: T, message?: string): void;
  export function deepEqual<T>(actual: T, expected: T, message?: string): void;
  export function ok(value: unknown, message?: string): void;
  export function throws(fn: () => unknown, pattern?: RegExp | string, message?: string): void;
  export function rejects(
    fn: () => Promise<unknown>,
    pattern?: RegExp | string,
    message?: string
  ): Promise<void>;
}

declare class TextDecoder {
  constructor(encoding?: string);
  decode(input?: Uint8Array): string;
}

declare module 'node:fs' {
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string, encoding: 'utf8'): string;
}
