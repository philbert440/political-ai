#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";

export const CAPITOL_SWITCHBOARD = "(202) 224-3121";
export const CENSUS_GEOCODER_URL =
  "https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress";
export const HOUSE_ZIPLOOK_URL =
  "https://ziplook.house.gov/htbin/findrep_house";
export const LEGISLATORS_CURRENT_URL =
  "https://unitedstates.github.io/congress-legislators/legislators-current.json";
export const DISTRICT_OFFICES_URL =
  "https://unitedstates.github.io/congress-legislators/legislators-district-offices.json";
export const OPENSTATES_CSV_BASE_URL =
  "https://data.openstates.org/people/current";
export const DEFAULT_FETCH_TIMEOUT_MS = 12000;
export const OPENSTATES_TIMEOUT_MS = 5000;

export const VALID_CHAMBERS = Object.freeze([
  "all",
  "house",
  "senate",
  "state-house",
  "state-senate",
  "federal",
  "state",
]);

const NON_MEMBER_HOUSE_HOSTS = new Set([
  "www.house.gov",
  "ziplook.house.gov",
  "search.house.gov",
  "clerk.house.gov",
  "ethics.house.gov",
  "live.house.gov",
  "docs.house.gov",
  "house.gov",
]);

const DELEGATE_LOWER_STATES = new Set(["VA", "MD", "WV"]);
const ASSEMBLY_LOWER_STATES = new Set(["CA", "NY", "NV", "NJ", "WI"]);

const OFFICIAL_STATE_LEG_HOSTS = new Set([
  "senate.mn",
  "palegis.us",
  "kslegislature.org",
  "mainelegislature.org",
  "ncleg.net",
  "schouse.gov",
  "scstatehouse.gov",
]);

const HELP_TEXT = `Usage: lookup-congress.mjs [--zip <5-digit>] [--address "<street, city, state zip>"] [--chamber <filter>] [--json] [--help]

Look up your U.S. House Representative, U.S. Senators, State House
Representative, and State Senator using Census Geocoder, House ZIP lookup,
congress-legislators, and OpenStates data.

Options:
  --zip <zip>          5-digit U.S. ZIP code (e.g. 23220)
  --address <address>  Full street address (resolves split districts and state legislators)
  --chamber <filter>   Filter output: all (default), house, senate, state-house,
                       state-senate, federal, or state
  --json               Output strict JSON instead of a readable table
  --help, -h           Show this help message

Examples:
  node lookup-congress.mjs --zip 23220
  node lookup-congress.mjs --zip 23220 --chamber house
  node lookup-congress.mjs --address "1000 Bank St, Richmond, VA 23219"
  node lookup-congress.mjs --address "1000 Bank St, Richmond, VA 23219" --chamber state-house --json
`;

export function getSittingCongressNumber(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const effectiveYear = month === 0 && day < 3 ? year - 1 : year;
  return 119 + Math.floor((effectiveYear - 2025) / 2);
}

function readRequiredFlagValue(argv, index, flagName) {
  const next = argv[index + 1];
  if (next === undefined || next.trim() === "" || next.startsWith("-")) {
    throw new Error(`Missing value for ${flagName}`);
  }
  return next.trim();
}

export function parseArgs(argv) {
  const args = {
    zip: "",
    address: "",
    chamber: "all",
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--json") {
      args.json = true;
    } else if (token === "--zip") {
      args.zip = readRequiredFlagValue(argv, i, "--zip");
      i += 1;
    } else if (token.startsWith("--zip=")) {
      const value = token.slice("--zip=".length).trim();
      if (!value) throw new Error("Missing value for --zip");
      args.zip = value;
    } else if (token === "--address") {
      args.address = readRequiredFlagValue(argv, i, "--address");
      i += 1;
    } else if (token.startsWith("--address=")) {
      const value = token.slice("--address=".length).trim();
      if (!value) throw new Error("Missing value for --address");
      args.address = value;
    } else if (token === "--chamber") {
      args.chamber = readRequiredFlagValue(argv, i, "--chamber").toLowerCase();
      i += 1;
    } else if (token.startsWith("--chamber=")) {
      const value = token.slice("--chamber=".length).trim().toLowerCase();
      if (!value) throw new Error("Missing value for --chamber");
      args.chamber = value;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  if (!VALID_CHAMBERS.includes(args.chamber)) {
    throw new Error(
      `Invalid --chamber value "${args.chamber}". Expected one of: ${VALID_CHAMBERS.join(", ")}.`,
    );
  }

  return args;
}

export function parseCsv(text) {
  const source = String(text || "").replace(/^\uFEFF/, "");
  if (!source.trim()) return [];

  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      if (field.length === 0) {
        inQuotes = true;
      } else {
        field += ch;
      }
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && source[i + 1] === "\n") {
        i += 1;
      }
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== "") {
      rows.push(row);
    }
  }

  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.trim());
  const records = [];
  for (let i = 1; i < rows.length; i += 1) {
    const values = rows[i];
    const record = {};
    for (let j = 0; j < headers.length; j += 1) {
      if (headers[j]) {
        record[headers[j]] = values[j] !== undefined ? values[j] : "";
      }
    }
    records.push(record);
  }

  return records;
}

