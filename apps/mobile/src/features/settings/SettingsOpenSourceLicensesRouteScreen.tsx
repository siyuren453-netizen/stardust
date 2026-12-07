import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useMessages } from "gt-react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useSearchToolbarInset } from "../../components/ui/useBarInset";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { LegendList } from "@legendapp/list/react-native";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import {
  filterThirdPartyLicenseEntries,
  findThirdPartyLicenseEntry,
  formatLicenseBundles,
  thirdPartyLicenseEntryKey,
  type ThirdPartyLicenseEntry,
  type ThirdPartyLicenseManifest,
} from "@t3tools/shared/thirdPartyLicenses";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRow } from "../../components/ui/ListRow";
import { SettingsScreen } from "./components/SettingsScreen";

import {
  getCachedMobileThirdPartyLicenses,
  loadMobileThirdPartyLicenses,
} from "./mobileThirdPartyLicenses";

type LicenseLoadState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly manifest: ThirdPartyLicenseManifest }
  | { readonly status: "unavailable" };

const mobileThirdPartyLicensesAtom = Atom.make(
  Effect.tryPromise({
    try: () => loadMobileThirdPartyLicenses(),
    catch: () => "unavailable" as const,
  }).pipe(
    Effect.map((manifest): LicenseLoadState => ({ status: "ready", manifest })),
    Effect.orElseSucceed((): LicenseLoadState => ({ status: "unavailable" })),
  ),
).pipe(Atom.withLabel("mobile:third-party-licenses"));

function useMobileThirdPartyLicenses(): LicenseLoadState {
  const cached = getCachedMobileThirdPartyLicenses();
  const result = useAtomValue(mobileThirdPartyLicensesAtom);
  if (cached) return { status: "ready", manifest: cached };
  if (AsyncResult.isSuccess(result)) return result.value;
  if (AsyncResult.isFailure(result)) return { status: "unavailable" };
  return { status: "loading" };
}

function LicenseRow(props: {
  readonly entry: ThirdPartyLicenseEntry;
  readonly onPress: () => void;
}) {
  return (
    <View className="border-b border-border">
      <ListRow
        label={props.entry.name}
        description={[props.entry.version, props.entry.license].filter(Boolean).join(" · ")}
        onPress={props.onPress}
      />
    </View>
  );
}

export function SettingsOpenSourceLicensesRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const search = {
    value: query,
    onChangeText: setQuery,
    placeholder: gt("Search packages"),
    accessibilityLabel: gt("Search open-source licenses"),
    clearAccessibilityLabel: gt("Clear package search"),
  };
  const searchInset = useSearchToolbarInset(search);
  const licenseState = useMobileThirdPartyLicenses();
  const manifest = licenseState.status === "ready" ? licenseState.manifest : null;
  const entries = manifest?.entries ?? [];
  const filteredEntries = filterThirdPartyLicenseEntries(entries, query);
  const renderItem = ({ item }: { readonly item: ThirdPartyLicenseEntry }) => (
    <LicenseRow
      entry={item}
      onPress={() =>
        navigation.navigate("SettingsOpenSourceLicense", {
          entryKey: thirdPartyLicenseEntryKey(item),
        })
      }
    />
  );

  if (licenseState.status === "loading") {
    return (
      <SettingsScreen title={gt("Open source licenses")}>
        <View className="flex-1 items-center justify-center px-6">
          <AppActivityIndicator />
        </View>
      </SettingsScreen>
    );
  }

  if (!manifest) {
    return (
      <SettingsScreen title={gt("Open source licenses")}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-center text-base text-foreground-muted">
            <T>License notices are unavailable in this build.</T>
          </Text>
        </View>
      </SettingsScreen>
    );
  }

  return (
    <SettingsScreen title={gt("Open source licenses")} search={search}>
      <LegendList
        renderScrollComponent={NativeScrollView}
        className="flex-1"
        contentContainerStyle={{
          paddingBottom:
            searchInset + (Platform.OS === "ios" ? 18 : Math.max(insets.bottom, 18) + 18),
        }}
        contentInsetAdjustmentBehavior="automatic"
        data={filteredEntries}
        estimatedItemSize={78}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={thirdPartyLicenseEntryKey}
        ListEmptyComponent={
          <View className="items-center px-6 py-12">
            <Text className="text-center text-base text-foreground-muted">
              <T>No licenses match that search.</T>
            </Text>
          </View>
        }
        renderItem={renderItem}
        showsVerticalScrollIndicator={false}
      />
    </SettingsScreen>
  );
}

type LicenseDetailProps = StaticScreenProps<{ readonly entryKey: string }>;

export function SettingsOpenSourceLicenseRouteScreen({ route }: LicenseDetailProps) {
  const gt = useGT();
  const messages = useMessages();
  const insets = useSafeAreaInsets();
  const licenseState = useMobileThirdPartyLicenses();
  const manifest = licenseState.status === "ready" ? licenseState.manifest : null;
  const entry = manifest
    ? findThirdPartyLicenseEntry(manifest.entries, route.params.entryKey)
    : undefined;
  const sourceUrl = entry?.sourceUrl?.match(/^https?:\/\//) ? entry.sourceUrl : null;

  if (licenseState.status === "loading") {
    return (
      <SettingsScreen title={gt("License notice")}>
        <View className="flex-1 items-center justify-center px-6">
          <AppActivityIndicator />
        </View>
      </SettingsScreen>
    );
  }

  if (!entry) {
    return (
      <SettingsScreen title={gt("License notice")}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-center text-base text-foreground-muted">
            <T>This license notice is unavailable.</T>
          </Text>
        </View>
      </SettingsScreen>
    );
  }

  return (
    <SettingsScreen title={gt("License notice")}>
      <ScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 px-4 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        showsVerticalScrollIndicator={false}
      >
        <View className="gap-2 px-1">
          <Text className="text-2xl font-t3-bold text-foreground">{entry.name}</Text>
          <Text className="text-base leading-normal text-foreground-muted">
            {[entry.version, entry.license, formatLicenseBundles(entry.bundles, messages)]
              .filter((value): value is string => Boolean(value))
              .join(" · ")}
          </Text>
          {sourceUrl ? (
            <Pressable
              accessibilityHint={gt("Opens the project website")}
              accessibilityRole="link"
              onPress={() => void tryOpenExternalUrl(sourceUrl)}
              className="min-h-12 flex-row items-center gap-2 self-start py-2 active:opacity-60"
            >
              <Text className="font-t3-medium text-primary-text">
                <T>Project source</T>
              </Text>
              <SymbolView
                name="arrow.up.right"
                size={16}
                tintColorClassName={"accent-primary-text"}
                type="monochrome"
                weight="semibold"
              />
            </Pressable>
          ) : null}
        </View>

        <View className="overflow-hidden rounded-[24px] border-continuous bg-grouped-card p-4">
          <Text selectable className="font-mono text-base leading-normal text-foreground">
            {entry.noticeText}
          </Text>
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}
