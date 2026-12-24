import path from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPostgres, createPostgresDb } from "@/lib/server/db";
import { BUILT_IN_ARRAYS, parseArray, serializeArray, withArrayTypes } from "@/lib/server/postgres-arrays";
import { createTestDb } from "./helpers/test-db";

/**
 * The array types lib/server/postgres-arrays.ts registers must behave as the
 * ones postgres.js looks up by itself (`fetch_types`), and cover the schema.
 */

const DECLARED = new Set(BUILT_IN_ARRAYS.map(([, array]) => array));

/** The schema's own array types, whose ids differ between databases. Queries cast them to text[]: helpers/test-db.ts checks. */
const CAST_IN_QUERIES = ["event_category[]", "event_status[]"];

describe("the same as postgres.js's own array code", () => {
  /** postgres.js's own functions: not exported, so read from its file. */
  interface Own {
    arrayParser(text: string, parse: ((x: string) => unknown) | undefined, array: number): unknown[];
    arraySerializer(xs: unknown, serialize: ((x: unknown) => string) | undefined, options: { transform: object }, array: number): string;
  }
  let own: Own;
  beforeAll(async () => {
    own = (await import(/* @vite-ignore */ pathToFileURL(path.resolve("node_modules/postgres/src/types.js")).href)) as Own;
  });

  // A small generator with a fixed seed, so a failure repeats.
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const pieces = ["a", "b c", ",", ";", '"', "\\", "{", "}", "'", "NULL", "null", "", "é", "🎟️", "\n", "1.50", "-3"];
  const text = () => Array.from({ length: random(4) }, () => pieces[random(pieces.length)]).join("");
  const value = (depth: number): unknown =>
    Array.from({ length: random(4) + (depth > 1 ? 1 : 0) }, () => (depth > 1 ? value(depth - 1) : random(6) === 0 ? null : text()));

  it.each([1009, 1020])("serialises and parses 3,000 random arrays alike (type %i)", (array) => {
    const delimiter = array === 1020 ? ";" : ",";
    const tag = (x: unknown) => `<${String(x)}>`;
    for (let i = 0; i < 3_000; i++) {
      const input = value(1 + random(3));
      const wire = own.arraySerializer(input, undefined, { transform: {} }, array);
      expect(serializeArray(input, undefined, delimiter)).toBe(wire);
      expect(serializeArray(input, tag, delimiter)).toBe(own.arraySerializer(input, tag, { transform: {} }, array));
      // As a client is given it: without the opening brace.
      expect(parseArray(wire.slice(1), undefined, delimiter)).toEqual(own.arrayParser(wire.slice(1), undefined, array));
      expect(parseArray(wire.slice(1), tag, delimiter)).toEqual(own.arrayParser(wire.slice(1), tag, array));
    }
  });

  it("parses what a server writes alike: unquoted elements, nulls, other lower bounds", () => {
    for (const text of ["1,2,3}", "NULL}", "a,NULL,\"NULL\"}", "}", "{1,2},{3,4}}", "{{a,\"b,c\"},{NULL,d}},{{e,f},{g,h}}}", "0:1]={7,8}", 't,f,NULL}', '"{\\"a\\": [1, \\"x\\"]}",NULL}']) {
      expect([text, parseArray(text, undefined, ",")]).toEqual([text, own.arrayParser(text, undefined, 1009)]);
    }
  });

  it("refuses an undefined element alike, and sends anything but an array as it is", () => {
    const refused = (send: () => unknown) => {
      try {
        return send();
      } catch (err) {
        return [(err as Error).message, (err as { code?: string }).code];
      }
    };
    expect(refused(() => serializeArray(["a", undefined], undefined, ","))).toEqual(
      refused(() => own.arraySerializer(["a", undefined], undefined, { transform: {} }, 1009)),
    );
    expect(serializeArray("{a,b}", undefined, ",")).toBe(own.arraySerializer("{a,b}", undefined, { transform: {} }, 1009));
  });
});

describe("every array type the schema uses is one the client knows", () => {
  let db: Awaited<ReturnType<typeof createTestDb>>["db"];
  // Every migration runs here: a hook's time limit, not a test's.
  beforeAll(async () => {
    ({ db } = await createTestDb());
  });

  it("columns, and functions' arguments and results", async () => {
    const used = await db.query<{ oid: number; type: string; used_by: string }>(
      `with recursive used(type_oid, used_by) as (
         select a.atttypid, a.attrelid::regclass::text || '.' || a.attname
           from pg_attribute a join pg_class c on c.oid = a.attrelid
          where a.attnum > 0 and not a.attisdropped and c.relkind in ('r', 'p', 'v', 'm', 'c', 'f')
            and c.relnamespace in ('public'::regnamespace, 'private'::regnamespace)
         union all
         select t.type_oid, p.oid::regprocedure::text
           from pg_proc p, unnest(coalesce(p.proallargtypes, p.proargtypes::oid[]) || p.prorettype) as t(type_oid)
          where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
         union all
         select t.typbasetype, u.used_by from used u join pg_type t on t.oid = u.type_oid where t.typtype = 'd'
       )
       select t.oid::int as oid, format_type(t.oid, null) as type, min(u.used_by) as used_by
         from used u join pg_type t on t.oid = u.type_oid
        where t.typcategory = 'A' group by t.oid order by 2`,
    );
    expect(used.map(({ type }) => type)).toEqual(expect.arrayContaining(["text[]", ...CAST_IN_QUERIES]));
    // A new one of the schema's own types: cast it to text[] in every query that returns or sends it, then list it above.
    expect(used.filter(({ oid, type }) => !DECLARED.has(oid) && !CAST_IN_QUERIES.includes(type))).toEqual([]);
  });
});

