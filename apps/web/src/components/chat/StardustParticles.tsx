import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";

export function useStardustMotionPreference() {
  return useLocalStorage("stardust:background-motion", true, Schema.Boolean);
}
