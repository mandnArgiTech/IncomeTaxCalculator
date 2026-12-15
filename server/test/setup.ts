import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Every test file gets its own empty data folder.
process.env.CA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ca-test-"));
process.env.CA_IDLE_LOCK_MINUTES = "15";
