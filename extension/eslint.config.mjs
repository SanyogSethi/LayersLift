import js from '@eslint/js';
import path from 'node:path';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

function getModuleFolderName(filename) {
  const normalized = filename.split(path.sep).join('/');
  const match = /\/extension\/modules\/([^/]+)\//.exec(normalized);
  return match?.[1] ?? null;
}

const isolationPlugin = {
  rules: {
    'no-cross-module-import': {
      meta: {
        type: 'problem',
        docs: {
          description:
            'Disallow imports across modules; modules may only import from core/ and ui/.',
        },
        schema: [],
      },
      create(context) {
        const currentModule = getModuleFolderName(context.filename);
        if (!currentModule) {
          return {};
        }
        const currentDir = path.dirname(context.filename);
        return {
          ImportDeclaration(node) {
            const spec = typeof node.source?.value === 'string' ? node.source.value : '';
            if (!spec) {
              return;
            }
            if (spec.startsWith('.')) {
              const resolved = path.resolve(currentDir, spec).split(path.sep).join('/');
              const targetMatch = /\/extension\/modules\/([^/]+)(?:\/|$)/.exec(resolved);
              if (targetMatch?.[1] && targetMatch[1] !== currentModule) {
                context.report({
                  node,
                  message: `Cross-module import forbidden: module "${currentModule}" cannot import from module "${targetMatch[1]}".`,
                });
              }
              return;
            }
            const bareMatch = /(?:^|\/)modules\/([^/]+)(?:\/|$)/.exec(spec);
            if (bareMatch?.[1] && bareMatch[1] !== currentModule) {
              context.report({
                node,
                message: `Cross-module import forbidden: module "${currentModule}" cannot import from module "${bareMatch[1]}".`,
              });
            }
          },
        };
      },
    },
    'no-direct-chrome': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Disallow direct chrome.* or browser.* usage inside modules/.',
        },
        schema: [],
      },
      create(context) {
        if (!getModuleFolderName(context.filename)) {
          return {};
        }
        return {
          Identifier(node) {
            if (node.name !== 'chrome' && node.name !== 'browser') {
              return;
            }
            const parent = node.parent;
            if (parent?.type === 'MemberExpression' && parent.object === node) {
              context.report({
                node,
                message: `Direct "${node.name}.*" access is forbidden inside modules/; use ModuleContext from /core.`,
              });
            }
          },
        };
      },
    },
  },
};

export default tseslint.config(
  {
    ignores: [
      '.output/**',
      '.wxt/**',
      'dist/**',
      'node_modules/**',
      'playwright-report/**',
      'test-results/**',
      'eslint.config.mjs',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    plugins: {
      'react-hooks': reactHooks,
      layerslift: isolationPlugin,
    },
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.webextensions,
        ...globals.node,
      },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-non-null-assertion': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'layerslift/no-cross-module-import': 'error',
      'layerslift/no-direct-chrome': 'error',
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
  },
);
