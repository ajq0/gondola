import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// gondola's config.json, in the platform's config folder:
//   Linux    $XDG_CONFIG_HOME/gondola, or ~/.config/gondola
//   macOS    ~/Library/Application Support/gondola
//   Windows  %APPDATA%\gondola
// The first start writes it with the defaults below.
//   workspace  the folder holding workflows/ and specs/
//   port       where gondola serves the UI and the API
type Config = { workspace: string; port: number };

function configFolder() {
  if (process.platform === "win32") return join(process.env.APPDATA!, "gondola");
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", "gondola");
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "gondola");
}

export const configPath = join(configFolder(), "config.json");

const defaults: Config = { workspace: join(homedir(), "gondola"), port: 4663 };

function readConfig(): Config {
  let text: string;
  try {
    text = readFileSync(configPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, JSON.stringify(defaults, null, 2) + "\n");
    return defaults;
  }
  const config = { ...defaults, ...JSON.parse(text) };
  if (typeof config.workspace !== "string") throw new Error(`${configPath}: workspace must be a folder path`);
  if (!Number.isInteger(config.port)) throw new Error(`${configPath}: port must be a number`);
  return config;
}

export const { workspace, port } = readConfig();
