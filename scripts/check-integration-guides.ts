/**
 * check-integration-guides.ts
 *
 * Type-checks the framework and federation integration guides (Svelte, Vue,
 * Solid, Stellar federation) against the installed `@wraith-protocol/sdk`,
 * `@stellar/stellar-sdk`, and `react` / `@types/react`. The generic snippet
 * checker (scripts/check-snippets.ts) wraps every fence in `// @ts-nocheck`,
 * so it only catches syntax errors. These guides document implementation flows
 * call by call, so a drifting SDK signature or React API mismatch should fail
 * the build, not ship.
 *
 * Every checked fence in a guide is compiled unless it is marked `no-check`
 * (framework glue or clearly-labeled pseudocode that imports packages the docs
 * repo does not install). Named module fences (starting with `// <name>.ts`
 * or `// <name>.tsx`) keep their module filename so sibling fences and fixtures
 * can import them directly.
 *
 * The Solid guide compiles as its own TypeScript project (`jsx: preserve`,
 * `jsxImportSource: solid-js`) against `solid-js` 1.9.0, the minimum version in
 * the `^1.9.0` peer range of the SDK's Solid package, so its scanner glue and
 * TSX component cannot drift silently. Its fixture supplies the Vite
 * `import.meta.env` typing and a consumer that renders the guide's component.
 *
 * CI installs the published `@wraith-protocol/sdk` tarball before running the
 * Snippet checks workflow, so this validates the guides against the exact
 * package developers will install.
 *
 * Usage
 *   pnpm run check:integration-guides
 */

import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

/** Guides in different projects compile separately, e.g. React JSX vs. Solid JSX. */
type Project = "default" | "solid" | "vue" | "nuxt";

type GuideConfig = {
  file: string;
  languages: Set<string>;
  fixtures?: string[];
  project?: Project;
};

const guideConfigs: GuideConfig[] = [
  { file: "guides/integrations/svelte.mdx", languages: new Set(["ts", "typescript"]) },
  {
    file: "guides/integrations/vue.mdx",
    languages: new Set(["ts", "typescript"]),
    fixtures: ["scripts/fixtures/vue/nuxt-runtime-stubs.d.ts.tmpl"],
    project: "vue",
  },
  {
    file: "guides/integrations/nuxt.mdx",
    languages: new Set(["ts", "typescript"]),
    fixtures: ["scripts/fixtures/nuxt/nuxt-wraith-stubs.d.ts.tmpl"],
    project: "nuxt",
  },
  {
    file: "guides/integrations/solid.mdx",
    languages: new Set(["ts", "typescript", "tsx"]),
    fixtures: [
      "scripts/fixtures/solid/vite-env.d.ts.tmpl",
      "scripts/fixtures/solid/app.tsx.tmpl",
    ],
    project: "solid",
  },
  {
    file: "guides/stellar-federation.mdx",
    languages: new Set(["ts", "typescript", "tsx"]),
    fixtures: ["scripts/fixtures/stellar-federation/react-wrapper.tsx.tmpl"],
  },
];

type Fence = {
  lang: string;
  attrs: string;
  code: string;
  /** 1-based MDX line of the opening fence. */
  line: number;
};

type Module = {
  name: string;
  project: Project;
  /** Repo-relative guide or fixture this module was generated from. */
  file: string;
  /** 1-based MDX line of the fence's opening delimiter, or null for fixture files. */
  fenceLine: number | null;
  source: string;
  /** Number of source lines inside the fence or fixture. */
  lines: number;
};

export type CheckIntegrationGuidesOptions = {
  repoRoot?: string;
  nodeModulesDir?: string;
};

export type CheckIntegrationGuidesResult = {
  guidesChecked: number;
  fencesCompiled: number;
};

