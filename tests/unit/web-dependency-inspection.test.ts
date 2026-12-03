import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { inspectWebSource } from '../support/web-dependency-inspection.js';

describe('web module dependency policy', () => {
  it.each([
    "import { createHttpServer } from '../../../../src/app/create-http-server.js';",
    "import type { Client } from 'discord.js';",
    "export * from 'node:fs';",
    "type NodeModule = typeof import('node:http');",
    'const token = process.env.DISCORD_TOKEN;',
    "const data = require('node:fs');",
    'const loader = import(variable);',
    '/// <reference types="node" />',
  ])('should_reject_when_frontend_source_uses_%s', (text) => {
    //given
    const root = resolve('apps/web/src');
    const source = ts.createSourceFile(
      resolve(root, 'example.tsx'),
      text,
      ts.ScriptTarget.Latest,
      true,
    );
    //when
    const violations = inspectWebSource(source, root, ['react', 'next']);
    //then
    expect(violations.length).toBeGreaterThan(0);
  });

  it('should_allow_when_framework_imports_are_declared_web_dependencies', () => {
    //given
    const root = resolve('apps/web/src');
    const source = ts.createSourceFile(
      resolve(root, 'example.tsx'),
      "import type { ReactNode } from 'react'; import type { Metadata } from 'next';",
      ts.ScriptTarget.Latest,
      true,
    );
    //when
    const violations = inspectWebSource(source, root, ['react', 'next']);
    //then
    expect(violations).toEqual([]);
  });
});
