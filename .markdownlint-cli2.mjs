import { fileURLToPath } from "node:url";

import { documentationConfig } from "./scripts/documentation/repository.mjs";

export default await documentationConfig(
    fileURLToPath(new URL(".", import.meta.url)),
);
