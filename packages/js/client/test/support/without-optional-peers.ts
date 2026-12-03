/**
 * Run with `bun` to create a client from a `ws://` source as if the optional `pynect` and
 * `@chanx-js/client` peers were not installed; prints the resulting error message.
 */
Bun.plugin({
  name: "without-optional-peers",
  setup(build) {
    build.onLoad({ filter: /node_modules\/(pynect|@chanx-js\/client)\// }, args => {
      throw new Error(`Cannot find package for ${args.path}`);
    });
  },
});
const { createModelCatalogClient } = await import("../../src/index.js");
await createModelCatalogClient("ws://127.0.0.1:9").then(
  () => console.log("connected"),
  (error: Error) => console.log(error.message),
);

export {};
