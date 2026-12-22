import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import { ar } from "@/locales/ar";
import { en } from "@/locales/en";

// Arabic is the default and the fallback. Add a language by adding a file in src/locales and listing it here.
void i18n.use(initReactI18next).init({
  resources: { ar: { translation: ar }, en: { translation: en } },
  lng: "ar",
  fallbackLng: "ar",
  interpolation: { escapeValue: false },
});

export default i18n;
