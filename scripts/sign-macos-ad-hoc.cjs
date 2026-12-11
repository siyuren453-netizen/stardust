const { execFile } = require("node:child_process");
const path = require("node:path");
const { promisify } = require("node:util");

const codesign = promisify(execFile);

module.exports = async ({ appOutDir, packager }) => {
  const app = path.join(appOutDir, `${packager.appInfo.productFilename}.app`);
  await codesign("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", app]);
  await codesign("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
};
