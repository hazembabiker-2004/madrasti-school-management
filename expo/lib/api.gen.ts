// madrasti-api-contract: generated client v14. Generated from src/routes/api/public/ by `bun run gen:api`; do not edit.
import { api, setTokenProvider } from "./api-client";
import { getAccessToken } from "./api-auth";

export { ApiError } from "./api-client";

setTokenProvider(getAccessToken);
