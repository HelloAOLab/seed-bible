import fs from "node:fs";
import path from "node:path";
import {
  Project,
  SyntaxKind,
  VariableDeclarationKind,
  type CallExpression,
  type Identifier,
  type Node,
  type ObjectLiteralExpression,
  type SourceFile,
} from "ts-morph";

export interface TranslationKeyUsage {
  key: string;
  count: number;
  files: string[];
}

export interface TranslationUsageStats {
  projectRoot: string;
  scannedSourceFiles: number;
  totalTranslationCalls: number;
  uniqueTranslationKeys: string[];
  translationKeysByNamespace: Map<string, Set<string>>;
  keyUsage: TranslationKeyUsage[];
}

// let stats: TranslationUsageStats | null = null;

function getStaticString(node: Node | undefined): string | null {
  if (!node) {
    return null;
  }

  if (node.isKind(SyntaxKind.StringLiteral)) {
    return node.getLiteralText();
  }

  if (node.isKind(SyntaxKind.NoSubstitutionTemplateLiteral)) {
    return node.getLiteralText();
  }

  return null;
}

/**
 * The value of a `const` string an identifier refers to, like `NS` in
 * `const NS = "find-the-verse-extension"`.
 */
function resolveConstString(identifier: Identifier): string | null {
  for (const definition of identifier.getDefinitions()) {
    const declaration = definition.getDeclarationNode();
    if (
      declaration?.isKind(SyntaxKind.VariableDeclaration) &&
      declaration.getVariableStatement()?.getDeclarationKind() ===
        VariableDeclarationKind.Const
    ) {
      return getStaticString(declaration.getInitializer());
    }
  }
  return null;
}

/**
 * `hasNsProperty` with a null `namespace` means the call names a namespace the
 * scanner can't work out (a parameter, say).
 */
function getNsFromOptions(callExpression: CallExpression): {
  hasNsProperty: boolean;
  namespace: string | null;
} {
  const optionsArg = callExpression.getArguments()[1];

  if (!optionsArg || !optionsArg.isKind(SyntaxKind.ObjectLiteralExpression)) {
    return { hasNsProperty: false, namespace: null };
  }

  for (const property of optionsArg.getProperties()) {
    if (property.isKind(SyntaxKind.PropertyAssignment)) {
      if (property.getName() !== "ns") {
        continue;
      }

      const initializer = property.getInitializer();
      return {
        hasNsProperty: true,
        namespace: initializer?.isKind(SyntaxKind.Identifier)
          ? resolveConstString(initializer)
          : getStaticString(initializer),
      };
    }

    if (property.isKind(SyntaxKind.ShorthandPropertyAssignment)) {
      if (property.getName() !== "ns") {
        continue;
      }

      return {
        hasNsProperty: true,
        namespace: resolveConstString(property.getNameNode()),
      };
    }
  }

  return { hasNsProperty: false, namespace: null };
}

function getNsFromLocalUseI18n(identifier: Identifier): string | null {
  for (const definition of identifier.getDefinitions()) {
    const declarationNode = definition.getDeclarationNode();
    if (!declarationNode) {
      continue;
    }

    const bindingElement = declarationNode.isKind(SyntaxKind.BindingElement)
      ? declarationNode
      : declarationNode.getFirstAncestorByKind(SyntaxKind.BindingElement);

    if (!bindingElement) {
      continue;
    }

    const variableDeclaration = bindingElement.getFirstAncestorByKind(
      SyntaxKind.VariableDeclaration
    );

    if (!variableDeclaration) {
      continue;
    }

    const initializer = variableDeclaration.getInitializerIfKind(
      SyntaxKind.CallExpression
    );

    if (!initializer) {
      continue;
    }

    const initializerExpression = initializer.getExpression();
    if (
      !initializerExpression.isKind(SyntaxKind.Identifier) ||
      initializerExpression.getText() !== "useI18n"
    ) {
      continue;
    }

    return getStaticString(initializer.getArguments()[0]);
  }

  return null;
}

/** The namespace en.json is loaded under; naming it reads the app's strings. */
const APP_NAMESPACE = "seed-bible";

