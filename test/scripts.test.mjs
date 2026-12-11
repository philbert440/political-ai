import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  CAPITOL_SWITCHBOARD,
  extractZip,
  formatTable,
  getSittingCongressNumber,
  getStateLowerTitle,
  lookupCongress,
  matchLegislators,
  matchStateLegislators,
  normalizeDistrictNumber,
  parseArgs as parseLookupArgs,
  parseCensusResponse,
  parseCsv,
  parseZiplookHtml,
  selectOfficialWebsite,
} from "../skills/call-congress/scripts/lookup-congress.mjs";

import {
  CALL_STATES,
  PROVIDERS,
  TRANSCRIPTION_DISCLOSURE,
  buildDryRunPlan,
  buildSpokenScript,
  buildSystemPrompt,
  canTransitionState,
  executeCli,
  normalizePhone,
  parseArgs as parseCallArgs,
  validateCallConfig,
  verifyPhoneAgainstLookup,
} from "../skills/call-congress/scripts/call-congress.mjs";

const FIXTURE_LEGISLATORS = [
  {
    id: { bioguide: "M001227" },
    name: { first: "Jennifer", last: "McClellan", official_full: "Jennifer L. McClellan" },
    terms: [
      {
        type: "rep",
        state: "VA",
        district: 4,
        party: "Democrat",
        url: "https://mcclellan.house.gov",
        phone: "202-225-6365",
        office: "1628 Longworth House Office Building",
      },
    ],
  },
  {
    id: { bioguide: "S001230" },
    name: { first: "Suhas", last: "Subramanyam", official_full: "Suhas Subramanyam" },
    terms: [
      {
        type: "rep",
        state: "VA",
        district: 10,
        party: "Democrat",
        url: "https://subramanyam.house.gov",
        phone: "202-225-5136",
        office: "1009 Longworth House Office Building",
      },
    ],
  },
  {
    id: { bioguide: "W001231" },
    name: { first: "James", last: "Walkinshaw", official_full: "James R. Walkinshaw" },
    terms: [
      {
        type: "rep",
        state: "VA",
        district: 11,
        party: "Democrat",
        url: "https://walkinshaw.house.gov",
        phone: "202-225-1492",
        office: "2265 Rayburn House Office Building",
      },
    ],
  },
  {
    id: { bioguide: "W000805" },
    name: { first: "Mark", last: "Warner", official_full: "Mark R. Warner" },
    terms: [
      {
        type: "sen",
        state: "VA",
        party: "Democrat",
        url: "https://www.warner.senate.gov",
        contact_form: "https://www.warner.senate.gov/public/index.cfm?p=Contact",
        phone: "202-224-2023",
        office: "703 Hart Senate Office Building",
      },
    ],
  },
  {
    id: { bioguide: "K000384" },
    name: { first: "Tim", last: "Kaine", official_full: "Tim Kaine" },
    terms: [
      {
        type: "sen",
        state: "VA",
        party: "Democrat",
        url: "https://www.kaine.senate.gov",
        contact_form: "https://www.kaine.senate.gov/contact",
        phone: "202-224-4024",
        office: "231 Russell Senate Office Building",
      },
    ],
  },
  {
    id: { bioguide: "D000399" },
    name: { first: "Lloyd", last: "Doggett", official_full: "Lloyd Doggett" },
    terms: [
      {
        type: "rep",
        state: "TX",
        district: 37,
        party: "Democrat",
        url: "https://doggett.house.gov",
        phone: "202-225-4865",
        office: "2307 Rayburn House Office Building",
      },
    ],
  },
  {
    id: { bioguide: "M001157" },
    name: { first: "Michael", last: "McCaul", official_full: "Michael T. McCaul" },
    terms: [
      {
        type: "rep",
        state: "TX",
        district: 10,
        party: "Republican",
        url: "https://mccaul.house.gov",
        phone: "202-225-2401",
        office: "2300 Rayburn House Office Building",
      },
    ],
  },
  {
    id: { bioguide: "N000147" },
    name: { first: "Eleanor", last: "Norton", official_full: "Eleanor Holmes Norton" },
    terms: [
      {
        type: "rep",
        state: "DC",
        district: 0,
        party: "Democrat",
        url: "https://norton.house.gov",
        phone: "202-225-8050",
        office: "2136 Rayburn House Office Building",
      },
    ],
  },
];

