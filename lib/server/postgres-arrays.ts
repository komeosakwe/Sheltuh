import type postgres from "postgres";

/**
 * Array types for a postgres.js client that isn't allowed to look them up.
 *
 * postgres.js knows no array type by itself: by default (`fetch_types`) every
 * new connection first asks the server for all of them, a query with nothing
 * to catch its failure. A connection lost or closed while that one is
 * unanswered is an unhandled rejection, which ends a Node process. So the
 * app's pool switches it off (createPostgresDb, ./db.ts) and registers the
 * built-in ones here, exactly as postgres.js 3.4 does (its `addArrayType`,
 * `arrayParser` and `arraySerializer`, none of them exported): the same
 * element parsers, and the same quirks, like a null in a text[] read as the
 * string "NULL". tests/server/postgres-arrays.test.ts holds the two together.
 * (One bug isn't kept: an object with a `type` property couldn't be sent in a
 * json[]; postgres.js takes it for one of its own parameters.)
 *
 * Not here: arrays of the schema's own types (enums, rows), and of the types
 * each server numbers for itself. Without an entry a JavaScript array sent as
 * one is refused ("malformed array literal"), but one read back arrives as
 * its text, "{a,b}", silently. So a query casts them, `categories::text[]`;
 * the tests fail on a query that returns one uncast (helpers/test-db.ts) and
 * on a new one in the schema.
 */

/**
 * Element type and its array type, by OID: every built-in array type of
 * Postgres 16. OIDs under 10,000 are assigned in Postgres's source and are
 * the same on every server and version.
 */
export const BUILT_IN_ARRAYS: readonly (readonly [element: number, array: number])[] = [
  [16, 1000], // bool
  [17, 1001], // bytea
  [18, 1002], // char
  [19, 1003], // name
  [20, 1016], // int8
  [21, 1005], // int2
  [22, 1006], // int2vector
  [23, 1007], // int4
  [24, 1008], // regproc
  [25, 1009], // text
  [26, 1028], // oid
  [27, 1010], // tid
  [28, 1011], // xid
  [29, 1012], // cid
  [30, 1013], // oidvector
  [71, 210], // pg_type
  [75, 270], // pg_attribute
  [81, 272], // pg_proc
  [83, 273], // pg_class
  [114, 199], // json
  [142, 143], // xml
  [600, 1017], // point
  [601, 1018], // lseg
  [602, 1019], // path
  [603, 1020], // box
  [604, 1027], // polygon
  [628, 629], // line
  [650, 651], // cidr
  [700, 1021], // float4
  [701, 1022], // float8
  [718, 719], // circle
  [774, 775], // macaddr8
  [790, 791], // money
  [829, 1040], // macaddr
  [869, 1041], // inet
  [1033, 1034], // aclitem
  [1042, 1014], // bpchar
  [1043, 1015], // varchar
  [1082, 1182], // date
  [1083, 1183], // time
  [1114, 1115], // timestamp
  [1184, 1185], // timestamptz
  [1186, 1187], // interval
  [1266, 1270], // timetz
  [1560, 1561], // bit
  [1562, 1563], // varbit
  [1700, 1231], // numeric
  [1790, 2201], // refcursor
  [2202, 2207], // regprocedure
  [2203, 2208], // regoper
  [2204, 2209], // regoperator
  [2205, 2210], // regclass
  [2206, 2211], // regtype
  [2275, 1263], // cstring
  [2950, 2951], // uuid
  [2970, 2949], // txid_snapshot
  [3220, 3221], // pg_lsn
  [3614, 3643], // tsvector
  [3615, 3645], // tsquery
  [3642, 3644], // gtsvector
  [3734, 3735], // regconfig
  [3769, 3770], // regdictionary
  [3802, 3807], // jsonb
  [3904, 3905], // int4range
  [3906, 3907], // numrange
  [3908, 3909], // tsrange
  [3910, 3911], // tstzrange
  [3912, 3913], // daterange
  [3926, 3927], // int8range
  [4072, 4073], // jsonpath
  [4089, 4090], // regnamespace
  [4096, 4097], // regrole
  [4191, 4192], // regcollation
  [4451, 6150], // int4multirange
  [4532, 6151], // nummultirange
  [4533, 6152], // tsmultirange
  [4534, 6153], // tstzmultirange
  [4535, 6155], // datemultirange
  [4536, 6157], // int8multirange
  [5038, 5039], // pg_snapshot
  [5069, 271], // xid8
];

type Client = Pick<postgres.Sql, "options">;
type Convert = (value: unknown) => unknown;

/** Only box[] separates its elements with a semicolon. */
const BOX_ARRAY = 1020;
const delimiterOf = (array: number) => (array === BOX_ARRAY ? ";" : ",");

/** Registers BUILT_IN_ARRAYS on a client that hasn't connected yet. Returns it. */
export function withArrayTypes<T extends Client>(sql: T): T {
  const { parsers, serializers } = sql.options;
  for (const [element, array] of BUILT_IN_ARRAYS) {
    const parse: Convert | undefined = parsers[element];
    const delimiter = delimiterOf(array);
    // `array`: postgres.js hands such a parser the text without its opening brace.
    parsers[array] = Object.assign((text: string) => parseArray(text, parse, delimiter), { array: true });
    serializers[array] = (value: unknown) => serializeArray(value, serializers[element], delimiter);
  }
  return sql;
}

/** An array's text without its opening brace, e.g. `1,2}`, as nested JavaScript arrays. */
export function parseArray(text: string, parse: Convert | undefined, delimiter: string): unknown[] {
  const element = (raw: string) => (parse ? parse(raw) : raw);
  let at = 0;
  let from = 0;
  let quoted = false;
  let unescaped = "";
  // Shared by every level: after a nested array, both are its closing brace.
  let char = "";
  let previous = "";
  const level = (): unknown[] => {
    const items: unknown[] = [];
    for (; at < text.length; at++) {
      char = text[at];
      if (quoted) {
        if (char === "\\") {
          unescaped += text[++at];
        } else if (char === '"') {
          items.push(element(unescaped));
          unescaped = "";
          quoted = text[at + 1] === '"';
          from = at + 2;
        } else {
          unescaped += char;
        }
      } else if (char === '"') {
        quoted = true;
      } else if (char === "{") {
        from = ++at;
        items.push(level());
      } else if (char === "}") {
        if (from < at) items.push(element(text.slice(from, at)));
        from = at + 1;
        break;
      } else if (char === delimiter && previous !== "}" && previous !== '"') {
        items.push(element(text.slice(from, at)));
        from = at + 1;
      }
      previous = char;
    }
    if (from < at) items.push(element(text.slice(from, at + 1)));
    return items;
  };
  return level();
}

/** A JavaScript array (nested ones too) as Postgres's array text. Anything else is sent as it is. */
export function serializeArray(value: unknown, serialize: Convert | undefined, delimiter: string): unknown {
  if (!Array.isArray(value)) return value;
  if (value.length === 0) return "{}";
  if (Array.isArray(value[0])) return `{${value.map((item) => serializeArray(item, serialize, delimiter)).join(delimiter)}}`;
  const items = value.map((item: unknown) => {
    if (item === undefined) {
      throw Object.assign(new Error("UNDEFINED_VALUE: Undefined values are not allowed"), { code: "UNDEFINED_VALUE" });
    }
    if (item === null) return "null";
    const text = String(serialize ? serialize(item) : item);
    return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  });
  return `{${items.join(delimiter)}}`;
}