function recordTranslationUsage(
  usage: Map<string, { count: number; files: Set<string> }>,
  translationKeysByNamespace: Map<string, Set<string>>,
  key: string,
  rawNamespace: string | null,
  filePath: string
): void {
  const namespace = rawNamespace === APP_NAMESPACE ? null : rawNamespace;
  if (namespace) {
    const namespacedKeys =
      translationKeysByNamespace.get(namespace) ?? new Set<string>();
    namespacedKeys.add(key);
    translationKeysByNamespace.set(namespace, namespacedKeys);
  }

  const formattedKey = namespace ? `${namespace}:${key}` : key;
  const current = usage.get(formattedKey) ?? {
    count: 0,
    files: new Set<string>(),
  };
  current.count += 1;
  current.files.add(filePath);
  usage.set(formattedKey, current);
}

function getObjectPropertyStaticString(
  objectLiteral: Node,
  propertyName: string
): string | null {
  if (!objectLiteral.isKind(SyntaxKind.ObjectLiteralExpression)) {
    return null;
  }

  for (const property of objectLiteral.getProperties()) {
    if (property.isKind(SyntaxKind.PropertyAssignment)) {
      if (property.getName() !== propertyName) {
        continue;
      }

      return getStaticString(property.getInitializer());
    }

    if (property.isKind(SyntaxKind.ShorthandPropertyAssignment)) {
      if (property.getName() !== propertyName) {
        continue;
      }

      return property.getName();
    }
  }

  return null;
}

function hasObjectProperty(
  objectLiteral: ObjectLiteralExpression,
  propertyName: string
): boolean {
  for (const property of objectLiteral.getProperties()) {
    if (
      property.isKind(SyntaxKind.PropertyAssignment) ||
      property.isKind(SyntaxKind.ShorthandPropertyAssignment)
    ) {
      if (property.getName() === propertyName) {
        return true;
      }
    }
  }

  return false;
}

/**
 * A bare `t("...")`, or `i18n.t("...")` on any `i18n` object (`sb.i18n.t`,
 * `state.i18n.t`), which code outside components uses since it has no hook.
 *
 * `sandboxExtensionId` is the id of the sandboxed extension the call is in, if
 * any: there `sb.i18n.t` without an `ns` reads the extension's own strings.
 * Everywhere else, and for a `t` from `useI18n()`, it reads the app's.
 *
 * A key whose namespace can't be worked out is counted as the app's: counting
 * an extension's key as the app's only keeps a dead app key around, but
 * missing a use of an app key gets it deleted from en.json.
 *
 * Exported for tests.
 */
export function getTranslationCallKey(
  callExpression: CallExpression,
  sandboxExtensionId: string | null = null
): {
  key: string;
  namespace: string | null;
} | null {
  const expression = callExpression.getExpression();
  const isBareT =
    expression.isKind(SyntaxKind.Identifier) && expression.getText() === "t";
  const receiver = expression.isKind(SyntaxKind.PropertyAccessExpression)
    ? expression.getExpression()
    : null;
  const isI18nT =
    expression.isKind(SyntaxKind.PropertyAccessExpression) &&
    expression.getName() === "t" &&
    /(^|\.)i18n$/.test(receiver?.getText() ?? "");
  if (!isBareT && !isI18nT) {
    return null;
  }

  const key = getStaticString(callExpression.getArguments()[0]);
  if (!key) {
    return null;
  }

  const optionsNs = getNsFromOptions(callExpression);
  if (optionsNs.hasNsProperty) {
    return { key, namespace: optionsNs.namespace };
  }
  if (isBareT) {
    return {
      key,
      namespace: getNsFromLocalUseI18n(expression as Identifier),
    };
  }
  // Only `sb.i18n`, not a lone `i18n` that could be i18next's own.
  const isSandboxClientI18n =
    receiver?.isKind(SyntaxKind.PropertyAccessExpression) ?? false;
  return {
    key,
    namespace: isSandboxClientI18n ? sandboxExtensionId : null,
  };
}

/**
 * The `title: { key, ns }` of a tool or modal. A title that picks one of two
 * such objects (`cond ? { key: "a" } : { key: "b" }`) yields both keys.
 *
 * Exported for tests.
 */
