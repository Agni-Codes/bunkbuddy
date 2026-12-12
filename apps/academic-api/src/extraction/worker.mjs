import process from "node:process";
import { tsImport } from "tsx/esm/api";
process.once("message", async (input) => {
  try {
    // No service credentials are passed to this child. Assets and WASM are local.
    globalThis.fetch = async () => {
      throw new Error("External network disabled in extraction process");
    };
    const { LocalDocumentProvider } = await tsImport(
      "./provider.ts",
      import.meta.url,
    );
    const provider = new LocalDocumentProvider();
    if (input.mode === "render") {
      const bytes = await provider.render(input, input.page);
      process.send({ type: "render", bytes }, () => process.exit(0));
    } else {
      const result = await provider.extract(input, (page) =>
        process.send({ type: "page", page }),
      );
      process.send({ type: "done", errors: result.errors }, () =>
        process.exit(0),
      );
    }
  } catch {
    process.send({ type: "failure", error: "provider_failed" }, () =>
      process.exit(0),
    );
  }
});