const serverUrl = process.env.TEST_DATABASE_URL;

/** Elements to try, as SQL literals. A type not listed is tried with only nulls and empty arrays. */
const SAMPLES: Record<string, string[]> = {
  bool: ["t", "f"],
  bytea: ["\\x00ff", "\\x"],
  char: ["a", '"', ","],
  name: ["plain", 'quo"te'],
  int8: ["9007199254740993", "-1", "0"],
  int2: ["-32768", "7"],
  int2vector: ["1 2 3"],
  int4: ["-2147483648", "0", "42"],
  regproc: ["now"],
  text: ["", " ", "a b", "NULL", "null", 'say "hi"', "back\\slash", "{curly}", "a,b;c", "new\nline", "O'Neil", "Sheltüh 🎟️"],
  oid: ["0", "4294967295"],
  tid: ["(0,1)"],
  xid: ["7"],
  cid: ["7"],
  oidvector: ["1 2"],
  json: ['{"a": "a", "b": [1, null, "x\\"y"]}', "[]", "null", "3", '"s"'],
  xml: ["<a b=\"c\">d</a>"],
  point: ["(1,2)"],
  lseg: ["[(1,2),(3,4)]"],
  path: ["((1,2),(3,4))"],
  box: ["(3,4),(1,2)", "(9,9),(0,0)"],
  polygon: ["((1,2),(3,4))"],
  line: ["{1,2,3}"],
  cidr: ["10.0.0.0/8"],
  float4: ["1.5", "NaN", "-Infinity"],
  float8: ["0.1", "1e300", "Infinity"],
  circle: ["<(1,2),3>"],
  macaddr8: ["08:00:2b:01:02:03:04:05"],
  money: ["$1,234.50"],
  macaddr: ["08:00:2b:01:02:03"],
  inet: ["192.168.0.1", "::1"],
  aclitem: ["postgres=r/postgres"],
  bpchar: ["a", "b "],
  varchar: ["", "x,y"],
  date: ["2026-12-23", "0001-01-01"],
  time: ["23:59:59.123456"],
  timestamp: ["2026-12-23 09:08:07.654321", "infinity"],
  timestamptz: ["2026-12-23 09:08:07.654321+11", "1999-12-31 00:00:00Z", "-infinity"],
  interval: ["1 year 2 mons 03:04:05", "-3 days"],
  timetz: ["10:11:12+11"],
  bit: ["1"],
  varbit: ["101", ""],
  numeric: ["12345678901234567890.123456789", "0.10", "NaN"],
  refcursor: ["c1"],
  regprocedure: ["now()"],
  regoperator: ["+(integer,integer)"],
  regclass: ["pg_class"],
  regtype: ["integer", "text[]"],
  uuid: ["9f1c8a52-7c1d-4b1e-9b8e-3d1f5a6b7c8d"],
  txid_snapshot: ["10:20:10,14"],
  pg_lsn: ["16/B374D848"],
  tsvector: ["'a':1 'b c':2"],
  tsquery: ["'a' & 'b'"],
  regconfig: ["english"],
  regdictionary: ["simple"],
  jsonb: ['{"a": "a", "b": [1, null, "x\\"y"]}', "[]", "null", "3", '"s"', "true"],
  int4range: ["[1,5)", "empty"],
  numrange: ["[1.5,2.5]"],
  tsrange: ['["2026-01-01 00:00:00","2026-01-02 00:00:00")'],
  tstzrange: ['["2026-01-01 00:00:00+00",)'],
  daterange: ["[2026-01-01,2026-01-05)"],
  int8range: ["[1,)"],
  jsonpath: ['$."a"[*]'],
  regnamespace: ["pg_catalog"],
  regrole: ["postgres"],
  regcollation: ['"C"'],
  int4multirange: ["{[1,3),[5,8)}"],
  nummultirange: ["{[1.5,2.5]}"],
  tsmultirange: ['{["2026-01-01 00:00:00","2026-01-02 00:00:00")}'],
  tstzmultirange: ["{}"],
  datemultirange: ["{[2026-01-01,2026-01-05)}"],
  int8multirange: ["{[1,)}"],
  pg_snapshot: ["10:20:10,14"],
  xid8: ["18446744073709551615"],
};

