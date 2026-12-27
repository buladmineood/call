import { bindings, defineConfig, exports, triggers } from "cf/config";

// PRIMER пуска примерен вход и примерна поща и важи само локално. Празно OTVOREN затваря публикуваната версия.
export default defineConfig(({ mode }) => ({
  accountId: "936eef401ba0c57af7ed70b06505bf6e", // профилът в Cloudflare, в който е buladmin.eu
  worker: {
    name: "buladmin-call",
    compatibilityDate: "2026-12-17",
    entrypoint: "./src/index.js",
    observability: { enabled: true, logs: { enabled: true } },
    assets: { runWorkerFirst: true, notFoundHandling: "404-page" },
    env: {
      STRANITSI: bindings.assets(),
      PRIMER: bindings.text(mode === "production" ? "" : "1"),
      OTVOREN: bindings.text("1"),
      OSNOVA: bindings.text(mode === "production" ? "https://call.buladmin.eu" : "http://localhost:8792"),
      // Клиентът вижда само този адрес: страницата за оценка и логото в писмата.
      VANSHEN: bindings.text(mode === "production" ? "https://www.buladmin.eu" : "http://localhost:8792"),
      KUTIYA: bindings.text("call@buladmin.eu"), // споделената кутия в Microsoft 365
      // Общият вход. Тайната е същата като USLUGA_CALL_TAYNA в id.
      ID_ADRES: bindings.text(mode === "production" ? "https://id.buladmin.eu" : "http://localhost:8790"),
      ID_TAYNA: mode === "production" ? bindings.secret() : bindings.text("samo-za-lokalna-proba"),
      // Постоянните управители: служебни имейли, със запетая.
      ADMINI: mode === "production" ? bindings.secret() : bindings.text("maria@firma.example.com"),
      ...(mode === "production" && {
        BULADMIN_ID: bindings.worker({ worker: "buladmin-id" }), // през обикновен адрес Worker не стига до друг в същия домейн
        SP_TENANT: bindings.secret(), SP_KLIENT: bindings.secret(), SP_KLYUCH: bindings.secret(), SP_SERTIFIKAT: bindings.secret(), // от nastroyka/
      }),
    },
    // DNS записът на call.buladmin.eu остава, а Worker-ът отговаря вместо него. От сайта минава оттук само /otsenka/, останалото е на GitHub Pages.
    ...(mode === "production" && { triggers: [triggers.fetch({ pattern: "call.buladmin.eu/*", zone: "buladmin.eu" }), triggers.fetch({ pattern: "www.buladmin.eu/otsenka/*", zone: "buladmin.eu" })] }),
    workersDev: false,
    previewUrls: false,
    exports: { Zayavki: exports.durableObject({ storage: "sqlite" }) },
  },
}));
