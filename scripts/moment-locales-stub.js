// Stands in for moment/min/locales (see the alias in vite.config.ts).
// react-redux-i18n's react-i18nify requires it only to register every moment
// locale for <Localize> date formatting, which the app never uses; the real
// module adds ~300 KB (all locales plus a second copy of moment) to the
// main chunk.
export {}
