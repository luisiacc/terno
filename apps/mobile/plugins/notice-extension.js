// Plan 540 stage 3: the notification extension that opens another device's alert on this iPhone (`notice/`), added to the
// project prebuild makes. It's built from its own source and the two files it shares with the app's module, with no pods.
const { join } = require("node:path");
const { copyFileSync, mkdirSync, writeFileSync } = require("node:fs");

const NAME = "TernoNotice";
const SOURCES = ["notice/NotificationService.swift", "modules/terno-lifecycle/ios/notice/SealedNotice.swift", "modules/terno-lifecycle/ios/notice/NoticeKeychain.swift"];
const DEPLOYMENT = "16.4";
const bundleOf = (config) => `${config.ios.bundleIdentifier}.notice`;
/** the Keychain group both read, as a build writes it in full (each team's prefix) */
const groupOf = (config) => `$(AppIdentifierPrefix)${bundleOf(config)}`;
/** the app's own group stays first: iOS writes what names no group there, so the app's secrets never reach the extension's */
const appGroups = (config) => [`$(AppIdentifierPrefix)${config.ios.bundleIdentifier}`, groupOf(config)];

function infoPlist(config) {
  return {
    CFBundleDevelopmentRegion: "en",
    CFBundleDisplayName: config.name,
    CFBundleExecutable: "$(EXECUTABLE_NAME)",
    CFBundleIdentifier: "$(PRODUCT_BUNDLE_IDENTIFIER)",
    CFBundleInfoDictionaryVersion: "6.0",
    CFBundleName: "$(PRODUCT_NAME)",
    CFBundlePackageType: "$(PRODUCT_BUNDLE_PACKAGE_TYPE)",
    // the app's: App Store Connect refuses an extension with other numbers
    CFBundleShortVersionString: config.version,
    CFBundleVersion: config.ios.buildNumber,
    TernoNoticeGroup: groupOf(config),
    NSExtension: { NSExtensionPointIdentifier: "com.apple.usernotifications.service", NSExtensionPrincipalClass: "$(PRODUCT_MODULE_NAME).NotificationService" },
  };
}

function addExtension(project, config) {
  if (project.pbxTargetByName(NAME)) return;
  // the xcode package adds a target's dependency only where these sections exist already
  const { objects } = project.hash.project;
  objects.PBXTargetDependency ??= {};
  objects.PBXContainerItemProxy ??= {};
  const target = project.addTarget(NAME, "app_extension", NAME, bundleOf(config));
  const files = SOURCES.map((s) => s.split("/").pop());
  const group = project.addPbxGroup([...files, `${NAME}-Info.plist`, `${NAME}.entitlements`], NAME, NAME);
  project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
  project.addBuildPhase(files, "PBXSourcesBuildPhase", "Sources", target.uuid);
  project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);
  const list = project.pbxXCConfigurationList()[target.pbxNativeTarget.buildConfigurationList];
  for (const { value } of list.buildConfigurations) {
    const { buildSettings } = project.pbxXCBuildConfigurationSection()[value];
    Object.assign(buildSettings, {
      APPLICATION_EXTENSION_API_ONLY: "YES",
      CODE_SIGN_ENTITLEMENTS: `${NAME}/${NAME}.entitlements`,
      CODE_SIGN_STYLE: "Automatic",
      DEVELOPMENT_TEAM: config.ios.appleTeamId,
      GENERATE_INFOPLIST_FILE: "NO",
      IPHONEOS_DEPLOYMENT_TARGET: DEPLOYMENT,
      SWIFT_VERSION: "5.0",
      TARGETED_DEVICE_FAMILY: '"1"',
    });
  }
}

function withNoticeExtension(config) {
  const { withDangerousMod, withEntitlementsPlist, withInfoPlist, withXcodeProject } = require("expo/config-plugins");
  const plist = require("plist");
  config = withEntitlementsPlist(config, (c) => {
    c.modResults["keychain-access-groups"] = appGroups(c);
    return c;
  });
  config = withInfoPlist(config, (c) => {
    c.modResults.TernoNoticeGroup = groupOf(c);
    return c;
  });
  config = withDangerousMod(config, [
    "ios",
    (c) => {
      const dir = join(c.modRequest.platformProjectRoot, NAME);
      mkdirSync(dir, { recursive: true });
      for (const source of SOURCES) copyFileSync(join(c.modRequest.projectRoot, source), join(dir, source.split("/").pop()));
      writeFileSync(join(dir, `${NAME}-Info.plist`), plist.build(infoPlist(c)));
      writeFileSync(join(dir, `${NAME}.entitlements`), plist.build({ "keychain-access-groups": [groupOf(c)] }));
      return c;
    },
  ]);
  return withXcodeProject(config, (c) => {
    addExtension(c.modResults, c);
    return c;
  });
}

module.exports = withNoticeExtension;
Object.assign(module.exports, { NAME, SOURCES, addExtension, appGroups, bundleOf, groupOf, infoPlist });
