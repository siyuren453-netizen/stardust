import { use, useEffect, useRef, useState } from "react";
import * as Schema from "effect/Schema";
import { useErgonomicsPreferences } from "../../custom/ergonomicsPreferences";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useTheme } from "../../hooks/useTheme";
import { getThemeDefinition, resolveThemeHalf } from "../../themePalette";
import { KeepAliveHiddenContext } from "./backgroundThread";
import { mountStardustParticles } from "./stardustParticlesCanvas";

export function useStardustMotionPreference() {
  return useLocalStorage("stardust:background-motion", true, Schema.Boolean);
}

export function StardustParticles({ busy }: { busy: boolean }) {
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const [enabled] = useStardustMotionPreference();
  const { performancePreset } = useErgonomicsPreferences();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const isMobile = useMediaQuery("max-md");
  const { theme, themeHalves, resolvedTheme } = useTheme();
  const particlesAllowed = performancePreset === "full";
  const darkStardust =
    resolvedTheme === "dark" &&
    getThemeDefinition(resolveThemeHalf(theme, themeHalves, resolvedTheme))?.id === "stardust";
  const bridge = window.desktopBridge;
  const [onBattery, setOnBattery] = useState<boolean | undefined>(undefined);

  // Subscribe before querying so an AC transition cannot be lost during startup.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reflects Electron power events into the backdrop
  useEffect(() => {
    if (
      !enabled ||
      !particlesAllowed ||
      reducedMotion ||
      isMobile ||
      !darkStardust ||
      !bridge?.getOnBatteryPower
    )
      return;
    let receivedEvent = false;
    let active = true;
    const unsubscribe = bridge.onBatteryPowerChange?.((value) => {
      receivedEvent = true;
      setOnBattery(value);
    });
    void bridge.getOnBatteryPower().then(
      (value) => {
        if (active && !receivedEvent) setOnBattery(value);
      },
      () => {
        if (active && !receivedEvent) setOnBattery(true);
      },
    );
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [bridge, darkStardust, enabled, isMobile, particlesAllowed, reducedMotion]);

  if (!enabled || !particlesAllowed || reducedMotion || isMobile || !darkStardust) return null;
  return (
    <ParticleCanvas
      paused={keepAliveHidden || busy || (bridge !== undefined && onBattery !== false)}
    />
  );
}

function ParticleCanvas({ paused }: { paused: boolean }) {
  const engine = useRef<ReturnType<typeof mountStardustParticles> | null>(null);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- canvas owns the resize and timer lifetimes
  useEffect(() => {
    if (!canvas) return;
    const mounted = mountStardustParticles(canvas);
    engine.current = mounted;
    return () => {
      mounted?.destroy();
      engine.current = null;
    };
  }, [canvas]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pause the imperative loop without discarding particle positions
  useEffect(() => {
    if (!canvas) return;
    engine.current?.setPaused(paused);
  }, [canvas, paused]);

  return <canvas aria-hidden data-stardust-particles ref={setCanvas} />;
}