const FIXTURE_OFFICES = [
  {
    id: { bioguide: "M001227" },
    offices: [
      {
        city: "Richmond",
        state: "VA",
        zip: "23219",
        address: "11 S. 12th St.",
        suite: "Suite 400",
        phone: "804-486-1840",
      },
    ],
  },
];

const FIXTURE_VA_OPENSTATES_CSV = [
  "id,name,current_party,current_district,current_chamber,email,links,capitol_address,capitol_voice,district_address,district_voice",
  'ocd-person/va-78,Betsy Carr,Democratic,78,lower,delbcarr@house.virginia.gov,"https://example.org/betsy;https://house.vga.virginia.gov/members/H0212","900 E. Main St., Richmond, VA 23219",804-698-1078,,',
  'ocd-person/va-14,Lamont Bagby,Democratic,14,upper,lbagby@senate.virginia.gov,https://apps.senate.virginia.gov/Senator/memberpage.php?id=S114,,804-698-7514,"1000 Bank St, Richmond, VA 23219",804-555-0114',
  'ocd-person/va-99,Other Member,Republican,99,lower,other@house.virginia.gov,https://campaign-only.example.com,,,,',
].join("\n");

test("getSittingCongressNumber handles Jan 3 seating boundary accurately", () => {
  assert.equal(getSittingCongressNumber(new Date("2026-12-11T12:00:00Z")), 119);
  assert.equal(getSittingCongressNumber(new Date("2027-01-02T12:00:00Z")), 119);
  assert.equal(getSittingCongressNumber(new Date("2027-01-03T12:00:00Z")), 120);
  assert.equal(getSittingCongressNumber(new Date("2025-01-02T12:00:00Z")), 118);
  assert.equal(getSittingCongressNumber(new Date("2025-01-03T12:00:00Z")), 119);
});

