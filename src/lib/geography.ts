import countries from "i18n-iso-countries";
import countrySpanish from "i18n-iso-countries/langs/es.json";
import nationalities from "i18n-nationality";
import nationalitySpanish from "i18n-nationality/langs/es.json";

countries.registerLocale(countrySpanish);
nationalities.registerLocale(nationalitySpanish);

export const COUNTRY_OPTIONS = Object.values(countries.getNames("es")).sort((a, b) =>
  a.localeCompare(b, "es")
);

export const NATIONALITY_OPTIONS = [...new Set(Object.values(nationalities.getNames("es")))].sort(
  (a, b) => a.localeCompare(b, "es")
);
