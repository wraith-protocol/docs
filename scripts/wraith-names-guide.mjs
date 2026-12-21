/**
 * wraith-names-guide.mjs
 *
 * Checks guides/wraith-names-stellar.mdx against the wraith-names contract
 * spec in scripts/fixtures/wraith-names/contract-spec.json (decoded from the
 * generated TypeScript binding; see generate-wraith-names-fixture.mjs) and
 * against the deployed testnet interface generated into contracts/stellar.mdx.
 *
 * A CLI command or contract client aimed at the testnet contract ID is checked
 * against the testnet interface; any other contract ID (the guide uses a
 * `<names-contract-id>` placeholder) is checked against the contract source.
 *
 * Every rule returns readable errors so the test can show what drifted.
 */

export const GUIDE_PATH = "guides/wraith-names-stellar.mdx";
export const REFERENCE_PATH = "contracts/stellar.mdx";

/** Errors the subdomain section must document (issue #247). */
export const REQUIRED_ERRORS = ["NotOwner", "ParentNotFound", "NameNotFound", "NameTooDeep"];

const ID_FLAGS = ["--id", "--contract-id"];

function normalise(text) {
  return text.replace(/\r\n/g, "\n");
}

function lineAt(text, index) {
  return text.slice(0, index).split("\n").length;
}

/** Fenced code blocks of the given languages, with their 1-based opening line. */
export function fences(text, langs) {
  const source = normalise(text);
  const re = /^```(\w+)([^\n]*)\n([\s\S]*?)^```/gm;
  return [...source.matchAll(re)]
    .filter((m) => langs.includes(m[1]))
    .map((m) => ({ lang: m[1], attrs: m[2].trim(), code: m[3], line: lineAt(source, m.index) }));
}

