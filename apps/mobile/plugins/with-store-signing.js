// Plan 373: the app target's Release builds sign with an Apple Distribution certificate, so `xcodebuild archive` gets an
// App Store profile from Xcode's automatic signing. The project's default ("iPhone Developer") needs a development
// profile, which Apple only makes for a team with a registered device, and testers install through TestFlight instead.
// Debug keeps development signing; Pods are untouched, as nothing goes on the command line.
const { IOSConfig, withXcodeProject } = require("expo/config-plugins");

const IDENTITY = '"CODE_SIGN_IDENTITY[sdk=iphoneos*]"';
const DISTRIBUTION = '"Apple Distribution"';

/** Sets the identity on the application target's Release configuration of an xcode-package project. */
function applyStoreSigning(project) {
  const release = IOSConfig.Target.getXCBuildConfigurationFromPbxproj(project, { buildConfiguration: "Release" });
  if (!release) throw new Error("The app target has no Release configuration to sign for the App Store.");
  release.buildSettings[IDENTITY] = DISTRIBUTION;
  return project;
}

const withStoreSigning = (config) =>
  withXcodeProject(config, (cfg) => {
    applyStoreSigning(cfg.modResults);
    return cfg;
  });

module.exports = withStoreSigning;
module.exports.applyStoreSigning = applyStoreSigning;
module.exports.IDENTITY = IDENTITY;
module.exports.DISTRIBUTION = DISTRIBUTION;
