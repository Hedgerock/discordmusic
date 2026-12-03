import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

export interface WebViolation {
  readonly reference: string;
  readonly line: number;
}
export function inspectWebSource(
  source: ts.SourceFile,
  webSource: string,
  allowedPackages: readonly string[],
  host: ts.ModuleResolutionHost = ts.sys,
): readonly WebViolation[] {
  const violations: WebViolation[] = [];
  const inside = (target: string) => {
    const path = relative(resolve(webSource), resolve(target));
    return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
  };
  const record = (node: ts.Node, reference: string) =>
    violations.push({
      reference,
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
    });
  const check = (node: ts.Node, name: string) => {
    if (allowedPackages.some((entry) => name === entry || name.startsWith(`${entry}/`))) return;
    if (name.startsWith('.') && name.endsWith('.css')) {
      const stylesheet = resolve(dirname(source.fileName), name);
      if (inside(stylesheet) && host.fileExists(stylesheet)) return;
    }
    const module = ts.resolveModuleName(
      name,
      source.fileName,
      {
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        jsx: ts.JsxEmit.Preserve,
      },
      host,
    ).resolvedModule;
    if (!module || module.isExternalLibraryImport || !inside(module.resolvedFileName))
      record(node, name);
  };
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    )
      check(node.moduleSpecifier, node.moduleSpecifier.text);
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    )
      check(node.argument.literal, node.argument.literal.text);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const target = node.arguments[0];
      if (target && ts.isStringLiteral(target)) check(target, target.text);
      else record(node, 'computed import');
    }
    if (ts.isImportEqualsDeclaration(node)) record(node, 'import equals');
    if (
      ts.isIdentifier(node) &&
      ['process', 'require', 'Buffer', '__dirname', '__filename'].includes(node.text)
    )
      record(node, node.text);
    ts.forEachChild(node, visit);
  };
  for (const directive of [
    ...source.typeReferenceDirectives,
    ...source.libReferenceDirectives,
    ...source.referencedFiles,
  ])
    violations.push({
      reference: directive.fileName,
      line: source.getLineAndCharacterOfPosition(directive.pos).line + 1,
    });
  visit(source);
  return violations;
}
