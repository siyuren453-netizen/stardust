import { View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "./AppText";
import type { FormFieldProps, FormSectionProps } from "./FormSection.types";
export type { FormFieldProps, FormSectionProps } from "./FormSection.types";

export function FormSection(props: FormSectionProps) {
  return (
    <View className="gap-2 rounded-[22px] bg-grouped-card p-4">
      <Text className="text-xs text-foreground-secondary">{props.title}</Text>
      {props.children}
    </View>
  );
}

export function FormField({ label, ...props }: FormFieldProps) {
  return (
    <>
      {label ? <Text className="text-sm text-foreground-secondary">{label}</Text> : null}
      <TextInput {...props} />
    </>
  );
}
