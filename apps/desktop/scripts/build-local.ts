import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = fileURLToPath(new URL("..", import.meta.url));
const root = join(desktop, "..", "..");
const bundles = join(root, "target", "release", "bundle");
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
const { productName: name = "" } = readJson(join(desktop, "tauri.conf.json"));
const version = `${readJson(join(root, "package.json")).version}-local`;
const onMac = process.platform === "darwin";
const install = process.argv.includes("--install");

const run = (command: string, args: ReadonlyArray<string>, env: NodeJS.ProcessEnv = {}) =>
  execFileSync(command, args, { cwd: desktop, stdio: "inherit", env: { ...process.env, ...env } });

const signingKey = join(homedir(), ".config", "speechify-effect-local", "signing.p12");
const signingPassword = "local";
const openssl = "/usr/bin/openssl";

const certificate = `[req]
distinguished_name = name
x509_extensions = usage
prompt = no
[name]
CN = Speechify Effect Local Self-Signed
[usage]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
`;

const keepFirst = (made: string) => {
  try {
    linkSync(made, signingKey);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
  }
};

const makeSigningKey = () => {
  const folder = dirname(signingKey);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  chmodSync(folder, 0o700);
  const work = mkdtempSync(join(tmpdir(), "speechify-signing-"));
  const [config, key, cert] = ["cert.cnf", "key.pem", "cert.pem"].map((file) => join(work, file));
  const made = join(folder, `signing.${process.pid}.new`);
  try {
    writeFileSync(config!, certificate);
    const request = ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "7300"];
    run(openssl, [...request, "-config", config!, "-keyout", key!, "-out", cert!]);
    const pack = ["pkcs12", "-export", "-inkey", key!, "-in", cert!, "-out", made];
    run(openssl, [...pack, "-passout", `pass:${signingPassword}`]);
    chmodSync(made, 0o600);
    keepFirst(made);
  } finally {
    rmSync(work, { recursive: true, force: true });
    rmSync(made, { force: true });
  }
  console.log(`Made this Mac's signing key for local builds: ${signingKey}`);
};

const sign = (app: string) => {
  if (!existsSync(signingKey)) makeSigningKey();
  const key = readFileSync(signingKey);
  if (key.length === 0) throw new Error(`${signingKey} is empty; delete it to make a new key`);
  run("bash", [join(desktop, "scripts", "package-macos.sh"), app, version], {
    REQUIRE_SIGNING: "1",
    MACOS_CERTIFICATE_P12: key.toString("base64"),
    MACOS_CERTIFICATE_PASSWORD: signingPassword,
  });
};

const runningFrom = (folder: string) =>
  execFileSync("ps", ["-axo", "pid=,comm="], { encoding: "utf8" })
    .split("\n")
    .map((line) => /^\s*(\d+) (.*)$/.exec(line))
    .filter((found) => found?.[2]?.startsWith(folder))
    .map((found) => Number(found?.[1]));

const askToStop = (pid: number) => {
  try {
    process.kill(pid, "SIGTERM");
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ESRCH") throw cause;
  }
};

const quit = (folder: string) => {
  runningFrom(folder).forEach(askToStop);
  for (let waited = 0; waited < 50; waited += 1) {
    if (runningFrom(folder).length === 0) return;
    spawnSync("sleep", ["0.1"]);
  }
  throw new Error(`${name} is still running; quit it and try again`);
};

const installOnMac = (app: string) => {
  const installed = join("/Applications", `${name}.app`);
  const work = mkdtempSync(join("/Applications", ".speechify-effect-local-"));
  const [next, previous] = [join(work, "next.app"), join(work, "previous.app")];
  try {
    run("ditto", [app, next]);
    run("codesign", ["--verify", "--deep", "--strict", next]);
    quit(join(installed, "Contents", "MacOS", "/"));
    if (existsSync(installed)) renameSync(installed, previous);
    try {
      renameSync(next, installed);
    } catch (cause) {
      if (existsSync(previous)) renameSync(previous, installed);
      throw cause;
    }
  } finally {
    if (existsSync(installed) || !existsSync(previous))
      rmSync(work, { recursive: true, force: true });
  }
  run("open", [installed]);
  console.log(`Installed and opened ${installed}`);
};

if (install && !onMac) throw new Error("--install only works on macOS; open the installer instead");
console.log(
  `Building ${name} ${version} from source. Only CI's release build is Speechify Effect.`,
);
const only = onMac ? ["--bundles", "app"] : [];
const configs = ["--config", "tauri.bundle.json", "--config", JSON.stringify({ version })];
run("bunx", ["tauri", "build", "--ci", ...configs, ...only, "--", "--locked"]);
run(process.execPath, [join(desktop, "scripts", "check-bundle.ts")]);
if (onMac) {
  const app = join(bundles, "macos", `${name}.app`);
  sign(app);
  console.log(`Built ${app}`);
  if (install) installOnMac(app);
} else console.log(`Built the installers in ${bundles}`);
