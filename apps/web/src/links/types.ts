export interface ClearUrlsProvider {
  name: string;
  urlPattern: string;
  completeProvider: boolean;
  rules: readonly string[];
  rawRules: readonly string[];
  referralMarketing: readonly string[];
  exceptions: readonly string[];
  redirections: readonly string[];
}