export async function checkIntegrationGuides(
  options: CheckIntegrationGuidesOptions = {},
): Promise<CheckIntegrationGuidesResult> {
  const repoRoot = options.repoRoot ?? process.cwd();
  const nodeModulesDir = options.nodeModulesDir ?? path.join(repoRoot, "node_modules");

  const modules: Module[] = [];
  const usedNames = new Map<Project, Set<string>>();
  const errors: string[] = [];
  let fenceCount = 0;

  for (const [fileIndex, guide] of guideConfigs.entries()) {
    const project = guide.project ?? "default";
    const projectNames = usedNames.get(project) ?? new Set<string>();
    usedNames.set(project, projectNames);
    const markdown = await readFile(path.join(repoRoot, guide.file), "utf8");
    const fences = parseFences(markdown).filter(
      (fence) => guide.languages.has(fence.lang) && !/\bno-check\b/.test(fence.attrs),
    );

    if (fences.length === 0) {
      errors.push(
        `${guide.file}: no checked TypeScript/TSX fences. Add the SDK-facing code without a \`no-check\` marker.`,
      );
      continue;
    }

    fences.forEach((fence, fenceIndex) => {
      const body = fence.code.replace(/\s+$/, "");
      const firstLine = body.split("\n")[0]?.trim() ?? "";
      const namedMatch = /^\/\/\s*([A-Za-z0-9._-]+\.(?:ts|tsx))$/.exec(firstLine);
      const ext = fence.lang === "tsx" ? "tsx" : "ts";
      const name = namedMatch ? namedMatch[1] : `guide-${fileIndex}-${fenceIndex}.${ext}`;

      if (projectNames.has(name)) {
        errors.push(`${guide.file}:${fence.line}: duplicate module name '${name}'.`);
        return;
      }
      projectNames.add(name);
      fenceCount += 1;

      modules.push({
        name,
        project,
        file: guide.file,
        fenceLine: fence.line,
        source: `// ${guide.file}:${fence.line}\n${body}\nexport {};\n`,
        lines: body.split("\n").length,
      });
    });

    for (const fixtureRel of guide.fixtures ?? []) {
      const fixtureSource = await readFile(path.join(repoRoot, fixtureRel), "utf8");
      const name = path.basename(fixtureRel).replace(/\.tmpl$/, "");
      if (projectNames.has(name)) {
        errors.push(`${fixtureRel}: duplicate module name '${name}'.`);
        continue;
      }
      projectNames.add(name);
      modules.push({
        name,
        project,
        file: fixtureRel,
        fenceLine: null,
        source: fixtureSource,
        lines: fixtureSource.split("\n").length,
      });
    }
  }

  if (errors.length > 0) {
    throw new Error(`Integration guide check failed:\n\n${errors.join("\n\n")}`);
  }

  const tmp = await mkdtemp(path.join(tmpdir(), "wraith-integration-guides-"));
  try {
    const failures: string[] = [];
    for (const project of usedNames.keys()) {
      const projectModules = modules.filter((module) => module.project === project);
      const projectDir = path.join(tmp, project);
      await mkdir(projectDir);
      await writeFile(
        path.join(projectDir, "package.json"),
        JSON.stringify({ type: "module" }),
        "utf8",
      );
      await symlink(nodeModulesDir, path.join(projectDir, "node_modules"), "dir");
      await writeFile(
        path.join(projectDir, "tsconfig.json"),
        JSON.stringify(
          createTsConfig(
            projectModules.map((module) => module.name),
            project,
          ),
          null,
          2,
        ),
        "utf8",
      );
      for (const module of projectModules) {
        await writeFile(path.join(projectDir, module.name), module.source, "utf8");
      }

      const tsc = path.join(nodeModulesDir, "typescript", "bin", "tsc");
      const result = await run(
        process.execPath,
        [tsc, "--project", "tsconfig.json", "--pretty", "false"],
        projectDir,
      );

      if (result.exitCode !== 0) {
        failures.push(mapLocations(result.output.trim(), projectModules));
      }
    }

    if (failures.length > 0) {
      throw new Error(
        `Integration guide check failed:\n\nType check failed:\n\n${failures.join("\n")}`,
      );
    }
  } finally {
    await rm(tmp, { force: true, recursive: true });
  }

  return {
    guidesChecked: guideConfigs.length,
    fencesCompiled: fenceCount,
  };
}

async function main() {
  const result = await checkIntegrationGuides();
  console.log(
    [
      `Guides checked : ${result.guidesChecked}`,
      `Fences compiled: ${result.fencesCompiled}`,
      `SDK            : @wraith-protocol/sdk`,
      "",
      "Integration guide check passed.",
    ].join("\n"),
  );
}

/** Collects fenced code blocks. Mirrors scripts/check-api-examples.ts. */
function parseFences(markdown: string): Fence[] {
  const fences: Fence[] = [];
  const lines = markdown.split("\n");
  let open: { lang: string; attrs: string; line: number; body: string[] } | null = null;

  lines.forEach((line, index) => {
    if (open === null) {
      const match = /^```([A-Za-z0-9_-]*)([^\n]*)$/.exec(line);
      if (match) {
        open = { lang: match[1].toLowerCase(), attrs: match[2] ?? "", line: index + 1, body: [] };
      }
      return;
    }
    if (/^```\s*$/.test(line)) {
      fences.push({ lang: open.lang, attrs: open.attrs, code: open.body.join("\n"), line: open.line });
      open = null;
      return;
    }
    open.body.push(line);
  });

  return fences;
}

function createTsConfig(files: string[], project: Project) {
  const jsx =
    project === "solid"
      ? { jsx: "preserve", jsxImportSource: "solid-js" }
      : project === "vue" || project === "nuxt"
        ? {}
        : { jsx: "react-jsx" };
  return {
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "Bundler",
      ...jsx,
      lib: ["ES2022", "DOM"],
      types: ["node"],
      strict: true,
      skipLibCheck: true,
      esModuleInterop: true,
      noEmit: true,
    },
    files,
  };
}

/** Rewrites `guide-0-1.ts(12,5)` or `PaymentForm.tsx(12,5)` to the MDX/fixture location. */
function mapLocations(text: string, modules: Module[]) {
  const byName = new Map(modules.map((module) => [module.name, module]));

  return text.replace(
    /([A-Za-z0-9._-]+\.(?:ts|tsx))\((\d+),(\d+)\)/g,
    (_, name: string, line, column) => {
      const module = byName.get(name);
      if (!module) return `${name}(${line},${column})`;
      const generated = Number(line);
      if (module.fenceLine === null) {
        return `${module.file}:${generated}:${column}`;
      }
      // Generated line 1 is the source-mapping comment; source line 1 is fenceLine + 1.
      const mdxLine = module.fenceLine + (generated - 1);
      return `${module.file}:${mdxLine}:${column}`;
    },
  );
}

function run(command: string, args: string[], cwd: string) {
  return new Promise<{ exitCode: number; output: string }>((resolve) => {
    const child = spawn(command, args, { cwd, env: process.env, shell: false });
    let output = "";

    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.on("close", (exitCode) => {
      resolve({ exitCode: exitCode ?? 1, output });
    });
  });
}

if (process.argv[1]?.endsWith("check-integration-guides.ts")) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
