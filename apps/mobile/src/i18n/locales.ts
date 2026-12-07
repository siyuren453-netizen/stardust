import gtConfig from "../../gt.config.json";

export const DEFAULT_LOCALE = gtConfig.defaultLocale;
// Mobile ships only English (source) and Simplified Chinese to omit unused translation catalogs from the bundle.
export const SUPPORTED_LOCALES: ReadonlyArray<string> = [DEFAULT_LOCALE, "zh"];
