import { Atom } from "effect/reactivity";
import { environmentPresentations } from "../../../state/presentation";
import { connectedFeatures } from "./optional-features";

export const optionalFeaturesAtom = Atom.make((get) =>
  connectedFeatures(get(environmentPresentations.presentationsAtom).values()),
);