test("lookup-congress falls back to ACS2024_Current for sitting Congress while keeping 2026 state districts", async () => {
  const currentCensus = {
    result: {
      addressMatches: [
        {
          matchedAddress: "301 W 2ND ST, AUSTIN, TX, 78701",
          geographies: {
            States: [{ STUSAB: "TX" }],
            "120th Congressional Districts": [{ CD120: "10", GEOID: "4810" }],
            "2026 State Legislative Districts - Lower": [{ BASENAME: "49", SLDL: "049" }],
            "2026 State Legislative Districts - Upper": [{ BASENAME: "14", SLDU: "014" }],
          },
        },
      ],
    },
  };
  const sittingCensus = {
    result: {
      addressMatches: [
        {
          matchedAddress: "301 W 2ND ST, AUSTIN, TX, 78701",
          geographies: {
            States: [{ STUSAB: "TX" }],
            "119th Congressional Districts": [{ CD119: "37", GEOID: "4837" }],
            "2024 State Legislative Districts - Lower": [{ BASENAME: "99", SLDL: "099" }],
            "2024 State Legislative Districts - Upper": [{ BASENAME: "99", SLDU: "099" }],
          },
        },
      ],
    },
  };

  const seenUrls = [];
  const mockFetch = async (url) => {
    seenUrls.push(url);
    if (url.includes("legislators-current.json")) {
      return { ok: true, json: async () => FIXTURE_LEGISLATORS };
    }
    if (url.includes("legislators-district-offices.json")) {
      return { ok: true, json: async () => FIXTURE_OFFICES };
    }
    if (url.includes("vintage=Current_Current")) {
      return { ok: true, json: async () => currentCensus };
    }
    if (url.includes("vintage=ACS2024_Current")) {
      return { ok: true, json: async () => sittingCensus };
    }
    if (url.includes("data.openstates.org/people/current/tx.csv")) {
      return {
        ok: true,
        text: async () =>
          "id,name,current_party,current_district,current_chamber,email,links,capitol_address,capitol_voice,district_address,district_voice\n" +
          "ocd-person/tx-49,Gina Hinojosa,Democratic,49,lower,gina@house.texas.gov,https://house.texas.gov/members/3360,,512-463-0668,,\n",
      };
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const result = await lookupCongress({
    address: "301 W 2nd St, Austin, TX 78701",
    fetchImpl: mockFetch,
    now: new Date("2026-12-11T12:00:00Z"),
  });

  assert.ok(seenUrls.some((u) => u.includes("vintage=Current_Current")));
  assert.ok(seenUrls.some((u) => u.includes("vintage=ACS2024_Current")));
  assert.deepEqual(result.districts, ["TX37"]);
  assert.equal(result.congressLabel, "119th Congressional Districts");
  assert.equal(result.representatives[0].name, "Lloyd Doggett");
  assert.deepEqual(result.stateDistricts, { lower: "49", upper: "14" });
  assert.equal(result.stateRepresentatives[0].name, "Gina Hinojosa");
});

test("extractZip ignores 5-digit street numbers and prefers state-adjacent or trailing ZIP", () => {
  assert.equal(extractZip("12345 Oak Rd, Fairfax, VA 22030"), "22030");
  assert.equal(extractZip("10001 Main St, Fairfax, VA 22030-1234"), "22030");
  assert.equal(extractZip("10001 Main St, Richmond, VA"), null);
  assert.equal(extractZip("1000 BANK ST, RICHMOND, VA, 23219"), "23219");
  assert.equal(extractZip("23220"), "23220");
  assert.equal(extractZip("23220-4102"), "23220");
  assert.equal(extractZip(""), null);
});

test("lookup-congress parses single-district ziplook HTML and keeps guessed contact URL separate", () => {
  const html = `<html><script>var districts=["VA04"];</script>
    <a href="https://mcclellan.house.gov/">Rep. Jennifer McClellan</a>
    <a href="https://www.house.gov/">House</a></html>`;

  const parsed = parseZiplookHtml(html);
  assert.deepEqual(parsed.districts, ["VA04"]);
  assert.deepEqual(parsed.houseHosts, ["mcclellan.house.gov"]);
  assert.equal(parsed.multipleDistricts, false);

  const matched = matchLegislators({
    districts: parsed.districts,
    houseHosts: parsed.houseHosts,
    multipleDistricts: parsed.multipleDistricts,
    legislators: FIXTURE_LEGISLATORS,
    districtOffices: FIXTURE_OFFICES,
  });

  assert.equal(matched.state, "VA");
  assert.equal(matched.multipleDistricts, false);
  assert.equal(matched.representatives.length, 1);
  assert.equal(matched.representatives[0].name, "Jennifer L. McClellan");
  assert.equal(matched.representatives[0].contactForm, "");
  assert.equal(
    matched.representatives[0].guessedContactUrl,
    "https://mcclellan.house.gov/contact",
  );
  assert.equal(matched.representatives[0].districtOffices[0].phone, "804-486-1840");
  assert.equal(matched.senators.length, 2);
  assert.equal(
    matched.senators[0].contactForm,
    "https://www.warner.senate.gov/public/index.cfm?p=Contact",
  );
  assert.equal(matched.capitolSwitchboard, CAPITOL_SWITCHBOARD);

  const table = formatTable({ ...matched, chamber: "all" });
  assert.match(table, /https:\/\/mcclellan\.house\.gov\/contact \(guessed\)/);
  assert.match(table, /Contact Form: https:\/\/www\.warner\.senate\.gov\/public\/index\.cfm\?p=Contact\n/);
});

test("lookup-congress handles split-district ziplook overlap HTML without districts array", () => {
  const html = `<html><body>
    <p>The ZIP code 22030 overlaps multiple congressional districts.</p>
    <a href="https://ziplook.house.gov/">Search again</a>
    <a href="https://subramanyam.house.gov/">Suhas Subramanyam</a>
    <a href="https://walkinshaw.house.gov/">James Walkinshaw</a>
    <a href="https://www.house.gov/">U.S. House</a>
  </body></html>`;

  const parsed = parseZiplookHtml(html);
  assert.deepEqual(parsed.districts, []);
  assert.deepEqual(parsed.houseHosts, [
    "subramanyam.house.gov",
    "walkinshaw.house.gov",
  ]);
  assert.equal(parsed.multipleDistricts, true);

  const matched = matchLegislators({
    districts: parsed.districts,
    houseHosts: parsed.houseHosts,
    multipleDistricts: parsed.multipleDistricts,
    legislators: FIXTURE_LEGISLATORS,
    districtOffices: FIXTURE_OFFICES,
  });

  assert.equal(matched.state, "VA");
  assert.equal(matched.multipleDistricts, true);
  assert.deepEqual(matched.districts, ["VA10", "VA11"]);
  assert.equal(matched.representatives.length, 2);
  assert.equal(matched.senators.length, 2);
});

test("lookup-congress rejects 'not defined' / 'ZZZ' state districts and matches D.C. Ward 2", () => {
  const dcCensus = {
    result: {
      addressMatches: [
        {
          matchedAddress: "1600 PENNSYLVANIA AVE NW, WASHINGTON, DC, 20500",
          geographies: {
            States: [{ STUSAB: "DC" }],
            "120th Congressional Districts": [{ CD120: "98", GEOID: "1198" }],
            "2026 State Legislative Districts - Lower": [
              {
                BASENAME: "State House Districts not defined",
                SLDL: "ZZZ",
                NAME: "State Legislative District (Lower Chamber) not defined",
                GEOID: "11ZZZ",
              },
            ],
            "2026 State Legislative Districts - Upper": [
              { BASENAME: "2", SLDU: "002", NAME: "Ward 2", GEOID: "11002" },
            ],
          },
        },
      ],
    },
  };

  const parsedDc = parseCensusResponse(dcCensus);
  assert.equal(parsedDc.state, "DC");
  assert.equal(parsedDc.district, 0);
  assert.equal(parsedDc.districtCode, "DC00");
  assert.equal(parsedDc.congressNumber, 120);
  assert.deepEqual(parsedDc.stateDistricts, { lower: null, upper: "2" });

  const dcMatched = matchStateLegislators({
    state: "DC",
    stateDistricts: parsedDc.stateDistricts,
    rows: [
      {
        id: "ocd-person/dc-ward-2",
        name: "Brooke Pinto",
        current_party: "Democratic",
        current_district: "Ward 2",
        current_chamber: "legislature",
        email: "bpinto@dccouncil.gov",
        links: "https://dccouncil.gov/council/ward-2-councilmember-brooke-pinto/",
      },
    ],
  });
  assert.equal(dcMatched.stateRepresentatives.length, 0);
  assert.equal(dcMatched.stateSenators.length, 1);
  assert.equal(dcMatched.stateSenators[0].name, "Brooke Pinto");
  assert.equal(dcMatched.stateSenators[0].district, "Ward 2");

  assert.equal(normalizeDistrictNumber("00"), 0);
  assert.equal(normalizeDistrictNumber("98"), 0);
});

test("lookup-congress falls back to ZIP on Census error or no match and flags geocoder ZIP mismatch", async () => {
  const mockErrorFetch = async (url) => {
    if (url.includes("legislators-current.json")) {
      return { ok: true, json: async () => FIXTURE_LEGISLATORS };
    }
    if (url.includes("legislators-district-offices.json")) {
      return { ok: true, json: async () => FIXTURE_OFFICES };
    }
    if (url.includes("geocoding.geo.census.gov")) {
      return { ok: false, status: 503, json: async () => ({}) };
    }
    if (url.includes("ziplook.house.gov")) {
      return {
        ok: true,
        text: async () => `var districts=["VA04"];`,
      };
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const fallbackRes = await lookupCongress({
    address: "999 Unknown Rd, Richmond, VA 23220",
    fetchImpl: mockErrorFetch,
  });
  assert.equal(fallbackRes.source, "house-ziplook");
  assert.equal(fallbackRes.state, "VA");
  assert.equal(fallbackRes.representatives[0].name, "Jennifer L. McClellan");
  assert.match(fallbackRes.note, /Fell back to 5-digit ZIP lookup for 23220/);

  const mismatchedCensus = {
    result: {
      addressMatches: [
        {
          matchedAddress: "1000 BANK ST, RICHMOND, VA, 23219",
          geographies: {
            States: [{ STUSAB: "VA" }],
            "119th Congressional Districts": [{ CD119: "04", GEOID: "5104" }],
          },
        },
      ],
    },
  };
  const mockMismatchFetch = async (url) => {
    if (url.includes("legislators-current.json")) {
      return { ok: true, json: async () => FIXTURE_LEGISLATORS };
    }
    if (url.includes("legislators-district-offices.json")) {
      return { ok: true, json: async () => FIXTURE_OFFICES };
    }
    if (url.includes("geocoding.geo.census.gov")) {
      return { ok: true, json: async () => mismatchedCensus };
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const mismatchRes = await lookupCongress({
    address: "1000 Bank St, Richmond, VA 23220",
    chamber: "federal",
    fetchImpl: mockMismatchFetch,
    now: new Date("2026-12-11T12:00:00Z"),
  });
  assert.match(mismatchRes.note, /matched ZIP 23219 instead of input ZIP 23220/);
});

test("lookup-congress parseCsv handles quoted commas and escaped double quotes", () => {
  const csv = [
    "id,name,district_address,notes",
    'ocd-person/ca-1,"Jane ""Jay"" Doe","7575 Metropolitan Drive Suite 100, San Diego, CA 92108","Office, Suite ""A"""',
    "ocd-person/ca-2,John Smith,123 Main St,Plain",
  ].join("\r\n");

  const rows = parseCsv(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, "ocd-person/ca-1");
  assert.equal(rows[0].name, 'Jane "Jay" Doe');
  assert.equal(
    rows[0].district_address,
    "7575 Metropolitan Drive Suite 100, San Diego, CA 92108",
  );
  assert.equal(rows[0].notes, 'Office, Suite "A"');
  assert.equal(rows[1].name, "John Smith");
  assert.equal(rows[1].district_address, "123 Main St");
});

test("lookup-congress extracts federal + state legislators with honest titles, URLs, and Published Email label", async () => {
  const vaCensus = {
    result: {
      addressMatches: [
        {
          matchedAddress: "1000 BANK ST, RICHMOND, VA, 23219",
          geographies: {
            States: [{ STUSAB: "VA" }],
            "119th Congressional Districts": [{ CD119: "04", GEOID: "5104" }],
            "2026 State Legislative Districts - Lower": [{ SLDLST: "078", GEOID: "51078" }],
            "2026 State Legislative Districts - Upper": [{ SLDUST: "014", GEOID: "51014" }],
          },
        },
      ],
    },
  };

  const mockFetch = async (url) => {
    if (url.includes("legislators-current.json")) {
      return { ok: true, json: async () => FIXTURE_LEGISLATORS };
    }
    if (url.includes("legislators-district-offices.json")) {
      return { ok: true, json: async () => FIXTURE_OFFICES };
    }
    if (url.includes("geocoding.geo.census.gov")) {
      return { ok: true, json: async () => vaCensus };
    }
    if (url.includes("data.openstates.org/people/current/va.csv")) {
      return { ok: true, text: async () => FIXTURE_VA_OPENSTATES_CSV };
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const result = await lookupCongress({
    address: "1000 Bank St, Richmond, VA 23219",
    fetchImpl: mockFetch,
    now: new Date("2026-12-11T12:00:00Z"),
  });

  assert.equal(result.representatives.length, 1);
  assert.equal(result.representatives[0].name, "Jennifer L. McClellan");
  assert.equal(result.senators.length, 2);
  assert.deepEqual(result.stateDistricts, { lower: "78", upper: "14" });

  assert.equal(result.stateRepresentatives.length, 1);
  assert.deepEqual(result.stateRepresentatives[0], {
    id: "ocd-person/va-78",
    level: "state",
    chamber: "state-house",
    title: "State Del.",
    name: "Betsy Carr",
    party: "Democratic",
    state: "VA",
    district: "78",
    email: "delbcarr@house.virginia.gov",
    phone: "804-698-1078",
    office: "900 E. Main St., Richmond, VA 23219",
    website: "https://house.vga.virginia.gov/members/H0212",
    contactForm: "https://house.vga.virginia.gov/members/H0212",
  });

  assert.equal(getStateLowerTitle("VA"), "State Del.");
  assert.equal(getStateLowerTitle("MD"), "State Del.");
  assert.equal(getStateLowerTitle("WV"), "State Del.");
  assert.equal(getStateLowerTitle("CA"), "Assemblymember");
  assert.equal(getStateLowerTitle("NY"), "Assemblymember");
  assert.equal(getStateLowerTitle("TX"), "State Rep.");

  assert.equal(
    selectOfficialWebsite("https://campaign-site.example.com;https://facebook.com/rep"),
    "",
  );
  assert.equal(
    selectOfficialWebsite("https://campaign-site.example.com;https://www.senate.mn/members/1"),
    "https://www.senate.mn/members/1",
  );

  const table = formatTable(result);
  assert.match(table, /State Del\. Betsy Carr/);
  assert.match(table, /Published Email:\s+delbcarr@house\.virginia\.gov/);
});

test("lookup-congress parseArgs rejects missing flag values and state-only mode skips federal fetch", async () => {
  assert.throws(() => parseLookupArgs(["--zip", "--json"]), /Missing value for --zip/);
  assert.throws(() => parseLookupArgs(["--address", "--json"]), /Missing value for --address/);
  assert.throws(() => parseLookupArgs(["--chamber"]), /Missing value for --chamber/);
  assert.throws(
    () => parseLookupArgs(["--zip", "23220", "--chamber", "invalid"]),
    /Invalid --chamber value/,
  );

  let fetchCalls = 0;
  const neverFetch = async (url) => {
    fetchCalls += 1;
    throw new Error(`Should not fetch ${url}`);
  };

  const zipOnlyState = await lookupCongress({
    zip: "23220",
    chamber: "state",
    fetchImpl: neverFetch,
  });
  assert.equal(fetchCalls, 0);
  assert.match(zipOnlyState.note, /--address/);
  assert.deepEqual(zipOnlyState.stateRepresentatives, []);
  assert.deepEqual(zipOnlyState.stateSenators, []);

  const vaCensus = {
    result: {
      addressMatches: [
        {
          matchedAddress: "1000 BANK ST, RICHMOND, VA, 23219",
          geographies: {
            States: [{ STUSAB: "VA" }],
            "120th Congressional Districts": [{ CD120: "04", GEOID: "5104" }],
            "2026 State Legislative Districts - Lower": [{ BASENAME: "78", SLDL: "078" }],
            "2026 State Legislative Districts - Upper": [{ BASENAME: "14", SLDU: "014" }],
          },
        },
      ],
    },
  };

  const stateOnlyUrls = [];
  const stateOnlyFetch = async (url) => {
    stateOnlyUrls.push(url);
    if (url.includes("geocoding.geo.census.gov")) {
      return { ok: true, json: async () => vaCensus };
    }
    if (url.includes("data.openstates.org/people/current/va.csv")) {
      return { ok: true, text: async () => FIXTURE_VA_OPENSTATES_CSV };
    }
    throw new Error(`Unexpected federal fetch: ${url}`);
  };

  const stateHouseOnly = await lookupCongress({
    address: "1000 Bank St, Richmond, VA 23219",
    chamber: "state-house",
    fetchImpl: stateOnlyFetch,
  });
  assert.ok(!stateOnlyUrls.some((u) => u.includes("legislators-current.json")));
  assert.equal(stateHouseOnly.stateRepresentatives.length, 1);
  assert.equal(stateHouseOnly.stateRepresentatives[0].name, "Betsy Carr");
});

test("call-congress supports only vapi, strips phone extensions, and enforces CALL_STATES invariants", () => {
  assert.deepEqual(Object.keys(PROVIDERS), ["vapi"]);

  assert.equal(normalizePhone("(202) 555-0100 ext. 123"), "+12025550100");
  assert.equal(normalizePhone("202-555-0100 x45"), "+12025550100");
  assert.equal(normalizePhone("+1 (202) 555-0100 Extension 9"), "+12025550100");

  const args = parseCallArgs([
    "--provider",
    "vapi",
    "--mode",
    "warm-transfer",
    "--to",
    "(202) 555-0100 ext. 12",
    "--user-phone",
    "804-555-0199",
    "--rep",
    "Rep. Jane Smith",
    "--name",
    "Jane Doe",
    "--location",
    "Richmond, VA 23220",
    "--topic",
    "H.R. 1234",
    "--message",
    "Please vote yes on H.R. 1234.",
    "--max-hold-minutes",
    "12",
    "--dry-run",
  ]);

  assert.equal(args.provider, "vapi");
  assert.equal(args.mode, "warm-transfer");
  assert.equal(args.maxHoldMinutes, 12);
  assert.equal(args.enableAmd, false);
  assert.equal(args.saveTranscript, false);
  assert.equal(args.dryRun, true);
  assert.equal(args.confirmScript, false);

  assert.equal(CALL_STATES.HOLD_WAIT.allowSpeech, false);
  assert.equal(CALL_STATES.LIVE_STAFFER.allowSpeech, true);
  assert.equal(canTransitionState("HOLD_WAIT", "LIVE_STAFFER"), true);
  assert.equal(canTransitionState("COMPLETED", "DIALING"), false);

  const removedProvider = validateCallConfig(
    parseCallArgs([
      "--provider",
      "twilio-openai",
      "--to",
      "+12025550100",
      "--name",
      "Jane Doe",
      "--location",
      "Richmond, VA 23220",
      "--message",
      "Test",
    ]),
  );
  assert.equal(removedProvider.ok, false);
  assert.ok(removedProvider.errors.some((e) => e.includes("Unsupported provider")));
});

test("call-congress disables AMD by default, supports --enable-amd and --save-transcript", () => {
  const baseArgv = [
    "--provider",
    "vapi",
    "--mode",
    "deliver",
    "--to",
    "+12025550100",
    "--rep",
    "Rep. Jane Smith",
    "--name",
    "Jane Doe",
    "--location",
    "Richmond, VA 23220",
    "--topic",
    "H.R. 1234",
    "--message",
    "Please vote yes on H.R. 1234.",
    "--dry-run",
  ];

  const defaultPlan = buildDryRunPlan(parseCallArgs(baseArgv), {});
  assert.equal(defaultPlan.providerPayload.body.assistant.name, "Political AI Assistant");
  assert.equal(defaultPlan.providerPayload.body.assistant.voicemailDetection, undefined);
  assert.equal(defaultPlan.providerPayload.body.assistant.voicemailMessage, undefined);
  assert.ok(!defaultPlan.spokenScript.includes(TRANSCRIPTION_DISCLOSURE));

  const amdPlan = buildDryRunPlan(parseCallArgs([...baseArgv, "--enable-amd"]), {});
  assert.deepEqual(amdPlan.providerPayload.body.assistant.voicemailDetection, {
    provider: "twilio",
    enabled: true,
  });
  assert.match(amdPlan.providerPayload.body.assistant.voicemailMessage, /Please vote yes/);

  const transcriptConfig = parseCallArgs([...baseArgv, "--save-transcript"]);
  const transcriptPlan = buildDryRunPlan(transcriptConfig, {});
  assert.equal(transcriptPlan.saveTranscript, true);
  assert.ok(transcriptPlan.spokenScript.includes(TRANSCRIPTION_DISCLOSURE));
  assert.ok(buildSystemPrompt(transcriptConfig).includes(TRANSCRIPTION_DISCLOSURE));

  const warmConfig = parseCallArgs([
    ...baseArgv,
    "--mode",
    "warm-transfer",
    "--user-phone",
    "+18045550199",
  ]);
  const warmScript = buildSpokenScript(warmConfig);
  assert.match(warmScript, /May I connect them now\?/);
  assert.match(buildSystemPrompt(warmConfig), /Wait for the office staffer to give permission/);
});

test("call-congress rejects placeholder inputs on live calls and verifies --lookup-json phones", async () => {
  const placeholderName = validateCallConfig(
    parseCallArgs([
      "--to",
      "+12022256365",
      "--name",
      "Your Name",
      "--location",
      "Richmond, VA 23220",
      "--message",
      "Please vote yes on H.R. 1234.",
      "--confirm-script",
    ]),
  );
  assert.equal(placeholderName.ok, false);
  assert.ok(placeholderName.errors.some((e) => e.includes('placeholder --name')));

  const placeholderMessage = validateCallConfig(
    parseCallArgs([
      "--to",
      "+12022256365",
      "--name",
      "Jane Doe",
      "--location",
      "Richmond, VA 23220",
      "--message",
      "[insert message here]",
      "--confirm-script",
    ]),
  );
  assert.equal(placeholderMessage.ok, false);
  assert.ok(placeholderMessage.errors.some((e) => e.includes('placeholder --message')));

  const reserved555 = validateCallConfig(
    parseCallArgs([
      "--to",
      "+12025550100",
      "--name",
      "Jane Doe",
      "--location",
      "Richmond, VA 23220",
      "--message",
      "Please vote yes on H.R. 1234.",
      "--confirm-script",
    ]),
  );
  assert.equal(reserved555.ok, false);
  assert.ok(reserved555.errors.some((e) => e.includes("reserved 555")));

  const lookupPayload = {
    capitolSwitchboard: "(202) 224-3121",
    representatives: [
      {
        name: "Jennifer L. McClellan",
        phone: "202-225-6365",
        districtOffices: [{ city: "Richmond", phone: "804-486-1840" }],
      },
    ],
    senators: [],
    stateRepresentatives: [{ name: "Betsy Carr", phone: "804-698-1078" }],
    stateSenators: [],
  };

  assert.equal(verifyPhoneAgainstLookup("+12022256365", lookupPayload), true);
  assert.equal(verifyPhoneAgainstLookup("804-486-1840", lookupPayload), true);
  assert.equal(verifyPhoneAgainstLookup("804-698-1078", lookupPayload), true);
  assert.equal(verifyPhoneAgainstLookup("+12025550199", lookupPayload), false);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "political-ai-test-"));
  const lookupPath = path.join(tmpDir, "lookup.json");
  await fs.writeFile(lookupPath, JSON.stringify(lookupPayload), "utf8");

  try {
    const matchedRes = await executeCli([
      "--to",
      "202-225-6365",
      "--name",
      "Jane Doe",
      "--location",
      "Richmond, VA 23220",
      "--message",
      "Please support H.R. 1234.",
      "--lookup-json",
      lookupPath,
      "--dry-run",
    ]);
    assert.equal(matchedRes.exitCode, 0);
    assert.equal(matchedRes.plan.to, "+12022256365");

    const mismatchedRes = await executeCli([
      "--to",
      "202-555-0199",
      "--name",
      "Jane Doe",
      "--location",
      "Richmond, VA 23220",
      "--message",
      "Please support H.R. 1234.",
      "--lookup-json",
      lookupPath,
      "--dry-run",
    ]);
    assert.equal(mismatchedRes.exitCode, 1);
    assert.match(mismatchedRes.error, /does not match any office phone number/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
