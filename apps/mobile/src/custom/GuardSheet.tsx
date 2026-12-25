import { LegendList } from "@legendapp/list/react-native";
import { useGT, useLocale } from "gt-react-native";
import {
  formDescription,
  guardFormTitle,
  guardImportFileLimit,
  guardDefaults,
  guardFields,
  guardText,
  type GuardForm,
  type GuardController,
  type GuardView,
  type GuardOverview,
} from "@t3tools/shared/custom/guard";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { useState } from "react";
import { View, Switch } from "react-native";
import { AppText as Text, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Sheet } from "../components/ui/Sheet";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { isDocumentPickerSandboxUri } from "./localStorageCleanup";

const space = {
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
} as const;

async function pickGuardLogins() {
  const result = await DocumentPicker.getDocumentAsync({
    type: ["text/csv", "text/plain", "application/vnd.ms-excel"],
    copyToCacheDirectory: true,
  });
  const asset = result.assets?.[0];
  if (result.canceled || !asset) return null;
  if (!isDocumentPickerSandboxUri(asset.uri, Paths.cache.uri)) throw Error();
  const file = new File(asset.uri);
  try {
    if (file.size > guardImportFileLimit) throw Error();
    return await file.text();
  } finally {
    file.delete();
  }
}

export function GuardSheet({
  form,
  c,
  state,
  data,
}: { form: GuardForm } & { c: GuardController; state: GuardView; data: GuardOverview }) {
  const gt = useGT();
  const text = guardText(useLocale());
  const [fields, set] = useState(() => guardDefaults(form, data.notes));
  const formFields = guardFields(form, fields).map((field) =>
    form.kind === "config" && field.key === "reset"
      ? { ...field, label: gt("Warm up unused accounts after the 5-hour reset") }
      : field,
  );
  const [backup, saveBackup] = useState<unknown>();
  const update = (key: string, value: string) => set((prev) => ({ ...prev, [key]: value }));

  async function pick() {
    const result = await DocumentPicker.getDocumentAsync({
      type: "application/json",
      copyToCacheDirectory: true,
    });
    if (result.canceled) return;
    const asset = result.assets?.[0];
    if (!asset) return;
    saveBackup(undefined);
    update("file", "");
    if (!isDocumentPickerSandboxUri(asset.uri, Paths.cache.uri)) throw Error();
    const file = new File(asset.uri);
    try {
      if (file.size > 2000000) throw Error(text("File too large"));
      saveBackup(JSON.parse(await file.text()));
      update("file", asset.name);
    } finally {
      file.delete();
    }
  }

  const description = formDescription(form, text);

  return (
    <Sheet
      title={guardFormTitle(form, text)}
      onClose={() => c.form(null)}
      dismissDisabled={state.busy}
    >
      <LegendList
        renderScrollComponent={NativeScrollView}
        data={formFields}
        keyExtractor={(f) => f.key}
        estimatedItemSize={74}
        extraData={{ fields, form, state, backup }}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 18,
          paddingTop: 12,
          paddingBottom: 28,
        }}
        ListHeaderComponent={
          description || form.kind === "importLogins" ? (
            <View style={{ gap: 12, marginBottom: formFields.length > 0 ? 12 : 0 }}>
              {description ? (
                <Text className="text-sm leading-5 text-foreground-muted" selectable>
                  {description}
                </Text>
              ) : null}
              {form.kind === "importLogins" ? (
                <>
                  <Button
                    fullWidth
                    tone={form.count ? "secondary" : "primary"}
                    label={text("Choose CSV file")}
                    disabled={state.busy || form.reading}
                    onPress={() => void c.pickLogins(pickGuardLogins)}
                  />
                  {form.count ? (
                    <Text accessibilityLiveRegion="polite">
                      {text(
                        "Matched {count} accounts. Skipped {skipped} rows. Matches will be checked again on import.",
                        {
                          count: form.count,
                          skipped: form.skipped ?? 0,
                        },
                      )}
                    </Text>
                  ) : null}
                </>
              ) : null}
            </View>
          ) : null
        }
        renderItem={({ item: f }) => (
          <View style={{ gap: 5, marginBottom: 12 }}>
            {f.type === "toggle" ? (
              <View style={{ ...space, minHeight: 44 }}>
                <Text className="flex-1">{f.label}</Text>
                <Switch
                  accessibilityLabel={f.label}
                  value={fields[f.key] === "true"}
                  onValueChange={(v) => update(f.key, String(v))}
                />
              </View>
            ) : f.type === "file" ? (
              <Button
                tone="text"
                label={fields.file || f.label}
                onPress={() =>
                  void pick().catch(() => c.fail(Error(text("Check the backup file."))))
                }
              />
            ) : (
              <>
                <Text className="text-[13px] font-t3-medium text-foreground-muted">{f.label}</Text>
                {f.options ? (
                  <SegmentedControl
                    options={f.options.map((value) => ({ label: value, value }))}
                    selected={fields[f.key] ?? f.options[0] ?? ""}
                    onSelect={(v) => update(f.key, v)}
                  />
                ) : (
                  <AppTextInput
                    className="min-h-11 rounded-lg bg-subtle px-3 py-2.5 text-base"
                    accessibilityLabel={f.label}
                    secureTextEntry={f.type === "secret"}
                    autoCorrect={false}
                    autoCapitalize="none"
                    autoComplete={f.autoComplete ?? "off"}
                    autoFocus={
                      form.kind === "saveLogin" && !!form.passwordOnly && f.key === "password"
                    }
                    value={fields[f.key] ?? ""}
                    placeholder={f.placeholder}
                    onChangeText={(v) => update(f.key, v)}
                  />
                )}
              </>
            )}
          </View>
        )}
        ListFooterComponent={
          <View style={{ gap: 12 }}>
            {state.error ? (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
                className="text-danger-foreground"
              >
                {state.error}
              </Text>
            ) : null}
            <Button
              fullWidth
              label={
                form.kind === "importLogins"
                  ? text("Confirm import")
                  : form.kind === "remove"
                    ? text("Confirm deletion")
                    : form.kind === "saveLogin"
                      ? text("Save")
                      : text("Confirm")
              }
              loading={state.busy}
              disabled={form.kind === "importLogins" && !form.count}
              tone={form.kind === "remove" ? "danger" : "primary"}
              onPress={() => c.submit(fields, backup)}
            />
          </View>
        }
      />
    </Sheet>
  );
}
