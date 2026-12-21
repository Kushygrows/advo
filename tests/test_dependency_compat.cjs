"use strict";
// Exercise the dependency APIs used by the packaging tools without building
// an installer, downloading headers or starting Electron.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const { createRequire } = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { finished, pipeline } = require("node:stream/promises");
const { test } = require("node:test");

const builder = createRequire(require.resolve("electron-builder"));
const packager = createRequire(builder.resolve("app-builder-lib"));
const updater = createRequire(require.resolve("electron-updater"));
const rebuild = createRequire(packager.resolve("@electron/rebuild"));
const gyp = createRequire(rebuild.resolve("node-gyp"));

test("Electron rebuild can prepare a node-gyp request without running it", () => {
  const runner = rebuild("node-gyp")();
  runner.parseArgv([process.execPath, "node-gyp", "rebuild", "--target=43.0.0"]);
  assert.equal(runner.todo[0].name, "rebuild");
  assert.equal(typeof runner.commands.rebuild, "function");
  // node-gyp 12 expects a writable stream; tar 8 takes an input iterator.
  const semver = packager("semver");
  const expected = rebuild("node-gyp/package.json").dependencies.tar;
  const installed = gyp("tar/package.json").version;
  assert.ok(semver.satisfies(installed, expected), `tar ${installed} does not match ${expected}`);
});

test("builder and updater compare release and prerelease versions", () => {
  for (const from of [packager, updater]) {
    const semver = from("semver");
    assert.equal(semver.gt("1.2.3", "1.2.3-rc.1"), true);
    assert.equal(semver.satisfies("1.3.0", "~1.2.3"), false);
    assert.equal(semver.valid("not-a-version"), null);
  }
});

test("portable archive round trip with the builder and node-gyp APIs", async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "advo-archive-"));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const input = path.join(root, "input");
  const archive = path.join(root, "headers.tar");
  const content = "/* fixture */\n";
  await fsp.mkdir(input);
  await fsp.writeFile(path.join(input, "sample.h"), content);
  await fsp.writeFile(path.join(input, "ignore.txt"), "ignored");
  const tar = packager("tar");
  await tar.create({ file: archive, portable: true, cwd: input, prefix: "headers" }, ["."]);

  for (const method of ["builder", "gyp-file", "gyp-stream"]) {
    const cwd = path.join(root, method);
    await fsp.mkdir(cwd);
    const options = { cwd, strip: 1, onwarn: (code) => assert.fail(code) };
    if (method === "builder") {
      await tar.extract({ ...options, file: archive });
    } else {
      options.filter = (name) => name.endsWith(".h") || name.endsWith(".gypi");
      const headers = gyp("tar");
      if (method === "gyp-file") {
        await headers.extract({ ...options, file: archive });
      } else {
        await pipeline(fs.createReadStream(archive), async (source) => {
          const input = source.iterator({ destroyOnReturn: false });
          await headers.extract({ ...options, input });
          await finished(source.resume());
        });
      }
    }
    const files = method === "builder" ? ["ignore.txt", "sample.h"] : ["sample.h"];
    assert.deepEqual((await fsp.readdir(cwd)).sort(), files);
    assert.equal(await fsp.readFile(path.join(cwd, "sample.h"), "utf8"), content);
  }
});
