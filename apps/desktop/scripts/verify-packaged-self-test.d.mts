export declare function shouldPrepareDevelopmentPackage(arguments_: readonly string[]): boolean;

export interface PackagedSelfTestInput {
  readonly reply?: string | null;
}

export interface PackagedSelfTestResult {
  readonly successExit: 0;
  readonly suites: { readonly reply: { readonly cases: 1; readonly passed: 1 } };
  readonly modelRequests: number;
}

export declare function runPackagedSelfTest(
  input?: PackagedSelfTestInput,
): Promise<PackagedSelfTestResult>;
