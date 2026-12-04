import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: {
    name: 'LayersLift Phase 0 Spikes',
    description:
      'Phase 0 technical spikes for MV3 permissions, isolation, sidePanel, Translator, and EyeDropper.',
    version: '0.0.1',
    minimum_chrome_version: '138',
    permissions: [
      'storage',
      'activeTab',
      'scripting',
      'contextMenus',
      'alarms',
      'sidePanel',
      'tts',
    ],
    optional_permissions: ['tabs', 'idle', 'downloads', 'notifications'],
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    action: {
      default_title: 'LayersLift Phase 0',
    },
    side_panel: {
      default_path: 'sidepanel.html',
    },
    web_accessible_resources: [
      {
        resources: ['spike-frame.html', 'chunks/*', 'assets/*'],
        matches: ['<all_urls>'],
        use_dynamic_url: true,
      },
    ],
  },
});
