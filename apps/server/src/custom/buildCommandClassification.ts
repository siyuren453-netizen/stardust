import * as HostProcess from "@t3tools/shared/HostProcess";

import {
  type BuildCommandClassification,
  type BuildPlatform,
  type CandidateMatch,
  type OutputCounts,
  type StageEstimate,
  type WorkspaceBuildMetadata,
} from "./buildCommandTypes.ts";
import {
  CARGO_FLAGS_WITH_VALUE,
  DEFAULT_VERSION,
  expandStatements,
  extractVersion,
  INSTRUMENTED_SCRIPT_RE,
  mapHostPlatform,
  type NormalizedSegment,
  normalizeSegment,
  PKG_FLAGS_WITH_VALUE,
  PKG_MANAGERS,
  SKIP_COMMAND_VERBS,
  stripCommentLines,
  stripLeadingFlags,
  TEST_CHECK_LINT_RE,
} from "./buildCommandShell.ts";
import {
  parseCargoProgress,
  parseCmakeProgress,
  parseDockerProgress,
  parseElectronProgress,
  parseGradleProgress,
  parseTauriProgress,
  parseWebBuildProgress,
  parseXcodeProgress,
} from "./buildCommandOutput.ts";

function inferPlatformFromTriple(text: string, hostPlatform: NodeJS.Platform): BuildPlatform {
  if (/\bandroid\b|linux-android/i.test(text)) return "android";
  if (/\bapple-ios\b|\bios\b/i.test(text)) return "ios";
  if (/\bapple-darwin\b|\bmacos\b|\bdarwin\b|\bosx-/i.test(text)) return "macos";
  if (/\bwindows\b|\bpc-windows\b|\bwin-(?:x64|x86|arm64)\b|\b(?:nsis|msi)\b/i.test(text)) {
    return "windows";
  }
  if (/\bwasm\b|\bGOOS=js\b/i.test(text)) return "web";
  if (/\blinux\b|\bappimage\b|\b(?:deb|rpm)\b/i.test(text)) return "linux";
  return mapHostPlatform(hostPlatform);
}

function inferWebScriptPlatform(suffix: string, hostPlatform: NodeJS.Platform): BuildPlatform {
  const lower = suffix.toLowerCase();
  if (lower.includes("android")) return "android";
  if (lower.includes("ios")) return "ios";
  if (lower.includes("win")) return "windows";
  if (lower.includes("mac")) return "macos";
  if (lower.includes("linux")) return "linux";
  if (lower.includes("desktop")) return mapHostPlatform(hostPlatform);
  return "web";
}

