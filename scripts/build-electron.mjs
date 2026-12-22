// Bundles the Electron main process + preload script with esbuild.
import { build, context } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function buildOptions({ production }) {
  return {
    absWorkingDir: root,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: production ? false : 'linked',
    minify: false,
    logLevel: 'info',
    tsconfig: 'tsconfig.node.json',
    external: ['electron', 'better-sqlite3'],
    define: { 'process.env.NODE_ENV': JSON.stringify(production ? 'production' : 'development') },
    entryPoints: {
      main: 'electron/main.ts',
      preload: 'electron/preload.ts',
    },
    outdir: 'dist-electron',
    outExtension: { '.js': '.js' },
  };
}

export async function buildOnce(production = true) {
  await build(buildOptions({ production }));
}

export async function watch(onRebuild) {
  const ctx = await context({
    ...buildOptions({ production: false }),
    plugins: [
      {
        name: 'rebuild-notify',
        setup(b) {
          b.onEnd((result) => {
            if (result.errors.length === 0) onRebuild?.();
          });
        },
      },
    ],
  });
  await ctx.watch();
  return ctx;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildOnce(true).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
