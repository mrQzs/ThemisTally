declare module "bun:test" {
  export interface TestFn {
    (name: string, fn: () => unknown | Promise<unknown>, timeoutMs?: number): void;
    skip(name: string, fn: () => unknown | Promise<unknown>, timeoutMs?: number): void;
    skipIf(condition: boolean): (name: string, fn: () => unknown | Promise<unknown>, timeoutMs?: number) => void;
    only(name: string, fn: () => unknown | Promise<unknown>, timeoutMs?: number): void;
  }
  export interface DescribeFn {
    (name: string, fn: () => void): void;
    skipIf(condition: boolean): (name: string, fn: () => void) => void;
  }
  export interface SpyInstance {
    mockImplementation(fn: (...args: any[]) => any): this;
    mockImplementationOnce(fn: (...args: any[]) => any): this;
    mockRestore(): void;
    readonly mock: {
      readonly calls: unknown[][];
      readonly results: Array<{ type: string; value: unknown }>;
    };
  }
  export const test: TestFn;
  export const it: TestFn;
  export const describe: DescribeFn;
  export function beforeAll(fn: () => unknown | Promise<unknown>, timeoutMs?: number): void;
  export function afterAll(fn: () => unknown | Promise<unknown>, timeoutMs?: number): void;
  export function beforeEach(fn: () => unknown | Promise<unknown>, timeoutMs?: number): void;
  export function afterEach(fn: () => unknown | Promise<unknown>, timeoutMs?: number): void;
  export function spyOn<T extends object, K extends keyof T>(target: T, property: K): SpyInstance;
  export const mock: {
    module(specifier: string, factory: () => Record<string, unknown>): void;
  };
  export function expect(value: unknown, message?: string): any;
}