function classifySingleSegment(
  seg: NormalizedSegment,
  output: string | undefined,
  version: string,
  hostPlatform: NodeJS.Platform,
  counts?: OutputCounts,
  workspaceMeta?: WorkspaceBuildMetadata | null,
  scriptDepth = 0,
): CandidateMatch | null {
  if (SKIP_COMMAND_VERBS.has(seg.verb)) return null;
  if (TEST_CHECK_LINT_RE.test(seg.normalized)) return null;

  const pkgArgs = PKG_MANAGERS.has(seg.verb)
    ? stripLeadingFlags(seg.rest, PKG_FLAGS_WITH_VALUE)
    : null;
  const unwrappedExec =
    pkgArgs !== null ? pkgArgs.replace(/^(?:run|exec)\s+/i, "").trimStart() : seg.normalized;

  const tauriMatch =
    (seg.verb === "tauri" &&
      /^(?:build|bundle|android\s+build|ios\s+build)(?=\s|$)/i.test(seg.rest)) ||
    (seg.verb === "cargo" &&
      /^tauri\s+(?:build|bundle|android\s+build|ios\s+build)(?=\s|$)/i.test(
        stripLeadingFlags(seg.rest, CARGO_FLAGS_WITH_VALUE),
      )) ||
    (pkgArgs !== null &&
      /^(?:run\s+|exec\s+)?tauri\s+(?:build|bundle|android\s+build|ios\s+build)(?=\s|$)/i.test(
        pkgArgs,
      ));
  if (tauriMatch) {
    const platform = /\btauri\s+android\s+build\b/i.test(seg.normalized)
      ? "android"
      : /\btauri\s+ios\s+build\b/i.test(seg.normalized)
        ? "ios"
        : inferPlatformFromTriple(seg.normalized, hostPlatform);
    const progress = parseTauriProgress(seg.normalized, output, counts);
    const label =
      platform === "android"
        ? "Tauri Android 构建"
        : platform === "ios"
          ? "Tauri iOS 构建"
          : "Tauri 构建";
    return {
      priority: 3,
      classification: {
        platform,
        label,
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (
    (seg.verb === "gradlew" || seg.verb === "gradle") &&
    /(?:^|\s)(?::[A-Za-z0-9_:-]+:)?(?:assemble|bundle|package|install)(?!AndroidTest|UnitTest)[A-Za-z0-9_-]*(?=\s|$)/i.test(
      seg.rest,
    )
  ) {
    const progress = parseGradleProgress(output, counts);
    return {
      priority: 3,
      classification: {
        platform: "android",
        label: "Android Gradle 构建",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (
    seg.verb === "xcodebuild" &&
    /(?:^|\s)(?:archive|build|-exportArchive)(?=\s|$)/.test(seg.rest) &&
    !/\btest(?:-without-building)?\b/i.test(seg.rest)
  ) {
    const platform: BuildPlatform = /(?:sdk\s+macosx|platform\s*=\s*macos|\bmacos\b)/i.test(
      seg.rest,
    )
      ? "macos"
      : "ios";
    const progress = parseXcodeProgress(output);
    return {
      priority: 3,
      classification: {
        platform,
        label: "Xcode 构建",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (
    (seg.verb === "fastlane" || (seg.verb === "bundle" && /^exec\s+fastlane\b/i.test(seg.rest))) &&
    /\b(?:gym|build_app|build_ios_app|build_mac_app|beta|release|archive|ipa|build)\b/i.test(
      seg.rest,
    )
  ) {
    const platform: BuildPlatform = /\bandroid\b/i.test(seg.rest)
      ? "android"
      : /\b(?:mac|macos|build_mac_app)\b/i.test(seg.rest)
        ? "macos"
        : "ios";
    const progress = parseXcodeProgress(output);
    return {
      priority: 3,
      classification: {
        platform,
        label: "Fastlane 打包",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (
    /^electron-builder(?=\s|$)/i.test(unwrappedExec) ||
    /^electron-forge\s+(?:package|make)(?=\s|$)/i.test(unwrappedExec)
  ) {
    const platform: BuildPlatform = /(?:^|\s)(?:--win|--windows|-w|--nsis|--msi)(?=\s|$)/i.test(
      unwrappedExec,
    )
      ? "windows"
      : /(?:^|\s)(?:--mac|--macos|-m|--dmg|--mas)(?=\s|$)/i.test(unwrappedExec)
        ? "macos"
        : /(?:^|\s)(?:--linux|-l|--appimage|--deb|--rpm)(?=\s|$)/i.test(unwrappedExec)
          ? "linux"
          : mapHostPlatform(hostPlatform);
    const progress = parseElectronProgress(output);
    return {
      priority: 3,
      classification: {
        platform,
        label: "Electron 打包",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (seg.verb === "flutter" && /^build(?=\s|$)/i.test(seg.rest)) {
    const target = seg.rest.match(/^build\s+(\S+)/i)?.[1]?.toLowerCase() ?? "";
    const platform: BuildPlatform =
      target === "apk" || target === "appbundle" || target === "aar"
        ? "android"
        : target === "ios" || target === "ipa"
          ? "ios"
          : target === "macos"
            ? "macos"
            : target === "windows"
              ? "windows"
              : target === "linux"
                ? "linux"
                : target === "web"
                  ? "web"
                  : mapHostPlatform(hostPlatform);
    const stage: StageEstimate = !output
      ? { stage: "preparing", percent: 10 }
      : /\bBuilt\s+\S+/i.test(output)
        ? { stage: "finalizing", percent: 96 }
        : /\bSigning\b/i.test(output)
          ? { stage: "signing", percent: 88 }
          : /\b(?:Running Gradle task|Compiling|Building)\b/i.test(output)
            ? { stage: "building", percent: 50 }
            : { stage: "preparing", percent: 10 };
    return {
      priority: 3,
      classification: {
        platform,
        label: "Flutter 构建",
        stage: stage.stage,
        percent: stage.percent,
        version,
      },
    };
  }

  if (/^eas\s+build(?=\s|$)/i.test(unwrappedExec)) {
    const platform: BuildPlatform = /(?:-p|--platform)[=\s]+android\b/i.test(unwrappedExec)
      ? "android"
      : /(?:-p|--platform)[=\s]+ios\b/i.test(unwrappedExec)
        ? "ios"
        : "other";
    const stage: StageEstimate = !output
      ? { stage: "preparing", percent: 10 }
      : /Build finished|Successfully built/i.test(output)
        ? { stage: "finalizing", percent: 96 }
        : /Build in progress|\bBuilding\b/i.test(output)
          ? { stage: "building", percent: 55 }
          : /Uploading|Compressing project files/i.test(output)
            ? { stage: "packaging", percent: 25 }
            : { stage: "preparing", percent: 10 };
    return {
      priority: 3,
      classification: {
        platform,
        label: "EAS 构建",
        stage: stage.stage,
        percent: stage.percent,
        version,
      },
    };
  }

  if (seg.verb === "cargo") {
    const cargoSub = stripLeadingFlags(seg.rest, CARGO_FLAGS_WITH_VALUE);
    const cargoMatch = cargoSub.match(/^(build|install|bundle|dist)(?=\s|$)/i);
    if (cargoMatch?.[1]) {
      const sub = cargoMatch[1].toLowerCase();
      const targetHint = seg.rest.match(/--target[=\s]+(\S+)/i)?.[1] ?? "";
      const platform = targetHint
        ? inferPlatformFromTriple(targetHint, hostPlatform)
        : mapHostPlatform(hostPlatform);
      const progress = parseCargoProgress(output, counts);
      return {
        priority: 2,
        classification: {
          platform,
          label: sub === "bundle" || sub === "dist" ? "Cargo 打包" : "Cargo 编译",
          stage: progress.stage,
          percent: progress.percent,
          version,
        },
      };
    }
  }

  if (
    seg.verb === "pyinstaller" ||
    ((seg.verb === "python" || seg.verb === "python3") &&
      /^-m\s+pyinstaller(?=\s|$)/i.test(seg.rest)) ||
    ((seg.verb === "uv" || seg.verb === "poetry") && /^run\s+pyinstaller(?=\s|$)/i.test(seg.rest))
  ) {
    const stage: StageEstimate = !output
      ? { stage: "preparing", percent: 10 }
      : /completed successfully/i.test(output)
        ? { stage: "finalizing", percent: 96 }
        : /Building (?:PKG|EXE|COLLECT|BUNDLE)/i.test(output)
          ? { stage: "packaging", percent: 75 }
          : /Analyzing|Processing module/i.test(output)
            ? { stage: "building", percent: 40 }
            : { stage: "preparing", percent: 10 };
    return {
      priority: 2,
      classification: {
        platform: mapHostPlatform(hostPlatform),
        label: "PyInstaller 打包",
        stage: stage.stage,
        percent: stage.percent,
        version,
      },
    };
  }

  if (seg.verb === "dotnet" && /^(?:build|publish)(?=\s|$)/i.test(seg.rest)) {
    const isPublish = /^publish(?=\s|$)/i.test(seg.rest);
    const rid = seg.rest.match(/(?:-r|--runtime)[=\s]+(\S+)/i)?.[1] ?? "";
    const platform = rid
      ? inferPlatformFromTriple(rid, hostPlatform)
      : mapHostPlatform(hostPlatform);
    const stage: StageEstimate = !output
      ? { stage: "preparing", percent: 10 }
      : /Build succeeded/i.test(output)
        ? { stage: "finalizing", percent: 96 }
        : /Publishing|Optimizing assemblies/i.test(output)
          ? { stage: "packaging", percent: 78 }
          : /->\s+\S+\.(?:dll|exe)|\bCompiling\b/i.test(output)
            ? { stage: "building", percent: 55 }
            : /Determining projects to restore|Restored/i.test(output)
              ? { stage: "preparing", percent: 20 }
              : { stage: "preparing", percent: 10 };
    return {
      priority: 2,
      classification: {
        platform,
        label: isPublish ? ".NET 发布" : ".NET 构建",
        stage: stage.stage,
        percent: stage.percent,
        version,
      },
    };
  }

  if (seg.verb === "go" && /^build(?=\s|$)/i.test(seg.rest)) {
    const goos = seg.envPrefix.match(/\bGOOS=([^\s"']+)/i)?.[1] ?? "";
    const platform = goos
      ? inferPlatformFromTriple(goos, hostPlatform)
      : mapHostPlatform(hostPlatform);
    const stage: StageEstimate =
      output && output.trim().length > 0
        ? { stage: "building", percent: 55 }
        : { stage: "preparing", percent: 10 };
    return {
      priority: 2,
      classification: {
        platform,
        label: "Go 构建",
        stage: stage.stage,
        percent: stage.percent,
        version,
      },
    };
  }

  if (seg.verb === "cmake" && /(?:^|\s)--build(?=\s|$)/.test(seg.rest)) {
    const progress = parseCmakeProgress(output);
    return {
      priority: 2,
      classification: {
        platform: mapHostPlatform(hostPlatform),
        label: "CMake 构建",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (seg.verb === "docker" && /^(?:buildx\s+)?build(?=\s|$)/i.test(seg.rest)) {
    const platformFlag = seg.rest.match(/--platform[=\s]+(\S+)/i)?.[1] ?? "";
    const platform: BuildPlatform = /windows/i.test(platformFlag)
      ? "windows"
      : /linux/i.test(platformFlag)
        ? "linux"
        : "other";
    const progress = parseDockerProgress(output);
    return {
      priority: 2,
      classification: {
        platform,
        label: "Docker 镜像构建",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  const bundlerMatch = unwrappedExec.match(
    /^(vite|next|nuxt|astro|webpack|tsup|parcel|esbuild|rollup|turbo\s+run)\s+build(?=\s|$)/i,
  );
  if (bundlerMatch?.[1]) {
    const tool = bundlerMatch[1].toLowerCase().replace(/\s+run$/, "");
    const labels: Record<string, string> = {
      vite: "Vite 构建",
      next: "Next.js 构建",
      nuxt: "Nuxt 构建",
      astro: "Astro 构建",
      webpack: "Webpack 构建",
      tsup: "tsup 构建",
      parcel: "Parcel 构建",
      esbuild: "esbuild 构建",
      rollup: "Rollup 构建",
      turbo: "Turbo 构建",
    };
    const progress = parseWebBuildProgress(output);
    return {
      priority: 1,
      classification: {
        platform: "web",
        label: labels[tool] ?? "前端构建",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (/^tsc\s+(?:[^\n]*\s)?(?:-b|--build)(?=\s|$)/.test(unwrappedExec)) {
    const progress = parseWebBuildProgress(output);
    return {
      priority: 1,
      classification: {
        platform: "web",
        label: "TypeScript 构建",
        stage: progress.stage,
        percent: progress.percent,
        version,
      },
    };
  }

  if (pkgArgs !== null && seg.verb !== "npx") {
    const scriptMatch = pkgArgs.match(/^(?:run\s+)?build(?::([a-z0-9_-]+))?(?=\s|$)/i);
    if (scriptMatch) {
      const suffix = scriptMatch[1] ?? "";
      if (/^(?:check|test|lint)$/i.test(suffix)) return null;
      const scriptKey = suffix ? `build:${suffix.toLowerCase()}` : "build";
      const scriptBody = workspaceMeta?.buildScripts?.[scriptKey];
      if (scriptBody && scriptDepth < 2 && !INSTRUMENTED_SCRIPT_RE.test(scriptBody)) {
        let bestFromScript: CandidateMatch | null = null;
        for (const subStatement of expandStatements(stripCommentLines(scriptBody))) {
          const subNormalized = normalizeSegment(subStatement);
          if (!subNormalized) continue;
          const subMatch = classifySingleSegment(
            subNormalized,
            output,
            version,
            hostPlatform,
            counts,
            workspaceMeta,
            scriptDepth + 1,
          );
          if (
            subMatch !== null &&
            (bestFromScript === null || subMatch.priority >= bestFromScript.priority)
          ) {
            bestFromScript = subMatch;
          }
        }
        if (bestFromScript !== null) {
          const explicitSuffixPlatform =
            suffix.length > 0 ? inferWebScriptPlatform(suffix, hostPlatform) : null;
          return {
            priority: Math.max(bestFromScript.priority, 2),
            classification: {
              ...bestFromScript.classification,
              ...(explicitSuffixPlatform !== null && explicitSuffixPlatform !== "web"
                ? { platform: explicitSuffixPlatform }
                : {}),
            },
          };
        }
      }
      const platform = inferWebScriptPlatform(suffix, hostPlatform);
      const progress = parseWebBuildProgress(output);
      return {
        priority: 1,
        classification: {
          platform,
          label: platform === "web" ? "前端构建" : "项目构建",
          stage: progress.stage,
          percent: progress.percent,
          version,
        },
      };
    }
  }

  return null;
}

export function classifyBuildCommand(
  input: string,
  output?: string,
  hostPlatform: NodeJS.Platform = HostProcess.Platform.defaultValue(),
  counts?: OutputCounts,
  workspaceMeta?: WorkspaceBuildMetadata | null,
): BuildCommandClassification | null {
  if (!input || input.trim().length === 0) return null;
  if (INSTRUMENTED_SCRIPT_RE.test(input)) return null;

  const initialVersion = extractVersion(
    input,
    output,
    workspaceMeta?.packageVersion ?? workspaceMeta?.tauriVersion,
  );
  let best: CandidateMatch | null = null;

  for (const statement of expandStatements(stripCommentLines(input))) {
    const normalized = normalizeSegment(statement);
    if (!normalized) continue;
    const match = classifySingleSegment(
      normalized,
      output,
      initialVersion,
      hostPlatform,
      counts,
      workspaceMeta,
      0,
    );
    if (match !== null && (best === null || match.priority >= best.priority)) {
      best = match;
    }
  }

  if (best === null) return null;
  const preferredWorkspaceVersion = best.classification.label.startsWith("Tauri")
    ? (workspaceMeta?.tauriVersion ?? workspaceMeta?.packageVersion)
    : (workspaceMeta?.packageVersion ?? workspaceMeta?.tauriVersion);
  const resolvedVersion = extractVersion(input, output, preferredWorkspaceVersion);
  return resolvedVersion === best.classification.version
    ? best.classification
    : { ...best.classification, version: resolvedVersion };
}

export function mergeClassification(
  previous: BuildCommandClassification | undefined,
  current: BuildCommandClassification | null,
): BuildCommandClassification | null {
  if (!previous) return current;
  if (!current) return previous;
  const keepPreviousProgress = previous.percent > current.percent;
  const version = current.version !== DEFAULT_VERSION ? current.version : previous.version;
  return {
    platform: current.platform,
    label: current.label,
    stage: keepPreviousProgress ? previous.stage : current.stage,
    percent: keepPreviousProgress ? previous.percent : current.percent,
    version,
  };
}