/** Shell lines with backslash continuations joined; comments dropped. */
function logicalLines(code) {
  return code
    .replace(/\\\n/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

function tokenise(line) {
  return [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

/** A value with one pair of matching surrounding quotes removed. */
function unquote(value) {
  const m = value.match(/^(["'])(.*)\1$/s);
  return m ? m[2] : value;
}

/**
 * `--flag value` / `--flag=value` pairs; a flag without a value gets
 * `undefined`. Tokens that no flag consumed are returned in `stray`.
 */
function flagPairs(tokens) {
  const pairs = [];
  const stray = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token.startsWith("--")) {
      stray.push(token);
      continue;
    }
    const eq = token.indexOf("=");
    if (eq !== -1) {
      pairs.push({ name: token.slice(2, eq), value: unquote(token.slice(eq + 1)) || undefined });
    } else if (i + 1 < tokens.length && !tokens[i + 1].startsWith("--")) {
      pairs.push({ name: token.slice(2), value: unquote(tokens[++i]) });
    } else {
      pairs.push({ name: token.slice(2), value: undefined });
    }
  }
  return Object.assign(pairs, { stray });
}

/** `stellar contract invoke ... -- fn --arg value ...` commands in shell fences. */
export function invokeCommands(text) {
  const commands = [];
  for (const fence of fences(text, ["bash", "sh", "shell"])) {
    for (const line of logicalLines(fence.code)) {
      const tokens = tokenise(line);
      const at = tokens.findIndex((t, i) => t === "contract" && tokens[i + 1] === "invoke");
      if (at === -1) continue;
      const split = tokens.indexOf("--", at);
      const options = flagPairs(tokens.slice(at + 2, split === -1 ? undefined : split));
      const call = split === -1 ? [] : tokens.slice(split + 1);
      commands.push({
        line: fence.line,
        binary: tokens[at - 1],
        contractId: options.find((o) => ID_FLAGS.includes(`--${o.name}`))?.value,
        fn: call[0],
        args: flagPairs(call.slice(1)),
      });
    }
  }
  return commands;
}

/** Index just past the bracket that closes the one opened before `start`. */
function closingIndex(code, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < code.length; i++) {
    const ch = code[i];
    if (quote) {
      if (ch === quote && code[i - 1] !== "\\") quote = null;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
    } else if ("([{".includes(ch)) {
      depth++;
    } else if (")]}".includes(ch)) {
      if (depth === 0) return i;
      depth--;
    }
  }
  return code.length;
}

/** Top-level entries of an object literal body: `{ name: "a", stealth_meta_address }`. */
function objectArgs(body) {
  const parts = [];
  let current = "";
  let depth = 0;
  let quote = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      if (ch === quote && body[i - 1] !== "\\") quote = null;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
    } else if ("([{".includes(ch)) {
      depth++;
    } else if (")]}".includes(ch)) {
      depth--;
    } else if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const colon = part.indexOf(":");
      // Shorthand `{ name }` passes the variable of the same name.
      return colon === -1
        ? { name: part, value: part }
        : { name: part.slice(0, colon).trim(), value: part.slice(colon + 1).trim() || undefined };
    });
}

/**
 * Contract clients created with `contract.Client.from({ contractId, ... })`
 * in TypeScript fences, and the calls made on them anywhere on the page.
 */
export function clientCalls(text) {
  const tsFences = fences(text, ["ts", "typescript"]);
  const clients = new Map();
  for (const fence of tsFences) {
    const decl = /(?:const|let|var)\s+(\w+)\s*=\s*\(?\s*await\s+contract\s*\.\s*Client\s*\.\s*from\s*\(\s*\{/g;
    for (const m of fence.code.matchAll(decl)) {
      const start = m.index + m[0].length;
      const options = fence.code.slice(start, closingIndex(fence.code, start));
      clients.set(m[1], options.match(/contractId\s*:\s*["'`]([^"'`]+)["'`]/)?.[1]);
    }
  }

  const calls = [];
  for (const fence of tsFences) {
    for (const [client, contractId] of clients) {
      const re = new RegExp(`\\b${client}\\s*\\.\\s*(\\w+)\\s*\\(`, "g");
      for (const m of fence.code.matchAll(re)) {
        const start = m.index + m[0].length;
        const end = closingIndex(fence.code, start);
        const argText = fence.code.slice(start, end).trim();
        let args = [];
        if (argText.startsWith("{") && argText.endsWith("}")) args = objectArgs(argText.slice(1, -1));
        else if (argText) args = null; // not an object literal: cannot be checked
        calls.push({ line: fence.line + lineAt(fence.code, m.index), fn: m[1], contractId, args });
      }
    }
  }
  return calls;
}

/** `Name` ... Error(Contract, #N) pairs on one line, plus unnamed codes. */
export function documentedErrors(text) {
  const named = [];
  let codes = 0;
  normalise(text)
    .split("\n")
    .forEach((line, i) => {
      const found = [...line.matchAll(/Error\(Contract, #(\d+)\)/g)];
      codes += found.length;
      const name = line.match(/`(\w+)`[^\n]*?Error\(Contract, #\d+\)/);
      if (found.length === 1 && name) named.push({ line: i + 1, name: name[1], code: Number(found[0][1]) });
    });
  return { named, unnamed: codes - named.length };
}

/** Deployed testnet contract ID and its functions' argument names, from the generated reference. */
export function deployedNames(reference) {
  const section = normalise(reference)
    .split("### Wraith names")[1]
    ?.split("{/* stellar-reference:end */}")[0];
  if (!section) throw new Error(`${REFERENCE_PATH} has no generated "Wraith names" section`);
  const contractId = section.match(/\|\s*testnet\s*\|\s*`(C[A-Z0-9]{55})`/)?.[1];
  const params = Object.fromEntries(
    [...section.matchAll(/^\|\s*`(\w+)`\s*\|([^|]*)\|/gm)].map((m) => [
      m[1],
      [...m[2].matchAll(/`(\w+):/g)].map((p) => p[1]),
    ]),
  );
  const functions = Object.keys(params);
  if (!contractId || functions.length === 0) throw new Error(`cannot read the Wraith names table in ${REFERENCE_PATH}`);
  return { contractId, functions, params };
}

function compareArgs(where, fn, given, expected, source) {
  const errors = [];
  const names = given.map((a) => a.name);
  const missing = expected.filter((a) => !names.includes(a));
  const extra = names.filter((a) => !expected.includes(a));
  if (missing.length > 0 || extra.length > 0) {
    errors.push(
      `${where}: ${fn} takes (${expected.join(", ")}) in ${source}; the guide passes (${names.join(", ")})`,
    );
  }
  for (const name of new Set(names.filter((n, i) => names.indexOf(n) !== i))) {
    errors.push(`${where}: ${fn} passes \`${name}\` more than once`);
  }
  for (const arg of given.filter((a) => a.value === undefined)) {
    errors.push(`${where}: ${fn} passes \`${arg.name}\` without a value`);
  }
  return errors;
}

/** Errors for one call (CLI command or client call) against the right interface. */
function checkCall(where, call, spec, deployed) {
  if (!call.contractId) return [`${where}: \`${call.fn}\` call has no contract ID`];
  if (!call.fn || !(call.fn in spec.functions)) {
    return [`${where}: \`${call.fn}\` is not a function of the wraith-names contract`];
  }
  if (call.args === null) return [`${where}: pass \`${call.fn}\` an object literal so its arguments can be checked`];
  if (call.args.stray?.length) {
    return [`${where}: ${call.fn} has unexpected value(s) ${call.args.stray.map((t) => `\`${t}\``).join(", ")}`];
  }
  if (call.contractId === deployed.contractId) {
    if (!deployed.functions.includes(call.fn)) {
      return [
        `${where}: \`${call.fn}\` is not exposed by the testnet deployment ${deployed.contractId}; ` +
          "point the example at a deployment that has it",
      ];
    }
    return compareArgs(where, call.fn, call.args, deployed.params[call.fn], "the testnet deployment");
  }
  const expected = spec.functions[call.fn].map((arg) => arg.split(":")[0]);
  return compareArgs(where, call.fn, call.args, expected, "the generated binding");
}

/** All drift errors for the guide text. */
export function checkGuide(text, spec, deployed) {
  const guide = normalise(text);
  const errors = [];
  const invokes = invokeCommands(guide);
  if (invokes.length === 0) errors.push(`${GUIDE_PATH}: no \`stellar contract invoke\` examples found`);

  for (const cmd of invokes) {
    const where = `${GUIDE_PATH}:${cmd.line}`;
    if (cmd.binary !== "stellar") errors.push(`${where}: use the \`stellar\` CLI, not \`${cmd.binary}\``);
    errors.push(...checkCall(where, cmd, spec, deployed));
  }
  for (const call of clientCalls(guide)) {
    errors.push(...checkCall(`${GUIDE_PATH}:${call.line}`, call, spec, deployed));
  }

  const { named, unnamed } = documentedErrors(guide);
  const codes = spec.errors.NamesError;
  for (const { line, name, code } of named) {
    if (codes[name] !== code) {
      const actual = codes[name] === undefined ? "is not a NamesError" : `is Error(Contract, #${codes[name]})`;
      errors.push(`${GUIDE_PATH}:${line}: \`${name}\` ${actual}, the guide says #${code}`);
    }
  }
  if (unnamed > 0) {
    errors.push(`${GUIDE_PATH}: ${unnamed} Error(Contract, #N) code(s) without a single error name on the same line`);
  }
  for (const name of REQUIRED_ERRORS) {
    if (!named.some((e) => e.name === name)) errors.push(`${GUIDE_PATH}: document \`${name}\` with its contract error code`);
  }

  for (const stale of ["customResolver", "addSubdomain", "resolveName", "lookupMetaAddress", "Delegation Resolver"]) {
    if (guide.includes(stale)) errors.push(`${GUIDE_PATH}: \`${stale}\` is not a shipped API`);
  }
  return errors;
}
