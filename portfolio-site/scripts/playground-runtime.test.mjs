import { describe, expect, it, beforeAll } from "vitest";
import { loadPyodide } from "pyodide";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
let py;
beforeAll(async () => {
  await import("./prepare-runtime.mjs");
  py = await loadPyodide({ indexURL: resolve("node_modules/pyodide") + "/" });
  const sources = JSON.parse(
    readFileSync("public/runtime/tongalang-sources.json", "utf8"),
  );
  for (const [path, source] of Object.entries(sources)) {
    if (path === "runner.py") continue;
    py.FS.mkdirTree("/home/pyodide/" + path.split("/")[0]);
    py.FS.writeFile("/home/pyodide/" + path, source);
  }
  py.runPython(sources["runner.py"]);
}, 120000);
function run(source, input = "") {
  py.globals.set("source_under_test", source);
  py.globals.set("input_under_test", input);
  return JSON.parse(
    py.runPython("run_tongalang(source_under_test, input_under_test)"),
  );
}
describe("actual TongaLang in WebAssembly", () => {
  it("runs the exact program the homepage hero lab displays", async () => {
    const { heroProgram } = await import("../src/data/hero-lab.ts");
    expect(run(heroProgram)).toEqual({ ok: true, output: "20\n96\n" });
  });

  it("runs the loop option and reports the diagnostic option as a real error", async () => {
    const { heroPrograms } = await import("../src/data/hero-lab.ts");
    expect(run(heroPrograms.find(p => p.id === "loop").lines.join("\n"))).toEqual({ ok: true, output: "1\n2\n3\n4\n5\n" });
    const diagnostic = run(heroPrograms.find(p => p.id === "diagnostic").lines.join("\n"));
    expect(diagnostic.ok).toBe(false); expect(diagnostic.error.length).toBeGreaterThan(0);
  });
  it("evaluates changed arbitrary source rather than canned output", () => {
    expect(run("mulimo matalikilo() { amba(7 * (9 + 3)) }")).toEqual({
      ok: true,
      output: "84\n",
    });
  });
  it("reads text and numeric bala input in order", () => {
    expect(
      run(
        'mulimo matalikilo() { zina a = bala("Name: ") amba(a) zina b = bala() amba(b + 8) }',
        "Mabuku\n42",
      ).output,
    ).toBe("Name: Mabuku\n50\n");
  });
  it("reports missing input and preserves earlier output", () => {
    const result = run('mulimo matalikilo() { amba("before") amba(bala()) }');
    expect(result.ok).toBe(false);
    expect(result.output).toBe("before\n");
    expect(result.error).toContain("bala() requested another value");
  });
  it("accepts an explicitly supplied empty input line", () => {
    expect(
      run('mulimo matalikilo() { amba("[" + bala() + "]") }', "\n").output,
    ).toBe("[]\n");
  });
  it("returns real lexical, syntax and runtime diagnostics", () => {
    for (const source of [
      "mulimo matalikilo() { amba(1); }",
      "mulimo matalikilo() {",
      "mulimo matalikilo() { amba(1/0) }",
    ]) {
      const result = run(source);
      expect(result.ok).toBe(false);
      expect(result.error).toContain("Line");
      expect(result.code).toMatch(/^TL-/);
    }
  });
  it("limits infinite loops and recursion and recovers on the next run", () => {
    expect(run("mulimo matalikilo() { kufumbwa(iiyi) {} }").ok).toBe(false);
    expect(
      run("mulimo again() { pilula again() } mulimo matalikilo() { again() }")
        .code,
    ).toBe("TL-R114");
    expect(run('mulimo matalikilo() { amba("recovered") }').output).toBe(
      "recovered\n",
    );
  });
  it("bounds output", () => {
    const result = run(
      'mulimo matalikilo() { induluka i kuzwa 1 kusika 1000 { amba("' +
        "x".repeat(100) +
        '") } }',
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Output limit");
    expect(result.output.length).toBeLessThanOrEqual(64000);
  });
  it("executes all 17 original examples", () => {
    const files = readdirSync("public/vendor/tongalang-examples").filter((f) =>
      f.endsWith(".tg"),
    );
    expect(files).toHaveLength(17);
    for (const file of files) {
      const result = run(
        readFileSync(resolve("public/vendor/tongalang-examples", file), "utf8"),
        "82\n1\n42",
      );
      expect(result.ok, `${file}: ${result.error}`).toBe(true);
    }
  });

  it("executes every TongaLang code block in the published documentation data", async () => {
    const { tongaLangDocs } = await import("../src/data/tongalang.ts");
    const examples = tongaLangDocs.flatMap((doc) =>
      doc.blocks
        .filter((block) => block.type === "code" && block.language === "tongalang")
        .map((block) => ({ doc: doc.slug, label: block.label, code: block.code })),
    );
    expect(examples.length).toBeGreaterThanOrEqual(8);
    for (const example of examples) {
      const result = run(example.code, "Leo\n42\n82\n1\n42");
      expect(result.ok, `${example.doc}/${example.label}: ${result.error}`).toBe(true);
    }
  });
});
