// Stub di test per next/server: riproduce solo NextRequest e NextResponse.json/cookies.set.
// Next non può essere caricato come modulo nudo in Node; la logica testata è quella della rotta.
export class NextRequest extends Request {}
export const NextResponse = {
  json(body, init = {}) {
    const headers = new Headers(init.headers || {});
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
    const response = new Response(JSON.stringify(body), { ...init, headers });
    response.cookies = {
      set(name, value, options = {}) {
        const parts = [
          `${name}=${value}`,
          `Path=${options.path ?? "/"}`,
          "HttpOnly", "Secure", "SameSite=Lax",
          `Max-Age=${options.maxAge ?? 0}`,
        ];
        response.headers.append("set-cookie", parts.join("; "));
      },
    };
    return response;
  },
};
