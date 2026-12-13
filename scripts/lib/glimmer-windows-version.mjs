import { NtExecutable, NtExecutableResource, Resource } from "resedit";

// Parse resources as data only. Authenticode or provenance verification is a separate check.
export function matchesWindowsVersion(bytes, version) {
  const executable = NtExecutable.from(bytes, { ignoreCert: true });
  const resources = NtExecutableResource.from(executable);
  const versions = Resource.VersionInfo.fromEntries(resources.entries);
  return (
    versions.length > 0 &&
    versions.every((info) => {
      const { productVersionMS: high, productVersionLS: low } = info.fixedInfo;
      const fixed = [high >>> 16, high & 0xffff, low >>> 16, low & 0xffff].join(".");
      return (
        fixed === version + ".0" &&
        info.getAllLanguagesForStringValues().every((language) => {
          const product = info.getStringValues(language).ProductVersion;
          return product === undefined || product === version || product === fixed;
        })
      );
    })
  );
}
