import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

describe("thread-list-v2 WorkingPulseIndicator native animation guard", () => {
  const source = NodeFS.readFileSync(
    NodePath.resolve(import.meta.dirname, "./thread-list-v2-items.tsx"),
    "utf8",
  );

  it("removes Reanimated withRepeat and uses native-driver Animated.loop gated on focus, tab activity, and foreground state", () => {
    expect(source).not.toContain("react-native-reanimated");
    expect(source).not.toContain("withRepeat");
    expect(source).toContain("Animated.loop");
    expect(source).toContain("useNativeDriver: true");
    expect(source).toContain("useAppActive");
    expect(source).toContain("useIsFocused");
    expect(source).toContain("NativeWorkspaceTabActivityContext");
    expect(source).toContain("shouldRunWorkingPulseAnimation");
  });
});
