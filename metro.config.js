// Learn more https://docs.expo.dev/guides/customizing-metro
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

// pdf-lib imports tslib helpers. tslib's "import" export condition points at
// an ESM wrapper whose default import of the UMD build is undefined under
// Metro, which crashes at startup ("Cannot destructure '__extends'").
// Resolve tslib to its self-contained ES module instead.
const tslibEsm = path.join(path.dirname(require.resolve('tslib')), 'tslib.es6.js');
const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'tslib') return { type: 'sourceFile', filePath: tslibEsm };
  return (upstream ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
