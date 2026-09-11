export type TestFn = (...args: any[]) => any;
export type TestOpts = {
  skip?: boolean | string;
  only?: boolean;
  todo?: boolean | string;
  timeout?: number;
  [k: string]: unknown;
};

export const testAdapters = {
  node: (t: any) => t,

  vitest: (t: any) => (name: string, opts: TestOpts, fn?: TestFn) => {
    if (opts.todo) return t.todo(name);
    if (opts.skip) return t.skip(name, opts, fn);
    if (opts.only) return t.only(name, opts, fn);
    return t(name, opts, fn);
  },

  jest: (t: any) => (name: string, opts: TestOpts, fn?: TestFn) => {
    if (opts.todo) return t.todo(name);
    const runner = opts.skip || opts.todo ? t.skip : opts.only ? t.only : t;
    return runner(name, fn, opts.timeout);
  },

  bun: (t: any) => (name: string, opts: TestOpts, fn?: TestFn) => {
    if (opts.todo) return t.todo(name);
    const runner = opts.skip ? t.skip : opts.only ? t.only : t;
    return runner(name, fn, opts.timeout);
  },

  playwright: (t: any) => (name: string, opts: TestOpts, fn?: TestFn) => {
    const runner = opts.only ? t.only : t;
    return runner(name, async (fixtures: any, info: any) => {
      if (opts.skip) t.skip(true, typeof opts.skip === 'string' ? opts.skip : undefined);
      if (opts.todo) t.fixme(true, typeof opts.todo === 'string' ? opts.todo : undefined);
      if (opts.timeout) info.setTimeout(opts.timeout);
      if (fn) return await fn(fixtures, info);
    });
  },
};

export type SuiteFn = () => void | Promise<void>;
export type SuiteOpts = {
  skip?: boolean | string;
  only?: boolean;
  todo?: boolean | string;
  concurrency?: boolean | number;
  timeout?: number;
  [k: string]: unknown;
};

export const suiteAdapters = {
  node: (s: any) => s,

  vitest: (s: any) => (name: string, opts: SuiteOpts, fn: SuiteFn) => {
    if (opts.todo) return s.todo(name);
    if (opts.skip) return s.skip(name, opts, fn);
    if (opts.only) return s.only(name, opts, fn);
    if (opts.concurrency) return s.concurrent(name, opts, fn);
    return s(name, opts, fn);
  },

  jest: (s: any) => (name: string, opts: SuiteOpts, fn: SuiteFn) => {
    if (opts.todo) return s.todo(name);
    const runner = opts.skip ? s.skip : opts.only ? s.only : s;
    return runner(name, fn);
  },

  bun: (s: any) => (name: string, opts: SuiteOpts, fn: SuiteFn) => {
    if (opts.todo) return s.todo(name);
    const runner = opts.skip ? s.skip : opts.only ? s.only : s;
    return runner(name, fn);
  },

  playwright: (s: any) => (name: string, opts: SuiteOpts, fn: SuiteFn) => {
    let runner = opts.only ? s.only : opts.skip ? s.skip : s;
    if (opts.concurrency) runner = runner.parallel ?? runner;
    return runner(name, () => {
      if (opts.todo) s.fixme();
      fn();
    });
  },
};

export let adapters = {
  node: {
    test: testAdapters.node,
    suite: suiteAdapters.node,
  },
  vitest: {
    test: testAdapters.vitest,
    suite: suiteAdapters.vitest,
  },
  jest: {
    test: testAdapters.jest,
    suite: suiteAdapters.jest,
  },
  bun: {
    test: testAdapters.bun,
    suite: suiteAdapters.bun,
  },
  playwright: {
    test: testAdapters.playwright,
    suite: suiteAdapters.playwright,
  },
}
