module.exports = {
  sourceDir: 'dist_firefox',
  artifactsDir: 'dist_firefox_artifacts',
  run: {
    startUrl: [
      'https://www.youtube.com',
      'about:debugging#/runtime/this-firefox',
    ],
    firefoxProfile: 'yt-watchlater',
    keepProfileChanges: true,
    devtools: true,
    pref: [
      'ui.popup.disable_autohide=false',
      'devtools.netmonitor.har.enableResponseBodies=true',
    ],
  },
  build: {
    overwriteDest: true,
  },
  ignoreFiles: [
    '**/*.map',
  ],
};
