// Names for the codes that a place is saved with. The state is shown for the countries listed here, and left out for others.
const list = (text) => Object.fromEntries(text.split(', ').map((entry) => [entry.slice(0, entry.indexOf(' ')), entry.slice(entry.indexOf(' ') + 1)]));

const STATES = {
  // Some Indian states have an older and a newer code.
  IN: list('AN Andaman and Nicobar Islands, AP Andhra Pradesh, AR Arunachal Pradesh, AS Assam, BR Bihar, CH Chandigarh, CG Chhattisgarh, CT Chhattisgarh, DD Daman and Diu, DH Dadra and Nagar Haveli and Daman and Diu, DL Delhi, DN Dadra and Nagar Haveli, GA Goa, GJ Gujarat, HP Himachal Pradesh, HR Haryana, JH Jharkhand, JK Jammu and Kashmir, KA Karnataka, KL Kerala, LA Ladakh, LD Lakshadweep, MH Maharashtra, ML Meghalaya, MN Manipur, MP Madhya Pradesh, MZ Mizoram, NL Nagaland, OD Odisha, OR Odisha, PB Punjab, PY Puducherry, RJ Rajasthan, SK Sikkim, TG Telangana, TN Tamil Nadu, TR Tripura, TS Telangana, UK Uttarakhand, UP Uttar Pradesh, UT Uttarakhand, WB West Bengal'),
  US: list('AL Alabama, AK Alaska, AZ Arizona, AR Arkansas, CA California, CO Colorado, CT Connecticut, DE Delaware, DC District of Columbia, FL Florida, GA Georgia, HI Hawaii, ID Idaho, IL Illinois, IN Indiana, IA Iowa, KS Kansas, KY Kentucky, LA Louisiana, ME Maine, MD Maryland, MA Massachusetts, MI Michigan, MN Minnesota, MS Mississippi, MO Missouri, MT Montana, NE Nebraska, NV Nevada, NH New Hampshire, NJ New Jersey, NM New Mexico, NY New York, NC North Carolina, ND North Dakota, OH Ohio, OK Oklahoma, OR Oregon, PA Pennsylvania, RI Rhode Island, SC South Carolina, SD South Dakota, TN Tennessee, TX Texas, UT Utah, VT Vermont, VA Virginia, WA Washington, WV West Virginia, WI Wisconsin, WY Wyoming'),
  CA: list('AB Alberta, BC British Columbia, MB Manitoba, NB New Brunswick, NL Newfoundland and Labrador, NS Nova Scotia, NT Northwest Territories, NU Nunavut, ON Ontario, PE Prince Edward Island, QC Quebec, SK Saskatchewan, YT Yukon'),
  AU: list('ACT Australian Capital Territory, NSW New South Wales, NT Northern Territory, QLD Queensland, SA South Australia, TAS Tasmania, VIC Victoria, WA Western Australia'),
  GB: list('ENG England, NIR Northern Ireland, SCT Scotland, WLS Wales'),
};
const countries = new Intl.DisplayNames('en', { type: 'region' });

/** Such as "San Francisco, California, United States", leaving out what isn't known. */
export const placeName = ({ country, region, city }) => (country ? [city, STATES[country]?.[region], countries.of(country)].filter(Boolean).join(', ') : null);

/** Adds the state to downloads from before it was saved, if a later one came from the same place. */
export function withRegions(visits) {
  const key = ({ country, city, lat, lon }) => [country, city, lat, lon].join('|');
  const known = new Map(visits.filter((v) => v.region && v.city).map((v) => [key(v), v.region]));
  return visits.map((v) => (v.region ? v : { ...v, region: known.get(key(v)) ?? '' }));
}
