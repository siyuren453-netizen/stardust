import { T, useGT } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useNavigation } from "@react-navigation/native";
import { useRef, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useDeadlinePassed } from "../../lib/clock";
import {
  type AppUpdateCheckState,
  isAppUpdateCheckAvailable,
  registerHiddenUpdateTap,
  runAppUpdateCheck,
} from "../updates/app-updates";
import { checkGlimmerLatestRelease } from "../updates/glimmerLatestRelease";
import { openMobileReleaseNotes } from "../updates/mobileReleaseNotes";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";

export function SettingsAboutRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();

  return (
    <SettingsScreen title={gt("About")}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-4 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <AppSettingsSection />
      </ScrollView>
    </SettingsScreen>
  );
}

function AppSettingsSection() {
  const gt = useGT();
  const [checkState, setCheckState] = useState<{
    readonly state: AppUpdateCheckState;
    // "Up to date" is a confirmation that fades back to idle.
    readonly settledUntil: number | null;
  }>({ state: "idle", settledUntil: null });
  const confirmationExpired = useDeadlinePassed(checkState.settledUntil);
  const updateState =
    checkState.state === "current" && confirmationExpired ? "idle" : checkState.state;
  const updateInFlight = useRef(false);
  const hiddenUpdateTapCount = useRef(0);
  const navigation = useNavigation();
  const [releaseCheck, setReleaseCheck] = useState<
    | { readonly phase: "idle" | "checking" | "failed" }
    | { readonly phase: "current" | "available"; readonly latestVersion: string }
  >({ phase: "idle" });

  const version = Constants.expoConfig?.version ?? "0.0.0";
  // Match app.config.ts's production fallback to avoid mislabeling builds as development.
  const variant = (Constants.expoConfig?.extra?.appVariant as string | undefined) ?? "production";
  const variantLabel = variant === "production" ? "" : capitalize(variant);
  // EAS assigns build numbers remotely; only the installed binary knows its own.
  const build = Application.nativeBuildVersion;
  const versionWithBuild = build ? `${version} (${build})` : version;
  const versionLabel = variantLabel ? `${versionWithBuild} · ${variantLabel}` : versionWithBuild;
  const updateCheckAvailable = isAppUpdateCheckAvailable();
  const busy =
    updateState === "checking" || updateState === "downloading" || updateState === "restarting";

  async function checkForUpdate() {
    // disabled updates next render; the ref blocks same-frame double taps.
    if (updateInFlight.current) return;
    updateInFlight.current = true;
    // Failures arrive through onFailure; the settled result only matters for unlocking.
    await settlePromise(() =>
      runAppUpdateCheck({
        applyMode: "immediate",
        onFailure: (message) => Dialog.alert(gt("Update failed"), message),
        onStateChange: (state) =>
          setCheckState({
            state,
            settledUntil: state === "current" ? Date.now() + 3000 : null,
          }),
      }),
    );
    updateInFlight.current = false;
  }

  async function checkGlimmerRelease() {
    if (releaseCheck.phase === "checking") return;
    setReleaseCheck({ phase: "checking" });
    const result = await settlePromise(() => checkGlimmerLatestRelease(version));
    if (result._tag === "Failure") {
      setReleaseCheck({ phase: "failed" });
      Dialog.alert(
        gt("Could not check for a new Glimmer version"),
        gt("Check your network connection and try again."),
      );
      return;
    }
    const check = result.value;
    setReleaseCheck({ phase: check.kind, latestVersion: check.latestVersion });
    if (check.kind === "current") {
      Dialog.alert(
        gt("Glimmer is up to date"),
        gt("You have the latest version, v{version}.", { version: check.latestVersion }),
      );
      return;
    }
    Dialog.alert(
      gt("Glimmer v{version} is available", { version: check.latestVersion }),
      gt(
        "Get the new installer from the Glimmer transfer station on your computer, or open the download page.",
      ),
      [
        { text: gt("Later"), style: "cancel" },
        { text: gt("Open download page"), onPress: () => void Linking.openURL(check.releaseUrl) },
        { text: gt("Open transfer station"), onPress: () => navigation.navigate("FileTransfer") },
      ],
    );
  }

  const releaseCheckLabel =
    releaseCheck.phase === "checking"
      ? gt("Checking…")
      : releaseCheck.phase === "available"
        ? gt("v{version} available", { version: releaseCheck.latestVersion })
        : releaseCheck.phase === "current"
          ? gt("Up to date")
          : releaseCheck.phase === "failed"
            ? gt("Check failed")
            : undefined;

  function handleVersionPress() {
    if (!updateCheckAvailable || updateInFlight.current) return;
    const tap = registerHiddenUpdateTap(hiddenUpdateTapCount.current);
    hiddenUpdateTapCount.current = tap.nextCount;
    if (tap.shouldCheck) {
      void checkForUpdate();
    }
  }

  const statusLabel =
    updateState === "checking"
      ? gt("Checking…")
      : updateState === "downloading"
        ? gt("Downloading…")
        : updateState === "ready"
          ? gt("Update ready")
          : updateState === "restarting"
            ? gt("Restarting…")
            : updateState === "current"
              ? gt("Up to date")
              : null;

  const versionRow = (
    <View className="flex-row items-center gap-4 p-4">
      <SymbolView
        name="info.circle"
        size={22}
        tintColorClassName="accent-icon"
        type="monochrome"
        weight="regular"
      />
      <Text className="flex-1 text-lg text-foreground">
        <T>Version</T>
      </Text>
      <View className="items-end">
        <Text className="text-lg text-foreground-muted">{versionLabel}</Text>
        {statusLabel ? (
          <Text className="text-xs text-foreground-muted/70">{statusLabel}</Text>
        ) : null}
      </View>
    </View>
  );

  return (
    <SettingsSection title={gt("App", { $context: "settings section about this mobile app" })}>
      <SettingsRow
        icon="doc.text"
        label={gt("What's new")}
        value={version !== "0.0.0" ? `v${version}` : undefined}
        onPress={openMobileReleaseNotes}
      />
      <SettingsRow
        icon="arrow.down.circle"
        label={gt("Check for new Glimmer version")}
        value={releaseCheckLabel}
        disabled={releaseCheck.phase === "checking"}
        onPress={() => void checkGlimmerRelease()}
      />
      <SettingsRow
        icon="internaldrive"
        label={gt("Client Storage")}
        target="SettingsClientStorage"
      />
      <SettingsRow icon="stethoscope" label={gt("Diagnostics")} target="SettingsDiagnostics" />
      <SettingsRow
        icon="doc.on.doc"
        label={gt("Open source licenses")}
        target="SettingsOpenSourceLicenses"
      />
      <View className="gap-1 px-4 py-3">
        <Text className="font-t3-medium text-foreground">
          <T>Privacy</T>
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {gt(
            "Stardust does not connect to any servers operated by the upstream project. Your chats, projects, accounts, and settings stay on your machine. We only count downloads and daily active installations using a random install ID, app version, OS type and CPU architecture.",
          )}
        </Text>
      </View>
      {updateCheckAvailable ? (
        <Pressable
          accessibilityLabel={gt("Version {version}", { version: versionLabel })}
          accessibilityRole="text"
          disabled={busy}
          onPress={handleVersionPress}
        >
          {versionRow}
        </Pressable>
      ) : (
        versionRow
      )}
    </SettingsSection>
  );
}

function capitalize(value: string): string {
  return value.length > 0 ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}