export function getToolTitleTranslationKeys(node: Node): {
  key: string;
  namespace: string | null;
}[] {
  if (!node.isKind(SyntaxKind.ObjectLiteralExpression)) {
    return [];
  }

  let titleObject: Node | undefined;

  for (const property of node.getProperties()) {
    if (!property.isKind(SyntaxKind.PropertyAssignment)) {
      continue;
    }

    if (property.getName() !== "title") {
      continue;
    }

    titleObject = property.getInitializer();
    break;
  }

  const candidates: Node[] = [];
  const collect = (value: Node | undefined): void => {
    if (!value) {
      return;
    }
    if (value.isKind(SyntaxKind.ParenthesizedExpression)) {
      collect(value.getExpression());
    } else if (value.isKind(SyntaxKind.ConditionalExpression)) {
      collect(value.getWhenTrue());
      collect(value.getWhenFalse());
    } else if (value.isKind(SyntaxKind.ObjectLiteralExpression)) {
      candidates.push(value);
    }
  };
  collect(titleObject);

  return candidates.flatMap((titleObject) => {
    const key = getObjectPropertyStaticString(titleObject, "key");
    if (!key) {
      return [];
    }
    const namespace = getObjectPropertyStaticString(titleObject, "ns");
    return [{ key, namespace }];
  });
}

/**
 * The paired properties every `TutorialStep` carries for its localized text. An
 * object literal has to have all four to count as a step, so unrelated objects
 * that happen to name a `titleKey` are left alone.
 */
export const TUTORIAL_STEP_TEXT_PROPERTIES = [
  { keyProperty: "titleKey", defaultProperty: "titleDefault" },
  { keyProperty: "bodyKey", defaultProperty: "bodyDefault" },
] as const;

/**
 * Tutorial steps carry their translation keys as `titleKey`/`bodyKey` data and
 * the tour component resolves them at render time, so there is no literal
 * `t("...")` call to find. Read them off the step objects instead.
 *
 * Exported for tests.
 */
export function getTutorialStepTranslationKeys(node: Node): string[] {
  if (!node.isKind(SyntaxKind.ObjectLiteralExpression)) {
    return [];
  }

  const keys: string[] = [];
  for (const {
    keyProperty,
    defaultProperty,
  } of TUTORIAL_STEP_TEXT_PROPERTIES) {
    const key = getObjectPropertyStaticString(node, keyProperty);
    if (!key || !hasObjectProperty(node, defaultProperty)) {
      return [];
    }
    keys.push(key);
  }
  return keys;
}

/**
 * Whether the file has an `import ... from` or `export ... from`
 * `"seed-bible/extensions"`, the test `isSandboxedExtensionDir` in
 * `script/lib/vite-plugin-extensions.ts` makes. A side-effect-only
 * `import "seed-bible/extensions"` doesn't count there, so it mustn't here:
 * the build would give that extension the app's strings, and filing its calls
 * elsewhere could get live app keys deleted from en.json.
 */
function importsSandboxSdk(sourceFile: SourceFile): boolean {
  return (
    sourceFile
      .getImportDeclarations()
      .some(
        (declaration) =>
          declaration.getModuleSpecifierValue() === "seed-bible/extensions" &&
          declaration.getImportClause() !== undefined
      ) ||
    sourceFile
      .getExportDeclarations()
      .some(
        (declaration) =>
          declaration.getModuleSpecifierValue() === "seed-bible/extensions"
      )
  );
}

/**
 * A manifest that won't parse gives no id, so its extension's calls count as
 * the app's, rather than stopping every i18n lint rule.
 */
function readExtensionId(manifestPath: string): string | null {
  let meta: unknown;
  try {
    meta = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
  } catch (error) {
    console.warn(`[i18n] Could not read ${manifestPath}:`, error);
    return null;
  }
  const id =
    typeof meta === "object" && meta !== null && "id" in meta ? meta.id : null;
  return typeof id === "string" ? id : null;
}

/**
 * The pattern for every source file under `projectRoot/packages`. Globs read
 * a backslash as an escape, so a Windows root has to be written with `/`.
 *
 * Exported for tests.
 */
export function getSourceFileGlob(
  projectRoot: string,
  pathApi: Pick<typeof path, "sep"> = path
): string {
  return `${projectRoot.split(pathApi.sep).join("/")}/packages/**/*.ts{,x}`;
}

/**
 * Whether `dir` is `root` or inside it. `path.relative` evens out `/` against
 * `\`: ts-morph writes Windows paths with `/`, while the root ESLint passes
 * in uses `\`.
 */
