interface ImportMeta {
  glob: (
    pattern: string,
    options?: { eager?: boolean; query?: string; import?: string }
  ) => Record<string, (() => Promise<unknown> | unknown) | unknown>;

  env: Record<string, string | boolean | undefined>;
}
