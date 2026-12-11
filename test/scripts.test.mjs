import assert from "node:assert/strict";
import test from "node:test";

import {
  CAPITOL_SWITCHBOARD,
  formatTable,
  lookupCongress,
  matchLegislators,
  matchStateLegislators,
  normalizeDistrictNumber,
  parseArgs as parseLookupArgs,
  parseCensusResponse,
  parseCsv,
  parseZiplookHtml,
} from "../skills/call-congress/scripts/lookup-congress.mjs";

import {
  CALL_STATES,
  PROVIDERS,
  buildDryRunPlan,
  buildSpokenScript,
  canTransitionState,
  executeCli,
  mulawByteToPcm16,
  mulawToPcm16,
  parseArgs as parseCallArgs,
  pcm16SampleToMulaw,
  pcm16ToMulaw,
  resamplePcm16,
  validateCallConfig,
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

test("lookup-congress parses single-district ziplook HTML and matches rep + senators", () => {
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
  assert.equal(matched.representatives[0].districtOffices[0].phone, "804-486-1840");
  assert.equal(matched.senators.length, 2);
  assert.equal(matched.capitolSwitchboard, CAPITOL_SWITCHBOARD);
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

test("lookup-congress dynamically parses Census Geocoder congressional district keys including DC 98", () => {
  const dcCensus = {
    result: {
      addressMatches: [
        {
          matchedAddress: "1600 PENNSYLVANIA AVE NW, WASHINGTON, DC, 20500",
          geographies: {
            States: [{ STUSAB: "DC" }],
            "120th Congressional Districts": [{ CD120: "98", GEOID: "1198" }],
          },
        },
      ],
    },
  };

  const parsedDc = parseCensusResponse(dcCensus);
  assert.equal(parsedDc.state, "DC");
  assert.equal(parsedDc.district, 0);
  assert.equal(parsedDc.districtCode, "DC00");
  assert.equal(parsedDc.congressLabel, "120th Congressional Districts");

  const futureCensus = {
    result: {
      addressMatches: [
        {
          matchedAddress: "100 MAIN ST, RICHMOND, VA, 23220",
          geographies: {
            States: [{ STUSAB: "VA" }],
            "121st Congressional Districts": [{ CD121: "04", GEOID: "5104" }],
          },
        },
      ],
    },
  };

  const parsedFuture = parseCensusResponse(futureCensus);
  assert.equal(parsedFuture.state, "VA");
  assert.equal(parsedFuture.district, 4);
  assert.equal(parsedFuture.districtCode, "VA04");
  assert.equal(normalizeDistrictNumber("00"), 0);
  assert.equal(normalizeDistrictNumber("98"), 0);
});

test("lookup-congress falls back to ZIP lookup when Census Geocoder returns no match", async () => {
  const mockFetch = async (url) => {
    if (url.includes("legislators-current.json")) {
      return { ok: true, json: async () => FIXTURE_LEGISLATORS };
    }
    if (url.includes("legislators-district-offices.json")) {
      return { ok: true, json: async () => FIXTURE_OFFICES };
    }
    if (url.includes("geocoding.geo.census.gov")) {
      return { ok: true, json: async () => ({ result: { addressMatches: [] } }) };
    }
    if (url.includes("ziplook.house.gov")) {
      return {
        ok: true,
        text: async () => `var districts=["VA04"];`,
      };
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const result = await lookupCongress({
    address: "999 Unknown Rd, Richmond, VA 23220",
    fetchImpl: mockFetch,
  });
  assert.equal(result.source, "house-ziplook");
  assert.equal(result.state, "VA");
  assert.equal(result.representatives[0].name, "Jennifer L. McClellan");
  assert.match(result.note, /Fell back to 5-digit ZIP lookup/);
});

const FIXTURE_VA_OPENSTATES_CSV = [
  "id,name,current_party,current_district,current_chamber,email,links,capitol_address,capitol_voice,district_address,district_voice",
  'ocd-person/va-78,Betsy Carr,Democratic,78,lower,delbcarr@house.virginia.gov,"https://example.org/betsy;https://house.vga.virginia.gov/members/H0212","900 E. Main St., Richmond, VA 23219",804-698-1078,,',
  'ocd-person/va-14,Lamont Bagby,Democratic,14,upper,lbagby@senate.virginia.gov,https://apps.senate.virginia.gov/Senator/memberpage.php?id=S114,,804-698-7514,"1000 Bank St, Richmond, VA 23219",804-555-0114',
  'ocd-person/va-99,Other Member,Republican,99,lower,other@house.virginia.gov,https://house.vga.virginia.gov/members/H0999,,,,',
].join("\n");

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

test("lookup-congress extracts federal House plus State House and State Senate with leading-zero normalization", async () => {
  const vaCensus = {
    result: {
      addressMatches: [
        {
          matchedAddress: "1000 BANK ST, RICHMOND, VA, 23219",
          geographies: {
            States: [{ STUSAB: "VA" }],
            "120th Congressional Districts": [{ CD120: "04", GEOID: "5104" }],
            "2026 State Legislative Districts - Lower": [{ SLDLST: "078", GEOID: "51078" }],
            "2026 State Legislative Districts - Upper": [{ SLDUST: "014", GEOID: "51014" }],
          },
        },
      ],
    },
  };

  const parsedCensus = parseCensusResponse(vaCensus);
  assert.equal(parsedCensus.state, "VA");
  assert.equal(parsedCensus.districtCode, "VA04");
  assert.deepEqual(parsedCensus.stateDistricts, { lower: "78", upper: "14" });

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
    title: "State Rep.",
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

  assert.equal(result.stateSenators.length, 1);
  assert.equal(result.stateSenators[0].name, "Lamont Bagby");
  assert.equal(result.stateSenators[0].chamber, "state-senate");
  assert.equal(result.stateSenators[0].title, "State Sen.");
  assert.equal(result.stateSenators[0].email, "lbagby@senate.virginia.gov");
  assert.equal(result.stateSenators[0].phone, "804-698-7514");
  assert.equal(result.stateSenators[0].office, "1000 Bank St, Richmond, VA 23219");

  const table = formatTable(result);
  assert.match(table, /U\.S\. House of Representatives/);
  assert.match(table, /U\.S\. Senate/);
  assert.match(table, /State House of Representatives/);
  assert.match(table, /Email:\s+delbcarr@house\.virginia\.gov/);
  assert.match(table, /State Senate/);

  // Alphanumeric state district exact match (e.g. MA / NH / VT)
  const alphaMatched = matchStateLegislators({
    state: "MA",
    stateDistricts: { lower: "14th Suffolk", upper: "Norfolk and Suffolk" },
    rows: [
      {
        id: "ocd-person/ma-1",
        name: "Rob Consalvo",
        current_party: "Democratic",
        current_district: "14th Suffolk",
        current_chamber: "lower",
        email: "rob.consalvo@mahouse.gov",
        links: "https://malegislature.gov/Legislators/Profile/R_C1",
      },
    ],
  });
  assert.equal(alphaMatched.stateRepresentatives.length, 1);
  assert.equal(alphaMatched.stateRepresentatives[0].district, "14th Suffolk");
});

test("lookup-congress degrades gracefully when OpenStates fetch fails", async () => {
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
    if (url.includes("data.openstates.org")) {
      return { ok: false, status: 503, text: async () => "Service Unavailable" };
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const result = await lookupCongress({
    address: "1000 Bank St, Richmond, VA 23219",
    fetchImpl: mockFetch,
  });

  assert.equal(result.representatives.length, 1);
  assert.equal(result.senators.length, 2);
  assert.deepEqual(result.stateRepresentatives, []);
  assert.deepEqual(result.stateSenators, []);
  assert.match(result.note, /State legislative lookup unavailable/);
});

test("lookup-congress supports --chamber house and --chamber state-house filtering", async () => {
  const houseArgs = parseLookupArgs(["--zip", "23220", "--chamber", "house"]);
  assert.equal(houseArgs.chamber, "house");

  const stateHouseArgs = parseLookupArgs([
    "--address=1000 Bank St, Richmond, VA 23219",
    "--chamber=state-house",
  ]);
  assert.equal(stateHouseArgs.chamber, "state-house");

  assert.throws(
    () => parseLookupArgs(["--zip", "23220", "--chamber", "invalid"]),
    /Invalid --chamber value/,
  );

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
    if (url.includes("ziplook.house.gov")) {
      return { ok: true, text: async () => `var districts=["VA04"];` };
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const houseOnly = await lookupCongress({
    zip: "23220",
    chamber: "house",
    fetchImpl: mockFetch,
  });
  assert.equal(houseOnly.representatives.length, 1);
  assert.equal(houseOnly.senators.length, 0);
  assert.equal(houseOnly.stateRepresentatives.length, 0);
  assert.equal(houseOnly.stateSenators.length, 0);
  const houseTable = formatTable(houseOnly);
  assert.match(houseTable, /U\.S\. House of Representatives/);
  assert.doesNotMatch(houseTable, /U\.S\. Senate/);
  assert.match(houseTable, /Pass --address/);

  const stateHouseOnly = await lookupCongress({
    address: "1000 Bank St, Richmond, VA 23219",
    chamber: "state-house",
    fetchImpl: mockFetch,
  });
  assert.equal(stateHouseOnly.representatives.length, 0);
  assert.equal(stateHouseOnly.senators.length, 0);
  assert.equal(stateHouseOnly.stateRepresentatives.length, 1);
  assert.equal(stateHouseOnly.stateRepresentatives[0].name, "Betsy Carr");
  assert.equal(stateHouseOnly.stateSenators.length, 0);
  const stateHouseTable = formatTable(stateHouseOnly);
  assert.match(stateHouseTable, /State House of Representatives/);
  assert.doesNotMatch(stateHouseTable, /U\.S\. House of Representatives/);
  assert.doesNotMatch(stateHouseTable, /State Senate/);
});

test("call-congress parses CLI arguments and enforces CALL_STATES invariants", () => {
  const args = parseCallArgs([
    "--provider",
    "twilio-openai",
    "--mode",
    "warm-transfer",
    "--to",
    "(202) 225-6365",
    "--user-phone",
    "804-555-0199",
    "--rep",
    "Rep. Jennifer McClellan",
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
    "--port",
    "9090",
    "--dry-run",
  ]);

  assert.equal(args.provider, "twilio-openai");
  assert.equal(args.mode, "warm-transfer");
  assert.equal(args.maxHoldMinutes, 12);
  assert.equal(args.port, 9090);
  assert.equal(args.dryRun, true);
  assert.equal(args.confirmScript, false);

  assert.equal(CALL_STATES.HOLD_WAIT.allowSpeech, false);
  assert.equal(CALL_STATES.LIVE_STAFFER.allowSpeech, true);
  assert.equal(canTransitionState("HOLD_WAIT", "LIVE_STAFFER"), true);
  assert.equal(canTransitionState("COMPLETED", "DIALING"), false);
});

test("call-congress safety gate blocks live calls without --confirm-script and validates fields", async () => {
  const baseArgs = [
    "--to",
    "202-225-6365",
    "--name",
    "Jane Doe",
    "--location",
    "Richmond, VA 23220",
    "--message",
    "Please support H.R. 1234.",
  ];

  const missingCheck = validateCallConfig(parseCallArgs(["--to", "202-225-6365"]));
  assert.equal(missingCheck.ok, false);
  assert.equal(missingCheck.canDialLive, false);

  const warmMissingPhone = validateCallConfig(
    parseCallArgs([...baseArgs, "--mode", "warm-transfer", "--confirm-script"]),
  );
  assert.equal(warmMissingPhone.ok, false);
  assert.ok(warmMissingPhone.errors.some((e) => e.includes("--user-phone")));

  const noConfirmResult = await executeCli(baseArgs);
  assert.equal(noConfirmResult.exitCode, 0);
  assert.equal(noConfirmResult.plan.dryRun, true);
  assert.match(noConfirmResult.plan.reason, /--confirm-script not passed/);
});

test("call-congress produces valid dry-run payloads for all providers and both modes", () => {
  const providers = Object.keys(PROVIDERS);
  assert.deepEqual(providers, ["vapi", "twilio-openai", "twilio-gemini"]);

  for (const provider of providers) {
    for (const mode of ["deliver", "warm-transfer"]) {
      const argv = [
        "--provider",
        provider,
        "--mode",
        mode,
        "--to",
        "+12022256365",
        "--rep",
        "Rep. Jennifer McClellan",
        "--name",
        "Jane Doe",
        "--location",
        "Richmond, VA 23220",
        "--topic",
        "H.R. 1234",
        "--message",
        "Please vote yes on H.R. 1234.",
        "--public-url",
        "https://example.ngrok-free.app",
        "--dry-run",
      ];
      if (mode === "warm-transfer") {
        argv.push("--user-phone", "+18045550199");
      }

      const config = parseCallArgs(argv);
      const validation = validateCallConfig(config);
      assert.equal(validation.ok, true, `${provider}/${mode}: ${validation.errors.join("; ")}`);
      assert.equal(validation.canDialLive, false);

      const plan = buildDryRunPlan(config, {});
      assert.equal(plan.dryRun, true);
      assert.equal(plan.provider, provider);
      assert.equal(plan.mode, mode);
      assert.match(plan.spokenScript, /AI assistant calling on behalf of Jane Doe/);

      if (provider === "vapi") {
        const tools = plan.providerPayload.body.assistant.model.tools.map((t) => t.type);
        assert.ok(tools.includes("dtmf"));
        assert.ok(tools.includes("endCall"));
        assert.equal(tools.includes("transferCall"), mode === "warm-transfer");
      } else if (provider === "twilio-openai") {
        assert.match(plan.providerPayload.twiml, /wss:\/\/example\.ngrok-free\.app\/media-stream/);
        assert.equal(plan.providerPayload.sessionUpdate.session.input_audio_format, "g711_ulaw");
        assert.match(
          plan.providerPayload.sessionUpdate.session.instructions,
          /If a voicemail greeting answers, wait for the beep, speak: "Hello, I am an AI assistant calling on behalf of Jane Doe, a constituent from Richmond, VA 23220\. Please vote yes on H\.R\. 1234\./,
        );
        const toolNames = plan.providerPayload.sessionUpdate.session.tools.map((t) => t.name);
        assert.ok(toolNames.includes("send_dtmf"));
        assert.equal(toolNames.includes("transfer_to_user"), mode === "warm-transfer");
      } else if (provider === "twilio-gemini") {
        assert.match(plan.providerPayload.twiml, /wss:\/\/example\.ngrok-free\.app\/media-stream/);
        const decls = plan.providerPayload.setupMessage.setup.tools[0].functionDeclarations.map(
          (d) => d.name,
        );
        assert.ok(decls.includes("send_dtmf"));
        assert.equal(decls.includes("transfer_to_user"), mode === "warm-transfer");
      }
    }
  }

  const spokenDeliver = buildSpokenScript({
    name: "Jane Doe",
    location: "Richmond, VA 23220",
    mode: "deliver",
    message: "Please support H.R. 1234.",
  });
  assert.match(spokenDeliver, /Please support H\.R\. 1234\./);
});

test("call-congress pure-JS mu-law <-> PCM16 codec and resampler round-trip cleanly", () => {
  assert.equal(mulawByteToPcm16(pcm16SampleToMulaw(0)), 0);

  const testSamples = [-24000, -8000, -1000, -100, 0, 100, 1000, 8000, 24000];
  const pcmIn = Buffer.alloc(testSamples.length * 2);
  testSamples.forEach((s, i) => pcmIn.writeInt16LE(s, i * 2));

  const encoded = pcm16ToMulaw(pcmIn);
  assert.equal(encoded.length, testSamples.length);

  const decoded = mulawToPcm16(encoded);
  assert.equal(decoded.length, pcmIn.length);

  testSamples.forEach((orig, i) => {
    const roundTripped = decoded.readInt16LE(i * 2);
    const maxErr = Math.max(24, Math.abs(orig) * 0.05);
    assert.ok(
      Math.abs(roundTripped - orig) <= maxErr,
      `Sample ${orig} decoded as ${roundTripped} (err > ${maxErr})`,
    );
  });

  const up = resamplePcm16(pcmIn, 8000, 16000);
  assert.equal(up.length, pcmIn.length * 2);
  const down = resamplePcm16(up, 16000, 8000);
  assert.equal(down.length, pcmIn.length);
});