describe.skipIf(!serverUrl)("the same as a client that looks its array types up", () => {
  let looksUp: postgres.Sql;
  let declared: postgres.Sql;
  let types: { oid: number; array: number; name: string; sql: string }[];

  beforeAll(async () => {
    const options = { prepare: false, max: 1, onnotice: () => {} };
    looksUp = connectPostgres(serverUrl as string, { ...options });
    declared = withArrayTypes(connectPostgres(serverUrl as string, { ...options, fetch_types: false }));
    // What postgres.js itself asks for (its fetchArrayTypes).
    types = await looksUp.unsafe(`
      select b.oid::int as oid, b.typarray::int as array, b.typname::text as name, format_type(b.oid, null) as sql
        from pg_type a join pg_type b on b.oid = a.typelem
       where a.typcategory = 'A' and b.typarray < 10000
       group by b.oid, b.typarray, b.typname order by b.oid`);
  });
  afterAll(async () => {
    await Promise.all([looksUp?.end(), declared?.end()]);
  });

  it("knows every built-in one the server has", () => {
    expect(types.map(({ oid, array }) => [oid, array])).toEqual(BUILT_IN_ARRAYS.map((pair) => [...pair]));
  });

  it("reads and sends each one alike: nulls, quotes, nested, empty, null itself", async () => {
    let sampled = 0;
    for (const { array, name, sql } of types) {
      const samples = SAMPLES[name] ?? [];
      if (samples.length > 0) sampled += 1;
      const quoted = samples.map((sample) => `'${sample.replaceAll("'", "''")}'::${sql}`);
      // A null in a json[] is one neither can read (below).
      const flat = `array[${(name === "json" || name === "jsonb" ? quoted : [...quoted, `null::${sql}`]).join(", ")}]`;
      // int2vector and oidvector are arrays to Postgres: array[…] of them would nest, so they go in as text.
      const nests = name === "int2vector" || name === "oidvector";
      const values = nests ? [`array_append('{}'::${sql}[], ${quoted[0]})`] : [flat, `array[${flat}, ${flat}]`, `array[array[${flat}], array[${flat}]]`];
      const query = `select ${[...values, `'{}'::${sql}[]`, `null::${sql}[]`].map((value, i) => `(${value})::${sql}[] as v${i}`).join(", ")}`;
      const [[want], [got]] = [await looksUp.unsafe(query), await declared.unsafe(query)];
      expect([name, got]).toEqual([name, want]);
      // Told apart from the text an unknown type arrives as.
      expect([name, Object.values(got).slice(0, -1).every(Array.isArray)]).toEqual([name, true]);

      // Sent back as parameters: accepted, refused, and stored alike.
      const send = async (client: postgres.Sql, value: unknown) => {
        try {
          const [row] = await client.unsafe(`select $1::${sql}[]::text as stored, $1::${sql}[] as back`, [value] as never[]);
          return { ...row };
        } catch (err) {
          return { refused: (err as { code?: string }).code, message: (err as Error).message };
        }
      };
      for (const value of Object.values(want)) {
        expect([name, array, await send(declared, value)]).toEqual([name, array, await send(looksUp, value)]);
      }
    }
    expect(sampled).toBeGreaterThanOrEqual(Object.keys(SAMPLES).length);
  });

  it("fails alike on a null in a json[]: the query rejects, and the next one runs", async () => {
    for (const client of [looksUp, declared]) {
      for (const type of ["json", "jsonb"]) {
        await expect(client.unsafe(`select array[null]::${type}[] as v`)).rejects.toThrow(SyntaxError);
        expect((await client.unsafe("select 1 as ok"))[0]).toEqual({ ok: 1 });
      }
    }
  });

  it("the app's pool: arrays the queries send and get, as JavaScript arrays", async () => {
    const db = createPostgresDb(serverUrl as string);
    const uuid = "9f1c8a52-7c1d-4b1e-9b8e-3d1f5a6b7c8d";
    const [row] = await db.query(
      `select $1::text[] as texts, $2::uuid[] as uuids, $3::int[] as ints, $4::bigint[] as bigints, array[true, false] as booleans,
              array['2026-12-23 00:00:00Z'::timestamptz] as times, array[1.50::numeric] as numerics, array['{"a":1}'::jsonb] as jsons`,
      [["a", 'b "c"', ""], [uuid], [1, 2], ["9007199254740993"]],
    );
    expect(row).toEqual({
      texts: ["a", 'b "c"', ""],
      uuids: [uuid],
      ints: [1, 2],
      bigints: ["9007199254740993"],
      booleans: [true, false],
      times: [new Date("2026-12-23T00:00:00Z")],
      numerics: ["1.50"],
      jsons: [{ a: 1 }],
    });
  });
});
