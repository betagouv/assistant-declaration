import type { Options as MdxLoaderOptions } from '@mdx-js/loader';
import type { StorybookConfig } from '@storybook/nextjs';
import CopyWebpackPlugin from 'copy-webpack-plugin';
import cssnano from 'cssnano';
import FileManagerPlugin from 'filemanager-webpack-plugin';
import highlightPhp from 'highlight.js/lib/languages/php';
import highlightShell from 'highlight.js/lib/languages/shell';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'path';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import TsconfigPathsPlugin from 'tsconfig-paths-webpack-plugin';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const staticBuildFolderPath = path.resolve(__dirname, '../storybook-static/');

const mdxLoaderOptions: MdxLoaderOptions = {
  remarkPlugins: [remarkGfm],
  rehypePlugins: [[rehypeHighlight, { languages: { php: highlightPhp, shell: highlightShell } }]],
};

function generateOneOfRawCssRule() {
  return {
    resourceQuery: /raw/,
    type: 'asset/source',
    use: [
      {
        loader: 'postcss-loader',
        options: {
          postcssOptions: {
            plugins: [cssnano({ preset: 'default' })],
          },
        },
      },
      'resolve-url-loader',
      {
        loader: 'sass-loader',
        options: {
          sassOptions: {
            silenceDeprecations: ['legacy-js-api'],
          },
        },
      },
    ],
  };
}

function applyRawQueryParserOnStorybookCssModule(moduleRules: any[]) {
  let scssRuleFound = false;
  for (const ruleIndex in moduleRules) {
    const originalRule = moduleRules[ruleIndex];

    if (originalRule && typeof originalRule === 'object' && originalRule.test instanceof RegExp && originalRule.test.test('.scss')) {
      scssRuleFound = true;

      moduleRules[ruleIndex] = {
        test: originalRule.test,
        oneOf: [
          generateOneOfRawCssRule(),
          {
            use: originalRule.use,
          },
        ],
      };
    }
  }

  if (!scssRuleFound) {
    throw new Error('our custom SCSS rule should have been added, make sure the project manage SCSS by default first');
  }
}

const config: StorybookConfig = {
  // Use object entries with a literal `directory` and stories-only `files` patterns.
  // Do not include `mdx` here: with `storybook build --test`, Storybook's
  // `common-override-preset` then expands each entry into one specifier per file
  // (`files: '**/<path>'`), and `findMatchingFiles` re-globs those paths, so the
  // route-group folders `(private)` and dynamic segments `[organizationId]`
  // (glob metacharacters) matched nothing, dropping every `src/app/**` story
  // from the generated index.json and failing all their E2E tests with
  // "The story was missing when trying to access it".
  stories: [
    { directory: path.resolve(__dirname, '../src/components'), files: '**/*.stories.@(js|ts|jsx|tsx)' },
    { directory: path.resolve(__dirname, '../src/app'), files: '**/*.stories.@(js|ts|jsx|tsx)' },
  ],
  staticDirs: ['../public'],
  addons: [
    '@storybook/addon-a11y',
    '@storybook/addon-coverage',
    '@storybook/addon-designs',
    {
      name: '@storybook/addon-docs',
      options: {
        mdxPluginOptions: {
          mdxCompileOptions: mdxLoaderOptions,
        },
      },
    },
    '@storybook/addon-links',
    'storybook/viewport',
    '@vueless/storybook-dark-mode',
    '@chromatic-com/storybook',
  ],
  features: {
    experimentalRSC: true,
  },
  framework: {
    name: '@storybook/nextjs',
    options: {
      // https://github.com/storybookjs/storybook/tree/next/code/frameworks/nextjs
      nextConfigPath: path.resolve(__dirname, '../next.config.js'),
      builder: {
        fsCache: true,
      },
    },
  },
  core: {
    enableCrashReports: false,
    disableTelemetry: true,
  },
  env: (config) => ({
    ...config,
    ENABLE_MOCKS: 'true',
    STORYBOOK_ENVIRONMENT: 'true',
    TRPC_SERVER_MOCK: 'true',
  }),
  async webpackFinal(config, { configType }) {
    // When building Storybook from scratch assets are copied into the `outputDir` before `CopyWebpackPlugin` builds the `/public/` folder
    // resulting in missing assets... so we have to make sure to copy a new time with all files
    // Ref: https://github.com/chromaui/chromatic-cli/issues/722
    // Note: it requires us to use `FileManagerPlugin` to make it working, `CopyWebpackPlugin` didn't work to copy after others even with priority
    let buildMode = false;
    let outputDir = staticBuildFolderPath;
    for (const [argIndex, argValue] of process.argv.entries()) {
      if (argValue.includes('storybook') && process.argv[argIndex + 1] === 'build') {
        buildMode = true;
      } else if (buildMode && argValue === '--output-dir') {
        outputDir = process.argv[argIndex + 1];

        break;
      }
    }

    if (buildMode) {
      config.plugins!.push(
        new FileManagerPlugin({
          events: {
            onEnd: {
              copy: [
                {
                  source: path.resolve(__dirname, '../public/'),
                  destination: path.resolve(outputDir),
                },
              ],
            },
          },
        })
      );
    }

    // Expose all DSFR fonts as static at the root so emails and PDFs can download them when needed
    // And also static files embedded in the application
    config.plugins!.push(
      new CopyWebpackPlugin({
        patterns: [
          {
            from: path.dirname(require.resolve('@gouvfr/dsfr/dist/fonts/Marianne-Bold.woff2')),
            to: path.resolve(__dirname, '../public/assets/fonts/'),
          },
          {
            from: path.dirname(require.resolve('@fontsource/dancing-script/files/dancing-script-latin-400-normal.woff2')),
            to: path.resolve(__dirname, '../public/assets/fonts/'),
          },
          {
            from: path.resolve(__dirname, '../src/assets/fonts/index.css'),
            to: path.resolve(__dirname, '../public/assets/fonts/'),
          },
        ],
      })
    );

    applyRawQueryParserOnStorybookCssModule(config.module!.rules!);

    config.module!.rules!.push({
      test: /\.(txt|html)$/i,
      use: 'raw-loader',
    });

    // Handle `.mdx` files imported by stories (e.g. the docs pages' content).
    // With `storybook build --test`, `@storybook/addon-docs` is disabled
    // (`disabledAddons`), so its webpack rule adding `@mdx-js/loader` is never
    // applied; without this rule webpack parses the raw Markdown as JS.
    config.module!.rules!.push({
      test: /\.mdx$/,
      exclude: /(stories|story)\.mdx$/,
      use: [
        {
          loader: require.resolve('@mdx-js/loader'),
          options: mdxLoaderOptions,
        },
      ],
    });

    if (!config.resolve) {
      config.resolve = {};
    }

    if (!config.resolve.alias) {
      config.resolve.alias = {};
    }

    config.resolve.plugins = [
      new TsconfigPathsPlugin({
        configFile: path.resolve(__dirname, '../tsconfig.json'),
      }),
    ];

    return config;
  },
  docs: {},
};

export default config;