function isWithin(root: string, dir: string): boolean {
  const relative = path.relative(root, dir);
  return (
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/**
 * Returns a lookup from a source file to the id of the sandboxed extension it
 * belongs to: the `id` in the nearest `extension.json` above it, inside
 * `projectRoot`, when that extension imports from `seed-bible/extensions`.
 * Built-in extensions get the app's own i18next, so their calls read the
 * app's strings and aren't given a namespace here.
 */
function createSandboxExtensionIdFinder(
  projectRoot: string,
  sourceFiles: SourceFile[]
): (sourceFile: SourceFile) => string | null {
  const extensionDirs = new Map<string, string | null>();
  const findExtensionDir = (dir: string): string | null => {
    const cached = extensionDirs.get(dir);
    if (cached !== undefined) {
      return cached;
    }
    const parent = path.dirname(dir);
    const found = !isWithin(projectRoot, dir)
      ? null
      : fs.existsSync(path.join(dir, "extension.json"))
        ? dir
        : parent === dir
          ? null
          : findExtensionDir(parent);
    extensionDirs.set(dir, found);
    return found;
  };
  const extensionDirOf = (sourceFile: SourceFile) =>
    findExtensionDir(path.dirname(sourceFile.getFilePath()));

  const sandboxedDirs = new Set<string>();
  for (const sourceFile of sourceFiles) {
    const dir = extensionDirOf(sourceFile);
    if (dir && importsSandboxSdk(sourceFile)) {
      sandboxedDirs.add(dir);
    }
  }

  const ids = new Map<string, string | null>();
  return (sourceFile) => {
    const dir = extensionDirOf(sourceFile);
    if (!dir || !sandboxedDirs.has(dir)) {
      return null;
    }
    if (!ids.has(dir)) {
      ids.set(dir, readExtensionId(path.join(dir, "extension.json")));
    }
    return ids.get(dir) ?? null;
  };
}

/**
 * Parses the TypeScript project and returns usage stats for t("...") and i18n.t("...") translation calls.
 * Keys are formatted as "ns:key" when a namespace can be determined.
 */
export function getTranslationUsageStats(
  projectRoot = process.cwd()
): TranslationUsageStats {
  const tsconfigPath = path.resolve(projectRoot, "tsconfig.json");
  const project = new Project({ tsConfigFilePath: tsconfigPath });
  const sourceFiles = project.getSourceFiles(getSourceFileGlob(projectRoot));

  const usage = new Map<string, { count: number; files: Set<string> }>();
  const translationKeysByNamespace = new Map<string, Set<string>>();
  let totalTranslationCalls = 0;
  const findSandboxExtensionId = createSandboxExtensionIdFinder(
    projectRoot,
    sourceFiles
  );

  for (const sourceFile of sourceFiles) {
    const filePath = path.relative(projectRoot, sourceFile.getFilePath());
    const sandboxExtensionId = findSandboxExtensionId(sourceFile);

    for (const node of sourceFile.getDescendantsOfKind(
      SyntaxKind.CallExpression
    )) {
      const translation = getTranslationCallKey(node, sandboxExtensionId);
      if (!translation) {
        continue;
      }

      totalTranslationCalls += 1;
      recordTranslationUsage(
        usage,
        translationKeysByNamespace,
        translation.key,
        translation.namespace,
        filePath
      );
    }

    for (const node of sourceFile.getDescendantsOfKind(
      SyntaxKind.ObjectLiteralExpression
    )) {
      for (const key of getTutorialStepTranslationKeys(node)) {
        totalTranslationCalls += 1;
        recordTranslationUsage(
          usage,
          translationKeysByNamespace,
          key,
          null,
          filePath
        );
      }

      for (const titleTranslation of getToolTitleTranslationKeys(node)) {
        totalTranslationCalls += 1;
        recordTranslationUsage(
          usage,
          translationKeysByNamespace,
          titleTranslation.key,
          titleTranslation.namespace,
          filePath
        );
      }
    }
  }

  const keyUsage: TranslationKeyUsage[] = [...usage.entries()]
    .map(([key, data]) => ({
      key,
      count: data.count,
      files: [...data.files].sort(),
    }))
    .sort((a, b) => a.key.localeCompare(b.key));

  return {
    projectRoot,
    scannedSourceFiles: sourceFiles.length,
    totalTranslationCalls,
    uniqueTranslationKeys: keyUsage.map((entry) => entry.key),
    translationKeysByNamespace,
    keyUsage,
  };
}

// export function getTranslationUsageStats(
//   projectRoot = process.cwd()
// ): TranslationUsageStats {
//   if (!stats || stats.projectRoot !== projectRoot) {
//     stats = _getTranslationUsageStats(projectRoot);
//   }
//   return stats;
// }
