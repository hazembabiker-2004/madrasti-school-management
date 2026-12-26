import { createStart, createCsrfMiddleware, createMiddleware } from "@tanstack/react-start";

import { credentialScrubbedUrlForFailure } from "./lib/device-security";
import { renderErrorPage } from "./lib/error-page";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";

const errorMiddleware = createMiddleware().server(async ({ next, request }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    // Scrub token_hash/code/state off the dead-end URL (pentest5):
    // the error page meta-refreshes to the cleaned path.
    return new Response(renderErrorPage(credentialScrubbedUrlForFailure(request?.url)), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// Start installs this automatically when src/start.ts is absent; defining the
// file opts out, so re-add it explicitly to keep server functions protected
// from cross-site requests.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

// requestMiddleware runs on every request; functionMiddleware only on server functions, where
// client sendContext is unvalidated input. Append to these arrays, never replace them.
// attachSupabaseAuth forwards the signed-in user's bearer token to server functions; it is
// the only auth middleware — there is no service-role or cron auth path in the web app.
export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth],
  requestMiddleware: [errorMiddleware, csrfMiddleware],
}));