export function extractZip(text) {
  if (!text) return null;
  const value = String(text).trim();
  if (!value) return null;

  const stateZipMatches = [
    ...value.matchAll(/\b[A-Z]{2}(?:,\s*|\s+)(\d{5})(?:-\d{4})?\b/gi),
  ];
  if (stateZipMatches.length > 0) {
    return stateZipMatches[stateZipMatches.length - 1][1];
  }

  const trailingMatch = value.match(/(?:^|[,\s])(\d{5})(?:-\d{4})?\s*$/);
  return trailingMatch ? trailingMatch[1] : null;
}

export function normalizeDistrictNumber(raw) {
  if (raw === null || raw === undefined || raw === "") return 0;
  const cleaned = String(raw).trim().toUpperCase();
  if (
    cleaned === "0" ||
    cleaned === "00" ||
    cleaned === "98" ||
    cleaned === "99" ||
    cleaned === "ZZ" ||
    cleaned === "AT-LARGE" ||
    cleaned === "AL"
  ) {
    return 0;
  }
  const parsed = Number.parseInt(cleaned, 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function formatDistrictCode(state, districtNumber) {
  const num = normalizeDistrictNumber(districtNumber);
  return `${String(state).toUpperCase()}${String(num).padStart(2, "0")}`;
}

export function normalizeStateDistrict(raw) {
  if (raw === null || raw === undefined) return "";
  const trimmed = String(raw).trim();
  if (!trimmed) return "";
  if (/^Z+$/i.test(trimmed) || /not defined/i.test(trimmed)) return "";
  return trimmed.replace(/^0+(?=.)/, "");
}

function stripWardPrefix(value) {
  return String(value || "")
    .trim()
    .replace(/^ward\s+/i, "");
}

function stateDistrictsMatch(target, candidate) {
  if (!target || !candidate) return false;
  const tRaw = String(target).trim().toLowerCase();
  const cRaw = String(candidate).trim().toLowerCase();
  if (tRaw === cRaw) return true;
  const tNorm = normalizeStateDistrict(stripWardPrefix(target)).toLowerCase();
  const cNorm = normalizeStateDistrict(stripWardPrefix(candidate)).toLowerCase();
  return Boolean(tNorm && cNorm && tNorm === cNorm);
}

function extractCensusStateDistrict(entry, codeKeys) {
  if (!entry || typeof entry !== "object") return null;

  for (const key of codeKeys) {
    const codeVal = entry[key];
    if (codeVal !== undefined && codeVal !== null) {
      const str = String(codeVal).trim();
      if (/^Z+$/i.test(str) || /not defined/i.test(str)) {
        return null;
      }
    }
  }

  if (
    /not defined/i.test(String(entry.NAME || "")) ||
    /not defined/i.test(String(entry.BASENAME || ""))
  ) {
    return null;
  }

  if (typeof entry.GEOID === "string" && entry.GEOID.length >= 4) {
    if (/^Z+$/i.test(entry.GEOID.slice(2).trim())) {
      return null;
    }
  }

  const candidates = [entry.BASENAME, ...codeKeys.map((k) => entry[k])];
  for (const val of candidates) {
    const normalized = normalizeStateDistrict(val);
    if (normalized) return normalized;
  }
  if (typeof entry.GEOID === "string" && entry.GEOID.length >= 4) {
    const normalized = normalizeStateDistrict(entry.GEOID.slice(2));
    if (normalized) return normalized;
  }
  return null;
}

export function normalizeHostname(urlString) {
  if (!urlString) return "";
  try {
    const parsed = new URL(
      /^https?:\/\//i.test(urlString) ? urlString : `https://${urlString}`,
    );
    return parsed.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function isOfficialStateLegislatureHost(host) {
  const h = String(host || "")
    .toLowerCase()
    .replace(/^www\./, "");
  if (!h) return false;
  if (h.endsWith(".gov")) return true;
  if (/\.state\.[a-z]{2}\.us$/.test(h)) return true;
  if (
    /(?:^|\.)(?:leg|legis|legislature|house|senate|assembly|capitol|generalassembly|gencourt)\.[a-z]{2}\.us$/.test(
      h,
    )
  ) {
    return true;
  }
  for (const official of OFFICIAL_STATE_LEG_HOSTS) {
    if (h === official || h.endsWith(`.${official}`)) return true;
  }
  return false;
}

export function selectOfficialWebsite(linksStr) {
  const urls = String(linksStr || "")
    .split(";")
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u));
  if (urls.length === 0) return "";
  const govUrl = urls.find((u) => normalizeHostname(u).endsWith(".gov"));
  if (govUrl) return govUrl;
  const officialLegUrl = urls.find((u) =>
    isOfficialStateLegislatureHost(normalizeHostname(u)),
  );
  return officialLegUrl || "";
}

export function getStateLowerTitle(state) {
  const st = String(state || "")
    .trim()
    .toUpperCase();
  if (DELEGATE_LOWER_STATES.has(st)) return "State Del.";
  if (ASSEMBLY_LOWER_STATES.has(st)) return "Assemblymember";
  return "State Rep.";
}

export function parseCensusResponse(data) {
  const matches = data?.result?.addressMatches;
  if (!Array.isArray(matches) || matches.length === 0) {
    return null;
  }

  const first = matches[0];
  const geographies = first?.geographies || {};
  const stateEntry = Array.isArray(geographies.States)
    ? geographies.States[0]
    : null;
  const state = stateEntry?.STUSAB ? String(stateEntry.STUSAB).toUpperCase() : "";

  const cdKey = Object.keys(geographies).find((key) =>
    /Congressional Districts/i.test(key),
  );
  const cdEntry =
    cdKey && Array.isArray(geographies[cdKey]) ? geographies[cdKey][0] : null;

  if (!state || !cdEntry) {
    return null;
  }

  const congressMatch = String(cdKey || "").match(/(\d+)/);
  const congressNumber = congressMatch
    ? Number.parseInt(congressMatch[1], 10)
    : null;

  const cdFieldKey = Object.keys(cdEntry).find((key) => /^CD\d+$/i.test(key));
  let rawDistrict = cdFieldKey ? cdEntry[cdFieldKey] : "";
  if (!rawDistrict && typeof cdEntry.GEOID === "string" && cdEntry.GEOID.length >= 4) {
    rawDistrict = cdEntry.GEOID.slice(2);
  }
  if (!rawDistrict && cdEntry.BASENAME !== undefined) {
    rawDistrict = cdEntry.BASENAME;
  }

  const lowerKey = Object.keys(geographies).find((key) =>
    /State Legislative Districts.*Lower/i.test(key),
  );
  const lowerEntry =
    lowerKey && Array.isArray(geographies[lowerKey]) ? geographies[lowerKey][0] : null;

  const upperKey = Object.keys(geographies).find((key) =>
    /State Legislative Districts.*Upper/i.test(key),
  );
  const upperEntry =
    upperKey && Array.isArray(geographies[upperKey]) ? geographies[upperKey][0] : null;

  const stateDistricts = {
    lower: extractCensusStateDistrict(lowerEntry, ["SLDLST", "SLDL"]),
    upper: extractCensusStateDistrict(upperEntry, ["SLDUST", "SLDU"]),
  };

  const districtNumber = normalizeDistrictNumber(rawDistrict);
  return {
    state,
    district: districtNumber,
    districtCode: formatDistrictCode(state, districtNumber),
    matchedAddress: first.matchedAddress || "",
    congressLabel: cdKey,
    congressNumber,
    stateDistricts,
  };
}

export function parseZiplookHtml(html) {
  const source = String(html || "");
  const districts = [];

  const districtsMatch = source.match(/districts\s*=\s*\[([^\]]*)\]/i);
  if (districtsMatch) {
    const codeMatches = districtsMatch[1].matchAll(/["']([A-Z]{2}\d{2})["']/gi);
    for (const m of codeMatches) {
      const code = m[1].toUpperCase();
      if (!districts.includes(code)) {
        districts.push(code);
      }
    }
  }

  const houseHosts = [];
  const urlMatches = source.matchAll(/https?:\/\/([a-z0-9-]+\.house\.gov)\b/gi);
  for (const m of urlMatches) {
    const host = m[1].toLowerCase().replace(/^www\./, "");
    if (!NON_MEMBER_HOUSE_HOSTS.has(host) && !houseHosts.includes(host)) {
      houseHosts.push(host);
    }
  }

  const overlapText = /overlaps multiple congressional districts/i.test(source);
  const multipleDistricts =
    overlapText || districts.length > 1 || houseHosts.length > 1;

  return {
    districts,
    houseHosts,
    multipleDistricts,
  };
}

function formatOfficeAddress(office) {
  const parts = [office.building, office.address, office.suite].filter(Boolean);
  const cityLine = [office.city, office.state, office.zip]
    .filter(Boolean)
    .join(" ");
  if (cityLine) parts.push(cityLine);
  return parts.join(", ");
}

export function normalizeLegislator(legislator, officeMap = new Map()) {
  const term = legislator.terms?.[legislator.terms.length - 1];
  if (!term) return null;

  const bioguide = legislator.id?.bioguide || "";
  const fullName =
    legislator.name?.official_full ||
    [legislator.name?.first, legislator.name?.last].filter(Boolean).join(" ");
  const isSenate = term.type === "sen";
  const title = isSenate
    ? "Senator"
    : term.state === "DC" ||
        term.state === "PR" ||
        term.state === "GU" ||
        term.state === "VI" ||
        term.state === "AS" ||
        term.state === "MP"
      ? "Delegate"
      : "Representative";

  const rawOffices = officeMap.get(bioguide) || [];
  const districtOffices = rawOffices.map((o) => ({
    city: o.city || "",
    state: o.state || "",
    phone: o.phone || "",
    fax: o.fax || "",
    address: formatOfficeAddress(o),
  }));

  const url = term.url || "";
  const contactForm = term.contact_form || "";
  const guessedContactUrl =
    !contactForm && url ? `${url.replace(/\/$/, "")}/contact` : "";

  return {
    bioguide,
    name: fullName,
    chamber: isSenate ? "senate" : "house",
    title,
    party: term.party || "",
    state: term.state || "",
    district: isSenate ? null : normalizeDistrictNumber(term.district),
    districtCode: isSenate
      ? null
      : formatDistrictCode(term.state, term.district),
    phone: term.phone || "",
    office: term.office || term.address || "",
    url,
    contactForm,
    guessedContactUrl,
    districtOffices,
  };
}

export function matchLegislators({
  state = "",
  districts = [],
  houseHosts = [],
  multipleDistricts = false,
  legislators = [],
  districtOffices = [],
}) {
  const officeMap = new Map();
  for (const entry of districtOffices) {
    if (entry?.id?.bioguide && Array.isArray(entry.offices)) {
      officeMap.set(entry.id.bioguide, entry.offices);
    }
  }

  const normalized = legislators
    .map((leg) => normalizeLegislator(leg, officeMap))
    .filter(Boolean);

  const hostSet = new Set(houseHosts.map((h) => normalizeHostname(h)));
  const districtSet = new Set(districts.map((d) => String(d).toUpperCase()));

  let resolvedState = state ? String(state).toUpperCase() : "";
  if (!resolvedState && districts.length > 0) {
    resolvedState = String(districts[0]).slice(0, 2).toUpperCase();
  }

  const matchedReps = [];
  const seenBioguide = new Set();

  for (const member of normalized) {
    if (member.chamber !== "house") continue;
    const memberHost = normalizeHostname(member.url);
    const byDistrict =
      member.districtCode && districtSet.has(member.districtCode);
    const byHost = memberHost && hostSet.has(memberHost);

    if (byDistrict || byHost) {
      if (!seenBioguide.has(member.bioguide)) {
        seenBioguide.add(member.bioguide);
        matchedReps.push(member);
      }
      if (!resolvedState && member.state) {
        resolvedState = member.state;
      }
      if (member.districtCode && !districtSet.has(member.districtCode)) {
        districtSet.add(member.districtCode);
      }
    }
  }

  const senators = resolvedState
    ? normalized.filter(
        (member) =>
          member.chamber === "senate" && member.state === resolvedState,
      )
    : [];

  return {
    state: resolvedState,
    districts: [...districtSet].sort(),
    multipleDistricts: Boolean(multipleDistricts || matchedReps.length > 1),
    representatives: matchedReps,
    senators,
    capitolSwitchboard: CAPITOL_SWITCHBOARD,
  };
}

export function normalizeStateLegislator(row, state) {
  const rawChamber = String(row.current_chamber || "").trim().toLowerCase();
  const isLower = rawChamber === "lower";
  const st = String(state || "").toUpperCase();
  const website = selectOfficialWebsite(row.links);
  const title = isLower
    ? getStateLowerTitle(st)
    : st === "DC" && rawChamber === "legislature"
      ? "Councilmember"
      : "State Sen.";
  return {
    id: String(row.id || "").trim(),
    level: "state",
    chamber: isLower ? "state-house" : "state-senate",
    title,
    name: String(row.name || "").trim(),
    party: String(row.current_party || "").trim(),
    state: st,
    district: String(row.current_district || "").trim(),
    email: String(row.email || "").trim(),
    phone: String(row.capitol_voice || row.district_voice || "").trim(),
    office: String(row.capitol_address || row.district_address || "").trim(),
    website,
    contactForm: website,
  };
}

export function matchStateLegislators({
  state = "",
  stateDistricts = { lower: null, upper: null },
  rows = [],
}) {
  const stateRepresentatives = [];
  const stateSenators = [];
  const lowerTarget = stateDistricts?.lower || null;
  const upperTarget = stateDistricts?.upper || null;

  for (const row of rows) {
    const rawChamber = String(row.current_chamber || "").trim().toLowerCase();
    const rowDistrict = row.current_district;
    if (
      lowerTarget &&
      rawChamber === "lower" &&
      stateDistrictsMatch(lowerTarget, rowDistrict)
    ) {
      stateRepresentatives.push(normalizeStateLegislator(row, state));
    } else if (
      upperTarget &&
      (rawChamber === "upper" || (!lowerTarget && rawChamber === "legislature")) &&
      stateDistrictsMatch(upperTarget, rowDistrict)
    ) {
      stateSenators.push(normalizeStateLegislator(row, state));
    }
  }

  return { stateRepresentatives, stateSenators };
}

export function filterResultByChamber(result, chamber = "all") {
  const normalized = String(chamber || "all").trim().toLowerCase();
  if (!VALID_CHAMBERS.includes(normalized)) {
    throw new Error(
      `Invalid chamber filter "${chamber}". Expected one of: ${VALID_CHAMBERS.join(", ")}.`,
    );
  }

  const includeHouse =
    normalized === "all" || normalized === "federal" || normalized === "house";
  const includeSenate =
    normalized === "all" || normalized === "federal" || normalized === "senate";
  const includeStateHouse =
    normalized === "all" || normalized === "state" || normalized === "state-house";
  const includeStateSenate =
    normalized === "all" || normalized === "state" || normalized === "state-senate";

  return {
    ...result,
    chamber: normalized,
    representatives: includeHouse ? result.representatives || [] : [],
    senators: includeSenate ? result.senators || [] : [],
    stateRepresentatives: includeStateHouse ? result.stateRepresentatives || [] : [],
    stateSenators: includeStateSenate ? result.stateSenators || [] : [],
  };
}

async function fetchJson(url, fetchImpl, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS) {
  const controller = timeoutMs > 0 ? new AbortController() : null;
  const timer =
    controller && timeoutMs > 0
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null;

  try {
    const options = {
      headers: { Accept: "application/json", "User-Agent": "political-ai-cli/1.0" },
    };
    if (controller) {
      options.signal = controller.signal;
    }
    const res = await fetchImpl(url, options);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    return await res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchText(url, fetchImpl, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS) {
  const controller = timeoutMs > 0 ? new AbortController() : null;
  const timer =
    controller && timeoutMs > 0
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null;

  try {
    const options = {
      headers: { "User-Agent": "political-ai-cli/1.0" },
    };
    if (controller) {
      options.signal = controller.signal;
    }
    const res = await fetchImpl(url, options);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    return await res.text();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function lookupCongress({
  zip = "",
  address = "",
  chamber = "all",
  fetchImpl = globalThis.fetch,
  now = new Date(),
}) {
  const cleanAddress = String(address || "").trim();
  const inputZip = extractZip(zip) || extractZip(cleanAddress);
  const cleanZip = inputZip || "";
  const normalizedChamber = String(chamber || "all").trim().toLowerCase();

  if (!VALID_CHAMBERS.includes(normalizedChamber)) {
    throw new Error(
      `Invalid --chamber value "${chamber}". Expected one of: ${VALID_CHAMBERS.join(", ")}.`,
    );
  }

  if (!cleanAddress && !cleanZip) {
    throw new Error("Provide either --zip <5-digit> or --address <full address>.");
  }

  const wantsFederal =
    normalizedChamber === "all" ||
    normalizedChamber === "federal" ||
    normalizedChamber === "house" ||
    normalizedChamber === "senate";
  const wantsState =
    normalizedChamber === "all" ||
    normalizedChamber === "state" ||
    normalizedChamber === "state-house" ||
    normalizedChamber === "state-senate";

  if (wantsState && !wantsFederal && !cleanAddress) {
    return filterResultByChamber(
      {
        query: {
          address: null,
          zip: cleanZip || null,
          chamber: normalizedChamber,
        },
        source: "zip-only",
        matchedAddress: null,
        congressLabel: null,
        note: 'State legislative districts require a full street address. Pass --address "STREET, CITY, STATE ZIP" to look up state legislators.',
        state: "",
        districts: [],
        multipleDistricts: false,
        representatives: [],
        senators: [],
        capitolSwitchboard: CAPITOL_SWITCHBOARD,
        stateDistricts: { lower: null, upper: null },
        stateRepresentatives: [],
        stateSenators: [],
      },
      normalizedChamber,
    );
  }

  let source = "";
  let matchedAddress = "";
  let congressLabel = "";
  let state = "";
  let districts = [];
  let houseHosts = [];
  let multipleDistricts = false;
  let stateDistricts = { lower: null, upper: null };
  const notes = [];

  const [legislators, districtOffices] = wantsFederal
    ? await Promise.all([
        fetchJson(LEGISLATORS_CURRENT_URL, fetchImpl),
        fetchJson(DISTRICT_OFFICES_URL, fetchImpl).catch(() => []),
      ])
    : [[], []];

  if (cleanAddress) {
    const censusUrl =
      `${CENSUS_GEOCODER_URL}?address=${encodeURIComponent(cleanAddress)}` +
      `&benchmark=Public_AR_Current&vintage=Current_Current&format=json`;
    let parsed = null;
    let censusError = null;
    try {
      const censusData = await fetchJson(censusUrl, fetchImpl);
      parsed = parseCensusResponse(censusData);
    } catch (err) {
      censusError = err;
    }

    if (parsed) {
      source = "census-geocoder";
      state = parsed.state;
      districts = [parsed.districtCode];
      matchedAddress = parsed.matchedAddress;
      congressLabel = parsed.congressLabel;
      stateDistricts = parsed.stateDistricts || { lower: null, upper: null };

      const matchedZip = extractZip(parsed.matchedAddress);
      if (inputZip && matchedZip && inputZip !== matchedZip) {
        notes.push(
          `Census Geocoder matched ZIP ${matchedZip} instead of input ZIP ${inputZip} (${parsed.matchedAddress}). Double-check the street address.`,
        );
      }

      const sittingCongress = getSittingCongressNumber(now);
      if (
        wantsFederal &&
        parsed.congressNumber &&
        parsed.congressNumber !== sittingCongress
      ) {
        const sittingUrl =
          `${CENSUS_GEOCODER_URL}?address=${encodeURIComponent(cleanAddress)}` +
          `&benchmark=Public_AR_Current&vintage=ACS2024_Current&format=json`;
        try {
          const sittingData = await fetchJson(sittingUrl, fetchImpl);
          const parsedSitting = parseCensusResponse(sittingData);
          if (parsedSitting && parsedSitting.congressNumber === sittingCongress) {
            state = parsedSitting.state || state;
            districts = [parsedSitting.districtCode];
            congressLabel = parsedSitting.congressLabel;
          }
        } catch {
          notes.push(
            `Census Geocoder returned ${parsed.congressLabel} while the sitting Congress is the ${sittingCongress}th; fallback vintage lookup failed.`,
          );
        }
      }
    } else if (!wantsFederal) {
      const reason = censusError
        ? `Census Geocoder request failed (${censusError.name === "AbortError" ? "request timed out" : censusError.message})`
        : `Census Geocoder found no match for "${cleanAddress}"`;
      notes.push(
        `${reason}. State legislative districts require a matched street address; check the street address and try again.`,
      );
      source = "census-geocoder-miss";
    } else if (cleanZip) {
      const reason = censusError
        ? `Census Geocoder request failed (${censusError.name === "AbortError" ? "request timed out" : censusError.message})`
        : "Census Geocoder returned no exact address match";
      notes.push(`${reason}. Fell back to 5-digit ZIP lookup for ${cleanZip}.`);
    } else if (censusError) {
      const reason =
        censusError.name === "AbortError" ? "request timed out" : censusError.message;
      throw new Error(
        `Census Geocoder request failed (${reason}) and no 5-digit ZIP code was available for fallback.`,
      );
    } else {
      throw new Error(
        `Census Geocoder found no match for "${cleanAddress}". Include a 5-digit ZIP code or check the street address.`,
      );
    }
  }

  if (!source && cleanZip && wantsFederal) {
    const ziplookUrl = `${HOUSE_ZIPLOOK_URL}?ZIP=${encodeURIComponent(cleanZip)}`;
    const html = await fetchText(ziplookUrl, fetchImpl);
    const parsedZip = parseZiplookHtml(html);

    if (parsedZip.districts.length === 0 && parsedZip.houseHosts.length === 0) {
      throw new Error(`No Congressional district found for ZIP code ${cleanZip}.`);
    }

    source = "house-ziplook";
    districts = parsedZip.districts;
    houseHosts = parsedZip.houseHosts;
    multipleDistricts = parsedZip.multipleDistricts;
    if (multipleDistricts && notes.length === 0) {
      notes.push(
        "This ZIP code spans multiple Congressional districts. Pass --address with a full street address to identify the exact House Representative.",
      );
    }
  }

  const matched = wantsFederal
    ? matchLegislators({
        state,
        districts,
        houseHosts,
        multipleDistricts,
        legislators,
        districtOffices,
      })
    : {
        state: state ? String(state).toUpperCase() : "",
        districts: [...new Set(districts.map((d) => String(d).toUpperCase()))].sort(),
        multipleDistricts: false,
        representatives: [],
        senators: [],
        capitolSwitchboard: CAPITOL_SWITCHBOARD,
      };

  let stateRepresentatives = [];
  let stateSenators = [];
  const resolvedState = matched.state || state;

  if (
    wantsState &&
    /^[A-Z]{2}$/.test(resolvedState) &&
    (stateDistricts.lower || stateDistricts.upper)
  ) {
    const csvUrl = `${OPENSTATES_CSV_BASE_URL}/${resolvedState.toLowerCase()}.csv`;
    try {
      const csvText = await fetchText(csvUrl, fetchImpl, OPENSTATES_TIMEOUT_MS);
      const rows = parseCsv(csvText);
      const stateMatched = matchStateLegislators({
        state: resolvedState,
        stateDistricts,
        rows,
      });
      stateRepresentatives = stateMatched.stateRepresentatives;
      stateSenators = stateMatched.stateSenators;
    } catch (err) {
      const reason =
        err?.name === "AbortError"
          ? "request timed out"
          : err?.message || "request failed";
      notes.push(
        `State legislative lookup unavailable (${reason}). Returning federal officials only.`,
      );
    }
  }

  const fullResult = {
    query: {
      address: cleanAddress || null,
      zip: cleanZip || null,
      chamber: normalizedChamber,
    },
    source,
    matchedAddress: matchedAddress || null,
    congressLabel: congressLabel || null,
    note: notes.length > 0 ? notes.join(" ") : null,
    ...matched,
    stateDistricts,
    stateRepresentatives,
    stateSenators,
  };

  return filterResultByChamber(fullResult, normalizedChamber);
}

export function formatTable(result) {
  const chamber = result.chamber || result.query?.chamber || "all";
  const showHouse = chamber === "all" || chamber === "federal" || chamber === "house";
  const showSenate = chamber === "all" || chamber === "federal" || chamber === "senate";
  const showStateHouse =
    chamber === "all" || chamber === "state" || chamber === "state-house";
  const showStateSenate =
    chamber === "all" || chamber === "state" || chamber === "state-senate";

  const lines = [];
  lines.push("Congressional Lookup Result");
  lines.push("===========================");
  if (result.matchedAddress) {
    lines.push(`Matched address: ${result.matchedAddress}`);
  } else if (result.query?.zip) {
    lines.push(`ZIP code: ${result.query.zip}`);
  }
  lines.push(
    `State: ${result.state || "Unknown"}  Districts: ${result.districts.join(", ") || "Unknown"}`,
  );
  if (result.stateDistricts?.lower || result.stateDistricts?.upper) {
    const stateParts = [];
    if (result.stateDistricts.lower) {
      stateParts.push(`House ${result.stateDistricts.lower}`);
    }
    if (result.stateDistricts.upper) {
      stateParts.push(`Senate ${result.stateDistricts.upper}`);
    }
    lines.push(`State Districts: ${stateParts.join(", ")}`);
  }
  if (showHouse || showSenate) {
    lines.push(`Capitol Switchboard: ${result.capitolSwitchboard}`);
  }
  if (chamber !== "all") {
    lines.push(`Chamber filter: ${chamber}`);
  }
  if (result.note) {
    lines.push(`Note: ${result.note}`);
  }

  const formatFederalMember = (m) => {
    const districtPart =
      m.chamber === "house" ? ` (${m.districtCode})` : ` (${m.state})`;
    lines.push("");
    lines.push(`${m.title} ${m.name} [${m.party}]${districtPart}`);
    lines.push(`  DC Phone:     ${m.phone || "N/A"}`);
    lines.push(`  DC Office:    ${m.office || "N/A"}`);
    if (m.contactForm) {
      lines.push(`  Contact Form: ${m.contactForm}`);
    } else if (m.guessedContactUrl) {
      lines.push(`  Website:      ${m.url || "N/A"}`);
      lines.push(`  Contact Form: ${m.guessedContactUrl} (guessed)`);
    } else {
      lines.push(`  Website:      ${m.url || "N/A"}`);
    }
    if (m.districtOffices && m.districtOffices.length > 0) {
      const localPhones = m.districtOffices
        .filter((o) => o.phone)
        .slice(0, 3)
        .map((o) => `${o.city || o.state}: ${o.phone}`);
      if (localPhones.length > 0) {
        lines.push(`  Local Lines:  ${localPhones.join(" | ")}`);
      }
    }
  };

  const formatStateMember = (m) => {
    const label = m.chamber === "state-house" ? "House" : "Senate";
    lines.push("");
    lines.push(`${m.title} ${m.name} [${m.party}] (${m.state} ${label} District ${m.district})`);
    if (m.email) {
      lines.push(`  Published Email: ${m.email}`);
    }
    lines.push(`  Phone:           ${m.phone || "N/A"}`);
    if (m.office) {
      lines.push(`  Office:          ${m.office}`);
    }
    lines.push(`  Website:         ${m.website || "N/A"}`);
  };

  if (showHouse) {
    lines.push("");
    lines.push("U.S. House of Representatives");
    lines.push("-----------------------------");
    if (!result.representatives || result.representatives.length === 0) {
      lines.push("  None matched.");
    } else {
      result.representatives.forEach(formatFederalMember);
    }
  }

  if (showSenate) {
    lines.push("");
    lines.push("U.S. Senate");
    lines.push("-----------");
    if (!result.senators || result.senators.length === 0) {
      lines.push(
        result.state === "DC"
          ? "  District of Columbia has no voting U.S. Senators."
          : "  None matched.",
      );
    } else {
      result.senators.forEach(formatFederalMember);
    }
  }

  const stateReps = result.stateRepresentatives || [];
  if (
    showStateHouse &&
    (stateReps.length > 0 || chamber === "state-house" || chamber === "state")
  ) {
    lines.push("");
    lines.push("State House of Representatives");
    lines.push("------------------------------");
    if (stateReps.length === 0) {
      lines.push("  None matched.");
    } else {
      stateReps.forEach(formatStateMember);
    }
  }

  const stateSens = result.stateSenators || [];
  if (
    showStateSenate &&
    (stateSens.length > 0 || chamber === "state-senate" || chamber === "state")
  ) {
    lines.push("");
    lines.push("State Senate");
    lines.push("------------");
    if (stateSens.length === 0) {
      lines.push("  None matched.");
    } else {
      stateSens.forEach(formatStateMember);
    }
  }

  if (result.source === "house-ziplook") {
    lines.push("");
    lines.push(
      "Pass --address with a full street address to also look up State House and State Senate representatives.",
    );
  }

  return lines.join("\n");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(HELP_TEXT);
    return;
  }

  const result = await lookupCongress({
    zip: args.zip,
    address: args.address,
    chamber: args.chamber,
  });

  if (args.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatTable(result)}\n`);
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main().catch((err) => {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exitCode = 1;
  });
}
