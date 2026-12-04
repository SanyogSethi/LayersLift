import { defineConfig } from 'wxt';
import {
  buildManifestForProfile,
  parseBuildProfile,
  profileIncludesModule,
  TEST_MODULE_IDS,
} from './core/profiles';

const profileEnv = process.env['LAYERSLIFT_PROFILE'];
const profile = parseBuildProfile(profileEnv);
const profileManifest = buildManifestForProfile(profile);
const customOutDir = process.env['LAYERSLIFT_OUT_DIR'];

export default defineConfig({
  ...(customOutDir ? { outDir: customOutDir } : {}),
  modules: ['@wxt-dev/module-react'],
  vite: (env) => {
    const includeTests = !profileEnv && env.mode === 'development';
    return {
      define: {
        __LAYERSLIFT_PROFILE__: JSON.stringify(profile),
        __LAYERSLIFT_INCLUDE_TEST_MODULES__: JSON.stringify(String(includeTests)),
      },
    };
  },
  hooks: {
    'entrypoints:resolved'(wxt, entrypoints) {
      const includeTests = !profileEnv && wxt.config.mode === 'development';
      const testEntryNames = new Set(TEST_MODULE_IDS.map((id) => `${id}-content`));
      for (let i = entrypoints.length - 1; i >= 0; i -= 1) {
        const ep = entrypoints[i];
        if (!ep) continue;
        if (testEntryNames.has(ep.name)) {
          if (!includeTests) {
            entrypoints.splice(i, 1);
          }
          continue;
        }
        if (ep.name === 'offscreen' && !profileIncludesModule(profile, 'pomodoro')) {
          entrypoints.splice(i, 1);
          continue;
        }
        if (ep.name.endsWith('-content')) {
          const modId = ep.name.slice(0, -'-content'.length);
          if (!profileIncludesModule(profile, modId)) {
            entrypoints.splice(i, 1);
          }
        }
      }
    },
  },
  manifest: {
    name: profile === 'all' ? 'LayersLift' : `LayersLift (${profile})`,
    description:
      'Modular Chrome extension where you add, remove, and toggle only the tools you use.',
    version: '0.1.0',
    minimum_chrome_version: profileManifest.minimum_chrome_version,
    icons: {
      16: 'icon-16.png',
      32: 'icon-32.png',
      48: 'icon-48.png',
      128: 'icon-128.png',
    },
    permissions: profileManifest.permissions,
    optional_permissions: profileManifest.optional_permissions,
    optional_host_permissions: profileManifest.optional_host_permissions,
    action: {
      default_title: 'LayersLift',
      default_popup: 'popup.html',
      default_icon: {
        16: 'icon-16.png',
        32: 'icon-32.png',
        48: 'icon-48.png',
        128: 'icon-128.png',
      },
    },
    side_panel: {
      default_path: 'sidepanel.html',
    },
    web_accessible_resources: [
      {
        resources: ['overlay-frame.html', 'chunks/*', 'assets/*'],
        matches: ['<all_urls>'],
        use_dynamic_url: true,
      },
    ],
  },
});
