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

const HELP_TEXT = `Usage: lookup-congress.mjs [--zip <5-digit>] [--address "<street, city, state zip>"] [--json] [--help]

Look up your U.S. House Representative and two U.S. Senators using official
Census Geocoder, House ZIP lookup, and congress-legislators data.

Options:
  --zip <zip>          5-digit U.S. ZIP code (e.g. 23220)
  --address <address>  Full street address (resolves split-district ZIP codes)
  --json               Output strict JSON instead of a readable table
  --help, -h           Show this help message

Examples:
  node lookup-congress.mjs --zip 23220
  node lookup-congress.mjs --zip 22030 --json
  node lookup-congress.mjs --address "1600 Pennsylvania Ave NW, Washington, DC 20500"
`;

export function parseArgs(argv) {
  const args = {
    zip: "",
    address: "",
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
      args.zip = (argv[i + 1] || "").trim();
      i += 1;
    } else if (token.startsWith("--zip=")) {
      args.zip = token.slice("--zip=".length).trim();
    } else if (token === "--address") {
      args.address = (argv[i + 1] || "").trim();
      i += 1;
    } else if (token.startsWith("--address=")) {
      args.address = token.slice("--address=".length).trim();
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  return args;
}

export function extractZip(text) {
  if (!text) return "";
  const match = String(text).match(/\b(\d{5})(?:-\d{4})?\b/);
  return match ? match[1] : "";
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

  const cdFieldKey = Object.keys(cdEntry).find((key) => /^CD\d+$/i.test(key));
  let rawDistrict = cdFieldKey ? cdEntry[cdFieldKey] : "";
  if (!rawDistrict && typeof cdEntry.GEOID === "string" && cdEntry.GEOID.length >= 4) {
    rawDistrict = cdEntry.GEOID.slice(2);
  }
  if (!rawDistrict && cdEntry.BASENAME !== undefined) {
    rawDistrict = cdEntry.BASENAME;
  }

  const districtNumber = normalizeDistrictNumber(rawDistrict);
  return {
    state,
    district: districtNumber,
    districtCode: formatDistrictCode(state, districtNumber),
    matchedAddress: first.matchedAddress || "",
    congressLabel: cdKey,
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
  const contactForm = term.contact_form || (url ? `${url.replace(/\/$/, "")}/contact` : "");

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

async function fetchJson(url, fetchImpl) {
  const res = await fetchImpl(url, {
    headers: { Accept: "application/json", "User-Agent": "contact-congress-cli/1.0" },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.json();
}

async function fetchText(url, fetchImpl) {
  const res = await fetchImpl(url, {
    headers: { "User-Agent": "contact-congress-cli/1.0" },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.text();
}

export async function lookupCongress({
  zip = "",
  address = "",
  fetchImpl = globalThis.fetch,
}) {
  const cleanAddress = String(address || "").trim();
  const cleanZip = extractZip(zip) || extractZip(cleanAddress);

  if (!cleanAddress && !cleanZip) {
    throw new Error("Provide either --zip <5-digit> or --address <full address>.");
  }

  let source = "";
  let matchedAddress = "";
  let congressLabel = "";
  let state = "";
  let districts = [];
  let houseHosts = [];
  let multipleDistricts = false;
  let note = "";

  const [legislators, districtOffices] = await Promise.all([
    fetchJson(LEGISLATORS_CURRENT_URL, fetchImpl),
    fetchJson(DISTRICT_OFFICES_URL, fetchImpl).catch(() => []),
  ]);

  if (cleanAddress) {
    const censusUrl =
      `${CENSUS_GEOCODER_URL}?address=${encodeURIComponent(cleanAddress)}` +
      `&benchmark=Public_AR_Current&vintage=Current_Current&format=json`;
    const censusData = await fetchJson(censusUrl, fetchImpl);
    const parsed = parseCensusResponse(censusData);

    if (parsed) {
      source = "census-geocoder";
      state = parsed.state;
      districts = [parsed.districtCode];
      matchedAddress = parsed.matchedAddress;
      congressLabel = parsed.congressLabel;
    } else if (cleanZip) {
      note =
        "Census Geocoder returned no exact address match. Fell back to 5-digit ZIP lookup.";
    } else {
      throw new Error(
        `Census Geocoder found no match for "${cleanAddress}". Include a 5-digit ZIP code or check the street address.`,
      );
    }
  }

  if (!source && cleanZip) {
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
    if (multipleDistricts && !note) {
      note =
        "This ZIP code spans multiple Congressional districts. Pass --address with a full street address to identify the exact House Representative.";
    }
  }

  const matched = matchLegislators({
    state,
    districts,
    houseHosts,
    multipleDistricts,
    legislators,
    districtOffices,
  });

  return {
    query: {
      address: cleanAddress || null,
      zip: cleanZip || null,
    },
    source,
    matchedAddress: matchedAddress || null,
    congressLabel: congressLabel || null,
    note: note || null,
    ...matched,
  };
}

export function formatTable(result) {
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
  lines.push(`Capitol Switchboard: ${result.capitolSwitchboard}`);
  if (result.note) {
    lines.push(`Note: ${result.note}`);
  }

  const formatMember = (m) => {
    const districtPart =
      m.chamber === "house" ? ` (${m.districtCode})` : ` (${m.state})`;
    lines.push("");
    lines.push(`${m.title} ${m.name} [${m.party}]${districtPart}`);
    lines.push(`  DC Phone:     ${m.phone || "N/A"}`);
    lines.push(`  DC Office:    ${m.office || "N/A"}`);
    lines.push(`  Contact Form: ${m.contactForm || m.url || "N/A"}`);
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

  lines.push("");
  lines.push("U.S. House");
  lines.push("----------");
  if (result.representatives.length === 0) {
    lines.push("  None matched.");
  } else {
    result.representatives.forEach(formatMember);
  }

  lines.push("");
  lines.push("U.S. Senate");
  lines.push("-----------");
  if (result.senators.length === 0) {
    lines.push(
      result.state === "DC"
        ? "  District of Columbia has no voting U.S. Senators."
        : "  None matched.",
    );
  } else {
    result.senators.forEach(formatMember);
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
